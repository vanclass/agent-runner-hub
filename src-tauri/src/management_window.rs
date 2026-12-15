use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub(crate) fn build<R: Runtime>(
    app: &AppHandle<R>, label: &str, route: &str, title: String,
    size: (f64, f64), minimum: (f64, f64),
) -> Result<WebviewWindow<R>, String> {
    let builder = WebviewWindowBuilder::new(app, label,
        WebviewUrl::App(format!("index.html?{route}").into()))
        .title(title).inner_size(size.0, size.1)
        .min_inner_size(minimum.0, minimum.1)
        .visible(false).focused(false).decorations(true).resizable(true);
    app.state::<crate::hub_instance::Instance>().webview(builder).build().map_err(|e| e.to_string())
}
