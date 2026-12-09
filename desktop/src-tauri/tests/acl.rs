// U46：真 IPC/ACL 回归——mock runtime 走与真机相同的 on_message/ACL 路径。
// 断言所有悬浮窗都不能触达原始 SQL，主窗仍可正常读写。
use serde_json::json;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};

fn ipc(
    webview: &WebviewWindow<MockRuntime>,
    cmd: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, serde_json::Value> {
    get_ipc_response(
        webview,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|b| b.deserialize::<serde_json::Value>().expect("IPC 返回值应为 JSON"))
}

fn db_url(tag: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    format!("sqlite:acl-test-{}-{tag}-{nanos}.db", std::process::id())
}

#[test]
fn only_main_can_use_raw_sql() {
    let app = mock_builder()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .build(tauri::generate_context!())
        .expect("构建 mock 应用");

    let main = app
        .get_webview_window("main")
        .unwrap_or_else(|| {
            WebviewWindowBuilder::new(&app, "main", Default::default())
                .build()
                .expect("构建主窗")
        });
    let projections = ["floating-deadline", "floating-timer", "floating-today-todo"]
        .map(|label| {
            WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .expect("构建悬浮窗")
        });

    let main_db = db_url("main");

    // 主窗：SQL 写入权限在真 IPC 路径上可用
    ipc(&main, "plugin:sql|load", json!({ "db": main_db })).expect("主窗应能 load");
    ipc(
        &main,
        "plugin:sql|execute",
        json!({ "db": main_db, "query": "CREATE TABLE t (id INTEGER)", "values": [] }),
    )
    .expect("主窗应能 execute");

    let rows = ipc(
        &main,
        "plugin:sql|select",
        json!({ "db": main_db, "query": "SELECT COUNT(*) AS count FROM t", "values": [] }),
    )
    .expect("主窗应能 select");
    assert_eq!(rows[0]["count"], 0);

    for window in &projections {
        for cmd in ["load", "select", "execute", "close"] {
            let command = format!("plugin:sql|{cmd}");
            let denied = ipc(
                window,
                &command,
                json!({ "db": main_db, "query": "SELECT 1", "values": [] }),
            )
            .expect_err("悬浮窗不能调用原始 SQL");
            let msg = denied.to_string();
            assert!(
                msg.contains("not allowed") && msg.contains(cmd),
                "{}: {command} 应被 ACL 拒绝，实际: {msg}",
                window.label()
            );
        }
    }

    ipc(&main, "plugin:sql|close", json!({ "db": main_db })).expect("主窗应能 close");
    if let Ok(dir) = app.path().app_config_dir() {
        let name = main_db.strip_prefix("sqlite:").unwrap();
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(dir.join(format!("{name}{suffix}")));
        }
    }
}
