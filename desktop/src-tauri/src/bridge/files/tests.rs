use super::*;

struct TempTree {
    base: tempfile::TempDir,
    root: PathBuf,
    outside: PathBuf,
}

impl TempTree {
    fn new(tag: &str) -> Self {
        let base = super::super::test_dir().expect("创建测试目录");
        let root = base.path().join(tag);
        let outside = base.path().join("outside-root");
        fs::create_dir(&root).expect("建白名单根临时目录");
        fs::create_dir(&outside).expect("建越界临时目录");
        Self {
            base,
            root,
            outside,
        }
    }

    /// 白名单根一律先规范化：Windows 下 temp 常带 8.3 短名/junction，不规范化会假失败
    fn roots(&self) -> Vec<PathBuf> {
        vec![dunce::canonicalize(&self.root).expect("规范化白名单根")]
    }

    fn cleanup(self) {
        self.base.close().expect("清理本用例的临时目录");
    }
}

#[test]
fn restore_removes_only_local_db_sidecars() {
    let tree = TempTree::new("restore-sidecars");
    let files = [
        "local.db-wal",
        "local.db-shm",
        "local.db-journal",
        "local.db",
        "other.db-journal",
    ];
    for name in files {
        fs::write(tree.root.join(name), b"demo").unwrap();
    }
    delete_db_sidecars(&tree.root).unwrap();
    delete_db_sidecars(&tree.root).unwrap();
    for name in &files[..3] {
        assert!(!tree.root.join(name).exists(), "{name}");
    }
    for name in &files[3..] {
        assert_eq!(fs::read(tree.root.join(name)).unwrap(), b"demo");
    }
}

#[test]
fn selected_template_from_materials_drive_is_copied_and_can_be_reselected() {
    let tree = TempTree::new("template");
    let source = tree.outside.join("稿纸.clip");
    fs::write(&source, b"artwork").unwrap();
    let master = store_template_master(&source, &tree.root).unwrap();
    assert_eq!(
        master,
        tree.roots()[0]
            .join("拾绘")
            .join("templates")
            .join("稿纸.clip")
    );
    assert_eq!(fs::read(&source).unwrap(), b"artwork");
    store_template_master(&master, &tree.root).unwrap();
    assert_eq!(fs::read(master).unwrap(), b"artwork");
    tree.cleanup();
}

#[test]
fn copy_rejects_same_file_without_changing_master() {
    let tree = TempTree::new("self-copy");
    let master = tree.root.join("master.clip");
    fs::write(&master, b"artwork").unwrap();
    let path = master.to_string_lossy();
    let error = copy_file_within_roots(&path, &path, &tree.roots(), &tree.roots()).unwrap_err();
    assert!(error.contains("同一文件"), "{error}");
    assert_eq!(fs::read(&master).unwrap(), b"artwork");
    tree.cleanup();
}

#[test]
fn copy_replaces_only_the_selected_file_and_creates_missing_parents() {
    let tree = TempTree::new("copy");
    let master = tree.root.join("master.clip");
    let order = tree.root.join("orders").join("copy.clip");
    let sibling = tree.root.join("sibling.clip");
    fs::write(&master, b"first").unwrap();
    let copy = || {
        copy_file_within_roots(
            &master.to_string_lossy(),
            &order.to_string_lossy(),
            &tree.roots(),
            &tree.roots(),
        )
    };
    copy().unwrap();
    assert_eq!(fs::read(&order).unwrap(), b"first");
    fs::hard_link(&order, &sibling).unwrap();
    fs::write(&master, b"updated").unwrap();
    copy().unwrap();
    assert_eq!(fs::read(&order).unwrap(), b"updated");
    assert_eq!(fs::read(&sibling).unwrap(), b"first");
    tree.cleanup();
}

