// 本地 SQLite 库路径和截稿投影。主窗仍通过 SQL 插件维护账本。
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{Connection, Row};
use std::{fs, path::Path};
use tauri::{AppHandle, Manager};

/// 本地数据库绝对路径（主窗交 @tauri-apps/plugin-sql 的 Database.load 打开）。
/// 顺带确保 app_data_dir 存在（首启目录可能尚未建，SQLite 不代建父目录）。
#[tauri::command]
pub fn desktop_local_db_path(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("local.db").to_string_lossy().to_string())
}

/// 由 ACL 只授予截稿窗，不接受路径、SQL 或绑定值。
#[tauri::command]
pub async fn desktop_local_deadline_orders(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    read_deadline_orders(&dir.join("local.db"))
        .await
        .map_err(|e| e.to_string())
}

async fn read_deadline_orders(path: &Path) -> Result<Vec<Value>, sqlx::Error> {
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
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
    fn deadline_projection_reads_existing_wal_database_without_creating_it() {
        tauri::async_runtime::block_on(async {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "inkglean-deadline-{}-{nonce}.db",
                std::process::id()
            ));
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
