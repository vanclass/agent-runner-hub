use crate::window_activation::{ActivationError, Foreground, ACTIVATION_WAIT};
use std::{sync::atomic::{AtomicBool, Ordering}, time::Instant};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, EventTarget, Manager, Runtime, State, WebviewWindow, Window, WindowEvent,
};

pub const MAIN: &str = "main";
const TRAY: &str = "hub";
const TOOLTIP: &str = "AgentRunnerHub";
const OPEN: &str = "hub-open";
const EXIT: &str = "hub-exit";
const EXIT_REQUESTED: &str = "hub-exit-requested";
const TRAY_ERROR: &str = "hub-tray-error";

#[derive(Default)]
pub struct CloseToTray(AtomicBool);

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloseBehavior {
    Exit,
    Tray,
}

#[tauri::command]
pub fn configure_hub_tray<R: Runtime>(
    window: Window<R>,
    language: String,
    close_behavior: Option<CloseBehavior>,
    close_to_tray: State<'_, CloseToTray>,
) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("The Hub tray belongs to the main window".into());
    }
    let (open, exit) = match language.as_str() {
        "en" => ("Open Hub", "Exit"),
        "ko" => ("허브 열기", "종료"),
        _ => return Err("Unsupported Hub tray language".into()),
    };
    close_to_tray.0.store(matches!(close_behavior, Some(CloseBehavior::Tray)), Ordering::Relaxed);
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
        let tray_image = if app.state::<crate::hub_instance::Instance>().is_transient() {
            transient_tray_image(icon)
        } else {
            icon.clone()
        };
        TrayIconBuilder::with_id(TRAY)
            .icon(tray_image)
            .tooltip(TOOLTIP)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                OPEN => open_hub(app),
                EXIT => request_exit(app),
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

fn transient_tray_image(original: &Image<'_>) -> Image<'static> {
    let (width, height) = (original.width(), original.height());
    let mut rgba = original.rgba().to_vec();
    if width != 0 && height != 0 {
        let short_edge = i64::from(width.min(height));
        let radius = short_edge / 12;
        let inset = short_edge / 16;
        let cx = i64::from(width) - 1 - inset - radius;
        let cy = i64::from(height) - 1 - inset - radius;
        for y in cy - radius..=cy + radius {
            for x in cx - radius..=cx + radius {
                if (x - cx).pow(2) + (y - cy).pow(2) <= radius.pow(2) {
                    let offset = (y as usize * width as usize + x as usize) * 4;
                    rgba[offset..offset + 4].fill(255);
                }
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

fn request_exit<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit_to(EventTarget::webview_window(MAIN), EXIT_REQUESTED, ()) {
        report(app, format!("Could not request Hub exit: {error}"));
    }
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if !app.state::<CloseToTray>().0.load(Ordering::Relaxed) {
                request_exit(app);
            } else if let Err(error) = hide(window) {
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

#[derive(serde::Serialize)]
pub struct HubActivationFailure {
    cause: String,
    departed: bool,
}

impl From<ActivationError> for HubActivationFailure {
    fn from(error: ActivationError) -> Self {
        Self { cause: error.to_string(), departed: matches!(error, ActivationError::Departed) }
    }
}

#[tauri::command]
pub async fn activate_hub<R: Runtime>(window: WebviewWindow<R>, foreground: Option<String>)
    -> Result<String, HubActivationFailure> {
    if window.label() != MAIN {
        return Err(ActivationError::Failed("Expected Hub window".into()).into());
    }
    let expected = foreground.as_deref().and_then(|id| id.parse().ok());
    tauri::async_runtime::spawn_blocking(move || activate_with_foreground(&window, expected))
        .await.map_err(|_| ActivationError::Failed("Hub activation worker did not complete".into()))?
        .map_err(Into::into)
}

pub fn activate<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    activate_with_foreground(window, None).map(|_| ())
        .map_err(|error| std::io::Error::other(error.to_string()).into())
}

fn activate_with_foreground<R: Runtime>(window: &WebviewWindow<R>, expected: Option<isize>)
    -> Result<String, ActivationError> {
    let mut foreground = Foreground::new(expected);
    let deadline = Instant::now() + ACTIVATION_WAIT;
    let restore_error = |error| ActivationError::Failed(format!("Hub window restoration failed ({error})"));
    let hwnd = window.hwnd().map_err(restore_error)?.0;
    foreground.ready(hwnd, deadline)?;
    if !window.is_visible().map_err(restore_error)? {
        window.show().map_err(restore_error)?;
    }
    if window.is_minimized().map_err(restore_error)? {
        foreground.ready(hwnd, deadline)?;
        window.unminimize().map_err(restore_error)?;
    }
    foreground.restored(hwnd, deadline)?;
    foreground.activate(hwnd, deadline)?;
    Ok((hwnd as isize).to_string())
}

fn report<R: Runtime>(app: &AppHandle<R>, message: String) {
    eprintln!("{message}");
    let _ = app.emit_to(EventTarget::webview_window(MAIN), TRAY_ERROR, message);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_tray_image_copies_pixels_and_adds_one_white_dot() {
        let (width, height) = (32, 40);
        let pixels: Vec<u8> = (0..width * height * 4).map(|i| (i % 251) as u8).collect();
        let original = Image::new_owned(pixels.clone(), width, height);
        let transient = transient_tray_image(&original);
        assert_eq!((transient.width(), transient.height()), (width, height));
        assert_eq!(original.rgba(), pixels);

        let mut changed = Vec::new();
        for (i, (before, after)) in pixels.chunks_exact(4).zip(transient.rgba().chunks_exact(4)).enumerate() {
            if before != after {
                assert_eq!(after, [255; 4]);
                changed.push((i % width as usize, i / width as usize));
            }
        }
        assert_eq!(changed, [
            (27, 33), (26, 34), (27, 34), (28, 34), (25, 35), (26, 35), (27, 35),
            (28, 35), (29, 35), (26, 36), (27, 36), (28, 36), (27, 37),
        ]);
    }
}
