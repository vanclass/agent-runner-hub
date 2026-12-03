use std::{path::Path, process::Command};

pub fn open(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut opener = Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut opener = Command::new("/usr/bin/open");
    opener.arg(path).spawn().map_err(|error| error.to_string())?;
    Ok(())
}
