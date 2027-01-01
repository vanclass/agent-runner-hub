use serde::Deserialize;
use serde_json::json;
use std::path::PathBuf;
#[cfg(all(target_arch = "x86_64", feature = "native-io"))]
use std::sync::Arc;
#[cfg(all(target_arch = "x86_64", feature = "native-io"))]
use tauri::Manager;
use tauri::WebviewWindow;
use webview2_com::{
    CoTaskMemPWSTR, CoTaskMemRef, WebMessageReceivedEventHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs,
        ICoreWebView2WebMessageReceivedEventArgs2,
    },
};
use windows::core::{Interface, PWSTR};

#[derive(Deserialize)]
#[serde(tag = "kind")]
enum Message {
    #[serde(rename = "hub-file-drop")]
    Drop { id: u32 },
    #[serde(rename = "hub-file-drop-clear")]
    Clear,
}

pub fn install<R: tauri::Runtime>(window: &WebviewWindow<R>, https: bool) -> tauri::Result<()> {
    let origin = if https { "https://tauri.localhost" } else { "http://tauri.localhost" };
    #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
    let editor = (window.label() == crate::video_editor::window::LABEL
        || window.try_state::<crate::video_editor::standalone::Launch>().is_some())
        .then(|| window.state::<Arc<crate::video_editor::Editor>>().inner().clone());

    window.with_webview(move |view| unsafe {
        let result = (|| -> windows::core::Result<()> {
            let core = view.controller().CoreWebView2()?;
            // WebView2 owns this registration. The handler holds neither the controller nor
            // the window, so disposing the WebView releases it without a reference cycle.
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut source = PWSTR::null();
                args.Source(&mut source)?;
                let source = webview2_com::take_pwstr(source);
                if !tauri::Url::parse(&source).is_ok_and(|url| url.origin().ascii_serialization() == origin) {
                    return Ok(());
                }

                let mut raw = PWSTR::null();
                if args.TryGetWebMessageAsString(&mut raw).is_err() { return Ok(()) }
                let raw = webview2_com::take_pwstr(raw);
                let Ok(message) = serde_json::from_str::<Message>(&raw) else { return Ok(()) };
                let id = match message {
                    Message::Clear => {
                        #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
                        if let Some(editor) = &editor { editor.record_file_drop(&[]); }
                        return Ok(());
                    }
                    Message::Drop { id } => id,
                };

                let paths = file_paths(&args);
                #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
                if let Some(editor) = &editor { editor.record_file_drop(paths.as_deref().unwrap_or_default()); }
                let json = json!({ "kind": "hub-file-drop-result", "id": id, "paths": paths }).to_string();
                let json = CoTaskMemPWSTR::from(json.as_str());
                let json = CoTaskMemRef::from(&json);
                sender.PostWebMessageAsJson(*json.as_pcwstr())
            }));
            let mut registration = 0;
            core.add_WebMessageReceived(&handler, &mut registration)
        })();
        if let Err(error) = result {
            eprintln!("Windows file drop registration failed: {error}");
        }
    })
}

unsafe fn file_paths(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Option<Vec<PathBuf>> {
    let collection = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().ok()?.AdditionalObjects().ok()?;
    let mut count = 0;
    collection.Count(&mut count).ok()?;
    if count == 0 { return None }
    (0..count).map(|index| {
        let file = collection.GetValueAtIndex(index).ok()?.cast::<ICoreWebView2File>().ok()?;
        let mut path = PWSTR::null();
        file.Path(&mut path).ok()?;
        let path = PathBuf::from(webview2_com::take_pwstr(path));
        path.is_absolute().then_some(path)
    }).collect()
}
