use super::Failure;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{io::Write, path::Path};
use tauri::{Runtime, WebviewWindow};

pub(super) fn save<R: Runtime>(window: &WebviewWindow<R>, source: &Path, stamp: &str, png: String)
    -> Result<(), Failure> {
    let invalid = || Failure::new("DESTINATION_INVALID", "Choose a new PNG filename.");
    if !stamp.bytes().all(|c| c.is_ascii_digit() || c == b'-') { return Err(invalid()); }
    let bytes = STANDARD.decode(png).map_err(|_| invalid())?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Err(invalid()); }
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let Some((path, _)) = super::picker::choose(window, "", &format!("{stem}_{stamp}.png"), &["png".into()])?
        else { return Ok(()) };
    let directory = path.parent().ok_or_else(invalid)?;
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|_| invalid())?;
    temp.write_all(&bytes).map_err(|_| invalid())?;
    temp.persist_noclobber(path).map_err(|_| invalid())?;
    Ok(())
}
