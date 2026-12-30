#[path = "desktop_notification_displays.rs"]
mod displays;
#[path = "desktop_notification_menu.rs"]
mod menu;

use crate::hub_window::MAIN;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, io, ptr::null_mut, sync::Mutex};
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
            GetClientRect, GetWindowLongPtrW, GetWindowRect, IsWindowVisible,
            SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
            HWND_TOPMOST, MA_NOACTIVATE, SWP_FRAMECHANGED, SWP_HIDEWINDOW, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, WM_MOUSEACTIVATE,
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            DBT_DEVNODES_CHANGED, SPI_SETWORKAREA, WM_DEVICECHANGE, WM_DISPLAYCHANGE,
            WM_NCDESTROY, WM_SETTINGCHANGE,
        },
    },
};

const TOASTS: &str = "desktop-notifications";
const DISPLAYS_CHANGED: &str = "desktop-notification-displays-changed";
// 카드 너비입니다. 늘리면 더 긴 이름을 표시하고, 줄이면 화면을 덜 가립니다.
const WIDTH: f64 = 320.0;
// 작업 영역 여백입니다. 늘리면 화면 가장자리에서 멀어지고, 줄이면 가까워집니다.
const MARGIN: f64 = 12.0;

#[derive(Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PopupSettings {
    display: Option<u32>,
    display_name: Option<String>,
    generation: u32,
}

#[derive(Default)]
pub struct State {
    settings: Mutex<PopupSettings>,
    failures: Mutex<HashMap<&'static str, PopupFailure>>,
    watch_failure: Mutex<Option<&'static str>>,
}

#[derive(Clone, PartialEq, Serialize)]
struct PopupFailure {
    operation: &'static str,
    code: &'static str,
    cause: String,
    display: Option<u32>,
    monitor: Option<String>,
}

#[derive(Deserialize)]
pub struct CardRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    radius: i32,
}

fn report<R: Runtime>(app: &AppHandle<R>, failure: PopupFailure) {
    let state = app.state::<State>();
    let mut failures = state.failures.lock().unwrap();
    if failures.get(failure.operation) == Some(&failure) { return; }
    failures.insert(failure.operation, failure.clone());
    drop(failures);
    emit_failure(app, failure);
}

fn emit_failure<R: Runtime>(app: &AppHandle<R>, failure: PopupFailure) {
    if app.emit_to(EventTarget::webview_window(MAIN), "desktop-notifications-failure", &failure).is_err() {
        eprintln!("Notification popup {} failed: {} ({})", failure.operation, failure.code, failure.cause);
    }
}

fn failure<R: Runtime>(app: &AppHandle<R>, operation: &'static str, code: &'static str, cause: impl Into<String>) -> PopupFailure {
    let display = app.state::<State>().settings.lock().unwrap().display;
    PopupFailure { operation, code, cause: cause.into(), display, monitor: None }
}

fn failed<R: Runtime>(app: &AppHandle<R>, operation: &'static str, code: &'static str, cause: impl Into<String>) {
    report(app, failure(app, operation, code, cause));
}

fn succeeded<R: Runtime>(app: &AppHandle<R>, operation: &'static str) {
    app.state::<State>().failures.lock().unwrap().remove(operation);
}

fn win32_cause(call: &str) -> String {
    io_cause(&format!("{call} failed"), &io::Error::last_os_error())
}

fn io_cause(cause: &str, error: &io::Error) -> String {
    match error.raw_os_error().filter(|&code| code != 0) {
        Some(code) => format!("{cause} / Win32 {code}"),
        None => cause.into(),
    }
}

struct Region(HRGN);
impl Region {
    fn new(handle: HRGN, operation: &'static str) -> Result<Self, String> {
        if handle.is_null() { Err(format!("{operation} failed")) } else { Ok(Self(handle)) }
    }
}
impl Drop for Region {
    fn drop(&mut self) {
        unsafe { DeleteObject(self.0); }
    }
}

