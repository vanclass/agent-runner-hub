mod asset;
mod picker;
mod frame;
pub(crate) mod window;
pub(crate) mod associations;
mod exports;
mod inspection;
mod service;
pub(crate) mod standalone;
#[cfg(test)]
mod tests;

use asset::PlaybackAsset;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use service::{ExportMode, Failure, Operation, Range, Service};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, AtomicU64, Ordering}},
};
use tauri::{AppHandle, Builder, Manager, Runtime, State, WebviewWindow, Window, WindowEvent, http::StatusCode};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Editor {
    exports: Arc<exports::Exports>,
    session: Mutex<Option<Session>>,
    drop_selection: Mutex<Option<DropSelection>>,
    asset: Mutex<Option<PlaybackAsset>>,
    revision: AtomicU64,
    analyses: inspection::Active,
    stopping: AtomicBool,
}

struct DropSelection {
    session_id: String,
    path: Option<PathBuf>,
}

impl DropSelection {
    fn record(&mut self, paths: &[PathBuf]) {
        self.path = match paths {
            [path] if path.is_absolute() => Some(path.clone()),
            _ => None,
        };
    }

    fn take(&mut self, id: &str, requested: &std::path::Path) -> Option<PathBuf> {
        if self.session_id != id { return None; }
        self.path.take().filter(|path| path.as_os_str() == requested.as_os_str())
    }
}

struct Session {
    id: String,
    service: Service,
    source: Option<Source>,
    staged: bool,
    inspection: Option<inspection::Evidence>,
    previous_fullscreen: Option<bool>,
}

#[derive(Clone)]
struct Source {
    path: PathBuf,
    asset_key: String,
    sha256: String,
}

#[derive(Deserialize)]
struct Probe {
    metadata: ProbeMetadata,
    source_range: Range,
    range_coordinates: String,
}

#[derive(Deserialize)]
struct ProbeMetadata {
    sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Preview {
    asset_key: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    Status { location: String },
    Install { authorized: bool },
    Open { title: String, filter: String },
    OpenLaunch,
    OpenDrop { path: PathBuf },
    Analyze { asset_key: String, capability: String },
    Save { title: String, asset_key: String, ranges: Vec<Range>, mode: ExportMode, output_formats: Vec<String> },
    Fullscreen { enabled: bool },
    Display,
    Reveal { asset_key: String },
    Frame { asset_key: String, stamp: String, png: String },
    Stretch { enabled: bool },
    Timeline { enabled: bool },
    Pin { enabled: bool },
    Title { title: String },
    Hide,
    Exports,
    CancelExport { job: usize },
    ExportFolder { job: usize },
    Resume { location: String },
    Release { asset_key: String },
}

impl Editor {
    pub(crate) fn record_file_drop(&self, paths: &[PathBuf]) {
        if let Some(selection) = self.drop_selection.lock().unwrap().as_mut() {
            selection.record(paths);
        }
    }

    fn active(&self, id: &str) -> Result<MutexGuard<'_, Option<Session>>, Failure> {
        let session = self.session.lock().unwrap();
        self.ensure_running()?;
        if !session.as_ref().is_some_and(|current| current.id == id) {
            return Err(Failure::new("EDITOR_CLOSED", "The video editor session is no longer open."));
        }
        Ok(session)
    }

    fn ensure_running(&self) -> Result<(), Failure> {
        if self.stopping.load(Ordering::Acquire) {
            return Err(Failure::new("EDITOR_CLOSED", "Hub is exiting."));
        }
        Ok(())
    }

    fn clear(&self, session: &mut Option<Session>) {
        *self.drop_selection.lock().unwrap() = None;
        *self.asset.lock().unwrap() = None;
        *session = None;
    }