#[cfg(any(windows, unix))]
#[test]
fn copy_rejects_dangling_destination_link() {
    #[cfg(unix)]
    use std::os::unix::fs::symlink as symlink_file;
    #[cfg(windows)]
    use std::os::windows::fs::symlink_file;

    let tree = TempTree::new("copy-link");
    let master = tree.root.join("master.clip");
    let link = tree.root.join("order.clip");
    let missing = tree.outside.join("missing.clip");
    fs::write(&master, b"artwork").unwrap();
    if let Err(err) = symlink_file(&missing, &link) {
        #[cfg(windows)]
        if err.raw_os_error() == Some(1314) {
            // 普通 Windows 账户可能没有创建文件符号链接的权限。用悬空的目录联接
            // 覆盖同一「拒绝非普通文件」分支，仍要求由应用主动拒绝而非系统写入失败。
            eprintln!("缺少文件符号链接权限，改测悬空目录联接：{err}");
            fs::create_dir(&missing).unwrap();
            let junction = std::process::Command::new("cmd")
                .current_dir(&tree.root)
                .args(["/D", "/C", "mklink", "/J", "order.clip"])
                .arg(dunce::canonicalize(&missing).unwrap())
                .output()
                .unwrap();
            assert!(junction.status.success(), "{junction:?}");
            fs::remove_dir(&missing).unwrap();
        } else {
            panic!("创建测试链接失败：{err}");
        }
        #[cfg(unix)]
        panic!("创建测试链接失败：{err}");
    }
    let err = copy_file_within_roots(
        &master.to_string_lossy(),
        &link.to_string_lossy(),
        &tree.roots(),
        &tree.roots(),
    )
    .expect_err("禁止复制到悬空链接");
    assert!(err.contains("普通文件"), "{err}");
    let save = save_file_within_roots(&link.to_string_lossy(), "YQ==", &tree.roots()).unwrap_err();
    assert!(save.contains("普通文件"), "{save}");
    assert!(!missing.exists());
    assert!(!fs::symlink_metadata(&link).unwrap().is_file());
    tree.cleanup();
}

#[test]
fn inside_root_allowed_and_read_back() {
    let tree = TempTree::new("inside");
    let roots = tree.roots();
    let file = tree.root.join("avatar.png");
    fs::write(&file, b"png-bytes").expect("写测试文件");

    let resolved =
        resolve_within_roots(&file.to_string_lossy(), &roots).expect("白名单根内的路径应放行");
    assert_eq!(resolved, dunce::canonicalize(&file).unwrap());

    // 放行后确实读得到本体（口径：放行＝真的能干活，不是只过校验）
    let meta = fs::metadata(&resolved).expect("规范化路径应可 stat");
    assert_eq!(meta.len(), 9);
    tree.cleanup();
}

#[test]
fn parent_traversal_rejected() {
    let tree = TempTree::new("traversal");
    let roots = tree.roots();
    let sneaky = tree.root.join("..").join("outside").join("id_rsa");
    let err = resolve_within_roots(&sneaky.to_string_lossy(), &roots)
        .expect_err(".. 段应一律拒（与既有 save_file/copy_file 口径同族）");
    assert!(err.contains("非法段"), "拒因应点名非法段，实际: {err}");
    tree.cleanup();
}

#[test]
fn path_outside_roots_rejected() {
    let tree = TempTree::new("outside");
    let roots = tree.roots();
    let foreign = tree.outside.join("secret.bin");
    fs::write(&foreign, b"x").expect("写越界测试文件");
    let err = resolve_within_roots(&foreign.to_string_lossy(), &roots).expect_err("根外应拒");
    assert!(
        err.contains("超出应用允许目录"),
        "拒因应点名越界，实际: {err}"
    );
    tree.cleanup();
}

#[test]
fn system_directory_rejected() {
    // 系统目录（审计点名的靶子之一）：取本机 Windows 目录，不在任何白名单根内
    let Some(system_root) = std::env::var_os("SystemRoot").map(PathBuf::from) else {
        eprintln!("跳过：本机无 SystemRoot");
        return;
    };
    let target = system_root.join("win.ini");
    let tree = TempTree::new("system");
    let err =
        resolve_within_roots(&target.to_string_lossy(), &tree.roots()).expect_err("系统目录应拒");
    assert!(err.contains("超出应用允许目录"), "实际: {err}");
    tree.cleanup();
}

