use std::{
    fs,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD, Engine};
use sqlx::{sqlite::SqliteConnectOptions, ConnectOptions, Connection, SqliteConnection};

use super::files::BACKUP_READ_LIMIT;
#[cfg(test)]
use super::test_dir as tempdir;
#[cfg(not(test))]
use tempfile::tempdir;

const SCHEMA: &str = include_str!("../../../src/bridge/local-schema.sql");
const CATALOG: &str = "SELECT type, name, tbl_name, sql FROM main.sqlite_schema";
const CATALOG_LIMITED: &str = "SELECT type, name, tbl_name, sql FROM main.sqlite_schema LIMIT ?";
type SchemaEntry = (String, String, String, Option<String>);

#[tauri::command]
pub async fn desktop_validate_backup_db(data_b64: String) -> Result<(), String> {
    validate_backup_db(&data_b64)
        .await
        .map_err(|error| error.to_string())
}

async fn validate_backup_db(
    data_b64: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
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
    let staging = tempdir()?;
    let path = staging.path().join("backup.db");
    fs::write(&path, bytes)?;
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
    result
}

async fn check_catalog_and_integrity(
    candidate: &mut SqliteConnection,
    mut expected: Vec<SchemaEntry>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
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
            assert!(corrupted, "fixture should allocate at least one b-tree page");
            let err = desktop_validate_backup_db(STANDARD.encode(bytes))
                .await
                .unwrap_err();
            assert!(err.contains("integrity"), "expected integrity error, got: {err}");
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
