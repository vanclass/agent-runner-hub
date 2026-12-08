pub(crate) mod requests;

use crate::{
    external_work::ExternalWorkManager,
    management_desktop::{hide_on_close, Appearance, Feature, ManagementWindow, Notice},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{Emitter, EventTarget, Manager, Runtime, Window, WindowEvent};

pub(super) const FEATURE: Feature = Feature {
    label: "project-management",
    title: "Project Management",
    korean_title: "프로젝트 관리",
    size: (890., 640.),
    minimum: (520., 380.),
    single_destination: false,
};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    page: String,
    operation_id: Option<String>,
    request_notice_id: Option<String>,
}

pub(super) type ProjectWindow = ManagementWindow<Destination>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkerNotice {
    worker_id: Option<u32>,
    #[serde(flatten)]
    notice: Notice,
}

#[tauri::command]
pub async fn project_management_open<R: Runtime>(window: Window<R>, root: String, appearance: Appearance,
    destination: Option<Destination>, activate: Option<bool>) -> Result<(), String> {
    if window.label() != "main" { return Err("Project Management opens from the Hub menu".into()); }
    let manager = window.state::<Arc<ExternalWorkManager>>();
    manager.claim_root(&root)?;
    let app = window.app_handle().clone();
    manager.project_notices(move |worker_id, notice| {
        let _ = app.emit_to(EventTarget::webview_window(FEATURE.label), "project-management-event",
            WorkerNotice { worker_id, notice });
    });
    window.state::<ProjectWindow>().open(&window, FEATURE, appearance, destination, activate.unwrap_or(false),
        || manager.closing()).await
}

#[tauri::command]
pub fn project_management_destination<R: Runtime>(window: Window<R>) -> Result<Option<Destination>, String> {
    window.state::<ProjectWindow>().destination(&window, FEATURE)
}

#[tauri::command]
pub fn project_management_set_title<R: Runtime>(
    window: Window<R>, title: String, language: String,
) -> Result<(), String> {
    if window.label() != FEATURE.label {
        return Err("Expected Project Management window".into());
    }
    let instance = window.state::<crate::hub_instance::Instance>();
    window.set_title(&instance.title(&title, &language)).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn project_management_appearance<R: Runtime>(window: Window<R>, appearance: Option<Appearance>) -> Result<Option<Appearance>, String> {
    window.state::<ProjectWindow>().appearance(&window, FEATURE, appearance)
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == FEATURE.label && matches!(event, WindowEvent::CloseRequested { .. }) {
        let _ = window.emit("project-management-hidden", ());
    }
    hide_on_close(window, event, FEATURE.label);
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Some(secondary) = window.app_handle().get_webview_window(FEATURE.label) { let _ = secondary.destroy(); }
    }
}