fn position<R: Runtime>(app: &AppHandle<R>, settings: &PopupSettings, toast: HWND) -> bool {
    let display = settings.display;
    let (monitor, numbering_failure) = match displays::destination(app, display, settings.display_name.as_deref()) {
        Ok(destination) => destination,
        Err(error) => {
            failed(app, "select-display", "WORK_POPUP_DISPLAY_UNAVAILABLE", io_cause("No primary Windows monitor", &error));
            return false;
        }
    };
    let monitor_name = monitor.name().and_then(|name| displays::display_name(name));
    if let Some(error) = numbering_failure {
        report(app, PopupFailure { operation: "select-display", code: "WORK_POPUP_DISPLAY_FALLBACK",
            cause: io_cause("Windows display identification failed / using primary", &error),
            display, monitor: monitor_name.clone() });
    } else {
        succeeded(app, "select-display");
    }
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
        succeeded(app, "position-window");
        return true;
    }
    // Geometry only; topmost ordering belongs to display and card entry.
    let moved = unsafe { SetWindowPos(toast, null_mut(), x, y, width, height, SWP_NOACTIVATE | SWP_NOZORDER) };
    if moved == 0 {
        report(app, PopupFailure { operation: "position-window", code: "WORK_POPUP_POSITION_FAILED",
            cause: win32_cause("SetWindowPos"), display, monitor: monitor_name });
        return false;
    }
    succeeded(app, "position-window");
    true
}

