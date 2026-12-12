use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use crate::{project_management as project, workload_management as workload};

mod events;
mod recovery;
pub use recovery::{View, delivered, recover};

pub fn build<R: tauri::Runtime>(app: &AppHandle<R>, config: &tauri::utils::config::WindowConfig) -> tauri::Result<()> {
    let instance = app.state::<crate::hub_instance::Instance>();
    let mut builder = WebviewWindowBuilder::from_config(app, config)?
        .disable_drag_drop_handler()
        .initialization_script("window.__HUB_WEBVIEW2_FILE_DROP__ = true; window.__HUB_RENDER__ = null;");
    if instance.is_transient() {
        builder = builder.title(instance.title("AgentRunnerHub", "en"));
    }
    let main = instance.webview(builder).build()?;
    events::install(&main)?;
    crate::file_drop_windows::install(&main, config.use_https_scheme)?;
    crate::desktop_notifications::watch_displays(main);
    Ok(())
}

// Called from outside the event loop. Completion means a new native surface,
// never document readiness or successful session reconciliation.
fn rebuild<R: tauri::Runtime>(app: &AppHandle<R>, visible: bool) -> Result<(), String> {
    let showing = |label| app.get_webview_window(label).is_some_and(|w| w.is_visible().unwrap_or(false));
    let projects = showing(project::FEATURE.label);
    let workloads = showing(workload::FEATURE.label);
    if let Some(main) = app.get_webview_window("main") {
        let (destroyed, received) = std::sync::mpsc::channel();
        main.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) { let _ = destroyed.send(()); }
        });
        main.destroy().map_err(|e| e.to_string())?;
        received.recv_timeout(std::time::Duration::from_secs(30)).map_err(|e| e.to_string())?;
    }
    // Queue from the worker after Destroyed. Tauri unregisters the window
    // after calling its handlers. COM and subclass setup must run on the UI thread.
    let (tx, rx) = std::sync::mpsc::channel();
    let host = app.clone();
    app.run_on_main_thread(move || {
        let result = host.config().app.windows.iter().find(|c| c.label == "main")
            .ok_or_else(|| "Missing Hub window configuration".to_string())
            .and_then(|config| {
                let mut config = config.clone();
                config.visible = visible;
                config.focus = false;
                build(&host, &config).map_err(|e| e.to_string())
            });
        let _ = tx.send(result);
    }).map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())??;
    // Main destruction retires the old auxiliary controls. Restore visible
    // management surfaces through their owner without replaying destinations.
    tauri::async_runtime::block_on(async {
        if projects && app.state::<project::ProjectWindow>().restore(app, project::FEATURE).await.is_err() {
            recovery::log(app, "HUB_VIEW_AUXILIARY_FAILED", "Project Management".into(), "Reopen from Hub");
        }
        if workloads && app.state::<workload::WorkloadWindow>().restore(app, workload::FEATURE).await.is_err() {
            recovery::log(app, "HUB_VIEW_AUXILIARY_FAILED", "Workload Management".into(), "Reopen from Hub");
        }
    });
    Ok(())
}
