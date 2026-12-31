// 渲染层传入的路径按用途分别授权，仅限缓存、自动备份、模板副本与本地库备份。
// 任意位置的导入和导出由壳侧原生对话框取得授权，工程文件另由 project_files 管理。
mod scope;
use super::project_files::{is_project_file, ProjectFiles};
use base64::{engine::general_purpose::STANDARD, Engine};
pub(super) use scope::FileScope;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Window};
use tauri_plugin_dialog::{DialogExt, FilePath};

/// 拒因（前端 toast 直出，故一律写人话；与既有「路径含非法段」文案保持同族）
const ERR_TRAVERSAL: &str = "路径含非法段";
const ERR_ABSOLUTE: &str = "路径必须是绝对路径";
const ERR_VERBATIM: &str = "路径含非法前缀";
fn err_out_of_root() -> String {
    "路径超出应用允许目录".to_string()
}

/// 只为真正缺失的路径段回退。悬空链接或不可访问的祖先不能当作可新建目录。
fn canonicalize_existing(path: &Path) -> Option<PathBuf> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(_) => {
                let mut resolved = dunce::canonicalize(ancestor).ok()?;
                if ancestor != path {
                    resolved.push(path.strip_prefix(ancestor).ok()?);
                }
                return Some(resolved);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return None,
        }
    }
    None
}

/// 调用者不得传入 UNC 或 verbatim/device 路径。Windows 将正斜杠也视为分隔符。
/// 必须在 canonicalize 前拒绝：打开 UNC 路径（包括回退时探测祖先）可先触发 SMB 认证。
fn has_disallowed_prefix(raw: &str) -> bool {
    matches!(raw.as_bytes(), [b'\\' | b'/', b'\\' | b'/', ..])
}

// Windows 的盘符属于 Prefix 组件，普通组件中的冒号则可能指定其他数据流。
fn invalid_component(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    let port_number = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    name.contains(':')
        || name.ends_with(['.', ' '])
        || name.chars().any(char::is_control)
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || matches!(
            port_number,
            Some("1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
        )
}

pub(super) fn local_path(raw: &str) -> Result<&Path, String> {
    if has_disallowed_prefix(raw) {
        return Err(ERR_VERBATIM.to_string());
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(ERR_ABSOLUTE.to_string());
    }
    if path.components().any(|c| match c {
        Component::ParentDir => true,
        Component::Normal(name) => invalid_component(&name.to_string_lossy()),
        _ => false,
    }) {
        return Err(ERR_TRAVERSAL.to_string());
    }
    Ok(path)
}

/// 核心闸：规范成真实路径并校验落在 roots 内。越界/非法 → Err(拒因)。
pub(crate) fn resolve_within_roots(raw: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let path = local_path(raw)?;
    let canonical = canonicalize_existing(path).ok_or_else(err_out_of_root)?;
    // 比对前两侧都过 dunce::simplified：根可能是 `C:\…` 形态而目标是 `\\?\C:\…` 形态
    // （超长路径 >260 时 std 保留 verbatim 前缀），前缀形态不一致会让 starts_with 假否，
    // 把合法深路径误判成越界。**返回值仍是 canonical**（fs 操作照它走，不丢长路径能力）。
    let comparable = dunce::simplified(&canonical);
    if roots
        .iter()
        .any(|root| comparable.starts_with(dunce::simplified(root)))
    {
        Ok(canonical)
    } else {
        Err(err_out_of_root())
    }
}

fn resolve_within_dir(raw: &str, dir: &PathBuf) -> Result<PathBuf, String> {
    resolve_within_roots(raw, std::slice::from_ref(dir))
}

/// 必须检查原始末段。若先规范化，链接可能被当作可覆盖的普通文件。
fn check_file_target(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => Err("目标必须是普通文件".into()),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// 原子落盘（审计 #22 条目 2）：同目录临时文件 → 写满 → fsync → rename 覆盖目标。
///
/// why：`fs::write` 先 truncate 再写，写到一半失败（磁盘不足/进程被杀/目标被占用）会把原文件
/// 截成半截——导入整库覆写时那就是账本全灭。rename 在 Windows 走 MoveFileEx(REPLACE_EXISTING)：
/// 要么整体换上新文件，要么原文件一个字节都不动。
///
/// 目标被其他进程占用（悬浮窗仍持 SQLite 句柄）时 rename 会失败，这正是想要的失败方向：
/// 报错、原文件保留，绝不「截断一半」。fsync 在 rename 之前，掉电时不会出现「名字换了但内容是空的」。
pub(super) fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

    let parent = target
        .parent()
        .ok_or_else(|| "目标路径缺少父目录".to_string())?;
    let file_name = target
        .file_name()
        .ok_or_else(|| "目标路径缺少文件名".to_string())?
        .to_string_lossy()
        .into_owned();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    // 临时件与目标同目录：跨卷 rename 不原子（std 会退化成复制+删除）；加原子序号 + create_new 防并发同 tick 撞名
    let tmp = parent.join(format!(
        ".{file_name}.{}.{nanos}.{seq}.tmp",
        std::process::id()
    ));
    let outcome = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, target)
    })();
    match outcome {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(format!("写入文件失败（原文件未改动）：{e}"))
        }
    }
}

