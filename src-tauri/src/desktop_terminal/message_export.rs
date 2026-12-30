use base64::{engine::general_purpose::STANDARD, write::EncoderWriter};
use std::{io::{BufWriter, Write}, path::PathBuf, sync::Mutex};
use tauri::{ipc::{InvokeBody, Request}, Manager, Runtime, Window};
use tempfile::NamedTempFile;

// Only the native picker supplies paths. Window teardown also drops abandoned drafts.
enum Draft {
    File(NamedTempFile, PathBuf),
    Clipboard { markdown: String, fragment: Vec<u8> },
}

struct Export(Mutex<Option<Draft>>);
impl tauri::Resource for Export {}

fn error(reason: impl std::fmt::Display) -> String { reason.to_string() }

impl Draft {
    fn file(path: PathBuf) -> Result<Self, String> {
        let dir = path.parent().ok_or("Invalid destination")?;
        Ok(Self::File(NamedTempFile::new_in(dir).map_err(error)?, path))
    }

    fn append(&mut self, bytes: &[u8], image: bool) -> Result<(), String> {
        let target: &mut dyn Write = match self {
            Self::File(file, _) => file,
            Self::Clipboard { fragment, .. } => fragment,
        };
        if image {
            let mut encoder = EncoderWriter::new(BufWriter::new(target), &STANDARD);
            encoder.write_all(bytes).map_err(error)?;
            encoder.finish().map_err(error)?.flush().map_err(error)
        } else {
            target.write_all(bytes).map_err(error)
        }
    }

    fn save(file: NamedTempFile, path: PathBuf) -> Result<(), String> {
        file.as_file().sync_all().map_err(error)?;
        file.persist(path).map_err(error)?;
        Ok(())
    }
}

#[tauri::command]
pub(super) async fn message_begin<R: Runtime>(window: Window<R>, format: String, name: String,
    markdown: Option<String>) -> Result<Option<u32>, String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let draft = match format.as_str() {
            "copy" => Draft::Clipboard { markdown: markdown.ok_or("Missing message")?, fragment: Vec::new() },
            #[cfg(feature = "native-io")]
            "md" | "html" => {
                use tauri_plugin_dialog::DialogExt;
                let label = if format == "md" { "Markdown" } else { "HTML" };
                let file = window.app_handle().dialog().file().set_parent(&window)
                    .add_filter(label, &[format.as_str()]).set_file_name(name).blocking_save_file();
                let Some(file) = file else { return Ok(None) };
                Draft::file(file.into_path().map_err(error)?)?
            }
            _ => return Err("Unsupported format".into()),
        };
        let id = window.resources_table().add(Export(Mutex::new(Some(draft))));
        Ok(Some(id))
    }).await.map_err(error)?
}

#[tauri::command]
pub(super) async fn message_append<R: Runtime>(window: Window<R>, request: Request<'_>) -> Result<(), String> {
    let headers = request.headers();
    let id = headers.get("x-message").and_then(|h| h.to_str().ok())
        .and_then(|v| v.parse().ok()).ok_or("Missing export")?;
    let image = headers.contains_key("x-image");
    let draft = window.resources_table().get::<Export>(id).map_err(error)?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected binary data".into()) };
    // Async commands run on the runtime, outside the window message loop.
    let mut slot = draft.0.lock().map_err(error)?;
    slot.as_mut().ok_or("Closed export")?.append(bytes, image)
}

#[cfg(windows)]
fn publish(markdown: &str, html: &str) -> Result<(), String> {
    let open = clipboard_win::Clipboard::new().map_err(error)?;
    publish_open(&open, markdown, html)
}

#[cfg(windows)]
fn publish_open(_open: &clipboard_win::Clipboard, markdown: &str, html: &str) -> Result<(), String> {
    use clipboard_win::raw;
    let format = raw::register_format("HTML Format").ok_or("HTML format unavailable")?;
    raw::set_string(markdown).map_err(error)?;
    // set_html uses NoClear and derives all CF_HTML offsets from UTF-8 byte counts.
    raw::set_html(format.get(), html).map_err(|_| "text-only".to_owned())
}

#[tauri::command]
pub(super) async fn message_finish<R: Runtime>(window: Window<R>, id: u32, commit: bool) -> Result<(), String> {
    let export = window.resources_table().take::<Export>(id).map_err(error)?;
    tauri::async_runtime::spawn_blocking(move || {
        let draft = export.0.lock().map_err(error)?.take().ok_or("Closed export")?;
        if !commit { return Ok(()) }
        match draft {
            Draft::File(file, path) => Draft::save(file, path),
            Draft::Clipboard { markdown, fragment } => {
                let html = String::from_utf8(fragment).map_err(error)?;
                #[cfg(windows)]
                return publish(&markdown, &html);
                #[cfg(all(target_os = "macos", feature = "native-io"))]
                {
                    use tauri_plugin_clipboard_manager::ClipboardExt;
                    window.app_handle().clipboard().write_html(html, Some(markdown)).map_err(error)
                }
                #[cfg(all(target_os = "macos", not(feature = "native-io")))]
                Err("Native I/O unavailable".into())
            }
        }
    }).await.map_err(error)?
}

#[cfg(all(test, windows))]
mod clipboard_test;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("answer.html");
        let mut draft = Draft::file(path.clone()).unwrap();
        draft.append("한 🌐".as_bytes(), false).unwrap();
        draft.append(&[1, 2, 3, 4], true).unwrap();
        assert!(!path.exists());
        let Draft::File(file, path) = draft else { unreachable!() };
        Draft::save(file, path.clone()).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "한 🌐AQIDBA==");
        drop(Draft::file(path.clone()).unwrap());
        assert!(Draft::save(NamedTempFile::new_in(dir.path()).unwrap(), dir.path().to_owned()).is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
