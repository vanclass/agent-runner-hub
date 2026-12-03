use crate::management_desktop::{Appearance, Failure, Feature, Management};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Runtime, Window, WindowEvent};

pub(super) const FEATURE: Feature = Feature {
    label: "workload-management",
    title: "Workload Management",
    korean_title: "작업 이력 관리",
    protocol: "runner.workload-management.v1",
    command: "workloads",
    size: (1060., 700.),
    minimum: (610., 410.),
};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    page: String,
}

pub type WorkloadManagementProcess = Management<Destination>;

#[tauri::command]
pub async fn workload_management_open<R: Runtime>(window: Window<R>, root: String, appearance: Appearance,
    destination: Option<Destination>, activate: Option<bool>) -> Result<(), String> {
    WorkloadManagementProcess::open(window, FEATURE, root, appearance, destination, activate.unwrap_or(false)).await
}

#[tauri::command]
pub fn workload_management_destination<R: Runtime>(window: Window<R>) -> Result<Option<Destination>, String> {
    WorkloadManagementProcess::destination(window, FEATURE)
}

#[tauri::command]
pub fn workload_management_appearance<R: Runtime>(window: Window<R>, appearance: Option<Appearance>) -> Result<Option<Appearance>, String> {
    WorkloadManagementProcess::appearance(&window, FEATURE, appearance)
}

#[tauri::command]
pub async fn workload_management_connect<R: Runtime>(window: Window<R>) -> Result<(u32, Vec<String>), Failure> {
    WorkloadManagementProcess::connect_window(window, FEATURE).await
}

#[tauri::command]
pub async fn workload_management_request<R: Runtime>(window: Window<R>, connection_id: u32, method: String, params: Value) -> Result<Value, Failure> {
    WorkloadManagementProcess::request(window, FEATURE, Some(connection_id), method, params).await
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    WorkloadManagementProcess::on_window_event(window, event, FEATURE);
}

pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    WorkloadManagementProcess::shutdown(app, FEATURE);
}

#[tauri::command]
pub async fn workload_management_settle<R: Runtime>(window: Window<R>) -> Result<Option<bool>, String> {
    WorkloadManagementProcess::settle_window(window, FEATURE).await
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
