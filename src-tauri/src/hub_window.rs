use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewWindow, Window, WindowEvent,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SetForegroundWindow;

pub const MAIN: &str = "main";
const TRAY: &str = "hub";
const TOOLTIP: &str = "AgentRunnerHub";
const OPEN: &str = "hub-open";
const EXIT: &str = "hub-exit";
const EXIT_REQUESTED: &str = "hub-exit-requested";
const TRAY_ERROR: &str = "hub-tray-error";

#[tauri::command]
pub fn configure_hub_tray<R: Runtime>(window: Window<R>, language: String) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("The Hub tray belongs to the main window".into());
    }
    let (open, exit) = match language.as_str() {
        "en" => ("Open Hub", "Exit"),
        "ko" => ("허브 열기", "종료"),
        _ => return Err("Unsupported Hub tray language".into()),
    };
    configure(window.app_handle(), open, exit)
        .map_err(|error| format!("Could not set up the Hub tray: {error}"))
}

fn configure<R: Runtime>(app: &AppHandle<R>, open: &str, exit: &str) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, OPEN, open, true, None::<&str>)?;
    let exit = MenuItem::with_id(app, EXIT, exit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &exit])?;
    let tray = if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_menu(Some(menu))?;
        tray
    } else {
        let icon = app.default_window_icon().ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "Hub application icon is missing")
        })?;
        TrayIconBuilder::with_id(TRAY)
            .icon(icon.clone())
            .tooltip(TOOLTIP)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                OPEN => open_hub(app),
                EXIT => {
                    if let Err(error) = app.emit_to(EventTarget::webview_window(MAIN), EXIT_REQUESTED, ()) {
                        report(app, format!("Could not request Hub exit: {error}"));
                    }
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                    open_hub(tray.app_handle());
                }
            })
            .build(app)?
    };
    tray.set_tooltip(Some(TOOLTIP))
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if let Err(error) = hide(window) {
                let _ = window.show();
                report(app, format!("Could not hide the Hub to the tray: {error}"));
            }
        }
        WindowEvent::Destroyed => {
            drop(app.remove_tray_by_id(TRAY));
        }
        _ => {}
    }
}

fn hide<R: Runtime>(window: &Window<R>) -> Result<(), String> {
    let tray = window.app_handle().tray_by_id(TRAY).ok_or("The Hub tray is unavailable")?;
    // The tray builder can succeed before Explorer has registered the icon.
    tray.set_tooltip(Some(TOOLTIP))
        .map_err(|error| format!("The Hub tray icon is unavailable ({error})"))?;
    window.hide().map_err(|error| error.to_string())?;
    if window.is_visible().map_err(|error| error.to_string())? {
        return Err("The Hub window is still visible".into());
    }
    Ok(())
}

fn open_hub<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window(MAIN) {
        if let Err(error) = activate(&main) {
            report(app, format!("Could not open the Hub: {error}"));
        }
    }
}

#[tauri::command]
pub fn activate_hub<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    if window.label() != MAIN { return Err("Expected Hub window".into()); }
    activate(&window).map_err(|e| e.to_string())
}

pub fn activate<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    if !window.is_visible()? {
        window.show()?;
    }
    if window.is_minimized()? {
        window.unminimize()?;
    }
    unsafe { SetForegroundWindow(window.hwnd()?.0); }
    Ok(())
}

fn report<R: Runtime>(app: &AppHandle<R>, message: String) {
    eprintln!("{message}");
    let _ = app.emit_to(EventTarget::webview_window(MAIN), TRAY_ERROR, message);
}