#[test]
fn other_volume_rejected() {
    // 审计点名的「其他盘」：找一个与白名单根不同卷、且真实存在的盘符
    let tree = TempTree::new("volume");
    let roots = tree.roots();
    let home_drive = dunce::canonicalize(&tree.root)
        .unwrap()
        .to_string_lossy()
        .into_owned()
        .chars()
        .next()
        .map(|c| c.to_ascii_uppercase())
        .unwrap_or('C');
    let mut probe: Option<PathBuf> = None;
    for letter in ['D', 'E', 'F', 'G', 'A', 'B', 'C'] {
        if letter == home_drive {
            continue;
        }
        let candidate_root = PathBuf::from(format!("{letter}:\\"));
        if dunce::canonicalize(&candidate_root).is_ok() {
            probe = Some(
                candidate_root
                    .join("Windows")
                    .join("System32")
                    .join("config")
                    .join("sam"),
            );
            break;
        }
    }
    let Some(target) = probe else {
        eprintln!("跳过：本机只有单一卷 {home_drive}:");
        tree.cleanup();
        return;
    };
    let err =
        resolve_within_roots(&target.to_string_lossy(), &roots).expect_err("其他盘的绝对路径应拒");
    assert!(err.contains("超出应用允许目录"), "实际: {err}");
    tree.cleanup();
}

#[test]
fn verbatim_device_prefix_rejected() {
    let tree = TempTree::new("verbatim");
    let roots = tree.roots();
    for raw in [
        "\\\\?\\C:\\Windows\\win.ini",
        "\\\\.\\PhysicalDrive0",
        "//?/C:/Windows/win.ini",
    ] {
        let err = resolve_within_roots(raw, &roots).expect_err("verbatim/device 前缀应拒");
        assert!(err.contains("非法前缀"), "{raw} → 实际: {err}");
    }
    tree.cleanup();
}

#[test]
fn unc_input_rejected_before_canonicalization() {
    for raw in [
        r"\\server.invalid\share\file",
        "//server.invalid/share/file",
        r"\/server.invalid/share/file",
        r"/\server.invalid/share/file",
        r"\\?\UNC\server.invalid\share\file",
        r"\\.\UNC\server.invalid\share\file",
    ] {
        assert_eq!(
            resolve_within_roots(raw, &[]),
            Err(ERR_VERBATIM.to_string()),
            "{raw}"
        );
    }
}

#[test]
fn relative_path_rejected() {
    // 相对路径会按壳进程 CWD（exe 安装目录）解析，属越界面，一律拒
    let tree = TempTree::new("relative");
    for raw in ["local.db", "..\\local.db", "sub\\dir\\x.png"] {
        let err = resolve_within_roots(raw, &tree.roots()).expect_err("相对路径应拒");
        assert!(
            err.contains("绝对路径") || err.contains("非法段"),
            "{raw} → 实际: {err}"
        );
    }
    tree.cleanup();
}

#[test]
fn nonexistent_leaf_under_root_resolves_for_write() {
    // 写新件场景：目标不存在，但祖先在根内 → 应放行并给出接回后的路径（备份/导出的常态）
    let tree = TempTree::new("write-new");
    let target = tree.root.join("orders").join("客户-约稿").join("copy.psd");
    let resolved =
        resolve_within_roots(&target.to_string_lossy(), &tree.roots()).expect("根内新建路径应放行");
    assert!(resolved.ends_with(target.strip_prefix(&tree.root).unwrap()));
    tree.cleanup();
}

