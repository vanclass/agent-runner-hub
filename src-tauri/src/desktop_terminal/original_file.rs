//! Original-file actions are separate from decoded image and selection output.
use crate::local_reference;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{self, Read, Write}, path::{Path, PathBuf}};
use tauri::{Runtime, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Action { Inspect, Open, Reveal, Copy, Save }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Source {
    path: String,
    byte_length: Option<u64>,
    digest: Option<String>,
    revision: Option<String>,
    #[cfg(windows)]
    generated: Option<super::control::generated_images::Original>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Details { byte_length: u64, can_open: bool, can_copy: bool }

#[tauri::command]
pub(super) async fn original_file<R: Runtime>(window: WebviewWindow<R>, source: Source, action: Action,
    origin: Option<local_reference::directory::Directory>)
    -> Result<Option<Details>, String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        local_reference::directory::verify(origin.as_ref())?;
        let path = Path::new(&source.path);
        let metadata = local_reference::file_metadata(&source.path)?;
        if source.byte_length.is_some_and(|size| size != metadata.len()) { return Err("changed".into()); }
        if action == Action::Inspect {
            return Ok(Some(Details {
                byte_length: metadata.len(), can_open: local_reference::shell_document(path), can_copy: cfg!(windows),
            }));
        }
        let destination = if action == Action::Save {
            let name = path.file_name().and_then(|name| name.to_str()).ok_or("unsupported")?;
            let choice = window.dialog().file().set_parent(&window).set_file_name(name).blocking_save_file();
            let Some(choice) = choice else { return Ok(None); };
            local_reference::directory::verify(origin.as_ref())?;
            Some(choice.into_path().map_err(|e| e.to_string())?)
        } else { None };
        #[cfg(windows)]
        let digest = if let Some(original) = source.generated {
            use tauri::Manager;
            let sessions = window.state::<std::sync::Arc<super::Sessions>>();
            let session = sessions.owned(&original.id, window.label()).map_err(|_| "unavailable")?;
            Some(session.confirm_original(original, &source.path)?.sha256)
        } else { source.digest };
        #[cfg(not(windows))]
        let digest = source.digest;
        perform(&source.path, source.byte_length, digest.as_deref(), source.revision.as_deref(), action, destination)?;
        Ok(None)
    }).await.map_err(|e| e.to_string())?
}

fn perform(value: &str, size: Option<u64>, digest: Option<&str>, revision: Option<&str>, action: Action, destination: Option<PathBuf>)
    -> Result<(), String> {
    let path = Path::new(value);
    let mut file = fs::File::open(path).map_err(|_| "unreadable")?;
    let metadata = file.metadata().map_err(|_| "unreadable")?;
    if !metadata.is_file() || size.is_some_and(|n| n != metadata.len()) { return Err("changed".into()); }
    if let Some(expected) = revision {
        if crate::local_preview::agent_image::revision(&file, &metadata).map(|v| format!("{v:x}")).as_deref() != Some(expected) {
            return Err("changed".into());
        }
    }
    if action == Action::Save { return save(&mut file, path, destination.as_deref(), metadata.len(), digest); }
    if let Some(expected) = digest {
        let mut hash = Sha256::new();
        io::copy(&mut file, &mut hash).map_err(|_| "unreadable")?;
        if format!("{:x}", hash.finalize()) != expected { return Err("changed".into()); }
    }
    match action {
        Action::Open => local_reference::open_file(value),
        Action::Reveal => reveal(path),
        Action::Copy => copy_file(value),
        Action::Save | Action::Inspect => unreachable!(),
    }
}

fn save(file: &mut fs::File, source: &Path, destination: Option<&Path>, size: u64, digest: Option<&str>) -> Result<(), String> {
    let Some(target) = destination else { return Ok(()); };
    if source == target || fs::canonicalize(target).is_ok_and(|p| fs::canonicalize(source).is_ok_and(|s| s == p)) {
        return Err("original".into());
    }
    let mut staged = tempfile::NamedTempFile::new_in(target.parent().ok_or("destination")?)
        .map_err(|_| "destination")?;
    let written = if let Some(expected) = digest {
        let mut hash = Sha256::new();
        let mut buffer = [0; 64 * 1024];
        let mut total = 0;
        loop {
            let count = file.read(&mut buffer).map_err(|_| "unreadable")?;
            if count == 0 { break; }
            hash.update(&buffer[..count]);
            staged.write_all(&buffer[..count]).map_err(|_| "destination")?;
            total += count as u64;
        }
        if format!("{:x}", hash.finalize()) != expected { return Err("changed".into()); }
        total
    } else { io::copy(file, &mut staged).map_err(|_| "destination")? };
    if written != size { return Err("changed".into()); }
    staged.persist(target).map_err(|_| "destination")?;
    Ok(())
}

