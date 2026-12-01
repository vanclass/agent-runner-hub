use serde::Deserialize;
use std::{io, ptr::null_mut};
use tauri::{Emitter, EventTarget, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{
        ClientToScreen, CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn,
        HRGN, NULLREGION, RGN_AND, RGN_OR,
    },
    UI::{
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::{
            GetClientRect, GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible,
            SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE,
            HWND_TOPMOST, MA_NOACTIVATE, SWP_FRAMECHANGED, SWP_HIDEWINDOW, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_RESTORE, WM_MOUSEACTIVATE,
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        },
    },
};

const MAIN: &str = "main";
const TOASTS: &str = "work-completion-toasts";
// 카드 너비입니다. 늘리면 더 긴 이름을 표시하고, 줄이면 화면을 덜 가립니다.
const WIDTH: f64 = 320.0;
// 작업 영역 여백입니다. 늘리면 화면 가장자리에서 멀어지고, 줄이면 가까워집니다.
const MARGIN: f64 = 12.0;

#[derive(Deserialize)]
pub struct CardRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    radius: i32,
}

struct Region(HRGN);
impl Region {
    fn new(handle: HRGN) -> io::Result<Self> {
        if handle.is_null() { Err(io::Error::last_os_error()) } else { Ok(Self(handle)) }
    }
}
impl Drop for Region {
    fn drop(&mut self) {
        unsafe { DeleteObject(self.0); }
    }
}

fn position(monitor: tauri::Result<Option<tauri::window::Monitor>>, toast: HWND) -> io::Result<()> {
    // On Windows the current-monitor lookup uses the pre-minimize rectangle.
    let monitor = monitor.map_err(io::Error::other)?
        .ok_or_else(|| io::Error::other("Hub monitor unavailable"))?;
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let margin = (MARGIN * scale).round() as i32;
    let width = ((WIDTH * scale).round() as i32).min(work.size.width as i32 - 2 * margin).max(1);
    let height = (work.size.height as i32 - 2 * margin).max(1);
    let x = work.position.x + work.size.width as i32 - margin - width;
    let y = work.position.y + margin;
    let mut current = RECT::default();
    if unsafe { GetWindowRect(toast, &mut current) } != 0
        && (current.left, current.top, current.right, current.bottom) == (x, y, x + width, y + height)
    {
        return Ok(());
    }
    let moved = unsafe { SetWindowPos(toast, HWND_TOPMOST, x, y, width, height, SWP_NOACTIVATE) };
    if moved == 0 { return Err(io::Error::last_os_error()); }
    Ok(())
}