#[test]
fn unresolvable_volume_rejected() {
    // 全祖先都规范化不了（盘符不存在）：按越界拒，不 panic
    let tree = TempTree::new("no-volume");
    let mut bogus: Option<String> = None;
    for letter in ['Y', 'Z', 'W', 'V'] {
        let candidate_root = PathBuf::from(format!("{letter}:\\"));
        if dunce::canonicalize(&candidate_root).is_err() {
            bogus = Some(format!("{letter}:\\拾绘导出\\backup.zip"));
            break;
        }
    }
    let Some(raw) = bogus else {
        eprintln!("跳过：本机无可试的不存在卷");
        tree.cleanup();
        return;
    };
    let err = resolve_within_roots(&raw, &tree.roots()).expect_err("不存在卷应拒");
    assert!(err.contains("超出应用允许目录"), "实际: {err}");
    tree.cleanup();
}

#[cfg(windows)]
#[test]
fn link_or_junction_escape_rejected() {
    // 链接绕过（审计点名的第三条路）：根内放一个指向根外的链接，链上的目标不该可达。
    // 两条手段依次试：① symlink（需开发者模式/管理员，普通会话常报 os error 1314）；
    // ② 目录 junction（mklink /J，普通用户可建，同样能骗过纯前缀比较）。
    // 两条都建不出来才跳过，并如实打印原因（不假绿）。
    // cfg(windows) 门控：std::os::windows 在非 Windows 上不存在，别给 #22-8 平台议题再添堵。
    let tree = TempTree::new("junction");
    let roots = tree.roots();
    let outside_key = tree.outside.join("id_ed25519");
    fs::write(&outside_key, b"key").expect("写链接目标");

    // ① 文件符号链接：root\link → outside\id_ed25519
    let symlink_path = tree.root.join("link");
    if std::os::windows::fs::symlink_file(&outside_key, &symlink_path).is_ok() {
        eprintln!("链路防线：本次走符号链接路径（本机有链接权限）");
        let err = resolve_within_roots(&symlink_path.to_string_lossy(), &roots)
            .expect_err("根内符号链接指向根外时应按真实落点拒");
        assert!(err.contains("超出应用允许目录"), "实际: {err}");
        let _ = fs::remove_file(&symlink_path);
        tree.cleanup();
        return;
    }

    // ② 目录 junction：root\linkj → outside\（前缀比较会以为它还在 root 里）
    let junction = tree.root.join("linkj");
    let junction_failure = match std::process::Command::new("cmd")
        .args([
            "/C",
            "mklink",
            "/J",
            &junction.to_string_lossy(),
            &tree.outside.to_string_lossy(),
        ])
        .output()
    {
        Ok(output) if output.status.success() => None,
        Ok(output) => Some(String::from_utf8_lossy(&output.stderr).into_owned()),
        Err(e) => Some(e.to_string()),
    };
    if let Some(reason) = junction_failure {
        eprintln!(
            "跳过：本机既建不出符号链接也建不出 junction（{reason}）；canonicalize 防线由其余用例覆盖"
        );
        tree.cleanup();
        return;
    }
    let escaped = junction.join("id_ed25519");
    eprintln!("链路防线：本次走 junction 路径（已在本机建出根外 junction 并验证被拒）");
    let err = resolve_within_roots(&escaped.to_string_lossy(), &roots)
        .expect_err("经根外 junction 逃逸的路径应按规范化落点拒");
    assert!(
        err.contains("超出应用允许目录"),
        "junction 逃逸应被拒，实际: {err}"
    );
    // junction 本体先删（remove_dir 只摘链接不递归目标），再清整棵临时树
    let _ = fs::remove_dir(&junction);
    tree.cleanup();
}

#[test]
fn cache_dir_scope_rule_still_narrows() {
    // desktop_delete_cache_file 的组件级前缀口径：img-cache 内放行，img-cache\..\local.db 之类拒
    let tree = TempTree::new("cache");
    let cache = tree.root.join("img-cache");
    fs::create_dir_all(&cache).expect("建缓存目录");
    let inside = cache.join("a.png");
    fs::write(&inside, b"a").expect("写缓存文件");
    assert!(resolve_within_dir(&inside.to_string_lossy(), &cache).is_ok());

    let escape = cache.join("..").join("local.db");
    let err = resolve_within_dir(&escape.to_string_lossy(), &cache).expect_err(".. 段应拒");
    assert!(err.contains("非法段"), "实际: {err}");

    let foreign = tree.outside.join("local.db");
    fs::write(&foreign, b"x").expect("写越界文件");
    let err = resolve_within_dir(&foreign.to_string_lossy(), &cache).expect_err("缓存目录外应拒");
    assert!(err.contains("超出应用允许目录"), "实际: {err}");
    tree.cleanup();
}

