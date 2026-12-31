use super::*;

#[test]
fn background_writes_and_database_read_are_separate_permissions() {
    let tree = TempTree::new("scoped-files");
    let scope = FileScope::from_dirs(Some(&tree.root), Some(&tree.outside));
    let database = tree.root.join("local.db");
    fs::write(&database, b"db").unwrap();
    assert_eq!(
        scope.database(&database.to_string_lossy()).unwrap(),
        dunce::canonicalize(&database).unwrap()
    );
    let cache = tree.root.join("img-cache/1-abc.webp");
    let backup = tree
        .outside
        .join("拾绘/backups/拾绘备份-替换前-20261231-235959.zip");
    for path in [&cache, &backup] {
        let raw = path.to_string_lossy();
        let target = scope.save_path(&raw).unwrap();
        save_file_within_roots(&raw, "YQ==", &[target]).unwrap();
        assert_eq!(fs::read(path).unwrap(), b"a");
        assert!(scope.database(&raw).is_err());
    }
    assert!(scope.cache_file(&cache.to_string_lossy()).is_ok());
    assert!(scope.cache_file(&backup.to_string_lossy()).is_err());
    for path in [
        database,
        tree.root.join("local.db-wal"),
        tree.root.join("secrets/test.png"),
        tree.outside.join("拾绘/modules/test.png"),
        tree.root.join("img-cache/file.bin"),
        tree.root.join("img-cache/nested/test.png"),
        tree.outside.join("personal.png"),
        tree.outside.join("拾绘/templates/test.png"),
        tree.outside.join("拾绘/orders/test.png"),
        tree.outside.join("拾绘/backups/other.zip"),
    ] {
        let raw = path.to_string_lossy();
        assert!(scope.save_path(&raw).is_err(), "{raw}");
        assert!(scope.cache_file(&raw).is_err(), "{raw}");
        if !path.ends_with("local.db") {
            assert!(scope.database(&raw).is_err(), "{raw}");
        }
    }
}

#[test]
fn template_copy_only_to_orders_and_sizes_are_scoped() {
    let tree = TempTree::new("scoped-copy");
    let scope = FileScope::from_dirs(Some(&tree.root), Some(&tree.outside));
    let source = tree.root.join("选中模板.PSD");
    fs::write(&source, b"canvas").unwrap();
    let master = store_template_master(&source, &tree.outside).unwrap();
    let order = tree.outside.join("拾绘/orders/委托-1/委托-1.psd");
    let src = master.to_string_lossy();
    let dst = order.to_string_lossy();
    scope.copy_template(&src, &dst).unwrap();
    assert_eq!(fs::read(&order).unwrap(), b"canvas");
    assert!(scope.copy_template(&dst, &src).is_err());
    assert!(scope
        .copy_template(&source.to_string_lossy(), &dst)
        .is_err());
    assert!(scope
        .copy_template(&src, &order.with_extension("png").to_string_lossy())
        .is_err());
    assert!(scope
        .copy_template(&src, &tree.root.join("other.psd").to_string_lossy())
        .is_err());
    let wal = tree.root.join("local.db-wal");
    fs::write(&wal, b"wal").unwrap();
    let paths = [source, order, master, wal].map(|p| p.to_string_lossy().into_owned());
    assert_eq!(
        scope.file_sizes(&paths, &ProjectFiles::default()),
        [0, 6, 0, 3]
    );
}

#[cfg(any(windows, unix))]
#[test]
fn cache_root_cannot_be_redirected_to_a_sibling() {
    let tree = TempTree::new("sibling");
    let other = tree.root.join("other");
    fs::create_dir(&other).unwrap();
    let link = tree.root.join("img-cache");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&other, &link).unwrap();
    #[cfg(windows)]
    {
        let result = std::process::Command::new("cmd")
            .current_dir(&tree.root)
            .args(["/D", "/C", "mklink", "/J", "img-cache"])
            .arg(dunce::canonicalize(&other).unwrap())
            .output()
            .unwrap();
        assert!(result.status.success(), "{result:?}");
    }
    let scope = FileScope::from_dirs(Some(&tree.root), None);
    let image = link.join("test.png");
    assert!(scope.save_path(&image.to_string_lossy()).is_err());
    fs::remove_dir(&other).unwrap();
    assert!(scope.save_path(&image.to_string_lossy()).is_err());
    #[cfg(windows)]
    fs::remove_dir(link).unwrap();
}
