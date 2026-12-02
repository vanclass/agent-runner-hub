#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod desktop_terminal;
#[cfg(all(feature = "desktop-terminal", windows))]
mod desktop_work_toasts;
#[cfg(all(feature = "desktop-terminal", windows))]
mod hub_window;
#[cfg(all(feature = "desktop-terminal", windows))]
mod project_management;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod hub_log;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod image_validation;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod local_preview;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod notification_sounds;

#[cfg(all(feature = "native-webdriver", not(debug_assertions)))]
compile_error!("native-webdriver is restricted to dedicated debug test builds");

#[cfg(all(feature = "native-webdriver", debug_assertions, target_os = "macos"))]
mod native_automation_macos;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(feature = "native-webdriver", debug_assertions, any(target_os = "windows", target_os = "macos")))]
    let probe_port = {
        let port: u16 = std::env::var("TAURI_WEBDRIVER_PORT")
            .expect("native-webdriver requires an explicit isolated probe port")
            .parse().expect("invalid native probe port");
        assert_ne!(port, 0, "native probe port must be nonzero");
        let config = context.config();
        assert!(config.app.app_directories_override.is_some(), "native probe requires isolated app data");
        let presentation = std::env::var("HUB_NATIVE_PRESENTATION");
        let visible_at_creation = cfg!(target_os = "windows")
            && presentation.as_deref() == Ok("visible-at-creation");
        let focus_required = visible_at_creation
            || (cfg!(target_os = "windows") && presentation.as_deref() == Ok("focus-required"));
        assert!(config.app.windows.iter().all(|w| w.visible == visible_at_creation && !w.focus
            && (if focus_required { w.label == "main" && w.focusable } else { !w.focusable })),
            "native probe window must match the selected visibility and focusability and start unfocused");
        port
    };
    // runner-desktop-integration-v1: optional integrations share this existing builder.
    let builder = tauri::Builder::default();
    #[cfg(all(feature = "native-webdriver", debug_assertions, any(target_os = "windows", target_os = "macos")))]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init_with_port(probe_port));
    #[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
    let builder = desktop_terminal::configure(builder).setup(|app| {
        use tauri::Manager;
        #[cfg(windows)]
        if let Some(main) = app.get_webview_window("main") {
            desktop_work_toasts::watch_displays(main);
        }
        if let Ok(path) = app.path().app_local_data_dir() {
            let _ = notification_sounds::initialize(&path);
        }
        Ok(())
    });
    #[cfg(all(feature = "native-io", any(target_os = "windows", target_os = "macos")))]
    let builder = builder.plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(all(feature = "native-webdriver", debug_assertions, target_os = "macos"))]
    {
        builder.activate_ignoring_other_apps(false)
            .build(context).expect("Native test application build failed")
            .run(|app, event| {
                if matches!(event, tauri::RunEvent::Ready) { native_automation_macos::ready(app); }
            });
    }
    #[cfg(all(feature = "desktop-terminal", windows))]
    builder.build(context).expect("Web App native runtime failed").run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            project_management::shutdown(app);
        }
    });
    #[cfg(not(any(
        all(feature = "desktop-terminal", windows),
        all(feature = "native-webdriver", debug_assertions, target_os = "macos")
    )))]
    builder
        .run(context)
        .expect("Web App native runtime failed");
}
