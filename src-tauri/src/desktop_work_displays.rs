use serde::Serialize;
use std::{collections::HashSet, io, mem::size_of, ptr::null_mut};
use tauri::{window::Monitor, AppHandle, Runtime};
use windows_sys::Win32::{
    Devices::Display::{
        DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig,
        DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO,
        DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
    },
    Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS},
};

#[derive(Serialize)]
pub(crate) struct Display {
    number: u32,
    primary: bool,
    name: String,
}

pub(super) fn display_name(name: &str) -> Option<String> {
    let display = name.strip_prefix(r"\\.\DISPLAY")?;
    display.parse::<u32>().ok().map(|number| format!("DISPLAY{number}"))
}

fn active_paths() -> io::Result<Vec<DISPLAYCONFIG_PATH_INFO>> {
    let flags = QDC_ONLY_ACTIVE_PATHS;
    // A topology change between sizing and querying can invalidate the buffer lengths.
    for _ in 0..3 {
        let (mut path_count, mut mode_count) = (0, 0);
        let status = unsafe { GetDisplayConfigBufferSizes(flags, &mut path_count, &mut mode_count) };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
        let status = unsafe {
            QueryDisplayConfig(flags, &mut path_count, paths.as_mut_ptr(),
                &mut mode_count, modes.as_mut_ptr(), null_mut())
        };
        match status {
            ERROR_SUCCESS => {
                paths.truncate(path_count as usize);
                return Ok(paths);
            }
            ERROR_INSUFFICIENT_BUFFER => continue,
            _ => return Err(io::Error::from_raw_os_error(status as i32)),
        }
    }
    Err(io::Error::from_raw_os_error(ERROR_INSUFFICIENT_BUFFER as i32))
}

fn source_name(path: &DISPLAYCONFIG_PATH_INFO) -> io::Result<String> {
    // CCD may briefly retain an active path after the target was disconnected.
    if path.targetInfo.targetAvailable == 0 {
        return Err(io::Error::other("Windows display topology is changing"));
    }
    let mut info = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
    info.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
    info.header.size = size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
    info.header.adapterId = path.sourceInfo.adapterId;
    info.header.id = path.sourceInfo.id;
    let status = unsafe { DisplayConfigGetDeviceInfo(&mut info.header) };
    if status != 0 {
        return Err(io::Error::from_raw_os_error(status));
    }
    let end = info.viewGdiDeviceName.iter().position(|&unit| unit == 0)
        .unwrap_or(info.viewGdiDeviceName.len());
    String::from_utf16(&info.viewGdiDeviceName[..end]).map_err(io::Error::other)
}

fn numbered<R: Runtime>(app: &AppHandle<R>) -> io::Result<Vec<(u32, Monitor)>> {
    let sources = active_paths()?.iter().map(source_name).collect::<io::Result<Vec<_>>>()?;
    let mut monitors = app.available_monitors().map_err(io::Error::other)?;
    let mut displays = Vec::with_capacity(sources.len());
    let mut seen = HashSet::new();
    for (index, source) in sources.iter().enumerate() {
        // Clone targets sharing a desktop source have one placement surface.
        if !seen.insert(source.to_ascii_uppercase()) { continue; }
        let matches = |monitor: &Monitor| monitor.name().is_some_and(|name| name.eq_ignore_ascii_case(source));
        let mut candidates = monitors.iter().enumerate().filter(|(_, monitor)| matches(monitor));
        let candidate = candidates.next().filter(|_| candidates.next().is_none());
        let Some((matched, _)) = candidate else {
            return Err(io::Error::other("Windows display paths do not uniquely match the desktop monitors"));
        };
        // Number by active path priority. Monitor enumeration only supplies the geometry and DPI.
        displays.push((index as u32 + 1, monitors.swap_remove(matched)));
    }
    if displays.is_empty() || !monitors.is_empty() {
        return Err(io::Error::other("Windows display paths do not cover the desktop monitors"));
    }
    Ok(displays)
}

pub(super) fn options<R: Runtime>(app: &AppHandle<R>) -> io::Result<Vec<Display>> {
    let primary = app.primary_monitor().map_err(io::Error::other)?
        .and_then(|monitor| monitor.name().cloned())
        .ok_or_else(|| io::Error::other("Windows primary display unavailable"))?;
    let displays = numbered(app)?.into_iter().map(|(number, monitor)| {
        let device = monitor.name().ok_or_else(|| io::Error::other("Windows display name unavailable"))?;
        let name = display_name(device).ok_or_else(|| io::Error::other("Unsupported Windows display name"))?;
        Ok(Display { number, primary: device.eq_ignore_ascii_case(&primary), name })
    }).collect::<io::Result<Vec<_>>>()?;
    if !displays.iter().any(|display| display.primary) {
        return Err(io::Error::other("Windows primary display is missing from the active paths"));
    }
    Ok(displays)
}

pub(super) fn destination<R: Runtime>(
    app: &AppHandle<R>, display: Option<u32>, name: Option<&str>,
) -> io::Result<(Monitor, Option<io::Error>)> {
    let mut numbering_failure = None;
    if let Some(number) = display {
        match numbered(app) {
            Ok(displays) => {
                let selected = displays.into_iter().find(|(active, monitor)| match name {
                    Some(name) => monitor.name().and_then(|device| display_name(device)).as_deref() == Some(name),
                    None => *active == number,
                });
                if let Some((_, monitor)) = selected {
                    return Ok((monitor, None));
                }
            }
            Err(error) => numbering_failure = Some(error),
        }
    }
    app.primary_monitor().map_err(io::Error::other)?
        .map(|monitor| (monitor, numbering_failure))
        .ok_or_else(|| io::Error::other("Windows primary display unavailable"))
}
