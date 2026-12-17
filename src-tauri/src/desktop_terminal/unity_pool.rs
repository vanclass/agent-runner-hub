use super::{external_work::ExternalWorkManager, installation::{self, Installation}};
use serde::Deserialize;
use std::{
    io::Read,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::Arc,
};
use tauri::{Manager, Runtime, Window};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Failure {
    Permission,
    Storage,
    Invalid,
    Legacy,
    Input,
    UnsafePath,
    ProfileUnavailable,
    Changed,
    Unconfirmed,
    Unsupported,
    Unknown,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Reply {
    Success { ok: bool, sandbox_count: String },
    Error { ok: bool, code: String, #[serde(rename = "remedy")] _remedy: Option<String> },
}

fn decimal(value: &str) -> bool {
    !value.is_empty() && !value.starts_with('0') && value.bytes().all(|b| b.is_ascii_digit())
}

fn response(status: Option<i32>, stdout: &[u8], count: Option<&str>) -> Result<String, Failure> {
    let incompatible = if count.is_some() { Failure::Unconfirmed } else { Failure::Unknown };
    match (status, serde_json::from_slice::<Reply>(stdout)) {
        (Some(0), Ok(Reply::Success { ok: true, sandbox_count }))
            if decimal(&sandbox_count) && count.is_none_or(|requested| requested == sandbox_count) =>
                Ok(sandbox_count),
        (Some(2), Ok(Reply::Error { ok: false, code, .. })) if code == "INVALID_INPUT" =>
            Err(Failure::Input),
        // Older parsers reject the subcommand before emitting a machine response.
        (Some(2), Err(_)) if stdout.is_empty() => Err(Failure::Unsupported),
        (Some(1), Ok(Reply::Error { ok: false, code, .. })) => Err(match code.as_str() {
            "POOL_INVALID" => Failure::Invalid,
            "PROFILE_CUTOVER" => Failure::Legacy,
            "PERMISSION_DENIED" => Failure::Permission,
            "STORAGE_FAILURE" => Failure::Storage,
            "PATH_UNSAFE" => Failure::UnsafePath,
            "PROFILE_UNAVAILABLE" => Failure::ProfileUnavailable,
            "POOL_CHANGED" => Failure::Changed,
            "UPDATE_UNCONFIRMED" => Failure::Unconfirmed,
            _ => incompatible,
        }),
        _ => Err(incompatible),
    }
}

fn request(verified: &Installation, count: Option<&str>) -> Result<String, Failure> {
    // Use the same isolated import path verified by installation::resolve.
    let mut command = Command::new(&verified.interpreter);
    installation::clean_environment(&mut command);
    command.current_dir(&verified.root)
        .env("__PYVENV_LAUNCHER__", &verified.python)
        .env("PYTHONIOENCODING", "utf-8")
        .args(["-I", "-B", "-m", "runner", "unity-sandbox-count"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    match count {
        Some(value) if decimal(value) => command.args(["set", value]),
        Some(_) => return Err(Failure::Input),
        None => command.arg("get"),
    };

    let mut child = command.spawn().map_err(|error| match error.kind() {
        std::io::ErrorKind::PermissionDenied => Failure::Permission,
        _ => Failure::Unknown,
    })?;
    // Drain during the bounded wait. A decimal response can exceed a pipe buffer.
    let mut stdout = child.stdout.take().unwrap();
    let reader = std::thread::Builder::new().spawn(move || {
        let mut bytes = Vec::new();
        stdout.read_to_end(&mut bytes).map(|_| bytes)
    });
    let status = installation::wait_for_exit(&mut child).ok().and_then(|s| s.code());
    let output = reader.ok().and_then(|r| r.join().ok()).and_then(Result::ok);
    response(status, output.as_deref().unwrap_or_default(), count)
}

async fn run<R: Runtime>(window: Window<R>, count: Option<String>) -> Result<String, Failure> {
    if window.label() != "main" {
        return Err(Failure::Permission);
    }
    let verified = window.state::<Arc<ExternalWorkManager>>().verified_installation()
        .ok_or(Failure::Permission)?;
    let failure = if count.is_some() { Failure::Unconfirmed } else { Failure::Unknown };
    tauri::async_runtime::spawn_blocking(move || request(&verified, count.as_deref()))
        .await.map_err(|_| failure)?
}

#[tauri::command]
pub(super) async fn unity_sandbox_count<R: Runtime>(window: Window<R>) -> Result<String, Failure> {
    run(window, None).await
}

#[tauri::command]
pub(super) async fn save_unity_sandbox_count<R: Runtime>(
    window: Window<R>, count: String,
) -> Result<String, Failure> {
    run(window, Some(count)).await
}

#[cfg(test)]
mod tests;
