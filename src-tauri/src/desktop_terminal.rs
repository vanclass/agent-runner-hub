mod message_export;
#[cfg(feature = "native-io")]
mod original_file;
mod pty;
#[cfg(windows)]
#[path = "desktop_terminal/job.rs"]
pub(crate) mod job;
pub(crate) use pty::runner as installation;
use crate::hub_instance::installation_location;
#[cfg(windows)]
use crate::{desktop_notifications, external_work, hub_window, project_management, workload_management};
use pty::process_snapshot::window as process_window;
use pty::{control, runner, OpenRequest, PtyEvent, Sessions};
use std::sync::Arc;
use tauri::{ipc::Channel, Manager, Runtime, State, Window};

#[cfg(windows)]
pub(crate) fn watch_activity<R: Runtime>(app: &tauri::AppHandle<R>) -> std::sync::mpsc::Receiver<()> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    app.state::<Arc<Sessions>>().tray.set(tx).expect("One tray per Hub");
    rx
}

#[cfg(windows)]
pub(crate) fn refresh_activity<R: Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(tx) = app.state::<Arc<Sessions>>().tray.get() { let _ = tx.try_send(()); }
}

#[cfg(windows)]
pub(crate) fn session_activity<R: Runtime>(app: &tauri::AppHandle<R>) -> Vec<serde_json::Value> {
    app.state::<Arc<Sessions>>().activity()
}

pub fn configure<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(windows)]
    let commands: fn(tauri::ipc::Invoke<R>) -> bool = tauri::generate_handler![runner_resolve, runner_observe, runner_refresh_observation, runner_command,
        installation_location::runner_location_read, installation_location::runner_location_save,
        message_export::message_begin, message_export::message_append, message_export::message_finish,
        runner_presentation, runner_terminal_geometry, runner_feature, runner_reference, runner_images_list, runner_images_inventory, runner_image_read, runner_stage_clipboard, pty_open, pty_write,
        process_window::hub_process_update, process_window::hub_process_open, process_window::hub_process_subscribe,
        process_window::hub_process_pin, process_window::hub_process_settings, pty::process_snapshot::hub_process_snapshot,
        pty::process_snapshot::hub_process_details,
        hub_attach, hub_rendered, hub_detach, hub_checkpoint, pty_attach, pty_release, pty_promote,
        pty_resize, pty_ack, pty_close, local_file_preview,
        crate::local_reference::agent_reference_open, crate::local_reference::agent_reference_image,
        #[cfg(feature = "native-io")]
        crate::local_preview::output::image_output,
        #[cfg(feature = "native-io")]
        original_file::original_file,
        crate::hub_log::hub_log, crate::hub_instance::hub_instance_language,
        crate::notification_sounds::list_notification_sounds, crate::notification_sounds::read_notification_sound,
        crate::notification_sounds::open_notification_sound_folder,
        desktop_notifications::desktop_notifications_open, desktop_notifications::desktop_notifications_ready,
        desktop_notifications::desktop_notification_displays, desktop_notifications::desktop_notifications_settings,
        desktop_notifications::desktop_notifications_region, desktop_notifications::desktop_notifications_click,
        desktop_notifications::desktop_notifications_client_failure, desktop_notifications::desktop_notifications_dismissing,
        crate::work_completion_url::work_completion_url,
        shutdown_hub, video_export_exit, hub_window::configure_hub_tray, hub_window::activate_hub, project_management::project_management_open,
        project_management::project_management_appearance, project_management::project_management_destination,
        project_management::project_management_set_title,
        project_management::requests::project_management_submit, project_management::requests::project_management_continue,
        project_management::requests::project_management_cancel, project_management::requests::project_management_release_order,
        workload_management::workload_management_open, workload_management::workload_management_appearance,
        workload_management::requests::workload_management_submit, workload_management::requests::workload_management_cancel,
        workload_management::workload_management_destination, workload_management::workload_management_open_folder,
        workload_management::workload_management_select_archive,
        external_work::external_work_observe, external_work::external_work_configure,
        external_work::external_work_restart, external_work::external_work_settle,
        #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
        crate::video_editor::associations::video_associations,
        #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
        crate::video_editor::window::show_video_editor,
        #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
        crate::video_editor::video_editor];
    #[cfg(not(windows))]
    let commands: fn(tauri::ipc::Invoke<R>) -> bool = tauri::generate_handler![runner_resolve, runner_observe, runner_command,
        installation_location::runner_location_read, installation_location::runner_location_save,
        runner_presentation, runner_feature, runner_reference, runner_stage_clipboard, pty_open, pty_write, pty_resize, pty_ack, pty_close,
        message_export::message_begin, message_export::message_append, message_export::message_finish,
        process_window::hub_process_update, process_window::hub_process_open, process_window::hub_process_subscribe,
        process_window::hub_process_pin, process_window::hub_process_settings, pty::process_snapshot::hub_process_snapshot,
        pty::process_snapshot::hub_process_details,
        hub_attach, hub_detach, hub_checkpoint, pty_attach, pty_release, pty_promote, local_file_preview,
        crate::local_reference::agent_reference_open, crate::local_reference::agent_reference_image,
        #[cfg(feature = "native-io")]
        crate::local_preview::output::image_output,
        #[cfg(feature = "native-io")]
        original_file::original_file,
        crate::hub_log::hub_log,
        crate::hub_instance::hub_instance_language,
        crate::notification_sounds::list_notification_sounds, crate::notification_sounds::read_notification_sound,
        crate::notification_sounds::open_notification_sound_folder];
    #[cfg(windows)]
    let builder = builder.manage(desktop_notifications::State::default())
        .manage(hub_window::CloseToTray::default())
        .manage(project_management::ProjectWindow::default())
        .manage(workload_management::WorkloadWindow::default())
        .manage(Arc::new(external_work::ExternalWorkManager::default()));
    builder.invoke_handler(move |invoke| {
        if invoke.message.webview_ref().label() == process_window::LABEL
            && !matches!(invoke.message.command(), "hub_process_subscribe" | "hub_process_settings"
                | "hub_process_pin" | "hub_process_snapshot" | "hub_process_details") {
            invoke.resolver.reject("Process Management is read-only");
            return true;
        }
        if invoke.message.webview_ref().label() == "video-editor"
            && !matches!(invoke.message.command(), "video_editor" | "video_associations") {
            invoke.resolver.reject("Expected editor command");
            return true;
        }
        commands(invoke)
    }).manage(process_window::ProcessWindow::default())
        .manage(Arc::new(Sessions::default()))
        .manage(Arc::new(pty::process_snapshot::Monitor::default()))
        .on_window_event(|window, event| {
            #[cfg(windows)]
            {
                if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed)
                    && window.state::<crate::hub_view::View>().preserving() {
                    window.state::<Arc<Sessions>>().retire(None);
                    desktop_notifications::on_window_event(window, event);
                    project_management::on_window_event(window, event);
                    workload_management::on_window_event(window, event);
                    return;
                }
                hub_window::on_window_event(window, event);
                desktop_notifications::on_window_event(window, event);
                project_management::on_window_event(window, event);
                workload_management::on_window_event(window, event);
                #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
                crate::video_editor::on_window_event(window, event);
            }
            if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)) {
                process_window::sync_activity(window);
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                process_window::destroyed(window);
                window.state::<Arc<Sessions>>().close_window(window.label());
            }
        })
}