#[cfg(windows)]
fn reveal(path: &Path) -> Result<(), String> {
    crate::desktop_folder::select_in_explorer(path).then_some(()).ok_or_else(|| "reveal".into())
}

#[cfg(target_os = "macos")]
fn reveal(path: &Path) -> Result<(), String> {
    std::process::Command::new("/usr/bin/open").arg("-R").arg(path).status()
        .is_ok_and(|status| status.success()).then_some(()).ok_or_else(|| "reveal".into())
}

#[cfg(windows)]
fn copy_file(value: &str) -> Result<(), String> {
    let _open = clipboard_win::Clipboard::new().map_err(|_| "clipboard")?;
    publish_file(value)
}

#[cfg(windows)]
fn publish_file(value: &str) -> Result<(), String> {
    clipboard_win::raw::set_file_list_with(&[value], clipboard_win::options::DoClear)
        .map_err(|_| "clipboard".into())
}

#[cfg(not(windows))]
fn copy_file(_: &str) -> Result<(), String> { Err("unsupported".into()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    #[ignore = "run alone in a dedicated process with --ignored --test-threads=1"]
    fn isolated_file_clipboard() {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::*;
        use clipboard_win::{raw, formats::*};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("원본 파일.image");
        fs::write(&path, b"file bytes").unwrap();
        let open = clipboard_win::Clipboard::new().unwrap();
        let web = ["HTML Format", "Chromium internal source RFH token", "Chromium internal source URL"]
            .map(|name| raw::register_format(name).unwrap().get());
        let previous = raw::EnumFormats::new().map(|format| {
            assert!(matches!(format, CF_UNICODETEXT | CF_TEXT | CF_OEMTEXT | CF_LOCALE) || web.contains(&format));
            let mut bytes = Vec::new();
            raw::get_vec(format, &mut bytes).unwrap();
            assert!(!bytes.is_empty());
            (format, bytes)
        }).collect::<Vec<_>>();
        let result = publish_file(path.to_str().unwrap());
        let mut list = Vec::new();
        let count = raw::get_file_list(&mut list);
        raw::empty().unwrap();
        for (format, data) in previous { raw::set_without_clear(format, &data).unwrap(); }
        drop(open);
        result.unwrap();
        assert_eq!(count.unwrap(), 1);
        assert_eq!(list, [path.to_str().unwrap()]);
        let folder = dir.path().join("paste");
        fs::create_dir(&folder).unwrap();
        let wide = |p: &Path| p.as_os_str().encode_wide().chain([0, 0]).collect::<Vec<_>>();
        let from = wide(Path::new(&list[0]));
        let to = wide(&folder);
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_COPY, pFrom: from.as_ptr(), pTo: to.as_ptr(),
            fFlags: (FOF_SILENT | FOF_NOERRORUI | FOF_NOCONFIRMATION) as _,
            ..Default::default()
        };
        assert_eq!(unsafe { SHFileOperationW(&mut op) }, 0);
        assert_eq!(fs::read(folder.join(path.file_name().unwrap())).unwrap(), b"file bytes");
    }

    #[test]
    fn original_save_is_byte_exact_and_never_overwrites_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("한 글.image");
        let name = path.to_str().unwrap();
        let bytes = b"\x89PNG\r\n\x1a\n\x00\xff";
        let digest = format!("{:x}", Sha256::digest(bytes));
        fs::write(&path, bytes).unwrap();
        let target = dir.path().join("copy.image");
        let run = |to| perform(name, Some(bytes.len() as u64), Some(&digest), None, Action::Save, to);
        run(None).unwrap();
        assert!(!target.exists());
        assert_eq!(run(Some(path.clone())).unwrap_err(), "original");
        run(Some(target.clone())).unwrap();
        assert_eq!(fs::read(&target).unwrap(), bytes);
        fs::write(&path, [0; 10]).unwrap();
        assert_eq!(run(Some(target.clone())).unwrap_err(), "changed");
        fs::remove_file(path.as_path()).unwrap();
        assert!(run(Some(target.clone())).is_err());
        assert_eq!(fs::read(target).unwrap(), bytes);
    }
}
