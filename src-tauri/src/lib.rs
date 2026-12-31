#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod desktop_terminal;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod desktop_folder;
#[cfg(all(feature = "desktop-terminal", windows))]
mod desktop_notifications;
#[cfg(all(feature = "desktop-terminal", windows))]
mod file_drop_windows;
#[cfg(all(feature = "desktop-terminal", windows))]
mod work_completion_url;
#[cfg(all(feature = "desktop-terminal", windows))]
mod hub_window;
#[cfg(all(feature = "desktop-terminal", windows))]
mod hub_view;
#[cfg(all(feature = "desktop-terminal", windows, debug_assertions, feature = "native-webdriver"))]
mod native_automation_windows;
#[cfg(all(feature = "desktop-terminal", windows))]
mod window_activation;
#[cfg(all(feature = "desktop-terminal", windows))]
mod project_management;
#[cfg(all(feature = "desktop-terminal", windows))]
mod workload_management;
#[cfg(all(windows, target_arch = "x86_64", feature = "desktop-terminal", feature = "native-io"))]
mod video_editor;
#[cfg(all(feature = "desktop-terminal", windows))]
mod management_desktop;
#[cfg(all(feature = "desktop-terminal", windows))]
mod external_work;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod hub_log;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod hub_instance;
#[cfg(all(feature = "desktop-terminal", any(windows, target_os = "macos")))]
mod management_window;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod image_validation;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod local_preview;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod local_reference;
#[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
mod notification_sounds;

#[cfg(all(feature = "native-webdriver", not(debug_assertions)))]
compile_error!("native-webdriver is restricted to dedicated debug test builds");

#[cfg(all(feature = "native-webdriver", debug_assertions, target_os = "macos"))]
mod native_automation_macos;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(windows, target_arch = "x86_64", feature = "desktop-terminal", feature = "native-io"))]
    let launch = video_editor::standalone::selection(std::env::args_os().skip(1));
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
    #[cfg(all(windows, target_arch = "x86_64", feature = "desktop-terminal", feature = "native-io"))]
    let builder = video_editor::configure(builder);
    #[cfg(all(feature = "native-webdriver", debug_assertions, any(target_os = "windows", target_os = "macos")))]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init_with_port(probe_port));
    #[cfg(all(windows, target_arch = "x86_64", feature = "desktop-terminal", feature = "native-io"))]
    if let Some(path) = launch {
        return video_editor::standalone::run(builder, context, path);
    }
    #[cfg(all(feature = "desktop-terminal", any(target_os = "windows", target_os = "macos")))]
    let (builder, context) = {
        let mut context = context;
        // Tauri normally creates configured windows before running setup.
        let windows: Vec<_> = context.config().app.windows.iter().filter(|w| w.create).cloned().collect();
        for config in &mut context.config_mut().app.windows {
            config.create = false;
        }
        let builder = desktop_terminal::configure(builder).setup(move |app| {
            use tauri::Manager;
            #[cfg(windows)]
            project_management::bind_notices(app.handle());
            #[cfg(windows)]
            work_completion_url::track_chrome_windows();
            let root = app.path().app_local_data_dir()?;
            let instance = hub_instance::Instance::new(&root)?;
            let persistent_root = (!instance.is_transient()).then_some(root.as_path());
            app.manage(std::sync::Arc::new(hub_log::Store::new(persistent_root)));
            app.manage(notification_sounds::Store::new(persistent_root));
            app.manage(instance);
            #[cfg(windows)]
            app.manage(hub_view::View::default());
            #[cfg(windows)]
            if let Err(error) = hub_window::install(app.handle()) {
                eprintln!("Hub tray setup failed: {error}");
            }
            let instance = app.state::<hub_instance::Instance>();
            for config in &windows {
                #[cfg(windows)]
                if config.label == "main" {
                    hub_view::build(app.handle(), config)?;
                    #[cfg(all(debug_assertions, feature = "native-webdriver"))]
                    native_automation_windows::start(app.handle());
                    continue;
                }
                #[allow(unused_mut)]
                let mut window = tauri::WebviewWindowBuilder::from_config(app, config)?;
                #[cfg(target_os = "macos")]
                if config.label == "main" {
                    window = window.initialization_script("window.__HUB_NATIVE_RUNNER_DRAG_IMAGE__ = true;");
                }
                if config.label == "main" && instance.is_transient() {
                    window = window.title(instance.title("AgentRunnerHub", "en"));
                }
                instance.webview(window).build()?;
            }
            Ok(())
        });
        (builder, context)
    };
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
    {
        let code = builder.build(context).expect("Web App native runtime failed").run_return(|app, event| {
            if let tauri::RunEvent::ExitRequested { code: None, ref api, .. } = event {
                use tauri::Manager;
                if app.state::<hub_view::View>().preserving() { api.prevent_exit(); }
            }
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
                video_editor::shutdown(app);
                external_work::shutdown(app);
            }
        });
        if code != 0 { std::process::exit(code); }
    }
    #[cfg(not(any(
        all(feature = "desktop-terminal", windows),
        all(feature = "native-webdriver", debug_assertions, target_os = "macos")
    )))]
    builder
        .run(context)
        .expect("Web App native runtime failed");
}
