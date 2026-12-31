use super::{
    canonicalize_existing, check_file_target, copy_file_within_roots, err_out_of_root,
    is_project_file, local_path, resolve_within_dir, AppHandle, Manager, Path, PathBuf,
    ProjectFiles,
};
use std::fs;

/// 系统目录只作锚点，不直接授予读写。某个目录不可用时不影响其他目录。
pub(in crate::bridge) struct FileScope {
    data: Option<PathBuf>,
    documents: Option<PathBuf>,
}

fn child_dir(parent: &Path, name: &str) -> Result<PathBuf, String> {
    let expected = parent.join(name);
    let actual = canonicalize_existing(&expected).ok_or_else(err_out_of_root)?;
    if dunce::simplified(&actual) != dunce::simplified(&expected) {
        return Err(err_out_of_root());
    }
    Ok(actual)
}

fn direct_file(raw: &str, dir: &PathBuf) -> Result<PathBuf, String> {
    let path = resolve_within_dir(raw, dir)?;
    check_file_target(Path::new(raw))?;
    if dunce::simplified(&path).parent() != Some(dunce::simplified(dir)) {
        return Err(err_out_of_root());
    }
    Ok(path)
}

impl FileScope {
    pub(in crate::bridge) fn new(app: &AppHandle) -> Self {
        let paths = app.path();
        Self::from_dirs(
            paths.app_data_dir().ok().as_deref(),
            paths.document_dir().ok().as_deref(),
        )
    }

    pub(in crate::bridge) fn from_dirs(data: Option<&Path>, documents: Option<&Path>) -> Self {
        Self {
            data: data.and_then(canonicalize_existing),
            documents: documents.and_then(canonicalize_existing),
        }
    }

    pub(super) fn home(&self) -> Result<PathBuf, String> {
        child_dir(self.documents.as_ref().ok_or_else(err_out_of_root)?, "拾绘")
    }

    pub(super) fn cache(&self) -> Result<PathBuf, String> {
        child_dir(self.data.as_ref().ok_or_else(err_out_of_root)?, "img-cache")
    }

    pub(super) fn templates(&self) -> Result<PathBuf, String> {
        child_dir(&self.home()?, "templates")
    }

    pub(in crate::bridge) fn orders(&self) -> Result<PathBuf, String> {
        child_dir(&self.home()?, "orders")
    }

    pub(super) fn cache_file(&self, raw: &str) -> Result<PathBuf, String> {
        let path = direct_file(raw, &self.cache()?)?;
        match path.extension().and_then(|ext| ext.to_str()) {
            Some("png" | "jpg" | "jpeg" | "webp" | "gif") => Ok(path),
            _ => Err(err_out_of_root()),
        }
    }

    pub(in crate::bridge) fn save_path(&self, raw: &str) -> Result<PathBuf, String> {
        if local_path(raw)?.extension().is_some_and(|ext| ext == "zip") {
            let path = direct_file(raw, &child_dir(&self.home()?, "backups")?)?;
            if path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("拾绘备份-替换前-"))
            {
                return Ok(path);
            }
            return Err(err_out_of_root());
        }
        self.cache_file(raw)
    }

    pub(super) fn database(&self, raw: &str) -> Result<PathBuf, String> {
        let data = self.data.as_ref().ok_or_else(err_out_of_root)?;
        let path = direct_file(raw, data)?;
        if path != data.join("local.db") {
            return Err(err_out_of_root());
        }
        Ok(path)
    }

    pub(super) fn copy_template(&self, src: &str, dst: &str) -> Result<(), String> {
        let master = direct_file(src, &self.templates()?)?;
        let order = local_path(dst)?;
        let same_type = master
            .extension()
            .zip(order.extension())
            .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
        if !same_type || !is_project_file(&master) || !is_project_file(order) {
            return Err("模板与副本必须是同一类型的工程文件".into());
        }
        copy_file_within_roots(src, dst, &[master], &[self.orders()?])
    }

    pub(in crate::bridge) fn file_sizes(
        &self,
        paths: &[String],
        selected: &ProjectFiles,
    ) -> Vec<u64> {
        let orders = self.orders().ok();
        paths
            .iter()
            .map(|raw| {
                let path = local_path(raw).ok()?;
                if matches!(
                    path.file_name()?.to_str()?,
                    "local.db-wal" | "local.db-shm" | "local.db-journal"
                ) {
                    return direct_file(raw, self.data.as_ref()?).ok();
                }
                if !is_project_file(path) {
                    return None;
                }
                selected.confirmed_path(path).ok().flatten().or_else(|| {
                    resolve_within_dir(raw, orders.as_ref()?)
                        .ok()
                        .filter(|p| is_project_file(p))
                })
            })
            .map(|file| {
                file.and_then(|path| fs::metadata(path).ok())
                    .filter(|meta| meta.is_file())
                    .map(|meta| meta.len())
                    .unwrap_or(0)
            })
            .collect()
    }
}