unsafe extern "system" fn toast_window_proc(hwnd: HWND, message: u32, wparam: WPARAM,
    lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    if message == WM_NCDESTROY {
        menu::clear();
    }
    if message == WM_MOUSEACTIVATE {
        return MA_NOACTIVATE as LRESULT;
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

pub fn watch_displays<R: Runtime>(main: WebviewWindow<R>) {
    let app = main.app_handle().clone();
    let Ok(hwnd) = main.hwnd() else {
        *app.state::<State>().watch_failure.lock().unwrap() = Some("Main window handle unavailable");
        return;
    };
    let data = Box::into_raw(Box::new(main));
    if unsafe { SetWindowSubclass(hwnd.0, Some(display_window_proc::<R>), 1, data as usize) } == 0 {
        unsafe { drop(Box::from_raw(data)); }
        *app.state::<State>().watch_failure.lock().unwrap() = Some("SetWindowSubclass rejected display watcher");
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
        let app = main.app_handle().clone();
        if main.clone().run_on_main_thread(move || {
            update_position(main.app_handle(), false);
            let app = main.app_handle();
            if main.emit_to(EventTarget::webview_window(MAIN), DISPLAYS_CHANGED, ()).is_err() {
                failed(app, "notify-display-change", "WORK_POPUP_DISPLAY_EVENT_FAILED", "Display change event rejected");
            } else {
                succeeded(app, "notify-display-change");
            }
        }).is_err() {
            failed(&app, "update-display", "WORK_POPUP_DISPLAY_DISPATCH_FAILED", "Main thread rejected display update");
        } else {
            succeeded(&app, "update-display");
        }
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[tauri::command]
pub async fn desktop_notifications_open<R: Runtime>(window: Window<R>) -> Result<(), String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    let app = window.app_handle();
    if app.get_webview_window(TOASTS).is_some() { return Ok(()); }
    let builder = WebviewWindowBuilder::new(app, TOASTS, WebviewUrl::App(format!("index.html?{TOASTS}").into()))
        .title("AgentRunnerHub")
        .visible(false)
        .focused(false)
        .focusable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true);
    let toast = app.state::<crate::hub_instance::Instance>().webview(builder)
        .build().map_err(|e| e.to_string())?;
    let child = toast.clone();
    let (initialized, mut result) = tauri::async_runtime::channel(1);
    toast.run_on_main_thread(move || {
        if child.app_handle().get_webview_window(MAIN).is_none() {
            let _ = child.destroy();
            return;
        }
        if let Ok(hwnd) = child.hwnd() {
            let app = child.app_handle();
            if unsafe { SetWindowSubclass(hwnd.0, Some(toast_window_proc), 1, 0) } == 0 {
                failed(app, "configure-window", "WORK_POPUP_SUBCLASS_FAILED", "SetWindowSubclass rejected toast window");
            }
            let settings = app.state::<State>().settings.lock().unwrap().clone();
            position(app, &settings, hwnd.0);
        } else {
            failed(child.app_handle(), "configure-window", "WORK_POPUP_HWND_UNAVAILABLE", "Toast window handle unavailable");
        }
        let _ = initialized.try_send(());
    }).map_err(|e| e.to_string())?;
    result.recv().await.ok_or_else(|| "Toast window initialization cancelled".into())
}

fn require_toast<R: Runtime>(window: &Window<R>) -> Result<(), String> {
    if window.label() == TOASTS { Ok(()) } else { Err("Expected notification popup window".into()) }
}

fn settings<R: Runtime>(window: &Window<R>) -> PopupSettings {
    window.state::<State>().settings.lock().unwrap().clone()
}

fn update_position<R: Runtime>(app: &AppHandle<R>, reset: bool) {
    let settings = app.state::<State>().settings.lock().unwrap().clone();
    let Some(toast) = app.get_webview_window(TOASTS) else { return };
    let Ok(hwnd) = toast.hwnd() else {
        failed(app, "update-window", "WORK_POPUP_HWND_UNAVAILABLE", "Toast window handle unavailable");
        return;
    };
    succeeded(app, "update-window");
    if reset {
        let _ = toast.run_on_main_thread(menu::clear);
        apply_shape(app, hwnd.0, Vec::new(), &settings, true);
    } else if unsafe { IsWindowVisible(hwnd.0) } != 0 {
        position(app, &settings, hwnd.0);
    }
}

#[tauri::command]
pub fn desktop_notifications_settings<R: Runtime>(window: Window<R>, settings: PopupSettings) -> Result<(), String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    let state = window.state::<State>();
    let watch_failure = state.watch_failure.lock().unwrap().take();
    if let Some(cause) = watch_failure {
        failed(window.app_handle(), "watch-displays", "WORK_POPUP_DISPLAY_WATCH_FAILED", cause);
    }
    let mut current = state.settings.lock().unwrap();
    if *current != settings {
        let reset = current.generation != settings.generation;
        *current = settings;
        drop(current);
        update_position(window.app_handle(), reset);
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_notifications_ready<R: Runtime>(window: Window<R>) -> Result<(), String> {
    require_toast(&window)?;
    window.emit_to(EventTarget::webview_window(MAIN), "desktop-notifications-ready", ())
        .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ClientFailure {
    Listen,
    Ready,
    Region,
    Click,
}

#[tauri::command]
pub fn desktop_notifications_client_failure<R: Runtime>(window: Window<R>, failure: ClientFailure) -> Result<(), String> {
    require_toast(&window)?;
    let (operation, code, cause) = match failure {
        ClientFailure::Listen => ("listen-for-cards", "WORK_POPUP_STATE_LISTEN_FAILED", "Toast state listener registration rejected"),
        ClientFailure::Ready => ("signal-ready", "WORK_POPUP_READY_FAILED", "Readiness command rejected"),
        ClientFailure::Region => ("dispatch-region", "WORK_POPUP_REGION_DISPATCH_FAILED", "Native region command rejected"),
        ClientFailure::Click => ("dispatch-click", "WORK_POPUP_CLICK_DISPATCH_FAILED", "Native click command rejected"),
    };
    // Renderer reports are already scoped to a failure streak or a single click.
    let app = window.app_handle();
    emit_failure(app, self::failure(app, operation, code, cause));
    Ok(())
}

#[tauri::command]
pub fn desktop_notification_displays<R: Runtime>(window: Window<R>) -> Result<Vec<displays::Display>, String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    let app = window.app_handle();
    match displays::options(app) {
        Ok(options) => {
            succeeded(app, "list-displays");
            Ok(options)
        }
        Err(error) => {
            let cause = io_cause("Windows display numbers unavailable", &error);
            failed(app, "list-displays", "WORK_POPUP_DISPLAY_LIST_FAILED", cause);
            Err("WORK_POPUP_DISPLAY_LIST_FAILED".into())
        }
    }
}

#[tauri::command]
pub fn desktop_notifications_region<R: Runtime>(window: Window<R>, regions: Vec<CardRect>, generation: u32,
    entered: bool, menu_token: Option<u32>) -> Result<(), String> {
    require_toast(&window)?;
    let toast = window.clone();
    window.run_on_main_thread(move || {
        let settings = settings(&toast);
        if settings.generation != generation { return; }
        let app = toast.app_handle();
        let Ok(hwnd) = toast.hwnd() else {
            failed(app, "apply-region", "WORK_POPUP_HWND_UNAVAILABLE", "Toast window handle unavailable");
            return;
        };
        let shown = unsafe { IsWindowVisible(hwnd.0) } != 0;
        if !shown && !regions.is_empty() {
            if !position(app, &settings, hwnd.0) { return; }
        }
        // Showing orders the window itself; a card entering a visible stack needs one explicit raise.
        let raise = shown && entered && !regions.is_empty();
        let key = menu_token.filter(|_| !regions.is_empty()).map(|token| (generation, token));
        let notify = toast.clone();
        if let Err(error) = menu::update(hwnd.0, key, move |result| {
            close_menu(&notify, key, result);
        }) {
            close_menu(&toast, key, Err(error));
        }
        apply_shape(app, hwnd.0, regions, &settings, false);
        if raise { order_topmost(app, hwnd.0, settings.display); }
    }).map_err(|e| e.to_string())
}

fn close_menu<R: Runtime>(toast: &Window<R>, key: Option<(u32, u32)>, result: io::Result<()>) {
    let Some((generation, token)) = key else { return };
    if settings(toast).generation != generation { return; }
    let app = toast.app_handle();
    let message = serde_json::json!({ "generation": generation, "token": token });
    if toast.emit_to(EventTarget::webview_window(TOASTS), "desktop-notification-outside", message).is_err() {
        failed(app, "watch-menu", "WORK_POPUP_MENU_NOTIFY_FAILED", "Menu notification rejected");
    } else if let Err(error) = result {
        failed(app, "watch-menu", "WORK_POPUP_MENU_WATCH_FAILED", io_cause("Menu watch failed", &error));
    } else {
        succeeded(app, "watch-menu");
    }
}

fn order_topmost<R: Runtime>(app: &AppHandle<R>, hwnd: HWND, display: Option<u32>) {
    if unsafe { SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE) } != 0 {
        succeeded(app, "order-window");
        return;
    }
    let monitor = app.get_webview_window(TOASTS).and_then(|win| win.current_monitor().ok().flatten())
        .and_then(|monitor| monitor.name().and_then(|name| displays::display_name(name)));
    report(app, PopupFailure { operation: "order-window", code: "WORK_POPUP_ZORDER_FAILED",
        cause: win32_cause("SetWindowPos topmost"), display, monitor });
}

fn apply_shape<R: Runtime>(app: &AppHandle<R>, hwnd: HWND, regions: Vec<CardRect>, settings: &PopupSettings, reset: bool) {
    let display = settings.display;
    let count = regions.len();
    let hidden = || {
        let Ok(time) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) else { return };
        let _ = app.emit_to(EventTarget::webview_window(MAIN), "desktop-notification-observation",
            serde_json::json!({ "kind": "hidden", "at": time.as_millis() as u64,
                "generation": settings.generation, "regions": count, "reset": reset }));
    };
    match shape(hwnd, regions, hidden) {
        Ok(()) => succeeded(app, "apply-region"),
        Err(cause) => {
            let monitor = app.get_webview_window(TOASTS).and_then(|win| win.current_monitor().ok().flatten())
                .and_then(|monitor| monitor.name().and_then(|name| displays::display_name(name)));
            report(app, PopupFailure { operation: "apply-region", code: "WORK_POPUP_REGION_FAILED", cause, display, monitor });
        }
    }
}

fn shape(hwnd: HWND, cards: Vec<CardRect>, on_hidden: impl FnOnce()) -> Result<(), String> {
    let mut outer = RECT::default();
    let mut client = RECT::default();
    let mut origin = POINT::default();
    if unsafe { GetWindowRect(hwnd, &mut outer) == 0 || GetClientRect(hwnd, &mut client) == 0
        || ClientToScreen(hwnd, &mut origin) == 0 }
    {
        return Err("Could not read toast window and client bounds".into());
    }
    let x = origin.x - outer.left;
    let y = origin.y - outer.top;
    let has_cards = !cards.is_empty();
    let combined = Region::new(unsafe { CreateRectRgn(0, 0, 0, 0) }, "CreateRectRgn")?;
    for card in cards {
        let diameter = card.radius * 2;
        let part = Region::new(unsafe { CreateRoundRectRgn(x + card.left, y + card.top,
            x + card.right, y + card.bottom, diameter, diameter) }, "CreateRoundRectRgn")?;
        if unsafe { CombineRgn(combined.0, combined.0, part.0, RGN_OR) } == 0 {
            return Err("Could not combine card hit regions".into());
        }
    }
    let clip = Region::new(unsafe { CreateRectRgn(x, y, x + client.right, y + client.bottom) }, "CreateRectRgn")?;
    let kind = unsafe { CombineRgn(combined.0, combined.0, clip.0, RGN_AND) };
    let visible = match kind {
        0 => return Err("Could not clip card hit regions to the window".into()),
        NULLREGION => false,
        _ => true,
    };
    if unsafe { SetWindowRgn(hwnd, combined.0, 1) } == 0 {
        return Err("SetWindowRgn rejected the card hit region".into());
    }
    // The window manager owns the applied region and releases it on replacement or destruction.
    std::mem::forget(combined);
    let result = if has_cards && !visible { Err("All card bounds are outside the toast client area".into()) }
        else { Ok(()) };
    if (unsafe { IsWindowVisible(hwnd) } != 0) == visible { return result; }
    let visibility = if visible {
        // Tao can leave WS_EX_APPWINDOW set even after requesting skip_taskbar.
        let old = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
        let style = (old & !(WS_EX_APPWINDOW as isize))
            | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize;
        if old != style {
            unsafe { SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style); }
            if unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } != style {
                return Err("Could not apply nonactivating toast window style".into());
            }
        }
        SWP_SHOWWINDOW | SWP_FRAMECHANGED
    } else {
        SWP_HIDEWINDOW | SWP_NOZORDER
    };
    // Each display, including reuse after hiding, re-enters the top of the topmost band.
    if unsafe { SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0,
        SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | visibility) } == 0 {
        return Err(win32_cause(if visible { "SetWindowPos show" } else { "SetWindowPos hide" }));
    }
    if !visible && unsafe { IsWindowVisible(hwnd) } == 0 { on_hidden(); }
    result
}