    fn execute<R: Runtime>(&self, window: &WebviewWindow<R>, id: String, action: Action) -> Result<Value, Failure> {
        self.ensure_running()?;
        let launch = window.try_state::<standalone::Launch>();
        match action {
            Action::Status { location } => {
                let mut session = self.session.lock().unwrap();
                self.ensure_running()?;
                if session.as_ref().is_some_and(|current| current.id != id) {
                    return Err(Failure::new("EDITOR_ALREADY_OPEN", "Close the other video editor before opening a new one."));
                }
                *self.drop_selection.lock().unwrap() = None;
                let service = if let Some(launch) = &launch {
                    let root = launch.location.as_deref().ok_or_else(||
                        Failure::new("MEDIA_SERVICE_MISSING", "Configure Runner in AgentRunnerHub."))?;
                    Service::resolve(root).map_err(|error| Failure::new("MEDIA_SERVICE_MISSING", error.detail))?
                } else {
                    Service::resolve(&location)?
                };
                if let Some(current) = session.as_mut() {
                    if current.source.is_some() && !current.service.same_installation(&service) {
                        return Err(Failure::new("EDITOR_INSTALLATION_CHANGED", "Restore the original Runner or close the video."));
                    }
                    current.service = service;
                } else {
                    *session = Some(Session { id: id.clone(), service, source: None, previous_fullscreen: None,
                        staged: false, inspection: None });
                }
                let mut reply = self.check(session.as_mut().unwrap(), Operation::Status)?;
                reply["supported_extensions"] = json!(asset::EXTENSIONS);
                Ok(reply)
            }
            Action::Install { authorized } => {
                let mut session = self.active(&id)?;
                self.check(session.as_mut().unwrap(), Operation::Install { authorized })
            }
            Action::OpenLaunch => {
                let mut session = self.active(&id)?;
                let current = session.as_mut().unwrap();
                if !self.drop_selection.lock().unwrap().as_ref().is_some_and(|s| s.session_id == id) {
                    return Err(Failure::new("EDITOR_CLOSED", "Wait for media readiness."));
                }
                let path = launch.and_then(|state| state.path.lock().unwrap().take())
                    .ok_or_else(|| Failure::new("SOURCE_INVALID", "No launch selection."))?;
                self.open(current, standalone::local_file(&path)?)
            }
            Action::Open { title, filter } => {
                // The native chooser owns selection.
                drop(self.active(&id)?);
                let selection = window.app_handle().dialog().file().set_parent(window)
                    .set_title(title).add_filter(filter, asset::EXTENSIONS).blocking_pick_file();
                let Some(selection) = selection else { return Ok(Value::Null) };
                let path = selection.into_path().map_err(|error| Failure::new("SOURCE_INVALID", error.to_string()))?;
                let path = if launch.is_some() { standalone::local_file(&path)? } else { path };
                let mut session = self.active(&id)?;
                self.open(session.as_mut().unwrap(), path)
            }
            Action::OpenDrop { path } => {
                let mut session = self.active(&id)?;
                let selected = self.drop_selection.lock().unwrap().as_mut()
                    .and_then(|drop| drop.take(&id, &path))
                    .ok_or_else(|| Failure::new("DROP_NOT_ADMITTED", "Drop the video file into the active editor again."))?;
                let path = if launch.is_some() { standalone::local_file(&selected)? } else { selected };
                self.open(session.as_mut().unwrap(), path)
            }
            Action::Analyze { asset_key, capability } => self.analyze(&id, &asset_key, &capability),
            Action::Save { title, asset_key, ranges, mode, output_formats } =>
                self.save(window, &id, title, &asset_key, &ranges, mode, &output_formats),
            Action::Reveal { asset_key } => {
                let session = self.active(&id)?;
                let path = &session.as_ref().unwrap().source(&asset_key)?.path;
                std::process::Command::new("explorer.exe").arg("/select,").arg(path).spawn()
                    .map_err(|e| Failure::new("SOURCE_INVALID", e.to_string()))?;
                Ok(Value::Null)
            }
            Action::Frame { asset_key, stamp, png } => {
                let source = self.active(&id)?.as_ref().unwrap().source(&asset_key)?.clone();
                frame::save(window, &source.path, &stamp, png)?;
                Ok(Value::Null)
            }
            Action::Display | Action::Stretch { .. } | Action::Timeline { .. } => {
                use winreg::{HKCU, enums::KEY_READ};
                let key = r"Software\AgentRunnerHub.VideoEditor.Display";
                let failure = |e: std::io::Error| Failure::new("DISPLAY_FAILED", e.to_string());
                if let Action::Stretch { enabled } | Action::Timeline { enabled } = action {
                    let name = if matches!(action, Action::Stretch { .. }) { "Stretch" } else { "Timeline" };
                    HKCU.create_subkey(key).map_err(failure)?.0.set_value(name, &(enabled as u32)).map_err(failure)?;
                }
                let display = HKCU.open_subkey_with_flags(key, KEY_READ).ok();
                let value = |name: &str| display.as_ref().and_then(|d| d.get_value::<u32, _>(name).ok()) == Some(1);
                Ok(json!({ "stretch": value("Stretch"), "timeline": value("Timeline"),
                    "pin": window.is_always_on_top().unwrap_or(false) }))
            }
            Action::Title { title } => window.set_title(&title).map(|_| Value::Null)
                .map_err(|e| Failure::new("DISPLAY_FAILED", e.to_string())),
            Action::Pin { enabled } => window.set_always_on_top(enabled).map(|_| Value::Null)
                .map_err(|e| Failure::new("DISPLAY_FAILED", e.to_string())),
            Action::Fullscreen { enabled } => {
                let mut session = self.active(&id)?;
                session.as_mut().unwrap().fullscreen(window, enabled)?;
                Ok(Value::Null)
            }
            Action::Resume { location } => {
                if launch.is_some() {
                    return Err(Failure::new("EDITOR_CLOSED", "Only embedded sessions can resume."));
                }
                let session = self.active(&id)?;
                let service = &session.as_ref().unwrap().service;
                let valid = service.reusable(&location);
                if valid {
                    *self.drop_selection.lock().unwrap() = Some(DropSelection { session_id: id, path: None });
                }
                Ok(json!(valid))
            }
            Action::Exports => Ok(self.exports.snapshot()),
            Action::CancelExport { job } => self.exports.cancel(window.app_handle(), job),
            Action::ExportFolder { job } => self.exports.folder(job),
            Action::Hide => {
                if launch.is_some() {
                    window.close().map_err(|e| Failure::new("EDITOR_CLOSED", e.to_string()))?;
                    return Ok(Value::Null);
                }
                let session = self.session.lock().unwrap();
                if session.as_ref().is_some_and(|current| current.id == id) {
                    *self.drop_selection.lock().unwrap() = None;
                }
                if window.label() == window::LABEL {
                    window.hide().map_err(|e| Failure::new("EDITOR_CLOSED", e.to_string()))?;
                }
                Ok(Value::Null)
            }
            Action::Release { asset_key } => {
                let mut session = self.active(&id)?;
                let current = session.as_mut().unwrap();
                current.source(&asset_key)?;
                current.inspection = None;
                current.source = None;
                *self.asset.lock().unwrap() = None;
                if let Some(selection) = self.drop_selection.lock().unwrap().as_mut() {
                    selection.path = None;
                }
                Ok(Value::Null)
            }
        }
    }

