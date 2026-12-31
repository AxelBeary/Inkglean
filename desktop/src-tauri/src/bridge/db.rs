// 主窗只提交业务操作名与参数，SQL 和数据库路径均由原生端固定。
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode, SqliteRow};
use sqlx::{Column, Connection, Row, TypeInfo, ValueRef};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};
use tauri::{async_runtime::Mutex, AppHandle, Manager};

const SCHEMA: &str = include_str!("../../../src/bridge/local-schema.sql");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Param {
    Text,
    NullableText,
    Avatar,
    Integer,
    Real,
}

#[derive(Deserialize)]
struct Operation<'a> {
    sql: &'a str,
    params: Vec<Param>,
}

static OPERATIONS: LazyLock<HashMap<&str, Operation<'static>>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/bridge/local-operations.json"))
        .expect("invalid built-in local operations")
});

// 单实例应用。关库回执与恢复必须等在途操作结束，包括截稿窗的短时只读连接。
static LOCAL_DB: Mutex<Option<SqliteConnection>> = Mutex::const_new(None);

pub(super) async fn lock_for_restore() -> Result<impl Drop + Send, String> {
    let guard = LOCAL_DB.lock().await;
    if guard.is_some() {
        return Err("本地数据库仍在使用，请重试".into());
    }
    Ok(guard)
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for name in [
        "local.db",
        "local.db-wal",
        "local.db-shm",
        "local.db-journal",
    ] {
        match fs::symlink_metadata(dir.join(name)) {
            Ok(info) if !info.is_file() => return Err("本地库必须是普通文件".into()),
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(dir.join("local.db"))
}

/// 仅供主窗备份读取数据库和查询 WAL 大小。
#[tauri::command]
pub fn desktop_local_db_path(app: AppHandle) -> Result<String, String> {
    Ok(db_path(&app)?.to_string_lossy().into_owned())
}

async fn open_db(path: &Path) -> Result<SqliteConnection, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .pragma("trusted_schema", "OFF");
    let mut db = SqliteConnection::connect_with(&options).await?;
    for statement in SCHEMA.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        if let Err(error) = sqlx::query(statement).execute(&mut db).await {
            db.close().await?;
            return Err(error);
        }
    }
    Ok(db)
}