#[cfg(windows)]
#[tauri::command]
async fn video_export_exit<R: Runtime>(window: Window<R>, wait: Option<bool>) -> Result<bool, String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
    return tauri::async_runtime::spawn_blocking(move ||
        crate::video_editor::prepare_exit(window.app_handle(), wait)
    ).await.map_err(|error| error.to_string());
    #[cfg(not(all(target_arch = "x86_64", feature = "native-io")))]
    Ok(true)
}

#[cfg(windows)]
#[tauri::command]
async fn shutdown_hub<R: Runtime>(window: Window<R>, epoch: u64) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub window".into()); }
    #[cfg(all(target_arch = "x86_64", feature = "native-io"))]
    if !crate::video_editor::prepare_exit(window.app_handle(), Some(false)) {
        return Err("Video exports are pending.".into());
    }
    window.state::<Arc<Sessions>>().begin_shutdown(window.label(), epoch)?;
    let result = window.state::<crate::hub_view::View>().shutdown(window.app_handle());
    if result.is_err() { window.state::<Arc<Sessions>>().cancel_shutdown(); }
    result
}

#[tauri::command]
async fn local_file_preview<R: Runtime>(window: Window<R>, path: String, agent_reference: Option<bool>,
    origin: Option<crate::local_reference::directory::Directory>) -> Result<crate::local_preview::Preview, String> {
    if window.label() != "main" { return Err("Local previews are available only to the main window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        if agent_reference == Some(true) {
            if let Err(reason) = crate::local_reference::directory::verify(origin.as_ref())
                .and_then(|_| crate::local_reference::preview(&path)) {
                return crate::local_preview::Preview::Unavailable { path, reason };
            }
        }
        crate::local_preview::read(path)
    }).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn runner_observe<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, id: String) -> Result<control::Snapshot, String> {
    state.owned(&id, window.label())?.control_snapshot()
}
#[cfg(windows)]
#[tauri::command]
async fn runner_refresh_observation<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String) -> Result<(), String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || session.refresh_observation()).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn runner_presentation<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    request: control::presentation::Request, generation: u64) -> Result<serde_json::Value, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || session.presentation(request, generation)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn runner_command<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    command: String, ticket: Option<String>, connection_generation: Option<u64>) -> Result<control::features::Admission, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    let issue_ticket = if connection_generation.is_some() { ticket.clone() } else { None };
    tauri::async_runtime::spawn_blocking(move || session.control_command(command, issue_ticket, connection_generation)
        .map(|admission| session.record(epoch, ticket, "command", admission))).await.map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[tauri::command]