unsafe extern "system" fn toast_window_proc(hwnd: HWND, message: u32, wparam: WPARAM,
    lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    if message == WM_MOUSEACTIVATE {
        return MA_NOACTIVATE as LRESULT;
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[tauri::command]
pub async fn desktop_work_toasts_open<R: Runtime>(window: Window<R>) -> Result<(), String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    let app = window.app_handle();
    if app.get_webview_window(TOASTS).is_some() { return Ok(()); }
    let toast = WebviewWindowBuilder::new(app, TOASTS, WebviewUrl::App(format!("index.html?{TOASTS}").into()))
        .title("AgentRunnerHub")
        .visible(false)
        .focused(false)
        .focusable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build().map_err(|e| e.to_string())?;
    let child = toast.clone();
    toast.run_on_main_thread(move || {
        let Some(main) = child.app_handle().get_webview_window(MAIN) else {
            let _ = child.destroy();
            return;
        };
        if let Ok(hwnd) = child.hwnd() {
            unsafe { SetWindowSubclass(hwnd.0, Some(toast_window_proc), 1, 0); }
            let _ = position(main.current_monitor(), hwnd.0);
        }
    }).map_err(|e| e.to_string())
}

fn require_toast<R: Runtime>(window: &Window<R>) -> Result<(), String> {
    if window.label() == TOASTS { Ok(()) } else { Err("Expected Work toast window".into()) }
}

#[tauri::command]
pub fn desktop_work_toasts_ready<R: Runtime>(window: Window<R>) -> Result<(), String> {
    require_toast(&window)?;
    window.emit_to(EventTarget::webview_window(MAIN), "desktop-work-toasts-ready", ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn desktop_work_toasts_region<R: Runtime>(window: Window<R>, regions: Vec<CardRect>) -> Result<(), String> {
    require_toast(&window)?;
    let toast = window.clone();
    window.run_on_main_thread(move || {
        let Ok(hwnd) = toast.hwnd() else { return };
        if unsafe { IsWindowVisible(hwnd.0) } == 0 && !regions.is_empty() {
            let Some(main) = toast.app_handle().get_webview_window(MAIN) else { return };
            if position(main.current_monitor(), hwnd.0).is_err() { return; }
        }
        let _ = shape(hwnd.0, regions);
    }).map_err(|e| e.to_string())
}

fn shape(hwnd: HWND, cards: Vec<CardRect>) -> io::Result<()> {
    let mut outer = RECT::default();
    let mut client = RECT::default();
    let mut origin = POINT::default();
    if unsafe { GetWindowRect(hwnd, &mut outer) == 0 || GetClientRect(hwnd, &mut client) == 0
        || ClientToScreen(hwnd, &mut origin) == 0 }
    {
        return Err(io::Error::last_os_error());
    }
    let x = origin.x - outer.left;
    let y = origin.y - outer.top;
    let combined = Region::new(unsafe { CreateRectRgn(0, 0, 0, 0) })?;
    for card in cards {
        let diameter = card.radius * 2;
        let part = Region::new(unsafe { CreateRoundRectRgn(x + card.left, y + card.top,
            x + card.right, y + card.bottom, diameter, diameter) })?;
        if unsafe { CombineRgn(combined.0, combined.0, part.0, RGN_OR) } == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    let clip = Region::new(unsafe { CreateRectRgn(x, y, x + client.right, y + client.bottom) })?;
    let kind = unsafe { CombineRgn(combined.0, combined.0, clip.0, RGN_AND) };
    let visible = match kind {
        0 => return Err(io::Error::last_os_error()),
        NULLREGION => false,
        _ => true,
    };
    if unsafe { SetWindowRgn(hwnd, combined.0, 1) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // The window manager owns the applied region and releases it on replacement or destruction.
    std::mem::forget(combined);
    if (unsafe { IsWindowVisible(hwnd) } != 0) == visible { return Ok(()); }
    let visibility = if visible {
        // Tao can leave WS_EX_APPWINDOW set even after requesting skip_taskbar.
        let old = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
        let style = (old & !(WS_EX_APPWINDOW as isize))
            | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize;
        if old != style {
            unsafe { SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style); }
            if unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } != style {
                return Err(io::Error::last_os_error());
            }
        }
        SWP_SHOWWINDOW | SWP_FRAMECHANGED
    } else {
        SWP_HIDEWINDOW
    };
    if unsafe { SetWindowPos(hwnd, null_mut(), 0, 0, 0, 0,
        SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | visibility) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_work_toasts_activate<R: Runtime>(window: Window<R>, tab_id: String, work_id: String) -> Result<(), String> {
    require_toast(&window)?;
    let app = window.app_handle().clone();
    window.run_on_main_thread(move || {
        let Some(main) = app.get_webview_window(MAIN) else { return };
        if let Ok(hwnd) = main.hwnd() {
            unsafe {
                if IsIconic(hwnd.0) != 0 || IsWindowVisible(hwnd.0) == 0 { ShowWindow(hwnd.0, SW_RESTORE); }
                SetForegroundWindow(hwnd.0);
            }
        }
        let _ = main.emit_to(EventTarget::webview_window(MAIN), "desktop-work-toast-clicked",
            serde_json::json!({ "tabId": tab_id, "workId": work_id }));
    }).map_err(|e| e.to_string())
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN { return; }
    let Some(toast) = window.app_handle().get_webview_window(TOASTS) else { return };
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
            if let Ok(hwnd) = toast.hwnd() { let _ = position(window.current_monitor(), hwnd.0); }
        }
        WindowEvent::Destroyed => { let _ = toast.destroy(); }
        _ => {}
    }
}
