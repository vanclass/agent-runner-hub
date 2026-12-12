//! Isolated native-webdriver fixture. The process owner keeps this pipe
//! across loss of the WebDriver document. No WebView can issue pipe requests.
use tauri::{AppHandle, Manager};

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
                "replace" => crate::hub_view::replace(&app).and_then(|_| browser(&app)),
                _ => break,
            };
            println!("VIEW {}", serde_json::to_string(&result).unwrap());
        }
    });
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
