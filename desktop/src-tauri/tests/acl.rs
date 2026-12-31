// U46：真 IPC/ACL 回归——mock runtime 走与真机相同的 on_message/ACL 路径。
// 即使测试壳挂载 SQL 插件，也应由 ACL 阻止主窗和所有悬浮窗调用。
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
    .map(|b| {
        b.deserialize::<serde_json::Value>()
            .expect("IPC 返回值应为 JSON")
    })
}

#[test]
fn no_window_can_use_raw_sql() {
    let app = mock_builder()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .build(tauri::generate_context!())
        .expect("构建 mock 应用");

    let main = app.get_webview_window("main").unwrap_or_else(|| {
        WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("构建主窗")
    });
    let projections = ["floating-deadline", "floating-timer", "floating-today-todo"].map(|label| {
        WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .expect("构建悬浮窗")
    });

    // Cargo 为集成测试提供独立根目录。使用绝对路径，避免插件把测试库写入用户配置目录。
    let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).expect("创建测试库目录");
    let path = dir.path().join("main.db");
    let main_db = format!("sqlite:{}", path.display());

    for window in std::iter::once(&main).chain(&projections) {
        for cmd in ["load", "select", "execute", "close"] {
            let command = format!("plugin:sql|{cmd}");
            let denied = ipc(
                window,
                &command,
                json!({ "db": main_db, "query": "SELECT 1", "values": [] }),
            )
            .expect_err("所有窗口都不能调用原始 SQL");
            let msg = denied.to_string();
            assert!(
                msg.contains("not allowed") && msg.contains(cmd),
                "{}: {command} 应被 ACL 拒绝，实际: {msg}",
                window.label()
            );
        }
    }

    assert!(!path.exists(), "拒绝必须发生在创建数据库之前");
    dir.close().expect("清理测试目录");
}
