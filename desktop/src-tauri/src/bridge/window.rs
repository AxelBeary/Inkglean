// 窗口所有权与撕悬浮（R2-A 壳层批）：系统标题栏退役（decorations:false）后，
// 最小化/最大化切换/关闭、撕悬浮三件的独立窗口投影均由本模块收口。
// 前端契约 = src/bridge/window.ts（方向 A 落码批冻结件），invoke 名与参数一一对应。
// 纪律：找不到窗口等场景返回 Result 静默语义，绝不 panic 拖垮壳；不碰保险箱/凭据。
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};

/// 主窗口 label（tauri.conf.json app.windows 首项，capabilities 按此匹配）
const MAIN_WINDOW: &str = "main";
// 与 tauri.conf.json 的主窗 minWidth/minHeight 保持一致。
const MAIN_MIN_LOGICAL_WIDTH: f64 = 768.0;
const MAIN_MIN_LOGICAL_HEIGHT: f64 = 600.0;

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

/// 分数 DPI（如 115%）整数像素取整会产生 < 1 逻辑像素的回读误差，需容差防反复触发 set_size。
const MAIN_SIZE_EPSILON: f64 = 1.0;

/// 恢复主窗时的安全尺寸。全屏切换或 DPI 变化后若尺寸低于可用下限，只修复异常尺寸，不干预正常缩放。
fn clamped_main_size_with_limits(
    current: LogicalSize<f64>,
    min_width: f64,
    min_height: f64,
) -> Option<LogicalSize<f64>> {
    let need_w = current.width + MAIN_SIZE_EPSILON < min_width;
    let need_h = current.height + MAIN_SIZE_EPSILON < min_height;
    if !need_w && !need_h {
        return None;
    }
    Some(LogicalSize::new(
        if need_w { min_width } else { current.width },
        if need_h { min_height } else { current.height },
    ))
}

#[cfg(test)]
fn clamped_main_size(current: LogicalSize<f64>) -> Option<LogicalSize<f64>> {
    clamped_main_size_with_limits(current, MAIN_MIN_LOGICAL_WIDTH, MAIN_MIN_LOGICAL_HEIGHT)
}

/// 检查系统已经应用的尺寸，只修复低于下限的维度（受当前屏幕工作区上限约束，防矮屏反复触发 Resized）。
pub(crate) fn repair_main_window_size<R: Runtime>(win: &WebviewWindow<R>) -> tauri::Result<bool> {
    // 最小化、最大化和应用自身全屏时不碰系统正在管理的几何状态。
    if win.is_minimized()? || win.is_maximized()? || win.is_fullscreen()? {
        return Ok(false);
    }

    let scale = win.scale_factor()?.max(f64::EPSILON);
    let physical = win.inner_size()?;
    let current = LogicalSize::new(
        physical.width as f64 / scale,
        physical.height as f64 / scale,
    );
    let (min_w, min_h) = match win.current_monitor().ok().flatten() {
        Some(m) => {
            let work = m.work_area().size;
            let monitor_scale = m.scale_factor().max(f64::EPSILON);
            (
                MAIN_MIN_LOGICAL_WIDTH.min((work.width as f64 / monitor_scale).max(1.0)),
                MAIN_MIN_LOGICAL_HEIGHT.min((work.height as f64 / monitor_scale).max(1.0)),
            )
        }
        None => (MAIN_MIN_LOGICAL_WIDTH, MAIN_MIN_LOGICAL_HEIGHT),
    };
    if let Some(target) = clamped_main_size_with_limits(current, min_w, min_h) {
        win.set_size(target)?;
        return Ok(true);
    }
    Ok(false)
}

/// 安装主窗原生最小尺寸限制，然后修补此前已保存的异常还原尺寸。
pub(crate) fn configure_main_window_size<R: Runtime>(win: &WebviewWindow<R>) -> tauri::Result<()> {
    win.set_min_size(Some(LogicalSize::new(
        MAIN_MIN_LOGICAL_WIDTH,
        MAIN_MIN_LOGICAL_HEIGHT,
    )))?;
    repair_main_window_size(win)?;
    Ok(())
}

