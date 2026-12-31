// 凭证保险箱（825 波0 地基批）：REQ-014 安全口径一——登录凭证强制存 Windows 系统保险箱，不存明文文件。
// 实现走 DPAPI（CryptProtectData/CryptUnprotectData）：密文与当前 Windows 用户绑定，
// 同机同用户可解、换账户/拷硬盘不可解（边界诚实备注：同账户实时木马仍可偷，口径书已录）。
// 密文落 app_data_dir/secrets/<key>.bin；key 白名单校验防路径穿越。
// 保险箱的读、写、删除仅授主窗。命令体同时检查原生调用窗口和键名白名单。
use tauri::{Manager, WebviewWindow};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN,
    CRYPT_INTEGER_BLOB as DATA_BLOB,
};

/// 主窗口 label（与 capabilities/default.json 的 windows 项、bridge/window.rs MAIN_WINDOW 同源）
const MAIN_WINDOW: &str = "main";

/// 应用自有凭证键（事实源＝desktop/src/stores/auth.ts 的 KEY_TOKEN / KEY_ARTIST / KEY_DEVICE）
const KEY_SESSION_TOKEN: &str = "session-token";
const KEY_SESSION_ARTIST: &str = "session-artist";
const KEY_DEVICE_UUID: &str = "device-uuid";

const VAULT_KEYS: &[&str] = &[KEY_SESSION_TOKEN, KEY_SESSION_ARTIST, KEY_DEVICE_UUID];

fn secrets_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("secrets");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// key 白名单：仅字母数字与 -_，长度 1~64，防路径穿越与怪文件名
fn check_key(key: &str) -> Result<(), String> {
    let ok = !key.is_empty()
        && key.len() <= 64
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(())
    } else {
        Err("非法的凭证键名".into())
    }
}

fn check_vault_access(window_label: &str, key: &str) -> Result<(), String> {
    if window_label != MAIN_WINDOW {
        return Err("仅主窗可访问凭证".into());
    }
    check_key(key)?;
    if VAULT_KEYS.contains(&key) {
        Ok(())
    } else {
        Err("凭证键名不在白名单".into())
    }
}

fn blob_size(len: usize) -> Result<u32, String> {
    u32::try_from(len).map_err(|_| "凭证数据过长".to_string())
}

// 用易失写入避免释放前的清零被优化掉。
fn wipe(bytes: &mut [u8]) {
    for byte in bytes {
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
    std::sync::atomic::compiler_fence(std::sync::atomic::Ordering::SeqCst);
}

struct Plaintext(Vec<u8>);

impl Drop for Plaintext {
    fn drop(&mut self) {
        wipe(&mut self.0);
    }
}

/// 接管成功调用返回的系统缓冲区，空结果不构造空指针切片。
///
/// # Safety
/// 仅传入系统刚分配的输出，调用后不再使用原缓冲区。
unsafe fn take_output(blob: DATA_BLOB) -> Result<Vec<u8>, String> {
    if blob.pbData.is_null() {
        return if blob.cbData == 0 {
            Ok(Vec::new())
        } else {
            Err("系统返回的数据不完整".to_string())
        };
    }
    let output = unsafe { std::slice::from_raw_parts_mut(blob.pbData, blob.cbData as usize) };
    let bytes = output.to_vec();
    wipe(output);
    let _ = unsafe { LocalFree(HLOCAL(blob.pbData.cast())) };
    Ok(bytes)
}

fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let in_blob = DATA_BLOB {
            cbData: blob_size(data.len())?,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut out_blob = DATA_BLOB::default();
        CryptProtectData(
            &in_blob,
            PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("加密失败: {e}"))?;
        take_output(out_blob)
    }
}

fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let in_blob = DATA_BLOB {
            cbData: blob_size(data.len())?,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut out_blob = DATA_BLOB::default();
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("解密失败: {e}"))?;
        take_output(out_blob)
    }
}

/// 加密存入保险箱（覆盖同 key 旧值）
#[tauri::command]
pub fn secure_save(
    app: tauri::AppHandle,
    window: WebviewWindow,
    key: String,
    value: String,
) -> Result<(), String> {
    let plaintext = Plaintext(value.into_bytes());
    check_vault_access(window.label(), &key)?;
    let path = secrets_dir(&app)?.join(format!("{key}.bin"));
    let encrypted = dpapi_protect(&plaintext.0)?;
    drop(plaintext);
    if encrypted.is_empty() {
        return Err("加密结果为空，已保留原文件".to_string());
    }
    super::files::write_atomic(&path, &encrypted)
}