#[cfg(windows)]
#[test]
fn verbatim_root_prefix_still_matches_plain_path() {
    // 根带 \\?\ verbatim 前缀（超长路径场景）而目标是普通形态时，不该把合法路径误判成越界
    let tree = TempTree::new("prefix");
    let file = tree.root.join("backup.zip");
    fs::write(&file, b"pk").expect("写测试文件");
    let verbatim_root =
        std::fs::canonicalize(&tree.root).expect("std canonicalize 给 verbatim 形态");
    assert!(
        verbatim_root.to_string_lossy().starts_with("\\\\?\\"),
        "本用例前提：std canonicalize 应给 `\\\\?\\` 形态，实际 {}",
        verbatim_root.display()
    );
    let resolved = resolve_within_roots(&file.to_string_lossy(), &[verbatim_root])
        .expect("前缀形态不一致不该造成假越界");
    assert!(resolved.exists());
    tree.cleanup();
}

#[test]
fn empty_path_rejected() {
    let tree = TempTree::new("empty");
    for raw in ["", "   "] {
        let err = resolve_within_roots(raw, &tree.roots()).expect_err("空路径应拒");
        assert!(err.contains("绝对路径"), "实际: {err}");
    }
    tree.cleanup();
}

// ─── S5B：dialog 命令的纯函数防线（对话框本体不可 headless 自动化，见交回台账）───

#[test]
fn suggested_name_keeps_leaf_and_cjk() {
    assert_eq!(
        sanitize_suggested_name("拾绘备份-20261024.zip"),
        "拾绘备份-20261024.zip"
    );
    // 只取末段：渲染层塞路径分隔符也带不出目录
    assert_eq!(sanitize_suggested_name("a/b/拾绘.png"), "拾绘.png");
    assert_eq!(sanitize_suggested_name(r"C:\x\y\..\z.csv"), "z.csv");
}

#[test]
fn suggested_name_strips_illegal_chars() {
    // 分隔符先切末段（a<b>:" 落在段外随切段丢弃），再剥段内非法字符
    assert_eq!(sanitize_suggested_name("a<b>:\"/\\|?*c.txt"), "c.txt");
    assert_eq!(sanitize_suggested_name("a<b>c.txt"), "abc.txt");
    // 控制符（含 NUL 截断把戏）全剥
    assert_eq!(sanitize_suggested_name("x\0y\u{7}.zip"), "xy.zip");
}

#[test]
fn suggested_name_falls_back_on_empty_or_traversal() {
    for raw in [
        "", "  ", "..", ".", "\\", "///", "...", "..\\..", "???", /* 全非法字符→空 */
    ] {
        assert_eq!(sanitize_suggested_name(raw), "拾绘导出", "入参 {raw:?}");
    }
}

#[test]
fn suggested_name_capped_in_length() {
    let long = "名".repeat(300);
    let capped = sanitize_suggested_name(&long);
    assert_eq!(capped.chars().count(), 100);
}

#[test]
fn export_payload_valid_b64_and_bounded() {
    let ok = decode_export_payload(&STANDARD.encode(b"zip-bytes")).expect("合法编码应通过");
    assert_eq!(ok, b"zip-bytes");
    assert!(decode_export_payload("!!!not-base64!!!").is_err());
    // 空数据合法（0 字节文件也存在）
    assert!(decode_export_payload("").unwrap().is_empty());
}

