mod asset;
mod service;
#[cfg(test)]
mod tests;

use asset::PlaybackAsset;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use service::{Failure, Operation, Range, Service};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, AtomicU64, Ordering}},
};
use tauri::{AppHandle, Builder, Manager, Runtime, State, WebviewWindow, Window, WindowEvent, http::StatusCode};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Editor {
    session: Mutex<Option<Session>>,
    asset: Mutex<Option<PlaybackAsset>>,
    revision: AtomicU64,
    stopping: AtomicBool,
}

struct Session {
    id: String,
    service: Service,
    source: Option<Source>,
}

struct Source {
    path: PathBuf,
    asset_key: String,
    sha256: String,
    pts: Range,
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
    Save { title: String, asset_key: String, ranges: Vec<Range> },
    Close,
}

impl Editor {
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
        *self.asset.lock().unwrap() = None;
        *session = None;
    }

    fn execute<R: Runtime>(&self, window: &WebviewWindow<R>, id: String, action: Action) -> Result<Value, Failure> {
        match action {
            Action::Status { location } => {
                let mut session = self.session.lock().unwrap();
                self.ensure_running()?;
                if session.as_ref().is_some_and(|current| current.id != id) {
                    return Err(Failure::new("EDITOR_ALREADY_OPEN", "Close the other video editor before opening a new one."));
                }
                if session.is_none() {
                    *session = Some(Session { id, service: Service::resolve(&location)?, source: None });
                }
                serialize(session.as_ref().unwrap().service.run(Operation::Status)?)
            }
            Action::Install { authorized } => {
                let session = self.active(&id)?;
                serialize(session.as_ref().unwrap().service.run(Operation::Install { authorized })?)
            }
            Action::Open { title, filter } => {
                // The native chooser owns selection. No caller-supplied source path reaches the asset handler.
                drop(self.active(&id)?);
                let selection = window.app_handle().dialog().file().set_parent(window)
                    .set_title(title).add_filter(filter, asset::EXTENSIONS).blocking_pick_file();
                let Some(selection) = selection else { return Ok(Value::Null) };
                let path = selection.into_path().map_err(|error| Failure::new("SOURCE_INVALID", error.to_string()))?;
                let mut session = self.active(&id)?;
                self.open(session.as_mut().unwrap(), path)
            }
            Action::Save { title, asset_key, ranges } => self.save(window, &id, title, &asset_key, &ranges),
            Action::Close => {
                let mut session = self.session.lock().unwrap();
                if session.as_ref().is_some_and(|current| current.id == id) {
                    self.clear(&mut session);
                }
                Ok(Value::Null)
            }
        }
    }

    fn open(&self, session: &mut Session, path: PathBuf) -> Result<Value, Failure> {
        let revision = self.revision.fetch_add(1, Ordering::Relaxed);
        let asset = PlaybackAsset::open(&path, revision)
            .map_err(|error| Failure::new("SOURCE_INVALID", error.to_string()))?;
        let reply = session.service.run(Operation::Probe { source: &path })?;
        let preview = if let Some(result) = &reply.result {
            let probe = Probe::deserialize(result)
                .map_err(|error| Failure::new("MEDIA_RESPONSE_UNVERIFIED", error.to_string()))?;
            if probe.range_coordinates != "absolute_source_pts_seconds" || probe.source_range.end <= probe.source_range.start {
                return Err(Failure::new("TIMING_UNPROVEN", "The media probe did not return a usable source presentation interval."));
            }
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let preview = Preview { asset_key: asset.key.clone(), name };
            session.source = Some(Source { path, asset_key: asset.key.clone(), sha256: probe.metadata.sha256, pts: probe.source_range });
            *self.asset.lock().unwrap() = Some(asset);
            Some(preview)
        } else {
            None
        };
        Ok(json!({ "media": reply, "preview": preview }))
    }

    fn save<R: Runtime>(&self, window: &WebviewWindow<R>, id: &str, title: String, asset_key: &str, ranges: &[Range]) -> Result<Value, Failure> {
        let default_name = {
            let session = self.active(id)?;
            let source = session.as_ref().unwrap().source(asset_key)?;
            let stem = source.path.file_stem().unwrap_or_default().to_string_lossy();
            format!("{stem}-edited.mp4")
        };
        let destination = window.app_handle().dialog().file().set_parent(window).set_title(title)
            .add_filter("MP4", &["mp4"]).set_file_name(default_name).blocking_save_file();
        let Some(destination) = destination else { return Ok(Value::Null) };
        let destination = destination.into_path()
            .map_err(|error| Failure::new("DESTINATION_INVALID", error.to_string()))?;

        let session = self.active(id)?;
        let session = session.as_ref().unwrap();
        let source = session.source(asset_key)?;
        let ranges = absolute_ranges(source.pts, ranges);
        serialize(session.service.run(Operation::Edit {
            source: &source.path, destination: &destination, ranges: &ranges, source_sha256: &source.sha256,
        })?)
    }

    fn shutdown(&self) {
        self.stopping.store(true, Ordering::Release);
        self.clear(&mut self.session.lock().unwrap());
    }
}

impl Session {
    fn source(&self, asset_key: &str) -> Result<&Source, Failure> {
        self.source.as_ref().filter(|source| source.asset_key == asset_key)
            .ok_or_else(|| Failure::new("SOURCE_CHANGED", "The selection is no longer the current video."))
    }
}

fn absolute_ranges(source: Range, ranges: &[Range]) -> Vec<Range> {
    let span = source.end - source.start;
    let to_pts = |relative| if relative == span { source.end } else { source.start + relative };
    ranges.iter().map(|range| Range { start: to_pts(range.start), end: to_pts(range.end) }).collect()
}

fn serialize(reply: service::Reply) -> Result<Value, Failure> {
    serde_json::to_value(reply).map_err(|error| Failure::new("MEDIA_RESPONSE_UNVERIFIED", error.to_string()))
}

pub fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.manage(Arc::new(Editor::default()))
        // The built-in asset scope also admits paths from other Tauri dialogs and drops.
        // Register the asset protocol with just this editor's revocable selected-file handle.
        .register_asynchronous_uri_scheme_protocol("asset", |context, request, responder| {
            if context.webview_label() != "main" {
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
    if window.label() != "main" {
        return Err(Failure::new("EDITOR_CLOSED", "Video editing is available only in the main Hub window."));
    }
    let editor = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || editor.execute(&window, id, action)).await
        .map_err(|error| Failure::new("MEDIA_PROCESS_UNVERIFIED", error.to_string()))?
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        let editor = window.state::<Arc<Editor>>().inner().clone();
        editor.stopping.store(true, Ordering::Release);
        tauri::async_runtime::spawn_blocking(move || editor.shutdown());
    }
}

pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Arc<Editor>>().shutdown();
}
