use super::external_work::ExternalWorkManager;
use serde::Deserialize;
use serde_json::value::RawValue;
use std::{
    ffi::OsString,
    fs,
    io::{self, Write},
    os::windows::{ffi::{OsStrExt, OsStringExt}, fs::MetadataExt},
    path::{Path, PathBuf},
    ptr::null_mut,
    sync::Arc,
};
use tauri::{Manager, Runtime, Window};
use windows_sys::Win32::{
    Storage::FileSystem::{ReplaceFileW, FILE_ATTRIBUTE_REPARSE_POINT},
    UI::Shell::{SHGetFolderPathW, CSIDL_COMMON_APPDATA},
};

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Failure {
    Permission,
    Storage,
    Invalid,
    Legacy,
    Input,
    Unconfirmed,
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::PermissionDenied => Self::Permission,
            _ => Self::Storage,
        }
    }
}

fn program_data() -> Result<PathBuf, Failure> {
    let mut buffer = [0; 260];
    let status = unsafe {
        SHGetFolderPathW(null_mut(), CSIDL_COMMON_APPDATA as i32, null_mut(), 0, buffer.as_mut_ptr())
    };
    if status != 0 {
        return Err(if status == 0x80070005u32 as i32 { Failure::Permission } else { Failure::Storage });
    }
    let len = buffer.iter().position(|&c| c == 0).ok_or(Failure::Storage)?;
    let root = PathBuf::from(OsString::from_wide(&buffer[..len]));
    if !root.is_absolute() { return Err(Failure::Storage); }
    Ok(root)
}

fn metadata(path: &Path) -> Result<Option<fs::Metadata>, Failure> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 => Err(Failure::Storage),
        Ok(meta) => Ok(Some(meta)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn directory(root: &Path, create: bool) -> Result<PathBuf, Failure> {
    if !metadata(root)?.is_some_and(|m| m.is_dir()) { return Err(Failure::Storage); }
    let mut path = root.to_owned();
    for part in ["UnityTestPerformance", "local"] {
        path.push(part);
        if create {
            match fs::create_dir(&path) {
                Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e.into()),
                _ => {}
            }
        }
        if metadata(&path)?.is_some_and(|m| !m.is_dir()) { return Err(Failure::Storage); }
    }
    if metadata(&path.join("profiles.json"))?.is_some() { return Err(Failure::Legacy); }
    Ok(path)
}

// Preserve decimal digits across the WebView and Runner's Python JSON decoder.
fn valid(count: &str) -> bool {
    !count.is_empty() && count.len() <= 4300 && !count.starts_with('0')
        && count.bytes().all(|c| c.is_ascii_digit())
}

fn read(root: &Path) -> Result<Option<String>, Failure> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Pool<'a> {
        #[serde(borrow)]
        sandbox_count: &'a RawValue,
    }

    let path = directory(root, false)?.join("pool.json");
    let Some(meta) = metadata(&path)? else { return Ok(None) };
    if !meta.is_file() { return Err(Failure::Storage); }
    let bytes = fs::read(path)?;
    // Serde also accepts a positional array for a struct. Runner requires an object.
    if bytes.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return Err(Failure::Invalid);
    }
    let config: Pool = serde_json::from_slice(&bytes).map_err(|_| Failure::Invalid)?;
    let count = config.sandbox_count.get();
    if !valid(count) { return Err(Failure::Invalid); }
    Ok(Some(count.to_owned()))
}

