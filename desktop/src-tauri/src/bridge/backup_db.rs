use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD, Engine};
use sqlx::{sqlite::SqliteConnectOptions, ConnectOptions, Connection, SqliteConnection};

use super::files::{delete_db_sidecars, write_atomic, BACKUP_READ_LIMIT};
#[cfg(test)]
use super::test_dir as tempdir;
use tauri::Manager;
#[cfg(not(test))]
use tempfile::tempdir;

const SCHEMA: &str = include_str!("../../../src/bridge/local-schema.sql");
const CATALOG: &str = "SELECT type, name, tbl_name, sql FROM main.sqlite_schema";
const CATALOG_LIMITED: &str = "SELECT type, name, tbl_name, sql FROM main.sqlite_schema LIMIT ?";
type BackupError = Box<dyn std::error::Error + Send + Sync>;
type SchemaEntry = (String, String, String, Option<String>);

#[tauri::command]
pub async fn desktop_validate_backup_db(data_b64: String) -> Result<(), String> {
    validate_backup_db(data_b64)
        .await
        .map(drop)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn desktop_restore_backup_db(
    app: tauri::AppHandle,
    data_b64: String,
) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    restore_backup_db(dir, data_b64).await
}

async fn restore_backup_db(dir: PathBuf, data_b64: String) -> Result<(), String> {
    // The frontend preflight is advisory. Validate the bytes supplied to this
    // command while native database users are excluded, then commit those bytes.
    let guard = super::db::lock_for_restore().await?;
    let bytes = validate_backup_db(data_b64)
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        // Keep the lock even if the caller stops waiting for the blocking task.
        let _guard = guard;
        replace_closed_database(&dir, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn replace_closed_database(dir: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Never discard recovery data, even if the frontend reports a clean DB.
    for name in [
        "local.db",
        "local.db-wal",
        "local.db-shm",
        "local.db-journal",
    ] {
        match fs::symlink_metadata(dir.join(name)) {
            Ok(meta) if !meta.is_file() || (name != "local.db" && meta.len() != 0) => {
                return Err("本地数据库或日志尚未就绪，已取消导入".into());
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    delete_db_sidecars(dir)?;
    write_atomic(&dir.join("local.db"), bytes)
}

fn stage_backup(data_b64: String) -> Result<(tempfile::TempDir, Vec<u8>), BackupError> {
    // Same uncompressed database limit as export, including for highly compressed imports.
    let max_bytes = BACKUP_READ_LIMIT as usize;
    if data_b64.len() > max_bytes.div_ceil(3) * 4 {
        return Err("backup database too large".into());
    }
    let bytes = STANDARD.decode(data_b64)?;
    if bytes.len() > max_bytes || bytes.len() < 100 || !bytes.starts_with(b"SQLite format 3\0") {
        return Err("invalid backup database file".into());
    }
    // SQLite can zero-fill a short read of the last page. Require whole pages
    // so integrity_check alone cannot accept a partially truncated backup.
    let page_size = match u16::from_be_bytes([bytes[16], bytes[17]]) {
        1 => 65_536,
        size => usize::from(size),
    };
    if page_size < 512 || !page_size.is_power_of_two() || bytes.len() % page_size != 0 {
        return Err("invalid backup database page size or length".into());
    }

    let staging = tempdir()?;
    fs::write(staging.path().join("backup.db"), &bytes)?;
    Ok((staging, bytes))
}

async fn validate_backup_db(data_b64: String) -> Result<Vec<u8>, BackupError> {
    let (staging, bytes) =
        tauri::async_runtime::spawn_blocking(move || stage_backup(data_b64)).await??;
    // Let SQLite normalize our trusted DDL exactly as it does on first launch,
    // including the sqlite_sequence and implicit index entries it creates.
    let mut reference = SqliteConnection::connect("sqlite::memory:").await?;
    for statement in SCHEMA
        .split(';')
        .map(str::trim)
        .filter(|sql| !sql.is_empty())
    {
        sqlx::query(statement).execute(&mut reference).await?;
    }
    let mut expected: Vec<SchemaEntry> = sqlx::query_as(CATALOG).fetch_all(&mut reference).await?;
    expected.sort_unstable();

    // Never open the live database for preflight. A checkpointed WAL backup
    // contains only the main file, which SQLite can read in immutable mode.
    let path = staging.path().join("backup.db");
    let mut candidate = SqliteConnectOptions::new()
        .filename(&path)
        .read_only(true)
        .immutable(true)
        .pragma("trusted_schema", "OFF")
        .connect()
        .await?;
    let result = check_catalog_and_integrity(&mut candidate, expected).await;
    // Release the file before the temporary directory is removed on Windows.
    candidate.close().await?;
    result?;
    Ok(bytes)
}

async fn check_catalog_and_integrity(
    candidate: &mut SqliteConnection,
    mut expected: Vec<SchemaEntry>,
) -> Result<(), BackupError> {
    // One deadline across catalog and integrity checks, enforced by SQLite,
    // so stopping the wait on the frontend cannot leave a runaway query.
    let start = Instant::now();
    candidate
        .lock_handle()
        .await?
        .set_progress_handler(1_000, move || start.elapsed() < Duration::from_secs(10));
    let mut actual: Vec<SchemaEntry> = sqlx::query_as(CATALOG_LIMITED)
        .bind(expected.len() as i64 + 1)
        .fetch_all(&mut *candidate)
        .await?;
    // The first backup format predates local_order_time. Normal initialization
    // creates the missing table; if present its definition must still match.
    if !actual.iter().any(|entry| entry.1 == "local_order_time") {
        expected.retain(|entry| entry.2 != "local_order_time");
    }
    actual.sort_unstable();
    if actual != expected {
        return Err("unexpected backup database schema".into());
    }

    // Run after checking definitions, so integrity_check cannot inspect an
    // unexpected index expression, virtual table, or constraint.
    let integrity: String = sqlx::query_scalar("PRAGMA main.integrity_check(1)")
        .fetch_one(candidate)
        .await?;
    if integrity != "ok" {
        return Err("backup database failed integrity check".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn backup(schema: &'static str, after_schema: &'static str) -> String {
        let dir = tempdir().unwrap();
        let path = dir.path().join("fixture.db");
        let mut conn = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
            .connect()
            .await
            .unwrap();
        sqlx::raw_sql(schema).execute(&mut conn).await.unwrap();
        sqlx::raw_sql(after_schema)
            .execute(&mut conn)
            .await
            .unwrap();
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&mut conn)
            .await
            .unwrap();
        conn.close().await.unwrap();
        STANDARD.encode(fs::read(path).unwrap())
    }

    #[test]
    fn restore_revalidates_the_submitted_payload_before_touching_live_data() {
        tauri::async_runtime::block_on(async {
            let dir = tempdir().unwrap();
            let path = dir.path().join("local.db");
            let journal = dir.path().join("local.db-journal");
            fs::write(&path, b"original").unwrap();
            fs::write(&journal, []).unwrap();
            let valid = backup(SCHEMA, "SELECT 1").await;
            desktop_validate_backup_db(valid.clone()).await.unwrap();
            let altered = backup(SCHEMA, "ALTER TABLE local_orders ADD COLUMN extra TEXT;").await;
            let error = restore_backup_db(dir.path().to_owned(), altered)
                .await
                .unwrap_err();
            assert_eq!(error, "unexpected backup database schema");
            assert_eq!(fs::read(&path).unwrap(), b"original");
            assert!(journal.exists());
            restore_backup_db(dir.path().to_owned(), valid.clone())
                .await
                .unwrap();
            assert!(!journal.exists());
            assert_eq!(fs::read(path).unwrap(), STANDARD.decode(valid).unwrap());
        });
    }

    #[test]
    fn restore_refuses_unmerged_sidecars_without_deleting_recovery_data() {
        for name in ["local.db-wal", "local.db-shm", "local.db-journal"] {
            let dir = tempdir().unwrap();
            let path = dir.path().join("local.db");
            let sidecar = dir.path().join(name);
            fs::write(&path, b"original").unwrap();
            fs::write(&sidecar, b"recovery").unwrap();
            assert!(replace_closed_database(dir.path(), b"new").is_err());
            assert_eq!(fs::read(path).unwrap(), b"original");
            assert_eq!(fs::read(sidecar).unwrap(), b"recovery");
        }
    }

    #[test]
    fn accepts_current_and_original_backup_schema() {
        tauri::async_runtime::block_on(async {
            for schema in [
                SCHEMA,
                SCHEMA
                    .split("CREATE TABLE IF NOT EXISTS local_order_time")
                    .next()
                    .unwrap(),
            ] {
                let b64 = backup(schema, "INSERT INTO local_orders (client_name, created_at, updated_at) VALUES ('test', '', '')").await;
                desktop_validate_backup_db(b64).await.unwrap();
            }
        });
    }

    #[test]
    fn rejects_truncated_database_with_valid_header() {
        tauri::async_runtime::block_on(async {
            let mut bytes = STANDARD.decode(backup(SCHEMA, "SELECT 1").await).unwrap();
            bytes.truncate(bytes.len() - 512);
            assert!(desktop_validate_backup_db(STANDARD.encode(bytes))
                .await
                .is_err());
        });
    }

    #[test]
    fn rejects_corrupted_data_page_with_valid_schema_and_length() {
        tauri::async_runtime::block_on(async {
            // Allocate multiple leaf pages so page 2+ is real table data, not freelist.
            let b64 = backup(
                SCHEMA,
                "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 500) \
                 INSERT INTO local_orders (client_name, title, created_at, updated_at) \
                 SELECT 'test', hex(randomblob(64)), '', '' FROM cnt;",
            )
            .await;
            let mut bytes = STANDARD.decode(b64).unwrap();
            let page_size = match u16::from_be_bytes([bytes[16], bytes[17]]) {
                1 => 65_536,
                size => usize::from(size),
            };
            let mut corrupted = false;
            for offset in (page_size..bytes.len()).step_by(page_size) {
                // table/index b-tree page types; corrupt the type byte only.
                if matches!(bytes[offset], 0x02 | 0x05 | 0x0A | 0x0D) {
                    bytes[offset] = 0xFF;
                    corrupted = true;
                    break;
                }
            }
            assert!(
                corrupted,
                "fixture should allocate at least one b-tree page"
            );
            let err = desktop_validate_backup_db(STANDARD.encode(bytes))
                .await
                .unwrap_err();
            assert!(
                err.contains("integrity"),
                "expected integrity error, got: {err}"
            );
        });
    }

    #[test]
    fn rejects_view_and_altered_catalog() {
        tauri::async_runtime::block_on(async {
            for sql in [
                "DROP TABLE local_orders; CREATE VIEW local_orders AS SELECT 1 AS id;",
                "ALTER TABLE local_orders ADD COLUMN extra TEXT;",
                "CREATE INDEX extra ON local_orders (client_name);",
            ] {
                let b64 = backup(SCHEMA, sql).await;
                assert_eq!(
                    desktop_validate_backup_db(b64).await.unwrap_err(),
                    "unexpected backup database schema"
                );
            }
        });
    }
}