// 磁盘读写、目录遍历和大块 Base64 编解码不占用窗口线程或异步执行器。
async fn file_task<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("文件任务异常：{e}"))?
}

/// 预检 base64 字符长度后再解码，防止超大 IPC 字符串在上限检查前触发内存峰值（P2-17）
fn decode_bounded_b64(
    data_b64: &str,
    max_bytes: u64,
    invalid_err: Option<&str>,
    limit_err: &str,
) -> Result<Vec<u8>, String> {
    // 编码后长度上限 = ceil(max_bytes / 3) * 4（标准 base64 无换行）
    let max_encoded = max_bytes.div_ceil(3).saturating_mul(4);
    if data_b64.len() as u64 > max_encoded {
        return Err(limit_err.to_string());
    }
    let bytes = STANDARD.decode(data_b64.as_bytes()).map_err(|e| {
        invalid_err
            .map(str::to_string)
            .unwrap_or_else(|| e.to_string())
    })?;
    if bytes.len() as u64 > max_bytes {
        return Err(limit_err.to_string());
    }
    Ok(bytes)
}

/// 单句柄限长读取：打开同一文件后用 Read::take(limit+1) 读取，消除 metadata→read TOCTOU 窗口（P2-17）
fn read_file_limited(
    path: &Path,
    limit: u64,
    limit_err: &str,
    io_prefix: Option<&str>,
) -> Result<Vec<u8>, String> {
    let map_io = |e: std::io::Error| match io_prefix {
        Some(prefix) => format!("{prefix}{e}"),
        None => e.to_string(),
    };
    let file = fs::File::open(path).map_err(&map_io)?;
    let mut bytes = Vec::new();
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(&map_io)?;
    if bytes.len() as u64 > limit {
        return Err(limit_err.to_string());
    }
    Ok(bytes)
}

fn save_file_within_roots(path: &str, data_b64: &str, roots: &[PathBuf]) -> Result<(), String> {
    check_file_target(local_path(path)?)?;
    let target = resolve_within_roots(path, roots)?;
    let bytes = decode_bounded_b64(data_b64, BACKUP_READ_LIMIT, None, "写入数据超过 100MB 上限")?;
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    write_atomic(&target, &bytes)
}

fn read_file_b64_within_roots(
    path: &str,
    roots: &[PathBuf],
    limit: u64,
    limit_err: &str,
) -> Result<String, String> {
    let target = resolve_within_roots(path, roots)?;
    let bytes = read_file_limited(&target, limit, limit_err, None)?;
    Ok(STANDARD.encode(bytes))
}

fn copy_file_within_roots(
    src: &str,
    dst: &str,
    source_roots: &[PathBuf],
    target_roots: &[PathBuf],
) -> Result<(), String> {
    check_file_target(local_path(src)?)?;
    check_file_target(local_path(dst)?)?;
    let source = resolve_within_roots(src, source_roots)?;
    let target = resolve_within_roots(dst, target_roots)?;
    if source == target {
        return Err("源文件与目标不能是同一文件".into());
    }
    copy_atomic(&source, &target).map_err(|e| format!("复制文件失败：{e}"))
}

/// 同目录写完再替换，避免直接写入链接指向的文件。模板重选也可安全覆盖母版本身。
fn copy_atomic(source: &Path, target: &Path) -> std::io::Result<()> {
    let dir = target.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "目标路径缺少父目录")
    })?;
    let mut input = fs::File::open(source)?;
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    std::io::copy(&mut input, &mut temp)?;
    temp.as_file().sync_all()?;
    drop(input);
    temp.persist(target)?;
    Ok(())
}