async fn runner_terminal_geometry<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    request: control::geometry::Request, generation: u64) -> Result<serde_json::Value, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || session.terminal_geometry(request, generation))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn runner_reference<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    mut request: control::references::ReferenceRequest) -> Result<control::references::ReferenceAdmission, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let control::references::ReferenceRequest::Register { path, media_selection, .. } = &mut request {
            // A dropped directory can have a video suffix. Keep it on the ordinary path.
            let source = std::path::Path::new(path);
            if media_selection.is_some() && source.is_absolute() && source.is_dir() {
                *media_selection = None;
            }
        }
        session.control_reference(request)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn runner_feature<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    request: control::features::Request, ticket: Option<String>) -> Result<control::features::Admission, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    let operation = request.operation();
    tauri::async_runtime::spawn_blocking(move || session.control_feature(request)
        .map(|admission| session.record(epoch, ticket, operation, admission))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn runner_stage_clipboard<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    png: Vec<u8>) -> Result<String, String> {
    let session = state.attached(window.label(), epoch, &id)?;
    #[cfg(windows)]
    let root = match window.state::<crate::hub_instance::Instance>().scratch_path() {
        Some(scratch) => scratch.join("clipboard"),
        None => pty::clipboard::staging_root(window.path().app_local_data_dir().map_err(|error| error.to_string()))?,
    };
    #[cfg(not(windows))]
    let root = std::path::PathBuf::new();
    tauri::async_runtime::spawn_blocking(move || session.stage_clipboard(&png, &root)).await.map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[tauri::command]
async fn runner_images_inventory<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, id: String,
    page: Option<control::generated_images::Page>)
    -> Result<control::generated_images::Collection, control::generated_images::Failure> {
    let session = state.owned(&id, window.label()).map_err(|_| control::generated_images::Failure::unavailable())?;
    tauri::async_runtime::spawn_blocking(move || session.images_inventory(page)).await
        .map_err(|_| control::generated_images::Failure::failed("Image discovery failed"))?
}

#[cfg(windows)]
#[tauri::command]
async fn runner_images_list<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, id: String)
    -> Result<control::generated_images::Inventory, control::generated_images::Failure> {
    let session = state.owned(&id, window.label()).map_err(|_| control::generated_images::Failure::unavailable())?;
    tauri::async_runtime::spawn_blocking(move || session.images_list()).await
        .map_err(|_| control::generated_images::Failure::failed("Image discovery failed"))?
}

#[cfg(windows)]
#[tauri::command]
async fn runner_image_read<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, id: String, image_id: String,
    expected: Option<serde_json::Value>, retained: Option<control::generated_images::RetainedSelector>, include_path: Option<bool>)
    -> Result<tauri::ipc::InvokeResponseBody, control::generated_images::Failure> {
    let session = state.owned(&id, window.label()).map_err(|_| control::generated_images::Failure::unavailable())?;
    let retained = retained.map(|selector| (selector, expected.clone().unwrap_or(serde_json::Value::Null)));
    tauri::async_runtime::spawn_blocking(move || session.acquire_image(&image_id, retained)?.into_response(expected, include_path == Some(true))).await
        .map_err(|_| control::generated_images::Failure::failed("Image retrieval failed"))?
}

#[tauri::command]
async fn runner_resolve<R: Runtime>(window: Window<R>, location: String) -> Result<runner::Installation, runner::LaunchFailure> {
    if window.label() != "main" {
        return Err(runner::LaunchFailure::new("permission", "Runner configuration is available only to the main window"));
    }
    let verified = tauri::async_runtime::spawn_blocking(move || runner::resolve(&location)).await
        .map_err(|e| runner::LaunchFailure::new("installation-unavailable", e.to_string()))??;
    #[cfg(windows)]
    window.state::<Arc<external_work::ExternalWorkManager>>().remember_installation(verified.clone());
    Ok(verified)
}

