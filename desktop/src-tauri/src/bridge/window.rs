// 窗口所有权与撕悬浮（R2-A 壳层批）：系统标题栏退役（decorations:false）后，
// 最小化/最大化切换/关闭、撕悬浮三件的独立窗口投影均由本模块收口。
// 前端契约 = src/bridge/window.ts（方向 A 落码批冻结件），invoke 名与参数一一对应。
// 纪律：找不到窗口等场景返回 Result 静默语义，绝不 panic 拖垮壳；不碰保险箱/凭据。
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

/// 主窗口 label（tauri.conf.json app.windows 首项，capabilities 按此匹配）
const MAIN_WINDOW: &str = "main";

/// 撕悬浮三件的 label 前缀（kind 见 FloatingKind::label）。
/// 主窗关闭收尾与导入前握手清单共用这一条口径，别再各写一份 `starts_with`。
pub(crate) fn is_floating_label(label: &str) -> bool {
    label.starts_with("floating-")
}

/// 现存悬浮窗户名（#22-2：导入整库覆写前逐个等回执）。
/// 只回名字、不回句柄或内容；主窗专用（capability 挂 window-controls），投影窗无权点名别的窗。
#[tauri::command]
pub fn desktop_floating_window_labels(app: AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| is_floating_label(label))
        .collect();
    // 排序只为稳定：回执比对按名集合，不依赖 HashMap 遍历序
    labels.sort();
    labels
}

// ─── 关闭行为偏好（壳层商业化批） ───
// 前端菜单选「直接退出 / 最小化到托盘」后同步到本状态；
// 真正拦截在 lib.rs on_window_event（CloseRequested）里做——这样 Alt+F4 等
// 不经过自绘关闭按钮的关窗路径也一律命中，不留死角。

/// 关闭行为：退出 / 收进托盘（隐藏窗口，应用驻留）
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    Quit,
    ToTray,
}

/// Managed state（lib.rs .manage() 注册）；锁失败一律当 Quit 处理，绝不 panic。
pub struct CloseBehaviorState(pub Mutex<CloseAction>);

/// 前端同步关闭行为偏好（'quit' | 'tray'）；非法值归一为 quit。
#[tauri::command]
pub fn desktop_close_behavior_set(app: AppHandle, behavior: String) -> Result<(), String> {
    let action = if behavior == "tray" {
        CloseAction::ToTray
    } else {
        CloseAction::Quit
    };
    let state = app.state::<CloseBehaviorState>();
    // 中毒锁（理论不会发生）也静默降级，关窗偏好非关键路径
    if let Ok(mut guard) = state.0.lock() {
        *guard = action;
    }
    Ok(())
}

/// 撕悬浮三件白名单：非法 kind 反序列化即失败（防前端拼出未登记 label）
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FloatingKind {
    Timer,
    TodayTodo,
    Deadline,
}

impl FloatingKind {
    /// kind 字符串（含连字符），用于拼 label 与前端路由
    fn as_str(&self) -> &'static str {
        match self {
            FloatingKind::Timer => "timer",
            FloatingKind::TodayTodo => "today-todo",
            FloatingKind::Deadline => "deadline",
        }
    }

    /// label = `floating-{kind}`（kind 含连字符，直接拼）
    fn label(&self) -> String {
        format!("floating-{}", self.as_str())
    }

    /// 逻辑像素尺寸（拍板口径：计时器 280×200 / 今日待办 340×380 / 截稿倒计时 340×260）
    fn size(&self) -> (f64, f64) {
        match self {
            FloatingKind::Timer => (280.0, 200.0),
            FloatingKind::TodayTodo => (340.0, 380.0),
            FloatingKind::Deadline => (340.0, 260.0),
        }
    }
}

fn main_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window(MAIN_WINDOW)
        .ok_or_else(|| "主窗口不存在".to_string())
}

/// 主窗口最小化（自绘标题栏按钮）
#[tauri::command]
pub fn desktop_window_minimize(app: AppHandle) -> Result<(), String> {
    main_window(&app)?.minimize().map_err(|e| e.to_string())
}