    fn check(&self, session: &mut Session, operation: Operation<'_>) -> Result<Value, Failure> {
        *self.drop_selection.lock().unwrap() = None;
        let reply = serialize(session.service.check(operation)?)?;
        if reply["ok"] == true && reply["result"]["status"] == "ready" {
            session.staged = inspection::supported(&reply["result"])?;
            *self.drop_selection.lock().unwrap() = Some(DropSelection { session_id: session.id.clone(), path: None });
        }
        Ok(reply)
    }

    fn open(&self, session: &mut Session, path: PathBuf) -> Result<Value, Failure> {
        let revision = self.revision.fetch_add(1, Ordering::Relaxed);
        let asset = PlaybackAsset::open(&path, revision)
            .map_err(|error| Failure::new("SOURCE_INVALID", error.to_string()))?;
        let reply = session.service.run(if session.staged { Operation::Playback { source: &path } }
            else { Operation::Probe { source: &path } })?;
        let preview = if let Some(result) = reply.result.as_ref().filter(|_| reply.ok) {
            let (inspection, sha256) = inspection::acquire(result, session.staged)?;
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let preview = Preview { asset_key: asset.key.clone(), name };
            session.inspection = inspection;
            session.source = Some(Source { path, asset_key: asset.key.clone(), sha256 });
            *self.asset.lock().unwrap() = Some(asset);
            Some(preview)
        } else {
            None
        };
        Ok(json!({ "media": reply, "preview": preview }))
    }

    fn save<R: Runtime>(&self, window: &WebviewWindow<R>, id: &str, title: String, asset_key: &str,
        ranges: &[Range], mode: ExportMode, formats: &[String]) -> Result<Value, Failure> {
        if formats.is_empty() || formats.iter().any(|ext| ext.is_empty()
            || !ext.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
            || matches!(mode, ExportMode::Exact) && ext != "mp4") {
            return Err(Failure::new("DESTINATION_INVALID", "Invalid output extension."));
        }
        let default_name = {
            let session = self.active(id)?;
            let source = session.as_ref().unwrap().source(asset_key)?;
            if let Some(evidence) = &session.as_ref().unwrap().inspection {
                for ext in formats { evidence.allow(mode, ranges, ext)?; }
            }
            let stem = source.path.file_stem().unwrap_or_default().to_string_lossy();
            format!("{stem}-edited.{}", formats[0])
        };
        let Some((destination, output_format)) = picker::choose(window, &title, &default_name, formats)?
            else { return Ok(Value::Null) };

        let request = {
            let session = self.active(id)?;
            let session = session.as_ref().unwrap();
            if let Some(evidence) = &session.inspection {
                evidence.allow(mode, ranges, &output_format)?;
            }
            exports::Request {
                source: session.source(asset_key)?.clone(), service: session.service.clone(),
                destination, ranges: ranges.to_vec(), mode, output_format,
            }
        };
        self.exports.submit(window.app_handle(), request)
    }