/// 读取并解密；不存在返回 None，密文损坏视为无值（重新登录即可）
#[tauri::command]
pub fn secure_load(
    app: tauri::AppHandle,
    window: WebviewWindow,
    key: String,
) -> Result<Option<String>, String> {
    check_vault_access(window.label(), &key)?;
    let path = secrets_dir(&app)?.join(format!("{key}.bin"));
    let encrypted = match std::fs::read(&path) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let Ok(plaintext) = dpapi_unprotect(&encrypted) else {
        return Ok(None);
    };
    match String::from_utf8(plaintext) {
        Ok(value) => Ok(Some(value)),
        Err(error) => {
            wipe(&mut error.into_bytes());
            Ok(None)
        }
    }
}

/// 删除（登出/换号用）；不存在视为成功
#[tauri::command]
pub fn secure_delete(
    app: tauri::AppHandle,
    window: WebviewWindow,
    key: String,
) -> Result<(), String> {
    check_vault_access(window.label(), &key)?;
    let path = secrets_dir(&app)?.join(format!("{key}.bin"));
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_output_and_synthetic_data_round_trip() {
        assert_eq!(unsafe { take_output(DATA_BLOB::default()) }.unwrap(), b"");
        for sample in [b"".as_slice(), b"sample"] {
            let protected = dpapi_protect(sample).unwrap();
            assert!(!protected.is_empty());
            assert_eq!(dpapi_unprotect(&protected).unwrap(), sample);
        }
    }

    /// 非白名单 key 一律拒（旧口径只查字符集，等于允许拿任意 key 去试解 secrets/ 下的文件）
    #[test]
    fn load_rejects_keys_outside_whitelist() {
        let err = check_vault_access(MAIN_WINDOW, "session-other")
            .expect_err("白名单外键名应拒（主窗也一样）");
        assert!(err.contains("白名单"), "实际: {err}");
        // 攻击性构造：字符集合法但语义是「别的落点」
        assert!(check_vault_access(MAIN_WINDOW, "local-db").is_err());
        assert!(check_vault_access(MAIN_WINDOW, "").is_err());
        assert!(check_vault_access(MAIN_WINDOW, "startup-payload").is_err());
    }

    /// 主窗可读自家三把键
    #[test]
    fn main_window_reads_all_three_keys() {
        for key in VAULT_KEYS {
            check_vault_access(MAIN_WINDOW, key)
                .unwrap_or_else(|e| panic!("主窗应能读 {key}：{e}"));
        }
    }

    #[test]
    fn only_main_can_access_credentials() {
        for label in [
            "floating-timer",
            "floating-today-todo",
            "floating-deadline",
            "other",
        ] {
            for key in VAULT_KEYS {
                assert!(check_vault_access(label, key).is_err());
            }
        }
        assert!(check_vault_access(MAIN_WINDOW, "../local").is_err());
    }

    #[test]
    fn blob_size_never_truncates() {
        assert_eq!(blob_size(u32::MAX as usize).unwrap(), u32::MAX);
        #[cfg(target_pointer_width = "64")]
        assert!(blob_size(u32::MAX as usize + 1).is_err());
    }

    #[test]
    fn wipe_clears_all_bytes() {
        let mut sample = [1, 2, 3, 4];
        wipe(&mut sample);
        assert_eq!(sample, [0; 4]);
        wipe(&mut []);
    }

    /// 双轨一致性（同款「DDL 双轨」思路）：白名单必须与前端 auth store 的键名同源。
    /// 前端新增第 4 把键而本文件没跟上时，本用例标红——否则线上表现是「登录后重开认不出来」。
    #[test]
    fn whitelist_matches_frontend_auth_store_keys() {
        let auth_ts = include_str!("../../../src/stores/auth.ts");
        let mut found = 0usize;
        for line in auth_ts.lines() {
            let line = line.trim();
            let Some(rest) = line.strip_prefix("const KEY_") else {
                continue;
            };
            // 取 `const KEY_XXX = 'yyy'` 等号后单引号里的字面量
            let Some((_, after_eq)) = rest.split_once('=') else {
                continue;
            };
            let literal = after_eq.trim().trim_start_matches(':').trim();
            let Some(body) = literal
                .strip_prefix('\'')
                .and_then(|s| s.split('\'').next())
            else {
                continue;
            };
            found += 1;
            assert!(
                VAULT_KEYS.contains(&body),
                "前端 auth.ts 出现白名单外凭证键 {body}：要么并入 VAULT_KEYS，要么别走保险箱"
            );
        }
        assert_eq!(
            found, 3,
            "auth.ts 的 KEY_* 常量应为 3 把（token/artist/device），实取 {found}"
        );
    }
}
