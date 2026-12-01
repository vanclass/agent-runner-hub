#[path = "desktop_work_displays.rs"]
mod displays;

use serde::Deserialize;
use std::{io, ptr::null_mut, sync::Mutex};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{
        ClientToScreen, CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn,
        HRGN, NULLREGION, RGN_AND, RGN_OR,
    },
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            GetClientRect, GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible,
            SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE,
            HWND_TOPMOST, MA_NOACTIVATE, SWP_FRAMECHANGED, SWP_HIDEWINDOW, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_RESTORE, WM_MOUSEACTIVATE,
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            DBT_DEVNODES_CHANGED, SPI_SETWORKAREA, WM_DEVICECHANGE, WM_DISPLAYCHANGE,
            WM_NCDESTROY, WM_SETTINGCHANGE,
        },
    },
};

const MAIN: &str = "main";
const TOASTS: &str = "work-completion-toasts";
const DISPLAYS_CHANGED: &str = "desktop-work-displays-changed";
// 카드 너비입니다. 늘리면 더 긴 이름을 표시하고, 줄이면 화면을 덜 가립니다.
const WIDTH: f64 = 320.0;
// 작업 영역 여백입니다. 늘리면 화면 가장자리에서 멀어지고, 줄이면 가까워집니다.
const MARGIN: f64 = 12.0;

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
pub struct PopupSettings {
    enabled: bool,
    display: Option<u32>,
    generation: u32,
}

pub type State = Mutex<PopupSettings>;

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

fn position<R: Runtime>(app: &AppHandle<R>, display: Option<u32>, toast: HWND) -> io::Result<()> {
    let monitor = displays::destination(app, display)?;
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

pub fn watch_displays<R: Runtime>(main: WebviewWindow<R>) {
    let Ok(hwnd) = main.hwnd() else { return };
    let data = Box::into_raw(Box::new(main));
    if unsafe { SetWindowSubclass(hwnd.0, Some(display_window_proc::<R>), 1, data as usize) } == 0 {
        unsafe { drop(Box::from_raw(data)); }
        eprintln!("Cannot watch Windows display changes for Work notifications");
    }
}

unsafe extern "system" fn display_window_proc<R: Runtime>(hwnd: HWND, message: u32, wparam: WPARAM,
    lparam: LPARAM, id: usize, data: usize) -> LRESULT {
    if message == WM_NCDESTROY {
        unsafe {
            RemoveWindowSubclass(hwnd, Some(display_window_proc::<R>), id);
            drop(Box::from_raw(data as *mut WebviewWindow<R>));
        }
    } else if message == WM_DISPLAYCHANGE || matches!((message, wparam as u32),
        (WM_SETTINGCHANGE, SPI_SETWORKAREA) | (WM_DEVICECHANGE, DBT_DEVNODES_CHANGED))
    {
        let main = unsafe { &*(data as *const WebviewWindow<R>) }.clone();
        let _ = main.clone().run_on_main_thread(move || {
            update_position(main.app_handle(), false);
            let _ = main.emit_to(EventTarget::webview_window(MAIN), DISPLAYS_CHANGED, ());
        });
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
        if child.app_handle().get_webview_window(MAIN).is_none() {
            let _ = child.destroy();
            return;
        }
        if let Ok(hwnd) = child.hwnd() {
            unsafe { SetWindowSubclass(hwnd.0, Some(toast_window_proc), 1, 0); }
            let app = child.app_handle();
            let settings = *app.state::<State>().lock().unwrap();
            let _ = position(app, settings.display, hwnd.0);
        }
    }).map_err(|e| e.to_string())
}

fn require_toast<R: Runtime>(window: &Window<R>) -> Result<(), String> {
    if window.label() == TOASTS { Ok(()) } else { Err("Expected Work toast window".into()) }
}

fn settings<R: Runtime>(window: &Window<R>) -> PopupSettings {
    *window.state::<State>().lock().unwrap()
}

fn update_position<R: Runtime>(app: &AppHandle<R>, reset: bool) {
    let settings = *app.state::<State>().lock().unwrap();
    let Some(toast) = app.get_webview_window(TOASTS) else { return };
    let Ok(hwnd) = toast.hwnd() else { return };
    if reset || !settings.enabled {
        let _ = shape(hwnd.0, Vec::new());
    } else if unsafe { IsWindowVisible(hwnd.0) } != 0 {
        let _ = position(app, settings.display, hwnd.0);
    }
}

#[tauri::command]
pub fn desktop_work_toasts_settings<R: Runtime>(window: Window<R>, settings: PopupSettings) -> Result<(), String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    let state = window.state::<State>();
    let mut current = state.lock().unwrap();
    if *current != settings {
        let reset = current.generation != settings.generation;
        *current = settings;
        drop(current);
        update_position(window.app_handle(), reset);
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_work_toasts_ready<R: Runtime>(window: Window<R>) -> Result<(), String> {
    require_toast(&window)?;
    window.emit_to(EventTarget::webview_window(MAIN), "desktop-work-toasts-ready", ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn desktop_work_displays<R: Runtime>(window: Window<R>) -> Result<Vec<displays::Display>, String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    displays::options(window.app_handle()).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn desktop_work_toasts_region<R: Runtime>(window: Window<R>, regions: Vec<CardRect>, generation: u32) -> Result<(), String> {
    require_toast(&window)?;
    let toast = window.clone();
    window.run_on_main_thread(move || {
        let settings = settings(&toast);
        if !settings.enabled || settings.generation != generation { return; }
        let Ok(hwnd) = toast.hwnd() else { return };
        if unsafe { IsWindowVisible(hwnd.0) } == 0 && !regions.is_empty() {
            if position(toast.app_handle(), settings.display, hwnd.0).is_err() { return; }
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
pub fn desktop_work_toasts_activate<R: Runtime>(
    window: Window<R>, tab_id: String, work_id: String, generation: u32, activate_hub: bool,
) -> Result<(), String> {
    require_toast(&window)?;
    let toast = window.clone();
    window.run_on_main_thread(move || {
        let settings = settings(&toast);
        if !settings.enabled || settings.generation != generation { return; }
        let Some(main) = toast.app_handle().get_webview_window(MAIN) else { return };
        if activate_hub {
            if let Ok(hwnd) = main.hwnd() {
                unsafe {
                    if IsIconic(hwnd.0) != 0 || IsWindowVisible(hwnd.0) == 0 { ShowWindow(hwnd.0, SW_RESTORE); }
                    SetForegroundWindow(hwnd.0);
                }
            }
        }
        let _ = main.emit_to(EventTarget::webview_window(MAIN), "desktop-work-toast-clicked",
            serde_json::json!({ "tabId": tab_id, "workId": work_id, "activateHub": activate_hub }));
    }).map_err(|e| e.to_string())
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == MAIN && matches!(event, WindowEvent::Destroyed) {
        if let Some(toast) = window.app_handle().get_webview_window(TOASTS) {
            let _ = toast.destroy();
        }
    }
}