#[cfg(windows)]
pub(crate) fn document_epoch<R: Runtime>(app: &tauri::AppHandle<R>) -> u64 {
    app.state::<Arc<Sessions>>().epoch()
}

#[cfg(windows)]
#[tauri::command]
fn hub_rendered<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, probe: u64) -> Result<(), String> {
    state.rendered(window.label(), epoch)?;
    window.state::<crate::hub_view::View>().rendered(epoch, probe);
    Ok(())
}

#[tauri::command]
fn hub_attach<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>) -> Result<serde_json::Value, String> {
    state.discover(window.label())
}

#[tauri::command]
fn hub_detach<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64) {
    if window.label() == "main" {
        state.retire(Some(epoch));
        #[cfg(windows)]
        window.state::<crate::hub_view::View>().detached(epoch);
    }
}

#[tauri::command]
fn hub_checkpoint<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64,
    key: String, revision: u64, value: String) -> Result<(), String> {
    state.checkpoint(window.label(), epoch, key, revision, value)
}

fn delivery<R: Runtime>(_window: &Window<R>, _epoch: u64, channel: Channel<PtyEvent>)
    -> Arc<dyn Fn(PtyEvent) -> Result<(), String> + Send + Sync> {
    #[cfg(windows)]
    let app = _window.app_handle().clone();
    Arc::new(move |event| {
        #[cfg(windows)]
        match &event {
            PtyEvent::Control { id, receipt: true, .. } => crate::hub_view::delivered(&app, _epoch, id, 0),
            PtyEvent::Output { id, sequence, .. } => crate::hub_view::delivered(&app, _epoch, id, *sequence),
            _ => {}
        }
        channel.send(event).map_err(|e| e.to_string())
    })
}

#[tauri::command]
fn pty_attach<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    on_event: Channel<PtyEvent>) -> Result<(), String> {
    state.subscribe(window.label(), epoch, &id, delivery(&window, epoch, on_event))
}

#[tauri::command]
fn pty_release<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String) -> Result<(), String> {
    state.release(window.label(), epoch, &id)
}

#[tauri::command]
fn pty_promote<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64,
    id: String, standby: String, tab: String) -> Result<(), String> {
    state.promote(window.label(), epoch, &id, standby, tab)
}

#[tauri::command]
async fn pty_open<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, request: OpenRequest,
    epoch: u64, binding: pty::attachment::Binding, on_event: Channel<PtyEvent>) -> Result<String, runner::LaunchFailure> {
    if window.label() != "main" {
        return Err(runner::LaunchFailure::new("permission", "Desktop Terminal is available only to the main window"));
    }
    // PTY creation can block; keep it off the WebView/main event loop.
    let sessions = state.inner().clone();
    let (id, session) = sessions.reserve(window.label(), epoch, binding, &request,
        delivery(&window, epoch, on_event))
        .map_err(|e| runner::LaunchFailure::new("ownership-unknown", e))?;
    tauri::async_runtime::spawn_blocking(move || sessions.start(id, session, request))
        .await.map_err(|e| runner::LaunchFailure::new("ownership-unknown", e.to_string()))?
}

#[tauri::command]
async fn pty_write<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String, bytes: Vec<u8>) -> Result<(), String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || session.write(&bytes)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pty_resize<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let session = state.attached(window.label(), epoch, &id)?;
    tauri::async_runtime::spawn_blocking(move || session.resize(cols, rows)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn pty_ack<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String, sequence: u64) -> Result<(), String> {
    let session = state.attached(window.label(), epoch, &id)?;
    #[cfg(windows)]
    return window.state::<crate::hub_view::View>().acknowledge(epoch, id, sequence,
        || session.acknowledge(epoch, sequence));
    #[cfg(not(windows))]
    session.acknowledge(epoch, sequence)
}

#[tauri::command]
async fn pty_close<R: Runtime>(window: Window<R>, state: State<'_, Arc<Sessions>>, epoch: u64, id: String,
    exited: Option<bool>) -> Result<bool, serde_json::Value> {
    let sessions = state.inner().clone();
    let uncertain = |detail: String| serde_json::json!({ "code": "termination-unconfirmed", "detail": detail });
    let session = sessions.attached(window.label(), epoch, &id).map_err(uncertain)?;
    tauri::async_runtime::spawn_blocking(move || sessions.close(&id, &session, exited == Some(true))).await
        .map_err(|e| uncertain(e.to_string()))?
        .map_err(|detail| serde_json::json!({ "code": "termination-failed", "detail": detail }))
}
