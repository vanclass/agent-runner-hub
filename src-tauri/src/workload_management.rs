pub(crate) mod requests;

use crate::{
    external_work::ExternalWorkManager,
    management_desktop::{hide_on_close, Appearance, Feature, ManagementWindow},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{Manager, Runtime, Window, WindowEvent};

const LABEL: &str = "workload-management";

pub(super) const FEATURE: Feature = Feature {
    label: LABEL,
    title: "Workload Management",
    korean_title: "작업 이력 관리",
    size: (1060., 700.),
    minimum: (610., 410.),
    single_destination: true,
};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    page: Option<String>,
    settlement_source: Option<serde_json::Value>,
}
pub(super) type WorkloadWindow = ManagementWindow<Destination>;

#[tauri::command]
pub async fn workload_management_open<R: Runtime>(window: Window<R>, root: String, appearance: Appearance,
    destination: Option<Destination>, activate: Option<bool>) -> Result<(), String> {
    if window.label() != "main" { return Err("Workload Management opens from the Hub menu".into()); }
    let manager = window.state::<Arc<ExternalWorkManager>>();
    manager.claim_root(&root)?;
    window.state::<WorkloadWindow>().open(&window, FEATURE, appearance, destination, activate.unwrap_or(false),
        || manager.closing()).await
}

#[tauri::command]
pub fn workload_management_destination<R: Runtime>(window: Window<R>) -> Result<Option<Destination>, String> {
    window.state::<WorkloadWindow>().destination(&window, FEATURE)
}

#[tauri::command]
pub fn workload_management_appearance<R: Runtime>(window: Window<R>, appearance: Option<Appearance>) -> Result<Option<Appearance>, String> {
    window.state::<WorkloadWindow>().appearance(&window, FEATURE, appearance)
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    hide_on_close(window, event, LABEL);
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Some(secondary) = window.app_handle().get_webview_window(LABEL) {
            let _ = secondary.destroy();
        }
    }
}

#[tauri::command]
pub async fn workload_management_open_folder<R: Runtime>(window: Window<R>, path: String) -> Result<(), String> {
    if window.label() != FEATURE.label { return Err("Expected Workload Management window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&path);
        if !path.is_absolute() || !path.is_dir() { return Err("The Runner folder is unavailable".into()); }
        crate::desktop_folder::open(path)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn workload_management_select_archive<R: Runtime>(window: Window<R>, path: String) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub main window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        crate::desktop_folder::select_file(std::path::Path::new(&path))
    }).await.map_err(|error| error.to_string())?
}
