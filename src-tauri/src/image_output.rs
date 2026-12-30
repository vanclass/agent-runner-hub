//! Hub-only image output. The destination always comes from the native picker.
use super::{classify, read_bounded, Category, MAX_FILE_BYTES};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};
use tauri::{ipc::{InvokeBody, Request}, Manager, Runtime, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub(crate) async fn image_source<R: Runtime>(window: WebviewWindow<R>, path: String, reveal: bool)
    -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        crate::local_reference::preview(&path)?;
        if !reveal { return Ok(()); }
        #[cfg(windows)]
        let result = std::process::Command::new("explorer.exe").arg(format!("/select,{path}")).spawn();
        #[cfg(target_os = "macos")]
        let result = std::process::Command::new("/usr/bin/open").arg("-R").arg(path).spawn();
        result.map(|_| ()).map_err(|error| error.to_string())
    }).await.map_err(|error| error.to_string())?
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Output {
    Copy { width: u32, height: u32 },
    Save { path: Option<String>, mime: String, digest: Option<String>, #[serde(default)] crop: bool },
}

#[tauri::command]
pub(crate) async fn image_output<R: Runtime>(window: WebviewWindow<R>, request: Request<'_>)
    -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    let header = request.headers().get("x-image").ok_or("Missing image metadata")?;
    let metadata = STANDARD.decode(header.as_bytes()).map_err(|e| e.to_string())?;
    let operation: Output = serde_json::from_slice(&metadata).map_err(|e| e.to_string())?;
    let InvokeBody::Raw(data) = request.body() else { return Err("Missing image bytes".into()); };
    let bytes = data.clone();
    tauri::async_runtime::spawn_blocking(move || match operation {
        Output::Copy { width, height } => {
            if width == 0 || height == 0 || (width as usize).checked_mul(height as usize)
                .and_then(|size| size.checked_mul(4)) != Some(bytes.len()) {
                return Err("Invalid RGBA dimensions".into());
            }
            window.app_handle().clipboard().write_image(&tauri::image::Image::new(&bytes, width, height))
                .map_err(|error| error.to_string())
        }
        Output::Save { path, mime, digest, crop } => {
            let source = path.as_deref().map(Path::new);
            let (bytes, extension) = if crop {
                (bytes, "png")
            } else {
                encoded(bytes, &mime, path.as_deref(), digest.as_deref())?
            };
            let stem = source.and_then(Path::file_stem).and_then(|s| s.to_str()).unwrap_or("Generated image");
            let suffix = if crop { "_crop" } else { "" };
            let selection = window.app_handle().dialog().file().set_parent(&window)
                .add_filter(extension.to_ascii_uppercase(), &[extension])
                .set_file_name(format!("{stem}{suffix}.{extension}")).blocking_save_file();
            let Some(selection) = selection else { return Ok(()); };
            let destination = selection.into_path().map_err(|e| e.to_string())?;
            save(&destination, source, extension, &bytes)
        }
    }).await.map_err(|e| e.to_string())?
}

fn encoded<'a>(preview: Vec<u8>, mime: &str, path: Option<&'a str>, digest: Option<&str>)
    -> Result<(Vec<u8>, &'a str), String> {
    // Converted previews retain only a fingerprint of the original. Never substitute a newer file.
    if let (Some(path), Some(digest)) = (path, digest) {
        if classify(path).is_some_and(|f| f.category == Category::Image && f.preview_mime.is_some()) {
            if let Ok(original) = read_bounded(path, MAX_FILE_BYTES) {
                if format!("{:x}", Sha256::digest(&original)) == digest {
                    return Ok((original, path.rsplit_once('.').unwrap().1));
                }
            }
        }
    }
    let extension = match mime {
        "image/png" => "png",
        "image/jpeg" if path.is_some_and(|p| p.to_ascii_lowercase().ends_with(".jpeg")) => "jpeg",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return Err("Unsupported image".into()),
    };
    Ok((preview, extension))
}

fn save(destination: &Path, source: Option<&Path>, extension: &str, bytes: &[u8]) -> Result<(), String> {
    if !destination.extension().and_then(|s| s.to_str()).is_some_and(|s| s.eq_ignore_ascii_case(extension)) {
        return Err("extension".into());
    }
    if let Some(source) = source {
        if destination == source || fs::canonicalize(destination).is_ok_and(|target|
            fs::canonicalize(source).is_ok_and(|original| target == original)) {
            return Err("original".into());
        }
    }
    let mut file = tempfile::NamedTempFile::new_in(destination.parent().ok_or("Missing folder")?)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.persist(destination).map_err(|e| e.to_string())?;
    Ok(())
}

#[test]
fn image_output_original_and_converted() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("input.bmp");
    let original = include_bytes!("../test-fixtures/preview-images/sample.bmp");
    fs::write(&path, original).unwrap();
    let name = path.to_str().unwrap();
    let super::Preview::Image { base64, mime, original_digest, .. } = super::read(name.into()) else { panic!() };
    let preview = STANDARD.decode(base64).unwrap();
    let select = || encoded(preview.clone(), mime, Some(name), original_digest.as_deref()).unwrap();
    let (bytes, ext) = select();
    let copy = folder.path().join("copy.bmp");
    save(&copy, Some(&path), ext, &bytes).unwrap();
    assert_eq!(fs::read(copy).unwrap(), original);
    assert!(save(&path, Some(&path), ext, &preview).is_err());
    fs::remove_file(&path).unwrap();
    let (bytes, ext) = select();
    let png = folder.path().join("copy.png");
    save(&png, Some(&path), ext, &bytes).unwrap();
    assert!(fs::read(png).unwrap().starts_with(b"\x89PNG\r\n\x1a\n"));
}