fn effective(root: &Path) -> Result<String, Failure> {
    Ok(read(root)?.unwrap_or_else(|| "1".into()))
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

fn save(root: &Path, count: &str) -> Result<String, Failure> {
    if !valid(count) { return Err(Failure::Input); }
    let existing = read(root)?;
    let dir = directory(root, true)?;
    let path = dir.join("pool.json");
    let mut staging = tempfile::NamedTempFile::new_in(dir)?;
    writeln!(staging, "{{\"sandbox_count\":{count}}}")?;
    staging.as_file().sync_all()?;
    let staged = staging.into_temp_path();
    if read(root)? != existing { return Err(Failure::Unconfirmed); }
    if existing.is_some() {
        // Retain the destination's access control when replacing an existing configuration.
        let replaced = unsafe {
            ReplaceFileW(wide(&path).as_ptr(), wide(&staged).as_ptr(), std::ptr::null(),
                         0, null_mut(), null_mut())
        };
        if replaced == 0 { return Err(io::Error::last_os_error().into()); }
    } else {
        staged.persist_noclobber(path).map_err(|e| e.error)?;
    }
    match read(root)? {
        Some(saved) if saved == count => Ok(saved),
        _ => Err(Failure::Unconfirmed),
    }
}

fn authorize<R: Runtime>(window: &Window<R>) -> Result<(), Failure> {
    if window.label() != "main" || !window.state::<Arc<ExternalWorkManager>>().has_verified_installation() {
        return Err(Failure::Permission);
    }
    Ok(())
}

#[tauri::command]
pub(super) async fn unity_sandbox_count<R: Runtime>(window: Window<R>) -> Result<String, Failure> {
    authorize(&window)?;
    tauri::async_runtime::spawn_blocking(|| effective(&program_data()?))
        .await.map_err(|_| Failure::Storage)?
}

#[tauri::command]
pub(super) async fn save_unity_sandbox_count<R: Runtime>(
    window: Window<R>, count: String,
) -> Result<String, Failure> {
    authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || save(&program_data()?, &count))
        .await.map_err(|_| Failure::Unconfirmed)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn common_data_and_disposable_pool() {
        assert!(program_data().unwrap().is_dir());
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let path = root.join("UnityTestPerformance/local/pool.json");
        assert_eq!(effective(root).unwrap(), "1");
        assert!(!path.exists());
        assert_eq!(save(root, "2").unwrap(), "2");
        let restart = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "desktop_terminal::unity_pool::tests::read_after_restart", "--ignored"])
            .current_dir(root)
            .output().unwrap();
        assert!(restart.status.success());
        assert!(String::from_utf8_lossy(&restart.stdout).contains("1 passed"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"sandbox_count\":2}\n");
        fs::write(&path, r#"{"sandbox_count": 9}"#).unwrap();
        assert_eq!(effective(root).unwrap(), "9");
        let limit = "9".repeat(4300);
        assert_eq!(save(root, &limit).unwrap(), limit);
        assert_eq!(save(root, &format!("{limit}0")), Err(Failure::Input));
        let large = "9007199254740993";
        assert_eq!(save(root, large).unwrap(), large);
        assert_eq!(effective(root).unwrap(), large);
        for input in ["0", "-1", "1.2", "1e2", "", "true", "1,2"] {
            assert_eq!(save(root, input), Err(Failure::Input));
            assert_eq!(effective(root).unwrap(), large);
        }
    }

    #[test]
    #[ignore = "Launched by common_data_and_disposable_pool in its isolated directory"]
    fn read_after_restart() {
        assert_eq!(effective(&std::env::current_dir().unwrap()).unwrap(), "2");
    }

    #[test]
    fn rejects_incompatible_files_and_unavailable_storage() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let dir = directory(root, true).unwrap();
        let path = dir.join("pool.json");
        for content in [r#"{"sandbox_count":0}"#, r#"{"sandbox_count":1.0}"#,
            r#"{"sandbox_count":true}"#, r#"{"sandbox_count":"2"}"#, "{}", "{", "[2]",
            r#"{"sandbox_count":2,"sandbox_count":3}"#, r#"{"sandbox_count":2,"other":3}"#] {
            fs::write(&path, content).unwrap();
            assert_eq!(effective(root), Err(Failure::Invalid));
            assert_eq!(save(root, "3"), Err(Failure::Invalid));
            assert_eq!(fs::read_to_string(&path).unwrap(), content);
        }
        fs::write(dir.join("profiles.json"), "{}").unwrap();
        assert_eq!(effective(root), Err(Failure::Legacy));
        assert_eq!(effective(&path), Err(Failure::Storage));
        assert_eq!(effective(&root.join("offline")), Err(Failure::Storage));
    }

    #[test]
    fn locked_destination_preserves_previous_value() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        save(root, "2").unwrap();
        let dir = directory(root, false).unwrap();
        let reader = fs::OpenOptions::new().read(true).share_mode(1).open(dir.join("pool.json")).unwrap();
        assert!(save(root, "3").is_err());
        drop(reader);
        assert_eq!(effective(root).unwrap(), "2");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

        // A reader that permits replacement keeps its complete old document.
        let reader = fs::File::open(dir.join("pool.json")).unwrap();
        assert_eq!(save(root, "3").unwrap(), "3");
        assert_eq!(io::read_to_string(reader).unwrap(), "{\"sandbox_count\":2}\n");
        assert_eq!(effective(root).unwrap(), "3");
    }
}
