use crate::management_desktop::{Appearance, Failure, Feature, Management};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Runtime, Window, WindowEvent};

pub(super) const FEATURE: Feature = Feature {
    label: "project-management",
    title: "Project Management",
    korean_title: "프로젝트 관리",
    protocol: "runner.project-management.v1",
    command: "project",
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

pub type ProjectManagementProcess = Management<Destination>;

#[tauri::command]
pub async fn project_management_open<R: Runtime>(window: Window<R>, root: String, appearance: Appearance,
    destination: Option<Destination>, activate: Option<bool>) -> Result<(), String> {
    ProjectManagementProcess::open(window, FEATURE, root, appearance, destination, activate.unwrap_or(false)).await
}

#[tauri::command]
pub fn project_management_destination<R: Runtime>(window: Window<R>) -> Result<Option<Destination>, String> {
    ProjectManagementProcess::destination(window, FEATURE)
}

#[tauri::command]
pub fn project_management_set_title<R: Runtime>(
    window: Window<R>, title: String, language: String,
) -> Result<(), String> {
    use tauri::Manager;
    if window.label() != FEATURE.label {
        return Err("Expected Project Management window".into());
    }
    let instance = window.state::<crate::hub_instance::Instance>();
    window.set_title(&instance.title(&title, &language)).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn project_management_appearance<R: Runtime>(window: Window<R>, appearance: Option<Appearance>) -> Result<Option<Appearance>, String> {
    ProjectManagementProcess::appearance(&window, FEATURE, appearance)
}

#[tauri::command]
pub async fn project_management_connect<R: Runtime>(window: Window<R>) -> Result<Vec<String>, Failure> {
    ProjectManagementProcess::connect_window(window, FEATURE).await.map(|(_, methods)| methods)
}

#[tauri::command]
pub async fn project_management_request<R: Runtime>(window: Window<R>, method: String, params: Value) -> Result<Value, Failure> {
    ProjectManagementProcess::request(window, FEATURE, None, method, params).await
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    ProjectManagementProcess::on_window_event(window, event, FEATURE);
}

pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    ProjectManagementProcess::shutdown(app, FEATURE);
}

#[tauri::command]
pub async fn project_management_settle<R: Runtime>(window: Window<R>) -> Result<Option<bool>, String> {
    ProjectManagementProcess::settle_window(window, FEATURE).await
}
