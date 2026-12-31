// 模块机制桥（档②波17 二件）：模块目录扫描与文件读取。
// 模块 = 本机透明文件（我的文档\拾绘\modules\<id>\）；运行期不热更，扫描由壳触发（规范 §3.7）。
// 自卫口径：目录名白名单字符校验（防路径穿越）、限长防滥用、失败返错不恐慌。
use super::files::write_atomic;
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

fn check_dir(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_dir() || is_link(&meta) {
        return Err("模块路径必须是普通目录".to_string());
    }
    Ok(())
}

fn ensure_child(parent: &Path, name: &str) -> Result<PathBuf, String> {
    let path = parent.join(name);
    match fs::create_dir(&path) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.to_string()),
    }
    check_dir(&path)?;
    Ok(path)
}

/// 系统文档目录作锚点，逐级验证应用目录，禁止沿链接在别处建目录。
fn modules_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    let docs = dunce::canonicalize(docs).map_err(|e| e.to_string())?;
    let home = ensure_child(&docs, "拾绘")?;
    ensure_child(&home, "modules")
}

fn is_windows_reserved_name(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// 目录名合法性：字母/数字/连字符/下划线/中文，1~64 字符；拒「.」开头、特殊字符与 Windows 保留设备名
fn is_safe_dir_name(name: &str) -> bool {
    let n = name.chars().count();
    if n == 0 || n > 64 || name.starts_with('.') || is_windows_reserved_name(name) {
        return false;
    }
    name.chars().all(|c| {
        c.is_ascii_alphanumeric() || c == '-' || c == '_' || ('\u{4e00}'..='\u{9fff}').contains(&c)
    })
}

/// 列出模块目录名（只列合法目录名；非法名静默跳过）
#[tauri::command]
pub fn desktop_list_module_dirs(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = modules_dir(&app)?;
    let mut out = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if check_dir(&entry.path()).is_err() {
            continue;
        }
        if let Some(name) = entry.file_name().to_str() {
            if is_safe_dir_name(name) {
                out.push(name.to_string());
            }
        }
    }
    out.sort();
    Ok(out)
}

