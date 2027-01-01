use super::Failure;
use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
use tauri::{Runtime, WebviewWindow};
use windows_sys::Win32::{Foundation::HWND, UI::Controls::Dialogs::*};

// The Explorer-style common dialog updates the filename on a type change when
// a default suffix and a hook are supplied. Windows owns the actual selection.
unsafe extern "system" fn explorer_hook(_: HWND, _: u32, _: usize, _: isize) -> usize { 0 }

fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain([0]).collect() }

pub(super) fn choose<R: Runtime>(window: &WebviewWindow<R>, title: &str, name: &str,
    formats: &[String]) -> Result<Option<(PathBuf, String)>, Failure> {
    let invalid = || Failure::new("DESTINATION_INVALID", "Check the filename and selected type.");
    let first = formats.first().ok_or_else(invalid)?;
    let mut filters = Vec::new();
    for ext in formats {
        filters.extend(wide(&format!("{} (*.{ext})", ext.to_ascii_uppercase())));
        filters.extend(wide(&format!("*.{ext}")));
    }
    filters.push(0);
    let title = wide(title);
    let default = wide(first);
    let mut file = wide(name);
    file.resize(32768, 0);
    let mut dialog = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: window.hwnd().map_err(|_| invalid())?.0,
        lpstrFilter: filters.as_ptr(), nFilterIndex: 1,
        lpstrFile: file.as_mut_ptr(), nMaxFile: file.len() as u32,
        lpstrTitle: title.as_ptr(), lpstrDefExt: default.as_ptr(),
        lpfnHook: Some(explorer_hook),
        Flags: OFN_EXPLORER | OFN_ENABLEHOOK | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
            | OFN_OVERWRITEPROMPT | OFN_DONTADDTORECENT,
        ..Default::default()
    };
    if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 { Ok(None) } else { Err(invalid()) };
    }
    let index = (dialog.nFilterIndex as usize).checked_sub(1).ok_or_else(invalid)?;
    let format = formats.get(index).ok_or_else(invalid)?;
    let end = file.iter().position(|v| *v == 0).ok_or_else(invalid)?;
    let path = PathBuf::from(OsString::from_wide(&file[..end]));
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case(std::ffi::OsStr::new(format))) {
        return Err(invalid());
    }
    Ok(Some((path, format.clone())))
}
