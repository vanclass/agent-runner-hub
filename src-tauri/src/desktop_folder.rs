use std::{path::Path, process::Command};

pub fn open(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut opener = Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut opener = Command::new("/usr/bin/open");
    opener.arg(path).spawn().map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(windows)]
pub fn select_file(path: &Path) -> Result<(), String> {
    let parent = path.parent().filter(|parent| path.is_absolute() && parent.is_dir())
        .ok_or("The exported archive folder is unavailable")?;
    if path.is_file() && select_in_explorer(path) { return Ok(()); }
    open(parent)
}

#[cfg(windows)]
pub(crate) fn select_in_explorer(path: &Path) -> bool {
    use std::{os::windows::ffi::OsStrExt, ptr::{null, null_mut}};
    use windows_sys::Win32::{
        System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName},
    };
    let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    unsafe {
        if CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) < 0 { return false; }
        let mut item = null_mut();
        let parsed = SHParseDisplayName(path.as_ptr(), null_mut(), &mut item, 0, null_mut());
        // With no child PIDLs the Shell selects the item identified by the absolute PIDL.
        let selected = parsed >= 0 && !item.is_null() && SHOpenFolderAndSelectItems(item, 0, null(), 0) >= 0;
        CoTaskMemFree(item.cast());
        CoUninitialize();
        selected
    }
}
