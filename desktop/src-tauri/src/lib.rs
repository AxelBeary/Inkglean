// 自定义命令统一收口于 bridge 模块（逃生门纪律，见 src/bridge/mod.rs）
mod bridge;
// 托盘常驻与主窗口唤隐（壳层商业化批）
mod tray;

use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

use bridge::window::{CloseAction, CloseBehaviorState};

// Windows 发布版没有控制台。每次启动仅保留首个窗口错误，避免拖动时反复写盘。
fn report_window_error(app: &tauri::AppHandle, stage: &str, err: tauri::Error) {
    static REPORTED: std::sync::Once = std::sync::Once::new();
    REPORTED.call_once(|| {
        let message = format!("主窗口{stage}失败：{err}");
        eprintln!("{message}");
        if let Ok(dir) = app.path().app_log_dir() {
            if std::fs::create_dir_all(&dir).is_ok() {
                let _ = std::fs::write(dir.join("window-recovery.log"), message);
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 全局快捷键（REQ-014 首发）：Ctrl+Alt+S 唤隐主窗口（拾绘＝S；口径登记于 STATUS，可改）
    let toggle_shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyS);

    // 260830 审计 M-7：快捷键登记在部分环境会失败（热键被占用/无权限）——属可恢复失败，
    // 降级为「快捷键不可用」继续启动，不升级为 panic 终止整个应用（旧 expect 让用户启动即闪退且无任何提示）。
    let shortcut_plugin = match tauri_plugin_global_shortcut::Builder::new().with_shortcuts([toggle_shortcut]) {
        Ok(shortcut_builder) => Some(
            shortcut_builder
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        tray::toggle_main_window(app);
                    }
                })
                .build(),
        ),
        Err(err) => {
            eprintln!("全局快捷键登记失败，降级为快捷键不可用（不影响主功能）：{err}");
            None
        }
    };

    let mut builder = tauri::Builder::default()
        // 单实例常驻：二次拉起不开新窗，只唤起既有主窗口（商业化桌面应用标配）
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 系统通知（REQ-014 首发）：留言待审等场景，前端经 bridge/notification.ts 逃生门调用
        .plugin(tauri_plugin_notification::init());
    // 全局快捷键：注册在 Rust 侧，不经 IPC，无需 capabilities 放行；登记失败则不挂载该插件（M-7 降级）
    if let Some(plugin) = shortcut_plugin {
        builder = builder.plugin(plugin);
    }

    builder
        // 悬浮窗由用户手动撕出，只恢复位置，尺寸和可见性由建窗逻辑决定。
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .skip_initial_state("floating-timer")
                .skip_initial_state("floating-today-todo")
                .skip_initial_state("floating-deadline")
                .build(),
        )
        // 开机自启：Windows 注册表 / macOS LaunchAgent / Linux 桌面自启，插件默认机制
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // 关闭行为偏好：默认直接退出，前端启动即按本地偏好同步（App.vue）
        .manage(bridge::project_files::ProjectFiles::default())
        .manage(CloseBehaviorState(Mutex::new(CloseAction::Quit)))
        .setup(|app| {
            // 托盘常驻：启动即建，图标随 bundle.icon 单一事实源
            tray::setup_tray(app.handle())?;
            // Windows 从独占全屏应用返回时可能把无边框主窗还原成标题栏高度；
            // 启动时先挂原生最小尺寸约束，后续事件再由同一修复函数兜底。
            if let Some(main) = app.get_webview_window("main") {
                if let Err(err) = bridge::window::configure_main_window_size(&main) {
                    report_window_error(app.handle(), "尺寸约束初始化", err);
                }
            }
            Ok(())
        })
        // 关闭到托盘拦截：主窗口关窗请求时按偏好改「隐藏驻留」；
        // 覆盖自绘关闭按钮/标题栏右键/Alt+F4 全部路径（悬浮三件不在此列，照常销毁）
        .on_window_event(|window, event| {
            if let Err(err) = bridge::window::repair_main_window_event(window, event) {
                report_window_error(window.app_handle(), "尺寸恢复", err);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let app = window.app_handle();
                    if let Some(state) = app.try_state::<CloseBehaviorState>() {
                        let to_tray = state
                            .0
                            .lock()
                            .map(|g| *g == CloseAction::ToTray)
                            .unwrap_or(false);
                        if to_tray {
                            api.prevent_close();
                            let _ = window.hide();
                        } else {
                            // 退出路径（#22-3）：主窗销毁前先清掉全部悬浮窗。否则主窗没了、
                            // 悬浮窗还活着，进程不退出；而托盘/快捷键/单实例回调都只找 main，
                            // 用户再也唤不回主窗（只能托盘退出后重启应用）。
                            for (label, win) in app.webview_windows() {
                                if bridge::window::is_floating_label(&label) {
                                    let _ = win.destroy();
                                }
                            }
                        }
                    }
                } else if window.label().starts_with("floating-") {
                    // 827 用户终验整改：悬浮窗被 ×/Alt+F4 直关时通知主窗清同件撕出态（防占位骗人）；
                    // 贴回路径自身已先清态，重复事件幂等无害。发事件失败静默。
                    let app = window.app_handle();
                    if let Some(main) = app.get_webview_window("main") {
                        let kind = window.label().trim_start_matches("floating-");
                        let _ = main.emit("desktop-float-closed", kind);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bridge::bridge_ping,
            bridge::secure_store::secure_save,
            bridge::secure_store::secure_load,
            bridge::secure_store::secure_delete,
            bridge::window::desktop_window_minimize,
            bridge::window::desktop_window_toggle_maximize,
            bridge::window::desktop_window_close,
            bridge::window::desktop_close_behavior_set,
            bridge::window::desktop_floating_open,
            bridge::window::desktop_floating_close,
            bridge::window::desktop_floating_window_labels,
            bridge::autostart::desktop_autostart_set,
            bridge::autostart::desktop_autostart_get,
            bridge::db::desktop_local_db_path,
            bridge::db::desktop_local_deadline_orders,
            bridge::backup_db::desktop_validate_backup_db,
            bridge::files::desktop_save_file,
            bridge::project_files::desktop_check_files,
            bridge::project_files::desktop_pick_project_files,
            bridge::project_files::desktop_open_project_file,
            bridge::files::desktop_file_sizes,
            bridge::files::desktop_read_file_b64,
            bridge::files::desktop_read_backup_b64,
            bridge::files::desktop_delete_cache_file,
            bridge::files::desktop_shihui_home,
            bridge::files::desktop_cache_dir,
            bridge::files::desktop_copy_file,
            bridge::files::desktop_export_save_b64,
            bridge::files::desktop_import_read_b64,
            bridge::files::desktop_pick_template,
            bridge::db::desktop_local_db_open,
            bridge::db::desktop_local_db_query,
            bridge::db::desktop_local_db_close,
            bridge::backup_db::desktop_restore_backup_db,
            bridge::monitor::desktop_foreground_title,
            bridge::monitor::desktop_input_idle_secs,
            bridge::modules::desktop_list_module_dirs,
            bridge::modules::desktop_read_module_manifest,
            bridge::modules::desktop_read_module_entry,
            bridge::modules::desktop_install_sample_module,
            bridge::modules::desktop_install_module_pack,
            crate::tray::desktop_tray_set_tooltip
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