fn read_module_file(
    root: &Path,
    dir_name: &str,
    name: &str,
    limit_kb: u64,
) -> Result<String, String> {
    if !is_safe_dir_name(dir_name) {
        return Err("模块目录名非法".to_string());
    }
    check_dir(root)?;
    let dir = root.join(dir_name);
    check_dir(&dir)?;
    let path = dir.join(name);
    let meta = fs::symlink_metadata(&path).map_err(|_| format!("缺少 {name}"))?;
    if !meta.is_file() || is_link(&meta) {
        return Err(format!("缺少 {name}"));
    }
    let expected = dunce::canonicalize(root)
        .map_err(|e| e.to_string())?
        .join(dir_name)
        .join(name);
    let path = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if dunce::simplified(&path) != dunce::simplified(&expected) {
        return Err("模块路径越界".to_string());
    }
    let limit = limit_kb.saturating_mul(1024);
    let file = fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(format!("{name} 超过 {limit_kb}KB 上限"));
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum ModuleFile {
    Text(String),
    Scan {
        text: String,
        #[serde(rename = "matchesSample")]
        matches_sample: bool,
        #[serde(rename = "hasPack")]
        has_pack: bool,
    },
}

fn module_file(
    root: &Path,
    dir_name: &str,
    name: &str,
    with_source: Option<bool>,
) -> Result<ModuleFile, String> {
    let (limit, sample) = match name {
        "manifest.json" => (64, SAMPLE_MANIFEST),
        "panel.js" => (512, SAMPLE_ENTRY),
        _ => return Err("未知模块文件".into()),
    };
    let text = read_module_file(root, dir_name, name, limit)?;
    if with_source != Some(true) {
        return Ok(ModuleFile::Text(text));
    }
    // 仅明确不存在时视为无包标记，悬空链接及不可访问的标记都不能放行。
    let has_pack = match fs::symlink_metadata(root.join(dir_name).join("pack.json")) {
        Err(e) if e.kind() == ErrorKind::NotFound => false,
        _ => true,
    };
    Ok(ModuleFile::Scan {
        matches_sample: dir_name == SAMPLE_MODULE_ID && text == sample,
        text,
        has_pack,
    })
}

#[tauri::command]
pub fn desktop_read_module_manifest(
    app: AppHandle,
    dir_name: String,
    with_source: Option<bool>,
) -> Result<ModuleFile, String> {
    module_file(&modules_dir(&app)?, &dir_name, "manifest.json", with_source)
}

#[tauri::command]
pub fn desktop_read_module_entry(
    app: AppHandle,
    dir_name: String,
    with_source: Option<bool>,
) -> Result<ModuleFile, String> {
    module_file(&modules_dir(&app)?, &dir_name, "panel.js", with_source)
}

// ─── 示例模块「稿情气象台」（波17 五件）：随壳内嵌，一键装进 modules 目录 ───
// 模块即本机透明文件（AI 可照样板直写）；示例随包内嵌免分发，装了即是活样板。
const SAMPLE_MODULE_ID: &str = "mood-weather";
const SAMPLE_MANIFEST: &str = include_str!("../../sample-module/mood-weather/manifest.json");
const SAMPLE_ENTRY: &str = include_str!("../../sample-module/mood-weather/panel.js");

/// 一键安装示例模块：写入 modules/mood-weather/；已存在不覆盖（防覆盖画师改过的版本），失败回滚目录
#[tauri::command]
pub fn desktop_install_sample_module(app: AppHandle) -> Result<(), String> {
    install_sample(&modules_dir(&app)?)
}

fn install_sample(root: &Path) -> Result<(), String> {
    check_dir(root)?;
    let dir = root.join(SAMPLE_MODULE_ID);
    const EXISTS: &str = "示例模块已存在（不覆盖；重装请先删文件夹）";
    match fs::symlink_metadata(&dir) {
        Ok(_) => return Err(EXISTS.into()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    // 同卷隐藏目录先写齐两件，扫描只认合法目录名。
    let staging = tempfile::Builder::new()
        .prefix(".sample-")
        .tempdir_in(root)
        .map_err(|e| e.to_string())?;
    let files = [
        ("panel.js", SAMPLE_ENTRY),
        ("manifest.json", SAMPLE_MANIFEST),
    ];
    for (name, content) in files {
        write_atomic(&staging.path().join(name), content.as_bytes())?;
    }
    // Windows 不允许 rename 替换已有目录，两件同时可见。
    #[cfg(windows)]
    fs::rename(staging.path(), &dir).map_err(|e| {
        if dir.exists() {
            EXISTS.to_string()
        } else {
            e.to_string()
        }
    })?;
    // Unix rename 能替换已有空目录，先独占建目录，再以不覆盖的硬链接发布，清单最后激活。
    #[cfg(not(windows))]
    {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
        for (name, _) in files {
            if let Err(e) = fs::hard_link(staging.path().join(name), dir.join(name)) {
                let _ = fs::remove_dir_all(&dir);
                return Err(e.to_string());
            }
        }
    }
    Ok(())
}

/// 只接受已验证的包内三件；目标路径由壳侧确定，仅授予模块目录。
#[tauri::command]
pub fn desktop_install_module_pack(
    app: AppHandle,
    dir_name: String,
    manifest_text: String,
    entry_code: String,
    pack_text: String,
) -> Result<(), String> {
    let root = modules_dir(&app)?;
    install_pack(&root, &dir_name, &manifest_text, &entry_code, &pack_text)
}

fn install_pack(
    root: &Path,
    dir_name: &str,
    manifest_text: &str,
    entry_code: &str,
    pack_text: &str,
) -> Result<(), String> {
    if !is_safe_dir_name(dir_name) {
        return Err("模块目录名非法".to_string());
    }
    // 保留 id 是 ASCII；仅安装口径折叠大小写，模块 id 和包的字节保持原样。
    if dir_name.eq_ignore_ascii_case(SAMPLE_MODULE_ID) {
        return Err("官方保留模块 id 不能从模块包装入".to_string());
    }
    // manifest 是扫描激活标记，最后原子写入。
    let files = [
        ("panel.js", entry_code, 512 * 1024),
        ("pack.json", pack_text, 64 * 1024),
        ("manifest.json", manifest_text, 64 * 1024),
    ];
    for (name, content, limit) in files {
        if content.len() > limit {
            return Err(format!("{name} 超过 {}KB 上限", limit / 1024));
        }
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    check_dir(root)?;
    let dir = root.join(dir_name);
    // 让文件系统判定目录是否已占用（含大小写别名）；不提前查目录，也不复用已有目录。
    fs::create_dir(&dir).map_err(|e| {
        if e.kind() == ErrorKind::AlreadyExists {
            "同名模块已存在（不覆盖；请先删除旧文件夹）".to_string()
        } else {
            e.to_string()
        }
    })?;
    for (name, content, _) in files {
        if let Err(err) = write_atomic(&dir.join(name), content.as_bytes()) {
            let _ = fs::remove_dir_all(&dir);
            return Err(err);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_scan_verifies_the_returned_files_and_pack_marker() {
        let dir = super::super::test_dir().unwrap();
        let root = dir.path();
        install_sample(root).unwrap();
        let sample = root.join(SAMPLE_MODULE_ID);
        let scan = |name| {
            let result = module_file(root, SAMPLE_MODULE_ID, name, Some(true)).unwrap();
            serde_json::to_value(result).unwrap()
        };
        assert_eq!(scan("manifest.json")["matchesSample"], true);
        assert_eq!(scan("panel.js")["matchesSample"], true);
        assert_eq!(scan("panel.js")["hasPack"], false);
        fs::write(sample.join("pack.json"), "{}").unwrap();
        assert_eq!(scan("manifest.json")["hasPack"], true);
        fs::write(sample.join("panel.js"), "local").unwrap();
        assert_eq!(scan("panel.js")["matchesSample"], false);
        assert!(install_sample(root).is_err());
        assert_eq!(scan("panel.js")["text"], "local");
        let text = module_file(root, SAMPLE_MODULE_ID, "panel.js", None).unwrap();
        assert_eq!(serde_json::to_value(text).unwrap(), "local");
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
    }

    #[test]
    fn sample_install_preserves_an_empty_directory() {
        let dir = super::super::test_dir().unwrap();
        let path = dir.path().join(SAMPLE_MODULE_ID);
        fs::create_dir(&path).unwrap();
        assert!(install_sample(dir.path()).is_err());
        assert_eq!(fs::read_dir(path).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn module_reads_reject_linked_directories_and_files() {
        use std::os::unix::fs::symlink;
        let dir = super::super::test_dir().unwrap();
        let root = dir.path();
        install_sample(root).unwrap();
        let sample = root.join(SAMPLE_MODULE_ID);
        symlink(&sample, root.join("alias")).unwrap();
        assert!(read_module_file(root, "alias", "panel.js", 512).is_err());
        assert!(ensure_child(root, "alias").is_err());
        let another = ensure_child(root, "another").unwrap();
        symlink(sample.join("panel.js"), another.join("panel.js")).unwrap();
        assert!(read_module_file(root, "another", "panel.js", 512).is_err());
    }

    #[test]
    fn pack_install_requires_a_new_directory() {
        let dir = super::super::test_dir().unwrap();
        let root = dir.path().join("modules");
        let id = "test-module";
        let alias = "Test-Module";
        let original = [
            ("manifest.json", "原清单"),
            ("panel.js", "original panel"),
            ("pack.json", "original pack"),
        ];

        let reserved = install_pack(&root, "Mood-Weather", "", "", "");
        let reserved_created_root = root.exists();
        install_pack(&root, id, original[0].1, original[1].1, original[2].1).unwrap();
        assert_eq!(
            read_module_file(&root, id, "manifest.json", 64).unwrap(),
            original[0].1
        );
        assert_eq!(
            read_module_file(&root, id, "panel.js", 512).unwrap(),
            original[1].1
        );
        assert!(read_module_file(&root, id, "panel.js", 0).is_err());
        let duplicate = install_pack(&root, id, "second", "second", "second");
        // Windows CI 使用默认不区分大小写的文件系统；同时保留区分大小写目录上的合法行为。
        let alias_is_occupied = root.join(alias).exists();
        let alias_result = install_pack(&root, alias, "second", "second", "second");
        let saved = original.map(|(name, _)| fs::read_to_string(root.join(id).join(name)).unwrap());
        fs::remove_dir_all(&root).unwrap();

        assert!(reserved.unwrap_err().contains("官方保留模块 id"));
        assert!(!reserved_created_root);
        assert!(duplicate.unwrap_err().contains("同名模块已存在"));
        if alias_is_occupied {
            assert!(alias_result.unwrap_err().contains("同名模块已存在"));
        } else {
            assert!(alias_result.is_ok());
        }
        assert_eq!(saved, original.map(|(_, content)| content));
    }

    #[test]
    fn windows_reserved_device_names_are_rejected() {
        for name in [
            "CON", "con", "PRN", "AUX", "nul", "COM1", "com9", "LPT1", "lpt9",
        ] {
            assert!(!is_safe_dir_name(name), "{name} should be rejected");
        }
        assert!(is_safe_dir_name("console-helper"));
        assert!(is_safe_dir_name("com10"));
    }
}
