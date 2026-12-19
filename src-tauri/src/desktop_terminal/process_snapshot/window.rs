use super::Monitor;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}};
use tauri::{ipc::Channel, Manager, Runtime, State, WebviewWindow, Window};

pub(crate) const LABEL: &str = "process-management";

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Display {
    language: String,
    theme: String,
    tabs: Vec<Tab>,
    settings: ViewSettings,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ViewSettings {
    interval: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    metric: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    direction: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Tab {
    id: String,
    name: String,
}

impl Display {
    fn title<R: Runtime>(&self, window: &Window<R>) -> String {
        let base = if self.language == "ko" { "프로세스 관리" } else { "Process Management" };
        window.state::<crate::hub_instance::Instance>().title(base, &self.language)
    }
}

#[derive(Default)]
struct Projection {
    display: Option<Display>,
    listener: Option<Channel<Display>>,
    changes: Option<Channel<ViewSettings>>,
    activity: Option<Channel<bool>>,
    active: Option<bool>,
}

#[derive(Default)]
pub(crate) struct ProcessWindow {
    projection: Mutex<Projection>,
    opening: tauri::async_runtime::Mutex<()>,
    sequence: AtomicU64,
    exiting: AtomicBool,
}

pub(crate) fn destroyed<R: Runtime>(window: &Window<R>) {
    let state = window.state::<ProcessWindow>();
    match window.label() {
        LABEL => {
            let mut projection = state.projection.lock().unwrap();
            projection.listener = None;
            projection.changes = None;
            projection.activity = None;
            projection.active = None;
            window.state::<Arc<Monitor>>().retire();
        }
        "main" => {
            state.exiting.store(true, Ordering::Release);
            window.state::<Arc<Monitor>>().retire();
            if let Some(view) = window.get_webview_window(LABEL) {
                let _ = view.destroy();
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub(crate) fn hub_process_update<R: Runtime>(
    window: Window<R>, state: State<'_, ProcessWindow>, display: Display,
) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    let listener = {
        let mut projection = state.projection.lock().unwrap();
        projection.display = Some(display.clone());
        projection.listener.clone()
    };
    if let Some(listener) = listener {
        if let Some(view) = window.get_webview_window(LABEL) {
            view.set_title(&display.title(&window)).map_err(|e| e.to_string())?;
            listener.send(display).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub(crate) fn sync_activity<R: Runtime>(window: &Window<R>) {
    if window.label() != LABEL { return; }
    let (Ok(visible), Ok(minimized)) = (window.is_visible(), window.is_minimized()) else { return };
    set_active(&window.state::<ProcessWindow>(), visible && !minimized);
}

fn set_active(state: &ProcessWindow, active: bool) {
    let listener = {
        let mut projection = state.projection.lock().unwrap();
        if projection.active == Some(active) { return; }
        projection.active = Some(active);
        projection.activity.clone()
    };
    if let Some(listener) = listener {
        let _ = listener.send(active);
    }
}

#[tauri::command]
pub(crate) fn hub_process_subscribe<R: Runtime>(
    window: Window<R>, state: State<'_, ProcessWindow>, listener: Channel<Display>,
    activity: Channel<bool>,
) -> Result<(), String> {
    if window.label() != LABEL { return Err("Expected process window".into()); }
    let display = {
        let mut projection = state.projection.lock().unwrap();
        projection.listener = Some(listener.clone());
        projection.activity = Some(activity);
        projection.active = None;
        projection.display.clone().ok_or("Missing Hub display")?
    };
    sync_activity(&window);
    window.set_title(&display.title(&window)).map_err(|e| e.to_string())?;
    listener.send(display).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn hub_process_settings<R: Runtime>(
    window: Window<R>, state: State<'_, ProcessWindow>, settings: ViewSettings,
) -> Result<(), String> {
    if window.label() != LABEL { return Err("Expected process window".into()); }
    let changes = state.projection.lock().unwrap().changes.clone().ok_or("Missing Hub listener")?;
    changes.send(settings).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn hub_process_open<R: Runtime>(
    window: Window<R>, state: State<'_, ProcessWindow>, monitor: State<'_, Arc<Monitor>>,
    changes: Channel<ViewSettings>,
) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    let _opening = state.opening.lock().await;
    state.projection.lock().unwrap().changes = Some(changes);
    if state.exiting.load(Ordering::Acquire) { return Err("Hub is exiting".into()); }
    let view = match window.get_webview_window(LABEL) {
        Some(existing) => existing,
        None => {
            let display = state.projection.lock().unwrap().display.clone().ok_or("Missing Hub display")?;
            let generation = state.sequence.fetch_add(1, Ordering::Relaxed).to_string();
            monitor.start(generation.clone());
            crate::management_window::build(window.app_handle(), LABEL, &format!("{LABEL}={generation}"),
                display.title(&window), (820., 620.), (500., 400.)).inspect_err(|_| monitor.retire())?
        }
    };
    if state.exiting.load(Ordering::Acquire) {
        let _ = view.destroy();
        return Err("Hub is exiting".into());
    }
    #[cfg(windows)]
    crate::hub_window::activate(&view).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    view.unminimize().and_then(|_| view.show()).and_then(|_| view.set_focus()).map_err(|e| e.to_string())?;
    set_active(&state, true);
    Ok(())
}

#[tauri::command]
pub(crate) async fn hub_process_pin<R: Runtime>(
    window: WebviewWindow<R>, pinned: Option<bool>,
) -> Result<bool, String> {
    if window.label() != LABEL { return Err("Expected process window".into()); }
    if let Some(value) = pinned {
        window.set_always_on_top(value).map_err(|e| e.to_string())?;
    }
    #[cfg(windows)]
    {
        // Keep Tao's flags in sync for subsequent frame changes. Its asynchronous
        // position request and style rewrite alone don't confirm a Z-order move.
        let (send, receive) = std::sync::mpsc::channel();
        window.clone().run_on_main_thread(move || {
            let _ = send.send(apply_pin(&window, pinned));
        }).map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            receive.recv_timeout(crate::window_activation::ACTIVATION_WAIT)
                .map_err(|e| e.to_string())?
        }).await.map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "macos")]
    window.is_always_on_top().map_err(|e| e.to_string())
}

#[cfg(windows)]
fn apply_pin<R: Runtime>(window: &WebviewWindow<R>, pinned: Option<bool>) -> Result<bool, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOOWNERZORDER, WS_EX_TOPMOST,
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    if let Some(value) = pinned {
        let order = if value { HWND_TOPMOST } else { HWND_NOTOPMOST };
        // Move this root alone. Without NOOWNERZORDER a successful request
        // can leave the window in the ordinary band on Windows.
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER;
        if unsafe { SetWindowPos(hwnd, order, 0, 0, 0, 0, flags) } == 0 {
            return Err(format!("SetWindowPos: {}", std::io::Error::last_os_error()));
        }
    }
    let style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) };
    if style == 0 { return Err("Process window style unavailable".into()); }
    Ok(style as u32 & WS_EX_TOPMOST != 0)
}
