use super::files::{allowed_roots, resolve_within_roots};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, State, Window};
use tauri_plugin_dialog::DialogExt;

/// 只登记原生文件选择器返回的单个工程文件。退出应用后由用户重新确认。
#[derive(Default)]
pub struct ProjectFiles(Mutex<HashSet<PathBuf>>);

impl ProjectFiles {
    fn confirm(&self, path: PathBuf) -> Result<PathBuf, String> {
        let real = dunce::canonicalize(path).map_err(|e| format!("无法读取所选文件：{e}"))?;
        if !real.is_file() {
            return Err("请选择工程文件".into());
        }
        self.0
            .lock()
            .map_err(|_| "无法记录文件选择")?
            .insert(real.clone());
        Ok(real)
    }

    fn confirmed_path(&self, path: &Path) -> std::io::Result<Option<PathBuf>> {
        if !self
            .0
            .lock()
            .map_err(|_| std::io::Error::other("无法读取文件选择"))?
            .contains(path)
        {
            return Ok(None);
        }
        let real = dunce::canonicalize(path)?;
        Ok((real == path && real.is_file()).then_some(real))
    }

    // true：可打开；false：确认文件已丢失；None：需经对话框确认。
    fn status(&self, path: &Path, roots: &[PathBuf]) -> Option<bool> {
        match self.confirmed_path(path) {
            Ok(Some(_)) => Some(true),
            Ok(None) => {
                let inside = resolve_within_roots(path.to_str()?, roots).ok()?;
                match fs::metadata(inside) {
                    Err(e) if e.kind() == ErrorKind::NotFound => Some(false),
                    _ => None,
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Some(false),
            Err(_) => None,
        }
    }

    fn open(&self, path: &Path) -> Result<(), String> {
        let real = self
            .confirmed_path(path)
            .map_err(|e| format!("无法访问工程文件：{e}"))?
            .ok_or("请重新确认工程文件")?;
        tauri_plugin_opener::open_path(real, None::<&str>)
            .map_err(|e| format!("系统无法打开文件：{e}"))
    }
}

#[tauri::command]
pub fn desktop_check_files(
    app: AppHandle,
    selected: State<'_, ProjectFiles>,
    paths: Vec<PathBuf>,
) -> Vec<Option<bool>> {
    let roots = allowed_roots(&app);
    paths
        .iter()
        .map(|path| selected.status(path, &roots))
        .collect()
}

#[tauri::command]
pub async fn desktop_pick_project_files(
    window: Window,
    selected: State<'_, ProjectFiles>,
    multiple: bool,
    title: String,
) -> Result<Vec<PathBuf>, String> {
    let dialog = window.dialog().file().set_title(title).set_parent(&window);
    let picked = if multiple {
        dialog.blocking_pick_files().unwrap_or_default()
    } else {
        dialog.blocking_pick_file().into_iter().collect()
    };
    picked
        .into_iter()
        .map(|p| selected.confirm(p.into_path().map_err(|_| "请选择本机文件")?))
        .collect()
}

#[tauri::command]
pub async fn desktop_open_project_file(
    selected: State<'_, ProjectFiles>,
    path: PathBuf,
) -> Result<(), String> {
    selected.open(&path)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 需要桌面会话和文本文件的默认程序。显式运行时验证真正的系统打开调用。
    #[test]
    #[ignore = "会打开系统文本编辑器"]
    fn open_confirmed_sample_with_system_editor() {
        let sample = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("Inkglean-project-open-smoke.txt");
        fs::write(&sample, "拾绘工程文件打开验证\n").unwrap();
        let session = ProjectFiles::default();
        let confirmed = session.confirm(sample).unwrap();
        session.open(&confirmed).unwrap();
        println!("已交给系统关联程序：{}", confirmed.display());
    }

    #[test]
    fn existing_external_artwork_can_be_confirmed_and_missing_files_stay_distinct() {
        let materials = super::super::test_dir().unwrap();
        let docs = super::super::test_dir().unwrap();
        let roots = [dunce::canonicalize(docs.path()).unwrap()];
        let original = materials.path().join("封面.clip");
        fs::write(&original, b"cover").unwrap();
        let session = ProjectFiles::default();
        assert_eq!(session.status(&original, &roots), None);
        assert_eq!(
            session.status(&roots[0].join("已删除.clip"), &roots),
            Some(false)
        );
        let confirmed = session.confirm(original).unwrap();
        assert_eq!(session.status(&confirmed, &roots), Some(true));
        assert_eq!(ProjectFiles::default().status(&confirmed, &roots), None);
        fs::remove_file(&confirmed).unwrap();
        assert_eq!(session.status(&confirmed, &roots), Some(false));
    }
}