    fn shutdown(&self) {
        self.stopping.store(true, Ordering::Release);
        self.exports.prepare_exit(true);
        self.clear(&mut self.session.lock().unwrap());
        self.analyses.wait();
    }
}

impl Session {
    fn fullscreen<R: Runtime>(&mut self, window: &WebviewWindow<R>, enabled: bool) -> Result<(), Failure> {
        let failure = |error: tauri::Error| Failure::new("EDITOR_FULLSCREEN_FAILED", error.to_string());
        match (enabled, self.previous_fullscreen) {
            (true, None) => {
                let previous = window.is_fullscreen().map_err(failure)?;
                window.set_fullscreen(true).map_err(failure)?;
                self.previous_fullscreen = Some(previous);
            }
            (false, Some(previous)) => {
                window.set_fullscreen(previous).map_err(failure)?;
                self.previous_fullscreen = None;
            }
            _ => {}
        }
        Ok(())
    }

    fn source(&self, asset_key: &str) -> Result<&Source, Failure> {
        self.source.as_ref().filter(|source| source.asset_key == asset_key)
            .ok_or_else(|| Failure::new("SOURCE_CHANGED", "The selection is no longer the current video."))
    }
}

fn serialize(reply: service::Reply) -> Result<Value, Failure> {
    serde_json::to_value(reply).map_err(|error| Failure::new("MEDIA_RESPONSE_UNVERIFIED", error.to_string()))
}

pub fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.manage(Arc::new(Editor::default()))
        // The built-in asset scope also admits paths from other Tauri dialogs and drops.
        // Register the asset protocol with just this editor's revocable selected-file handle.
        .register_asynchronous_uri_scheme_protocol("asset", |context, request, responder| {
            if context.webview_label() != window::LABEL && !(context.webview_label() == "main"
                && context.app_handle().try_state::<standalone::Launch>().is_some()) {
                responder.respond(asset::empty(StatusCode::FORBIDDEN));
                return;
            }
            let editor = context.app_handle().state::<Arc<Editor>>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || {
                if editor.stopping.load(Ordering::Acquire) {
                    responder.respond(asset::empty(StatusCode::NOT_FOUND));
                    return;
                }
                let mut current = editor.asset.lock().unwrap();
                let key = request.uri().path().strip_prefix('/');
                let response = match current.as_mut().filter(|asset| key == Some(asset.key.as_str())) {
                    Some(asset) => asset.read(&request).unwrap_or_else(|_| asset::empty(StatusCode::INTERNAL_SERVER_ERROR)),
                    None => asset::empty(StatusCode::NOT_FOUND),
                };
                drop(current);
                responder.respond(response);
            });
        })
}

#[tauri::command]
pub async fn video_editor<R: Runtime>(
    window: WebviewWindow<R>, state: State<'_, Arc<Editor>>, id: String, action: Action,
) -> Result<Value, Failure> {
    let shared = matches!(action, Action::Exports | Action::CancelExport { .. } | Action::ExportFolder { .. });
    if window.label() != window::LABEL && !(window.label() == "main"
        && (shared || window.try_state::<standalone::Launch>().is_some())) {
        return Err(Failure::new("EDITOR_CLOSED", "Expected video editor."));
    }
    let editor = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || editor.execute(&window, id, action)).await
        .map_err(|error| Failure::new("MEDIA_PROCESS_UNVERIFIED", error.to_string()))?
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == window::LABEL {
        if let WindowEvent::CloseRequested { api, .. } = event {
            use tauri::Emitter;
            api.prevent_close();
            let _ = window.emit_to(window::LABEL, "video-dismiss", ());
        }
        return;
    }
    if window.label() != "main" { return; }
    if matches!(event, WindowEvent::Destroyed) {
        if let Some(editor) = window.get_webview_window(window::LABEL) { let _ = editor.destroy(); }
    }
    let editor = window.state::<Arc<Editor>>();
    match event {
        WindowEvent::Destroyed => {
            let editor = editor.inner().clone();
            editor.stopping.store(true, Ordering::Release);
            tauri::async_runtime::spawn_blocking(move || editor.shutdown());
        }
        _ => {}
    }
}

pub fn prepare_exit<R: Runtime>(app: &AppHandle<R>, wait: Option<bool>) -> bool {
    let editor = app.state::<Arc<Editor>>();
    if let Some(wait) = wait { return editor.exports.prepare_exit(wait); }
    editor.exports.resume();
    true
}

pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Arc<Editor>>().shutdown();
}
