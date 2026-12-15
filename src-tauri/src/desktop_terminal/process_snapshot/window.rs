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
pub(crate) async fn hub_process_open<R: Runtime>(
    window: Window<R>, state: State<'_, ProcessWindow>, monitor: State<'_, Arc<Monitor>>,
) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    let _opening = state.opening.lock().await;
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
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongW, GWL_EXSTYLE, WS_EX_TOPMOST};
        // Tao queues an asynchronous SetWindowPos. Observe the actual style without
        // repeating the setter or blocking the UI thread while the change settles.
        tauri::async_runtime::spawn_blocking(move || {
            let deadline = std::time::Instant::now() + crate::window_activation::ACTIVATION_WAIT;
            loop {
                let hwnd = window.hwnd().map_err(|e| e.to_string())?;
                let style = unsafe { GetWindowLongW(hwnd.0, GWL_EXSTYLE) };
                let actual = style as u32 & WS_EX_TOPMOST != 0;
                if pinned.is_none() || pinned == Some(actual) || std::time::Instant::now() >= deadline {
                    return Ok(actual);
                }
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
        }).await.map_err(|error| error.to_string())?
    }
    #[cfg(target_os = "macos")]
    window.is_always_on_top().map_err(|e| e.to_string())
}