/// 从 Tauri 原生窗口事件回到主 Webview 窗口，处理全屏退出、尺寸和 DPI 变化。
pub(crate) fn repair_main_window_event<R: Runtime>(
    window: &Window<R>,
    event: &WindowEvent,
) -> tauri::Result<bool> {
    // 跨屏时 ScaleFactorChanged 可能先于系统调整尺寸，不能用新倍率解读旧像素。
    // 等 Resized 到达或窗口重新获得焦点后再读实际尺寸。
    if window.label() != MAIN_WINDOW
        || !matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(true))
    {
        return Ok(false);
    }

    let Some(main) = window.app_handle().get_webview_window(MAIN_WINDOW) else {
        return Ok(false);
    };
    repair_main_window_size(&main)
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

fn can_close_floating(caller: &str, kind: &FloatingKind) -> bool {
    caller == MAIN_WINDOW || caller == kind.label()
}

/// 贴回：关闭对应悬浮窗；不存在视为静默成功（不报错不 panic）。
/// close 后主动 destroy 兑底：确保 label 释放，下次撕出不撞车。
#[tauri::command]
pub async fn desktop_floating_close(
    app: AppHandle,
    window: WebviewWindow,
    kind: FloatingKind,
) -> Result<(), String> {
    if !can_close_floating(window.label(), &kind) {
        return Err("悬浮窗只能关闭自身".into());
    }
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
    fn minimum_matches_main_window_config() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let main = &config["app"]["windows"][0];
        assert_eq!(main["minWidth"].as_f64(), Some(MAIN_MIN_LOGICAL_WIDTH));
        assert_eq!(main["minHeight"].as_f64(), Some(MAIN_MIN_LOGICAL_HEIGHT));
    }

    #[test]
    fn collapsed_main_window_is_clamped_to_configured_minimum() {
        let repaired = clamped_main_size(LogicalSize::new(42.0, 42.0)).expect("应触发修复");
        assert_eq!(repaired.width, MAIN_MIN_LOGICAL_WIDTH);
        assert_eq!(repaired.height, MAIN_MIN_LOGICAL_HEIGHT);
    }

    #[test]
    fn normal_main_window_size_is_left_unchanged() {
        assert!(clamped_main_size(LogicalSize::new(1200.0, 820.0)).is_none());
    }

    #[test]
    fn valid_width_is_preserved_when_only_height_is_too_small() {
        let repaired = clamped_main_size(LogicalSize::new(1200.0, 42.0)).expect("高度应触发修复");
        assert_eq!(repaired.width, 1200.0);
        assert_eq!(repaired.height, MAIN_MIN_LOGICAL_HEIGHT);
    }

    #[test]
    fn main_resize_event_repairs_the_native_webview_window() {
        use tauri::PhysicalSize;

        let app = tauri::test::mock_app();
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW, Default::default())
            .inner_size(1200.0, 42.0)
            .build()
            .expect("应构建 mock 主窗口");
        configure_main_window_size(&main).expect("应设置原生最小尺寸限制");

        // 使用 Tauri 的真实 WebviewWindow → 原生 Window 关联和事件处理入口。
        // MockRuntime 固定报告零尺寸，故此处应实际调用 set_size 走修复分支。
        assert!(repair_main_window_event(
            &main.as_ref().window(),
            &WindowEvent::Resized(PhysicalSize::new(0, 42)),
        )
        .expect("窗口尺寸修复应成功"));
    }

    #[test]
    fn only_main_and_the_target_can_close_a_floating_window() {
        let kinds = [
            FloatingKind::Timer,
            FloatingKind::TodayTodo,
            FloatingKind::Deadline,
        ];
        for target in &kinds {
            assert!(can_close_floating(MAIN_WINDOW, target));
            assert!(!can_close_floating("other", target));
            for caller in &kinds {
                assert_eq!(
                    can_close_floating(&caller.label(), target),
                    caller.label() == target.label()
                );
            }
        }
    }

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
