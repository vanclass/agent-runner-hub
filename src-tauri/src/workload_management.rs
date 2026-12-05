use crate::management_desktop::{Appearance, Failure, FailureKind, Feature, Management};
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
    single_destination: true,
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
pub async fn workload_management_connect<R: Runtime>(window: Window<R>, root: Option<String>) -> Result<(u32, Vec<String>), Failure> {
    if window.label() == "main" {
        let root = root.ok_or_else(|| Failure::new(FailureKind::Startup, "No verified Runner installation is selected"))?;
        return WorkloadManagementProcess::connect_transport(window, FEATURE, Some(root)).await;
    }
    WorkloadManagementProcess::connect_window(window, FEATURE).await
}

#[tauri::command]
pub async fn workload_management_request<R: Runtime>(window: Window<R>, connection_id: u32, method: String, params: Value) -> Result<Value, Failure> {
    if window.label() == "main" {
        if !matches!(method.as_str(), "inventory" | "export.prepare" | "export.start" | "export.cancel" | "operations.get") {
            return Err(Failure::new(FailureKind::Request, "Expected a workload export method").unsent());
        }
        return WorkloadManagementProcess::request_on_connection(window, Some(connection_id), method, params).await;
    }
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

#[tauri::command]
pub async fn workload_management_select_archive<R: Runtime>(window: Window<R>, path: String) -> Result<(), String> {
    if window.label() != "main" { return Err("Expected Hub main window".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        crate::desktop_folder::select_file(std::path::Path::new(&path))
    }).await.map_err(|error| error.to_string())?
}