#[tauri::command]
pub async fn desktop_save_file(
    app: AppHandle,
    path: String,
    data_b64: String,
) -> Result<(), String> {
    file_task(move || {
        let target = FileScope::new(&app).save_path(&path)?;
        save_file_within_roots(&path, &data_b64, &[target])
    })
    .await
}

/// 批量读文件字节大小（导出 manifest 用）：不存在/读失败/越界返 0，入参顺序一致。
#[tauri::command]
pub async fn desktop_file_sizes(app: AppHandle, paths: Vec<String>) -> Vec<u64> {
    let len = paths.len();
    tauri::async_runtime::spawn_blocking(move || {
        FileScope::new(&app).file_sizes(&paths, &app.state::<ProjectFiles>())
    })
    .await
    .unwrap_or_else(|_| vec![0; len])
}

/// 读文件转 base64（F6 头像自含存储）：限 5MB，超限拒绝（防大文件炸内存）。
const READ_LIMIT: u64 = 5 * 1024 * 1024;

#[tauri::command]
pub async fn desktop_read_file_b64(app: AppHandle, path: String) -> Result<String, String> {
    file_task(move || {
        let cache = FileScope::new(&app).cache_file(&path)?;
        read_file_b64_within_roots(&path, &[cache], READ_LIMIT, "文件超过 5MB 上限")
    })
    .await
}

/// 仅允许为导出和自动备份读取本地库。用户选择的备份包由原生导入对话框读取。
pub(super) const BACKUP_READ_LIMIT: u64 = 100 * 1024 * 1024;

#[tauri::command]
pub async fn desktop_read_backup_b64(app: AppHandle, path: String) -> Result<String, String> {
    file_task(move || {
        let database = FileScope::new(&app).database(&path)?;
        read_file_b64_within_roots(
            &path,
            &[database],
            BACKUP_READ_LIMIT,
            "备份包超过 100MB 上限",
        )
    })
    .await
}