#[test]
fn export_payload_rejects_over_limit() {
    // 100MB+1 的字节对应约 133MB 的 base64；构造略超阈值的最小输入：直接用极限换算注释口径，
    // 真分配 100MB 太慢——改为验证「阈值判定按解码后字节数」这条口径：取 limit+1 字节的编码。
    let limit = BACKUP_READ_LIMIT as usize;
    let bytes = vec![b'x'; limit + 1];
    let encoded = STANDARD.encode(&bytes);
    let err = decode_export_payload(&encoded).expect_err("超过 100MB 应拒");
    assert!(err.contains("100MB"), "实际: {err}");
    let tree = TempTree::new("save-limit");
    let target = tree.root.join("image.png");
    let err =
        save_file_within_roots(&target.to_string_lossy(), &encoded, &tree.roots()).unwrap_err();
    assert!(err.contains("100MB"), "实际: {err}");
    assert!(!target.exists());
}

// ─── #22-2：原子落盘（临时文件 + fsync + rename）──────────────────────────

#[test]
fn atomic_write_replaces_existing_file_without_temp_residue() {
    let tree = TempTree::new("atomic-replace");
    let target = tree.root.join("local.db");
    fs::write(&target, b"old-library").expect("写旧内容");
    write_atomic(&target, b"new-library-bytes").expect("原子替换应成功");
    assert_eq!(fs::read(&target).unwrap(), b"new-library-bytes");
    let leftovers: Vec<String> = fs::read_dir(&tree.root)
        .expect("读临时根")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".tmp"))
        .collect();
    assert!(
        leftovers.is_empty(),
        "临时件应清理干净，实际残留: {leftovers:?}"
    );
    tree.cleanup();
}

#[test]
fn atomic_write_creates_missing_file() {
    let tree = TempTree::new("atomic-create");
    let target = tree.root.join("backup").join("x.zip");
    fs::create_dir_all(target.parent().unwrap()).expect("建父目录");
    write_atomic(&target, b"pk").expect("新建写入应成功");
    assert_eq!(fs::read(&target).unwrap(), b"pk");
    tree.cleanup();
}

#[cfg(windows)]
#[test]
fn atomic_write_keeps_original_when_target_is_busy() {
    // 目标被别的连接占住时 rename 必须失败——这正是导入覆写遇到「悬浮窗还没关连接」
    // 时该有的行为：拒写、原文件不动。注意 std 的 File::open 默认带 FILE_SHARE_DELETE，
    // 挡不住 rename；这里用和 SQLite os_win.c 同款 share 模式（读+写，不含 DELETE）。
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 0x0000_0001;
    const FILE_SHARE_WRITE: u32 = 0x0000_0002;

    let tree = TempTree::new("atomic-busy");
    let target = tree.root.join("local.db");
    fs::write(&target, b"old-library").expect("写旧内容");
    let hold = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(&target)
        .expect("按 SQLite share 模式打开占位句柄");
    let err = write_atomic(&target, b"new-library").expect_err("目标被占用时不应成功");
    assert!(
        err.contains("原文件未改动"),
        "拒因应说明原文件未改动，实际: {err}"
    );
    drop(hold);
    assert_eq!(fs::read(&target).unwrap(), b"old-library");
    let leftovers: Vec<String> = fs::read_dir(&tree.root)
        .expect("读临时根")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".tmp"))
        .collect();
    assert!(
        leftovers.is_empty(),
        "失败路径也应清理临时件，实际: {leftovers:?}"
    );
    tree.cleanup();
}

#[test]
fn background_backup_roundtrip_and_limit() {
    let tree = TempTree::new("backup");
    let roots = tree.roots();
    let path = tree
        .root
        .join("nested/backup.bin")
        .to_string_lossy()
        .into_owned();
    let caller = std::thread::current().id();
    let encoded = STANDARD.encode(b"backup");
    let result = tauri::async_runtime::block_on(file_task(move || {
        assert_ne!(std::thread::current().id(), caller);
        save_file_within_roots(&path, &encoded, &roots)?;
        assert!(read_file_b64_within_roots(&path, &roots, 5, "too large").is_err());
        read_file_b64_within_roots(&path, &roots, BACKUP_READ_LIMIT, "too large")
    }));
    assert_eq!(result.unwrap(), STANDARD.encode(b"backup"));
    tree.cleanup();
}

