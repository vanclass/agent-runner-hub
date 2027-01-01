use tauri::{Emitter, Manager, Runtime, WebviewWindow, WebviewWindowBuilder, WebviewUrl};

pub const LABEL: &str = "video-editor";

#[tauri::command]
pub async fn show_video_editor<R: Runtime>(
    window: WebviewWindow<R>, root: Option<String>, language: String, theme: String,
) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub".into()); }
    let app = window.app_handle();
    let config = serde_json::json!({ "root": root, "language": language, "theme": theme });
    let error = |e: tauri::Error| e.to_string();
    let editor = if let Some(editor) = app.get_webview_window(LABEL) {
        editor.emit_to(LABEL, "video-restore", config).map_err(error)?;
        editor
    } else {
        let editor = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
            .title("Video Editor").inner_size(1000., 700.).min_inner_size(440., 360.)
            .visible(false).disable_drag_drop_handler()
            .initialization_script(format!("window.__VIDEO_EDITOR__ = {config}; window.__HUB_WEBVIEW2_FILE_DROP__ = true;"))
            .build().map_err(error)?;
        if let Err(e) = crate::file_drop_windows::install(&editor, false) {
            let _ = editor.destroy();
            return Err(e.to_string());
        }
        editor
    };
    if editor.is_minimized().map_err(error)? { editor.unminimize().map_err(error)?; }
    editor.show().map_err(error)?;
    editor.set_focus().map_err(error)
}