/// 主窗口最大化/还原切换，返回切换后是否处于最大化（供按钮图标换态）
#[tauri::command]
pub fn desktop_window_toggle_maximize(app: AppHandle) -> Result<bool, String> {
    let win = main_window(&app)?;
    let maximized = win.is_maximized().map_err(|e| e.to_string())?;
    if maximized {
        win.unmaximize().map_err(|e| e.to_string())?;
    } else {
        win.maximize().map_err(|e| e.to_string())?;
    }
    Ok(!maximized)
}

/// 关闭主窗口（关闭行为偏好由前端壳层判断后决定调本命令与否）
#[tauri::command]
pub fn desktop_window_close(app: AppHandle) -> Result<(), String> {
    main_window(&app)?.close().map_err(|e| e.to_string())
}

/// 用物理像素对齐工作区，避免跨屏缩放比例不同导致窗口落在屏幕外。
fn keep_in_work_area(win: &tauri::WebviewWindow) -> tauri::Result<()> {
    let monitor = match win.current_monitor()? {
        Some(current) => current,
        None => match win.primary_monitor()? {
            Some(primary) => primary,
            None => return Ok(()),
        },
    };
    let area = monitor.work_area();
    let pos = win.outer_position()?;
    let size = win.outer_size()?;
    let x = pos.x.clamp(
        area.position.x,
        area.position.x + area.size.width.saturating_sub(size.width) as i32,
    );
    let y = pos.y.clamp(
        area.position.y,
        area.position.y + area.size.height.saturating_sub(size.height) as i32,
    );
    if (x, y) != (pos.x, pos.y) {
        win.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
}

/// 撕出悬浮窗。已存在的窗口仅在用户主动点开时聚焦。
#[tauri::command]
pub async fn desktop_floating_open(app: AppHandle, kind: FloatingKind) -> Result<(), String> {
    use tauri_plugin_window_state::{StateFlags, WindowExt};

    let label = kind.label();
    if let Some(win) = app.get_webview_window(&label) {
        if win.is_visible().unwrap_or(false) {
            let _ = keep_in_work_area(&win);
            return win.set_focus().map_err(|e| e.to_string());
        }
        win.destroy().map_err(|e| e.to_string())?;
    }
    let (width, height) = kind.size();
    let create = || {
        let url = WebviewUrl::App(format!("index.html#/float/{}", kind.as_str()).into());
        WebviewWindowBuilder::new(&app, &label, url)
            .inner_size(width, height)
            .position(940.0, 160.0)
            .always_on_top(true)
            .decorations(false)
            .resizable(false)
            .focused(false)
            .visible(false)
            .build()
    };
    let win = create()
        .or_else(|err| {
            // 贴回后旧窗口的标签有时尚未释放。
            let stale = app.get_webview_window(&label).ok_or(err)?;
            stale.destroy()?;
            create()
        })
        .map_err(|e| e.to_string())?;
    let _ = win.restore_state(StateFlags::POSITION);
    let _ = keep_in_work_area(&win);
    win.show().map_err(|e| e.to_string())
}

/// 贴回：关闭对应悬浮窗；不存在视为静默成功（不报错不 panic）。
/// close 后主动 destroy 兑底：确保 label 释放，下次撕出不撞车。
#[tauri::command]
pub async fn desktop_floating_close(app: AppHandle, kind: FloatingKind) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&kind.label()) {
        if win.close().is_err() {
            let _ = win.destroy();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floating_label_prefix_matches_all_three_kinds() {
        for kind in [
            FloatingKind::Timer,
            FloatingKind::TodayTodo,
            FloatingKind::Deadline,
        ] {
            assert!(
                is_floating_label(&kind.label()),
                "{} 应被认作悬浮窗",
                kind.label()
            );
        }
        assert!(!is_floating_label("main"));
        assert!(!is_floating_label("floating")); // 无连字符的裸前缀不算，防误伤
    }
}