#[test]
fn store_template_master_avoids_overwriting_different_content_with_same_filename() {
    let tree = TempTree::new("template-collision");
    let dir_a = tree.outside.join("tier-a");
    let dir_b = tree.outside.join("tier-b");
    fs::create_dir_all(&dir_a).unwrap();
    fs::create_dir_all(&dir_b).unwrap();

    let src_a = dir_a.join("canvas.clip");
    let src_b = dir_b.join("canvas.clip");
    fs::write(&src_a, b"tier-a-template").unwrap();
    fs::write(&src_b, b"tier-b-different-template").unwrap();

    let master_a = store_template_master(&src_a, &tree.root).unwrap();
    let master_b = store_template_master(&src_b, &tree.root).unwrap();

    assert_ne!(master_a, master_b, "不同内容的同名模板不得互相覆盖");
    assert_eq!(fs::read(&master_a).unwrap(), b"tier-a-template");
    assert_eq!(fs::read(&master_b).unwrap(), b"tier-b-different-template");
    assert!(master_b
        .file_name()
        .unwrap()
        .to_string_lossy()
        .contains("canvas-2.clip"));
    tree.cleanup();
}

#[test]
fn decode_bounded_b64_rejects_oversized_input_before_decoding() {
    let err = decode_bounded_b64("AAAAAAAAAAAA", 4, Some("bad"), "limit hit").unwrap_err();
    assert_eq!(err, "limit hit");
}

#[test]
fn store_template_master_reuses_same_file_and_identical_content_without_rewriting() {
    let tree = TempTree::new("template-reuse-readonly");
    let src = tree.outside.join("canvas.clip");
    fs::write(&src, b"shared-template-bytes").unwrap();

    let master = store_template_master(&src, &tree.root).unwrap();
    // 设为只读：若再次选择同一母版或同内容源文件仍尝试 copy_atomic 覆写，Windows/严格权限下会失败
    let mut perms = fs::metadata(&master).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&master, perms).unwrap();

    let same_path_again = store_template_master(&master, &tree.root).unwrap();
    assert_eq!(same_path_again, master);
    assert!(fs::metadata(&master).unwrap().permissions().readonly());

    let dup_src = tree.outside.join("dup").join("canvas.clip");
    fs::create_dir_all(dup_src.parent().unwrap()).unwrap();
    fs::write(&dup_src, b"shared-template-bytes").unwrap();
    let identical_again = store_template_master(&dup_src, &tree.root).unwrap();
    assert_eq!(identical_again, master);
    assert!(fs::metadata(&master).unwrap().permissions().readonly());

    // 清理前还原写权限，避免删除临时目录失败
    let mut rw = fs::metadata(&master).unwrap().permissions();
    rw.set_readonly(false);
    fs::set_permissions(&master, rw).unwrap();
    tree.cleanup();
}

#[test]
fn reject_windows_aliases_and_streams_in_any_component() {
    let tree = TempTree::new("path-components");
    for name in [
        "canvas.png:copy",
        "aux.png",
        "CON .psd",
        "LpT1.txt",
        "COM²",
        "NUL",
        "PRN",
        "example.",
        "example ",
        "parent:other/image.png",
        "conin$/sample.clip",
    ] {
        let path = tree.root.join(name);
        assert_eq!(
            resolve_within_roots(&path.to_string_lossy(), &tree.roots()),
            Err(ERR_TRAVERSAL.to_owned()),
            "{name}"
        );
    }
    for name in ["concert.png", "LPT10.psd", "约稿.png"] {
        let path = tree.root.join(name);
        assert!(resolve_within_roots(&path.to_string_lossy(), &tree.roots()).is_ok());
    }
}

mod scope_tests;