/// 删除缓存文件（波15 图缓存淘汰）：自卫口径＝只许 img-cache 目录内的文件，
/// 组件级前缀比较防路径穿越；文件不在视为成功（幂等）。
/// Claim6 补强：前缀比较改在**两侧都规范化之后**做，符号链接/junction/短名不再能冒充「在缓存目录里」。
#[tauri::command]
pub fn desktop_delete_cache_file(app: AppHandle, path: String) -> Result<(), String> {
    let target = FileScope::new(&app).cache_file(&path)?;
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// 在恢复流程确认数据库已关闭后清除旧库边车。
pub(super) fn delete_db_sidecars(dir: &Path) -> Result<(), String> {
    for name in ["local.db-wal", "local.db-shm", "local.db-journal"] {
        match fs::remove_file(dir.join(name)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

/// 拾绘数据根目录（我的文档\拾绘）：F1a 模板母版存 templates/，委托文件夹根 orders/。
/// 顺带建目录（首启可能不存在）。
#[tauri::command]
pub fn desktop_shihui_home(app: AppHandle) -> Result<String, String> {
    let home = FileScope::new(&app).home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    Ok(home.to_string_lossy().to_string())
}

/// 图缓存目录（app_data_dir/img-cache，F5）：与本地库同层，不侵入用户文档；顺带建目录。
#[tauri::command]
pub fn desktop_cache_dir(app: AppHandle) -> Result<String, String> {
    let dir = FileScope::new(&app).cache()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// 复制文件（F1a 母版→复印件）：只复制不搬迁，源文件（母版）永不被改动；
/// 目标存在则覆盖（模板更换口径：已建订单不受影响，因为各自持有自己的副本）。
/// Claim6：src 与 dst **两侧**都过白名单根（旧口径 src 零校验＝任意文件可被复制进拾绘目录）。
#[tauri::command]
pub async fn desktop_copy_file(app: AppHandle, src: String, dst: String) -> Result<(), String> {
    file_task(move || FileScope::new(&app).copy_template(&src, &dst)).await
}

// ─── S5B：用户自选目录导出/导入（对话框跑壳侧）────────────────────────────
//
// 威胁模型（与上面 path-命令的分工）：渲染层一旦被 XSS/依赖投毒攻破，也**造不出**
// 「用户在原生对话框里选了某路径」这个事实——对话框由 Rust 侧调起、落点只回给 Rust，
// 渲染层全程只经手「数据 + 建议文件名」与最终「已保存/已取消」结果。
// 因此这两个命令的落点/取点来自 OS 对话框本身＝用户授权即边界，无需再过白名单根；
// Claim6 对 path-命令的收敛一条不变（程序化内部写仍全部落在白名单根内）。
//
// 必须是 **async 命令**：Tauri 的同步命令体在主线程执行，而 blocking_*_file 要把对话框
// 派回主线程并阻塞等待——主线程调 blocking 即自锁死。async 命令跑在 async_runtime 工作线程上，
// 阻塞等待只占工作线程，事件循环照常驱动对话框（插件文档同款口径）。

/// 建议文件名的显示防线：只取末段（`/` `\` 都当分隔符）、剥 Windows 非法字符与控制符、
/// 去尾部点号、限长；清洗后为空回退「拾绘导出」。
/// 仅是对话框默认名的卫生处理——真正落点由用户在对话框定夺，本函数不产生任何写权限。
fn sanitize_suggested_name(raw: &str) -> String {
    const FALLBACK: &str = "拾绘导出";
    const MAX_CHARS: usize = 100; // 单段组件 Windows 上限 255 字节，中文名留足余量
    let leaf = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = leaf
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') && !c.is_control())
        .collect();
    let mut trimmed: String = cleaned.trim().to_string();
    if trimmed == "." || trimmed == ".." {
        trimmed = String::new();
    }
    while trimmed.ends_with('.') {
        trimmed.pop();
    }
    if trimmed.is_empty() {
        return FALLBACK.to_string();
    }
    trimmed.chars().take(MAX_CHARS).collect()
}

/// 自动保存和用户导出共用编码预检与解码后上限。
fn decode_export_payload(data_b64: &str) -> Result<Vec<u8>, String> {
    decode_bounded_b64(
        data_b64,
        BACKUP_READ_LIMIT,
        Some("导出数据编码无效"),
        "导出数据超过 100MB 上限",
    )
}

/// 壳侧弹原生「另存为」对话框（owner＝调用窗，capability 使其只可能是主窗），
/// 用户选定后把 data_b64 解码字节写到**对话框返回的路径**；取消则不写盘、savedPath 为 null。
/// 类型层面收不到目标路径参数——这是本命令与 desktop_save_file 的本质区别。
#[tauri::command]
pub async fn desktop_export_save_b64(
    window: Window,
    suggested_name: String,
    data_b64: String,
    title: Option<String>,
) -> Result<ExportSaveOutcome, String> {
    // 先验数据再弹框：坏数据不该浪费用户一次对话框往返
    let bytes = file_task(move || decode_export_payload(&data_b64)).await?;
    let mut builder = window
        .dialog()
        .file()
        .set_file_name(sanitize_suggested_name(&suggested_name));
    if let Some(title) = title {
        builder = builder.set_title(title);
    }
    let picked: Option<FilePath> = builder.set_parent(&window).blocking_save_file();
    let Some(picked) = picked else {
        return Ok(ExportSaveOutcome { saved_path: None }); // 用户取消：不写盘、不报错
    };
    let target = picked
        .into_path()
        .map_err(|_| "保存对话框返回了非本地路径，已放弃写入".to_string())?;
    let saved_path = target.to_string_lossy().into_owned();
    file_task(move || write_atomic(&target, &bytes).map_err(|e| format!("写入所选文件失败：{e}")))
        .await?;
    Ok(ExportSaveOutcome {
        saved_path: Some(saved_path),
    })
}

/// 壳侧弹原生「打开文件」对话框，读**用户所选文件**字节转 base64；取消返回 null。
/// 供导入备份包/头像图等「用户主动从任意位置取件」场景，替代
/// 「JS 对话框选路 → desktop_read_backup_b64(path)」旧流程（后者仍受白名单根约束）。
/// 同样必须是 async（对话框要跑主事件循环，见本段头注释）。
#[tauri::command]
pub async fn desktop_import_read_b64(
    window: Window,
    filters: Option<Vec<ImportFilter>>,
    title: Option<String>,
) -> Result<Option<ImportReadOutcome>, String> {
    let mut builder = window.dialog().file();
    if let Some(title) = title {
        builder = builder.set_title(title);
    }
    for filter in filters.unwrap_or_default() {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(filter.name, &extensions);
    }
    let picked: Option<FilePath> = builder.set_parent(&window).blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(None); // 用户取消：不读盘、不报错
    };
    let target = picked
        .into_path()
        .map_err(|_| "文件选择对话框返回了非本地路径，已放弃读取".to_string())?;
    let path_str = target.to_string_lossy().into_owned();
    let data_b64 = file_task(move || {
        let bytes = read_file_limited(
            &target,
            BACKUP_READ_LIMIT,
            "所选文件超过 100MB 上限",
            Some("读取所选文件失败："),
        )?;
        Ok(STANDARD.encode(bytes))
    })
    .await?;
    Ok(Some(ImportReadOutcome {
        data_b64,
        path: path_str,
    }))
}

/// 流式比较两个文件内容是否完全一致（先比长度再按 64KB 块读，不把大工程文件整体塞入内存）
fn files_have_same_content(a: &Path, b: &Path) -> std::io::Result<bool> {
    let mut fa = fs::File::open(a)?;
    let mut fb = fs::File::open(b)?;
    if fa.metadata()?.len() != fb.metadata()?.len() {
        return Ok(false);
    }
    let mut buf_a = [0u8; 64 * 1024];
    let mut buf_b = [0u8; 64 * 1024];
    loop {
        let na = fa.read(&mut buf_a)?;
        if na == 0 {
            return Ok(fb.read(&mut buf_b)? == 0);
        }
        let mut read_b = 0;
        while read_b < na {
            let nb = fb.read(&mut buf_b[read_b..na])?;
            if nb == 0 {
                return Ok(false);
            }
            read_b += nb;
        }
        if buf_a[..na] != buf_b[..na] {
            return Ok(false);
        }
    }
}

/// 避免不同文件夹的同名模板覆盖已有档位母版：同文件/同内容直接复用原名，不同内容按 `-2/-3` 顺序避让（P2-19）
fn pick_template_target(source: &Path, dir: &Path) -> Result<PathBuf, String> {
    let name = source.file_name().ok_or("无法取得模板文件名")?;
    let canonical_source = dunce::canonicalize(source).ok();
    let first = dir.join(name);
    check_file_target(&first)?;
    if !first.exists() {
        return Ok(first);
    }
    if canonical_source.is_some() && dunce::canonicalize(&first).ok() == canonical_source {
        return Ok(first);
    }
    if files_have_same_content(source, &first).unwrap_or(false) {
        return Ok(first);
    }
    let stem = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string_lossy().into_owned());
    let ext = Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().into_owned());
    for n in 2u32..=10_000 {
        let candidate_name = match &ext {
            Some(e) if !e.is_empty() => format!("{stem}-{n}.{e}"),
            _ => format!("{stem}-{n}"),
        };
        let candidate = dir.join(candidate_name);
        check_file_target(&candidate)?;
        if !candidate.exists() || files_have_same_content(source, &candidate).unwrap_or(false) {
            return Ok(candidate);
        }
    }
    Err("模板库中同名文件过多，请重命名后再试".to_string())
}

/// 由壳侧选择源文件，母版只能写进文档目录下的拾绘模板库。
#[tauri::command]
pub async fn desktop_pick_template(window: Window) -> Result<Option<PathBuf>, String> {
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("选择要复制到拾绘模板库的工程文件")
        .add_filter("工程文件", super::project_files::PROJECT_EXTENSIONS)
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let source = file.into_path().map_err(|_| "请选择本机文件".to_string())?;
    let docs = window.path().document_dir().map_err(|e| e.to_string())?;
    file_task(move || store_template_master(&source, &docs).map(Some)).await
}

static TEMPLATE_STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn store_template_master(source: &Path, docs: &Path) -> Result<PathBuf, String> {
    if !is_project_file(source) {
        return Err("请选择支持的工程文件".into());
    }
    check_file_target(source)?;
    let dir = FileScope::from_dirs(None, Some(docs)).templates()?;
    let _guard = TEMPLATE_STORE_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let target = pick_template_target(source, &dir)?;
    // pick_template_target 仅在同文件或逐字节同内容时返回已存在路径；直接复用可避免自覆盖大文件及 Windows 占用/只读报错
    if target.exists() {
        return Ok(target);
    }
    copy_atomic(source, &target).map_err(|e| format!("模板复制到库内失败：{e}"))?;
    Ok(target)
}

/// desktop_export_save_b64 返回体（JS 侧收 camelCase：{ savedPath }）
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSaveOutcome {
    /// 用户确认保存后的落点；取消为 null
    pub saved_path: Option<String>,
}

/// desktop_import_read_b64 的过滤器入参（JS 传 [{ name, extensions }]）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

/// desktop_import_read_b64 返回体（JS 侧收 camelCase：{ dataB64, path }）
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReadOutcome {
    pub data_b64: String,
    /// 用户经对话框选定的来源路径（回给渲染层仅用于展示/记库；后续按此路径的读写仍走各自闸口）
    pub path: String,
}

#[cfg(test)]
mod tests;