#[tauri::command]
pub fn desktop_notifications_dismissing<R: Runtime>(window: Window<R>, event_id: String,
    generation: u32, remaining: u32, at: u64) -> Result<(), String> {
    require_toast(&window)?;
    window.emit_to(EventTarget::webview_window(MAIN), "desktop-notification-observation",
        serde_json::json!({ "kind": "dismiss", "eventId": event_id, "generation": generation,
            "remaining": remaining, "at": at })).map_err(|e| e.to_string())
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ToastClickIntent {
    Execute,
    CancelReservation,
    Dismiss,
}

#[tauri::command]
pub fn desktop_notifications_click<R: Runtime>(
    window: Window<R>, id: String, generation: u32, intent: ToastClickIntent,
) -> Result<(), String> {
    require_toast(&window)?;
    let toast = window.clone();
    window.run_on_main_thread(move || {
        let settings = settings(&toast);
        if settings.generation != generation { return; }
        let app = toast.app_handle();
        let Some(main) = app.get_webview_window(MAIN) else { return };
        let click = serde_json::json!({ "id": id, "generation": generation, "intent": intent });
        if main.emit_to(EventTarget::webview_window(MAIN), "desktop-notification-clicked", click).is_err() {
            emit_failure(app, failure(app, "send-click", "WORK_POPUP_CLICK_EVENT_FAILED", "Toast click event rejected"));
        }
    }).map_err(|e| e.to_string())
}


pub fn retire<R: Runtime>(app: &AppHandle<R>) {
    if let Some(toast) = app.get_webview_window(TOASTS) {
        let _ = toast.destroy();
    }
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == MAIN && matches!(event, WindowEvent::Destroyed) {
        retire(window.app_handle());
    }
}
