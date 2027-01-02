use std::{fs, path::{Path, PathBuf}};
use serde::Deserialize;
use tauri::{Runtime, Window};

#[path = "reference_directory.rs"]
pub(crate) mod directory;

fn local_path(value: &str) -> Result<&Path, &'static str> {
    let path = Path::new(value);
    if !path.is_absolute() || value.chars().any(char::is_control) {
        return Err("unsupported");
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        if !matches!(path.components().next(),
            Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
            || value.get(2..).is_some_and(|tail| tail.contains(':')) {
            return Err("unsupported");
        }
    }
    Ok(path)
}

pub fn preview(path: &str) -> Result<(), &'static str> {
    file_metadata(path).map(drop)
}

pub(crate) fn file_metadata(path: &str) -> Result<fs::Metadata, &'static str> {
    let metadata = fs::metadata(local_path(path)?).map_err(|_| "unreadable")?;
    if metadata.is_dir() { return Err("directory"); }
    if !metadata.is_file() { return Err("unsupported"); }
    Ok(metadata)
}

#[tauri::command]
pub(crate) async fn agent_reference_image<R: Runtime>(window: Window<R>, path: String, known_revision: Option<String>,
    origin: Option<directory::Directory>)
    -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        directory::verify(origin.as_ref())?;
        crate::local_preview::agent_image::read(&path, known_revision.as_deref())
    })
        .await.map_err(|error| error.to_string())?
        .map(tauri::ipc::Response::new).map_err(str::to_owned)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Target {
    Local { target: String },
    Web { target: String },
}

#[tauri::command]
pub(crate) async fn agent_reference_open<R: Runtime>(window: Window<R>, reference: Target,
    origin: Option<directory::Directory>) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    tauri::async_runtime::spawn_blocking(move || match reference {
        Target::Local { target } => {
            directory::verify(origin.as_ref())?;
            open_local(&target)
        }
        Target::Web { target } => {
            let url = tauri::Url::parse(&target).map_err(|_| "unsupported")?;
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
                return Err("unsupported".into());
            }
            open_associated(url.as_str().as_ref())
        }
    }).await.map_err(|error| error.to_string())?
}

pub(crate) fn open_file(value: &str) -> Result<(), String> {
    open_local_target(value, false)
}

fn open_local(value: &str) -> Result<(), String> {
    open_local_target(value, true)
}

fn open_local_target(value: &str, allow_directory: bool) -> Result<(), String> {
    let path = local_path(value)?;
    let resolved = fs::canonicalize(path).map_err(|_| "unreadable")?;
    let metadata = fs::metadata(&resolved).map_err(|_| "unreadable")?;
    let resolved = shell_path(resolved)?;
    if allow_directory && metadata.is_dir() { return crate::desktop_folder::open(&resolved); }
    if !metadata.is_file() || !shell_document(path) || !shell_document(&resolved) {
        return Err("unsupported".into());
    }
    open_associated(resolved.as_os_str())
}

fn shell_path(path: PathBuf) -> Result<PathBuf, &'static str> {
    // The associated application expects a DOS path instead of the
    // verbatim drive prefix returned by Windows canonicalization.
    let value = path.to_str().ok_or("unsupported")?;
    Ok(local_path(value.strip_prefix(r"\\?\").unwrap_or(value))?.into())
}

pub(crate) fn shell_document(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else { return false; };
    matches!(extension.to_ascii_lowercase().as_str(),
        "txt" | "md" | "pdf" | "rtf" | "doc" | "docx" | "odt" | "xls" | "xlsx" | "ods" | "csv" | "tsv"
        | "ppt" | "pptx" | "odp" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tif" | "tiff"
        | "ico" | "heic" | "avif" | "mp3" | "wav" | "flac" | "ogg" | "mp4" | "mov" | "mkv" | "webm"
        | "zip" | "7z" | "rar")
}

#[cfg(windows)]
fn open_associated(value: &std::ffi::OsStr) -> Result<(), String> {
    use std::{os::windows::ffi::OsStrExt, ptr::null};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let value: Vec<u16> = value.encode_wide().chain([0]).collect();
    let verb = [111, 112, 101, 110, 0]; // open
    let result = unsafe {
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), value.as_ptr(), null(), null(), SW_SHOWNORMAL)
    } as isize;
    if result > 32 { Ok(()) } else { Err(format!("Shell open failed ({result})")) }
}

#[cfg(target_os = "macos")]
fn open_associated(value: &std::ffi::OsStr) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open").arg(value).status()
        .map_err(|error| error.to_string())?;
    if status.success() { Ok(()) } else { Err(status.to_string()) }
}
