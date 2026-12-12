use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use std::sync::Mutex;

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Running,
    Replacing,
    Failed,
    Shutdown,
}

#[derive(Default)]
pub struct View(Mutex<Phase>);

impl View {
    pub fn preserving(&self) -> bool {
        !matches!(*self.0.lock().unwrap(), Phase::Shutdown)
    }

    pub fn shutdown<R: tauri::Runtime>(&self, app: &AppHandle<R>) -> Result<(), String> {
        let main = app.get_webview_window("main").ok_or("Hub view is unavailable")?;
        {
            let mut phase = self.0.lock().unwrap();
            if *phase != Phase::Running { return Err("Hub view is changing".into()); }
            *phase = Phase::Shutdown;
        }
        main.destroy().map_err(|error| {
            *self.0.lock().unwrap() = Phase::Running;
            error.to_string()
        })
    }
}

pub fn build(app: &AppHandle, config: &tauri::utils::config::WindowConfig) -> tauri::Result<()> {
    let instance = app.state::<crate::hub_instance::Instance>();
    let mut builder = WebviewWindowBuilder::from_config(app, config)?
        .disable_drag_drop_handler()
        .initialization_script("window.__HUB_WEBVIEW2_FILE_DROP__ = true;");
    if instance.is_transient() {
        builder = builder.title(instance.title("AgentRunnerHub", "en"));
    }
    let main = instance.webview(builder).build()?;
    crate::file_drop_windows::install(&main, config.use_https_scheme)?;
    crate::desktop_notifications::watch_displays(main);
    Ok(())
}

// Called from outside the event loop. Completion means a new native surface,
// never document readiness or successful session reconciliation.
pub fn replace(app: &AppHandle) -> Result<(), String> {
    let view = app.state::<View>();
    {
        let mut phase = view.0.lock().unwrap();
        if !matches!(*phase, Phase::Running | Phase::Failed) {
            return Err("Hub view is changing".into());
        }
        *phase = Phase::Replacing;
    }
    let result = rebuild(app);
    *view.0.lock().unwrap() = if result.is_ok() { Phase::Running } else { Phase::Failed };
    result
}

fn rebuild(app: &AppHandle) -> Result<(), String> {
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
            .and_then(|config| build(&host, config).map_err(|e| e.to_string()));
        let _ = tx.send(result);
    }).map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}
