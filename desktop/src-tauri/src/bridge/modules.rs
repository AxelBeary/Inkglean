// 模块机制桥（档②波17 二件）：模块目录扫描与文件读取。
// 模块 = 本机透明文件（我的文档\拾绘\modules\<id>\）；运行期不热更，扫描由壳触发（规范 §3.7）。
// 自卫口径：目录名白名单字符校验（防路径穿越）、限长防滥用、失败返错不恐慌。
use super::files::{allowed_roots, resolve_within_roots, write_atomic};
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn modules_path(app: &AppHandle) -> Result<PathBuf, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(docs.join("拾绘").join("modules"))
}

/// 模块根目录（我的文档\拾绘\modules，顺带建目录）
fn modules_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = modules_path(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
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
        if !entry.path().is_dir() {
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

fn read_module_file(root: &Path, dir_name: &str, name: &str, limit_kb: u64) -> Result<String, String> {
    if !is_safe_dir_name(dir_name) {
        return Err("模块目录名非法".to_string());
    }
    let root = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    let path = root.join(dir_name).join(name);
    if !path.is_file() {
        return Err(format!("缺少 {name}"));
    }
    let path = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if !dunce::simplified(&path).starts_with(dunce::simplified(&root)) {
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

#[tauri::command]
pub fn desktop_read_module_manifest(app: AppHandle, dir_name: String) -> Result<String, String> {
    read_module_file(&modules_dir(&app)?, &dir_name, "manifest.json", 64)
}

#[tauri::command]
pub fn desktop_read_module_entry(app: AppHandle, dir_name: String) -> Result<String, String> {
    read_module_file(&modules_dir(&app)?, &dir_name, "panel.js", 512)
}

// ─── 示例模块「稿情气象台」（波17 五件）：随壳内嵌，一键装进 modules 目录 ───
// 模块即本机透明文件（AI 可照样板直写）；示例随包内嵌免分发，装了即是活样板。
const SAMPLE_MODULE_ID: &str = "mood-weather";
const SAMPLE_MANIFEST: &str = include_str!("../../sample-module/mood-weather/manifest.json");
const SAMPLE_ENTRY: &str = include_str!("../../sample-module/mood-weather/panel.js");

/// 一键安装示例模块：写入 modules/mood-weather/；已存在不覆盖（防覆盖画师改过的版本），失败回滚目录
#[tauri::command]
pub fn desktop_install_sample_module(app: AppHandle) -> Result<(), String> {
    let dir = modules_dir(&app)?.join(SAMPLE_MODULE_ID);
    fs::create_dir(&dir).map_err(|e| {
        if e.kind() == ErrorKind::AlreadyExists {
            "示例模块已存在（不覆盖；重装请先删文件夹）".to_string()
        } else {
            e.to_string()
        }
    })?;
    for (name, content) in [("panel.js", SAMPLE_ENTRY), ("manifest.json", SAMPLE_MANIFEST)] {
        if let Err(err) = write_atomic(&dir.join(name), content.as_bytes()) {
            let _ = fs::remove_dir_all(&dir);
            return Err(err);
        }
    }
    Ok(())
}

/// 只接受已验证的包内三件；目标路径由壳侧确定，沿用文件桥的白名单边界。
#[tauri::command]
pub fn desktop_install_module_pack(
    app: AppHandle,
    dir_name: String,
    manifest_text: String,
    entry_code: String,
    pack_text: String,
) -> Result<(), String> {
    let root = modules_path(&app)?;
    let root = resolve_within_roots(&root.to_string_lossy(), &allowed_roots(&app))?;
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
        assert_eq!(read_module_file(&root, id, "manifest.json", 64).unwrap(), original[0].1);
        assert_eq!(read_module_file(&root, id, "panel.js", 512).unwrap(), original[1].1);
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
        for name in ["CON", "con", "PRN", "AUX", "nul", "COM1", "com9", "LPT1", "lpt9"] {
            assert!(!is_safe_dir_name(name), "{name} should be rejected");
        }
        assert!(is_safe_dir_name("console-helper"));
        assert!(is_safe_dir_name("com10"));
    }
}
