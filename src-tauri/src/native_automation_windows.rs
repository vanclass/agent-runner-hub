//! Isolated native-webdriver fixture. The process owner keeps this pipe
//! across loss of the WebDriver document. No WebView can issue pipe requests.
use tauri::{menu::ContextMenu, AppHandle, Manager};

// Read the actual installed Windows menu and route its command ID through
// the tray HWND. No shared pointer, desktop focus or synthetic app event.
fn menu(app: &AppHandle, action: &str) -> Result<serde_json::Value, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let tray = app.tray_by_id("hub").ok_or("Missing tray")?;
    let hwnd = tray.with_inner_tray_icon(|icon| icon.window_handle() as isize).map_err(|e| e.to_string())?;
    let menu = app.state::<crate::hub_window::Status<tauri::Wry>>().menu.hpopupmenu()
        .map_err(|e| e.to_string())? as HMENU;
    let mut rows = Vec::new();
    unsafe {
        for i in 0..GetMenuItemCount(menu) {
            let mut text = [0u16; 512];
            let len = GetMenuStringW(menu, i as u32, text.as_mut_ptr(), text.len() as i32, MF_BYPOSITION);
            rows.push(String::from_utf16_lossy(&text[..len as usize]));
        }
    }
    if action != "tray" {
        let index = rows.iter().position(|text| matches!((action, text.as_str()),
            ("recover", "Recover Hub UI" | "허브 화면 복구") | ("open", "Open Hub" | "허브 열기")
            | ("exit", "Exit" | "종료"))).ok_or("Missing tray command")?;
        unsafe {
            let id = GetMenuItemID(menu, index as i32);
            if id == u32::MAX || PostMessageW(hwnd as _, WM_COMMAND, id as usize, 0) == 0 {
                return Err("Tray action unavailable".into());
            }
        }
    }
    Ok(serde_json::json!({"rows":rows, "hwnd":hwnd,
        "epoch":crate::desktop_terminal::document_epoch(app),
        "stage":app.state::<crate::hub_view::View>().status()}))
}

pub fn start(app: &AppHandle) {
    if std::env::var_os("HUB_PROBE_VIEW_PIPE").is_none() { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let result = match line.as_str() {
                "activity" => {
                    let activity = crate::desktop_terminal::session_activity(&app);
                    println!("VIEW {}", serde_json::json!({ "Ok": activity }));
                    continue;
                }
                "browser" => browser(&app),
                "tray" | "recover" | "open" | "exit" => {
                    let result = menu(&app, line.as_str());
                    println!("VIEW {}", serde_json::to_string(&result).unwrap());
                    continue;
                }
                "crash" | "blank" | "is-blank" => renderer(&app, line),
                _ => break,
            };
            println!("VIEW {}", serde_json::to_string(&result).unwrap());
        }
    });
}

// WebView2's built-in crash page targets just this document's renderer.
fn renderer(app: &AppHandle, action: String) -> Result<u32, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.get_webview_window("main").ok_or("Missing WebView")?.with_webview(move |view| unsafe {
        let result = view.controller().CoreWebView2().and_then(|core| {
            match action.as_str() {
                "blank" => core.NavigateToString(windows::core::w!("<title>Controlled absence</title>")).map(|_| 1),
                "is-blank" => {
                    let mut url = windows::core::PWSTR::null();
                    core.Source(&mut url)?;
                    Ok(u32::from(webview2_com::take_pwstr(url) == "about:blank"))
                }
                _ => core.Navigate(windows::core::w!("edge://crash")).map(|_| 1),
            }
        });
        let _ = tx.send(result.map_err(|e| e.to_string()));
    }).map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

fn browser(app: &AppHandle) -> Result<u32, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.get_webview_window("main").ok_or("Missing WebView")?.with_webview(move |view| unsafe {
        let mut pid = 0;
        let result = view.controller().CoreWebView2().and_then(|core| core.BrowserProcessId(&mut pid));
        let _ = tx.send(result.map(|_| pid).map_err(|e| e.to_string()));
    }).map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}