#[tauri::command]
pub async fn desktop_local_db_open(app: AppHandle) -> Result<(), String> {
    let mut guard = LOCAL_DB.lock().await;
    if guard.is_none() {
        *guard = Some(open_db(&db_path(&app)?).await.map_err(|e| e.to_string())?);
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_local_db_close() -> Result<(), String> {
    let mut guard = LOCAL_DB.lock().await;
    if let Some(db) = guard.take() {
        db.close().await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_local_db_query(
    operation: String,
    values: Vec<Value>,
) -> Result<Value, String> {
    let mut guard = LOCAL_DB.lock().await;
    let db = guard.as_mut().ok_or("本地数据库已关闭")?;
    run_operation(db, &operation, values).await
}

async fn run_operation(
    db: &mut SqliteConnection,
    name: &str,
    values: Vec<Value>,
) -> Result<Value, String> {
    const INVALID: &str = "本地数据库参数不匹配";
    // 头像产品上限 5 MiB，保留 base64 填充和 data URL 前缀的空间。
    const AVATAR_LIMIT: usize = (5 * 1024 * 1024usize).div_ceil(3) * 4 + 64;
    let op = OPERATIONS.get(name).ok_or("未知的本地数据库操作")?;
    if op.params.len() != values.len() {
        return Err(INVALID.into());
    }
    let mut query = sqlx::query(op.sql);
    for (kind, value) in op.params.iter().zip(values) {
        query = match (kind, value) {
            (Param::Text | Param::NullableText, Value::String(s)) if s.len() <= 128 * 1024 => {
                query.bind(s)
            }
            (Param::Avatar, Value::String(s)) if s.len() <= AVATAR_LIMIT => query.bind(s),
            (Param::NullableText, Value::Null) => query.bind(None::<String>),
            (Param::Integer, Value::Number(n)) => query.bind(n.as_i64().ok_or(INVALID)?),
            (Param::Real, Value::Number(n)) => query.bind(n.as_f64().ok_or(INVALID)?),
            _ => return Err(INVALID.into()),
        };
    }
    if op.sql.starts_with("SELECT ") {
        let rows = query.fetch_all(db).await.map_err(|e| e.to_string())?;
        let rows = rows
            .iter()
            .map(row_json)
            .collect::<Result<_, _>>()
            .map_err(|e: sqlx::Error| e.to_string())?;
        Ok(Value::Array(rows))
    } else {
        let result = query.execute(db).await.map_err(|e| e.to_string())?;
        Ok(
            json!({"rowsAffected": result.rows_affected(), "lastInsertId": result.last_insert_rowid()}),
        )
    }
}

fn row_json(row: &SqliteRow) -> Result<Value, sqlx::Error> {
    let mut result = serde_json::Map::new();
    for (i, column) in row.columns().iter().enumerate() {
        let raw = row.try_get_raw(i)?;
        let value = if raw.is_null() {
            Value::Null
        } else {
            match raw.type_info().name() {
                "INTEGER" => json!(row.try_get::<i64, _>(i)?),
                "REAL" => json!(row.try_get::<f64, _>(i)?),
                "TEXT" => Value::String(row.try_get(i)?),
                _ => Value::Null,
            }
        };
        result.insert(column.name().to_owned(), value);
    }
    Ok(Value::Object(result))
}

/// 由 ACL 只授予截稿窗，不接受路径、SQL 或绑定值。
#[tauri::command]
pub async fn desktop_local_deadline_orders(app: AppHandle) -> Result<Vec<Value>, String> {
    let _guard = LOCAL_DB.lock().await;
    read_deadline_orders(&db_path(&app)?)
        .await
        .map_err(|e| e.to_string())
}

async fn read_deadline_orders(path: &Path) -> Result<Vec<Value>, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .pragma("trusted_schema", "OFF");
    let mut db = SqliteConnection::connect_with(&options).await?;
    let rows = sqlx::query(
        "SELECT id, client_name, title, deadline, status FROM local_orders
         WHERE deadline IS NOT NULL ORDER BY id DESC",
    )
    .fetch_all(&mut db)
    .await;
    // IPC 返回前释放文件句柄（导入覆写的关库回执会等此请求结束）。
    db.close().await?;
    Ok(rows?
        .into_iter()
        .map(|row| {
            // 保留前端对历史脏数据的逐字段降级。
            json!({
                "id": row.try_get::<i64, _>("id").ok(),
                "client_name": row.try_get::<String, _>("client_name").ok(),
                "title": row.try_get::<String, _>("title").ok(),
                "deadline": row.try_get::<Option<String>, _>("deadline").ok().flatten(),
                "status": row.try_get::<String, _>("status").ok(),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_operations_bind_and_persist_through_checkpoint_and_reopen() {
        tauri::async_runtime::block_on(async {
            let dir = super::super::test_dir().unwrap();
            let path = dir.path().join("local.db");
            let mut db = open_db(&path).await.unwrap();
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'local_%' ORDER BY name",
            ).fetch_all(&mut db).await.unwrap();
            assert_eq!(
                tables,
                [
                    "local_files",
                    "local_img_cache",
                    "local_order_time",
                    "local_orders",
                    "local_profile",
                    "local_templates",
                    "local_time_log"
                ]
            );

            let inserted = run_operation(
                &mut db,
                "addOrder",
                vec![
                    json!("客户 O'Neil"),
                    json!("委托"),
                    json!(1.25),
                    Value::Null,
                    json!("draft"),
                    json!("2026-12-31"),
                    json!("2026-12-31"),
                ],
            )
            .await
            .unwrap();
            assert_eq!(inserted, json!({"rowsAffected": 1, "lastInsertId": 1}));
            for _ in 0..2 {
                run_operation(
                    &mut db,
                    "addTime",
                    vec![
                        json!("2026-12-31"),
                        json!(5),
                        json!(3),
                        json!(0),
                        json!("now"),
                    ],
                )
                .await
                .unwrap();
            }
            let wal = dir.path().join("local.db-wal");
            assert!(fs::metadata(&wal).unwrap().len() > 0);
            run_operation(&mut db, "checkpoint", vec![]).await.unwrap();
            assert_eq!(fs::metadata(wal).unwrap().len(), 0);
            db.close().await.unwrap();

            let mut db = open_db(&path).await.unwrap();
            let orders = run_operation(&mut db, "orders", vec![]).await.unwrap();
            assert_eq!(orders[0]["client_name"], "客户 O'Neil");
            assert_eq!(orders[0]["price"], 1.25);
            assert_eq!(orders[0]["deadline"], Value::Null);
            let day = run_operation(&mut db, "day", vec![json!("2026-12-31")])
                .await
                .unwrap();
            assert_eq!(
                day,
                json!([{"paint_secs": 10, "idle_secs": 6, "other_secs": 0}])
            );
            db.close().await.unwrap();
            dir.close().unwrap();
        });
    }

    #[test]
    fn every_operation_is_valid_and_unknown_or_invalid_input_is_rejected() {
        tauri::async_runtime::block_on(async {
            let dir = super::super::test_dir().unwrap();
            let mut db = open_db(&dir.path().join("local.db")).await.unwrap();
            for (name, op) in OPERATIONS.iter() {
                let values = op
                    .params
                    .iter()
                    .map(|kind| match kind {
                        Param::Integer | Param::Real => json!(1),
                        Param::NullableText => Value::Null,
                        _ => json!("test"),
                    })
                    .collect();
                run_operation(&mut db, name, values)
                    .await
                    .unwrap_or_else(|error| panic!("{name}: {error}"));
            }
            for (name, values) in [
                ("unknown", vec![]),
                ("SELECT 1", vec![]),
                ("orders", vec![Value::Null]),
                ("removeFile", vec![]),
                ("removeFile", vec![json!("1")]),
                ("removeFile", vec![json!(1.5)]),
                ("day", vec![Value::Null]),
                ("day", vec![json!("x".repeat(128 * 1024 + 1))]),
            ] {
                assert!(run_operation(&mut db, name, values).await.is_err());
            }
            db.close().await.unwrap();
        });
    }

    #[test]
    fn deadline_projection_reads_existing_wal_database_without_creating_it() {
        tauri::async_runtime::block_on(async {
            let dir = super::super::test_dir().unwrap();
            let path = dir.path().join("deadline.db");
            assert!(read_deadline_orders(&path).await.is_err());
            assert!(!path.exists());

            let options = SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true)
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
            let mut db = SqliteConnection::connect_with(&options).await.unwrap();
            sqlx::query("CREATE TABLE local_orders (id INTEGER PRIMARY KEY, client_name TEXT, title TEXT, deadline TEXT, status TEXT, price REAL)")
                .execute(&mut db)
                .await
                .unwrap();
            sqlx::query("INSERT INTO local_orders VALUES (1, '客户', '委托', '2026-12-09', 'draft', 100), (2, '无截稿', '', NULL, 'draft', 200)")
                .execute(&mut db)
                .await
                .unwrap();
            // 读主窗尚未关闭、最新事务仍在 WAL 的数据库。
            let rows = read_deadline_orders(&path).await;
            db.close().await.unwrap();
            fs::remove_file(&path).unwrap();
            assert_eq!(
                rows.unwrap(),
                vec![json!({
                    "id": 1, "client_name": "客户", "title": "委托",
                    "deadline": "2026-12-09", "status": "draft"
                })]
            );
        });
    }
}
