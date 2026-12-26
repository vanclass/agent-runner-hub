
#[path = "project_management_pipes.rs"]
mod pipes;

use crate::desktop_terminal::installation;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    process::Command,
    sync::{mpsc, Arc, Condvar, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, Runtime, Window, WindowEvent};
use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};

const UNIFIED_PROTOCOL: &str = "runner.management.v1";
const READY_TIMEOUT: Duration = Duration::from_secs(45);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(30);
// CPython has already opened the management pipe as sys.stdin. Keep it for
// the protocol and give native subprocesses a separate default input handle.
const MANAGEMENT_ENTRY: &str = r#"
import ctypes
import msvcrt
import os
import runpy
from ctypes import wintypes

set_standard_handle = ctypes.WinDLL("kernel32", use_last_error=True).SetStdHandle
set_standard_handle.argtypes = (wintypes.DWORD, wintypes.HANDLE)
set_standard_handle.restype = wintypes.BOOL
with open(os.devnull, "rb") as empty:
    if not set_standard_handle(0xfffffff6, msvcrt.get_osfhandle(empty.fileno())):
        raise ctypes.WinError(ctypes.get_last_error())
    runpy.run_module("runner", run_name="__main__", alter_sys=True)
"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureKind { Startup, Transport, ProcessExit, Shutdown, Request, Cancelled }
#[derive(Debug, Clone, Serialize)]
pub struct Failure {
    kind: FailureKind,
    detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_id: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    unsent: bool,
}
fn is_false(value: &bool) -> bool { !*value }
impl Failure {
    pub(super) fn new(kind: FailureKind, detail: impl Into<String>) -> Self {
        Self { kind, detail: detail.into(), request_id: None, unsent: false }
    }

    pub(super) fn unsent(mut self) -> Self {
        self.unsent = true;
        self.request_id = None;
        self
    }

    pub(super) fn after_admission(mut self) -> Self {
        self.unsent = false;
        self
    }

    pub(super) fn detail(&self) -> &str { &self.detail }
    pub(super) fn was_unsent(&self) -> bool { self.unsent }
    pub(super) fn is_cancelled(&self) -> bool { matches!(self.kind, FailureKind::Cancelled) }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum Notice {
    Event { record: Value },
    Failure { failure: Failure },
    UpdateWatchFailure { detail: String },
    Drained,
}

struct PendingResponse {
    domain: String,
    reply: mpsc::Sender<Result<Value, Failure>>,
}
struct Link {
    writer: Option<mpsc::Sender<Vec<u8>>>,
    pending: HashMap<String, PendingResponse>,
    methods: Option<Vec<String>>,
    failure: Option<Failure>,
    closing: bool,
    next_id: u64,
}

pub(super) struct Connection {
    link: Mutex<Link>,
    ready: Condvar,
    notify: Box<dyn Fn(Notice) + Send + Sync>,
}

impl Connection {
    fn fail(&self, failure: Failure) {
        let mut link = self.link.lock().unwrap();
        if link.failure.is_some() { return; }
        let intentional = link.closing;
        link.writer.take();
        link.failure = Some(failure.clone());
        for (id, reply) in link.pending.drain() {
            let _ = reply.reply.send(Err(Failure { request_id: Some(id), ..failure.clone() }));
        }
        self.ready.notify_all();
        drop(link);
        if !intentional {
            (self.notify)(Notice::Failure { failure });
        }
    }

    fn read(&self, mut output: impl BufRead) {
        let mut line = Vec::new();
        let result = loop {
            line.clear();
            match output.read_until(b'\n', &mut line) {
                Ok(0) => break Ok(()),
                Ok(_) if line.ends_with(b"\n") => {
                    if let Err(reason) = self.record(serde_json::from_slice(&line)) { break Err(reason); }
                }
                Ok(_) => break Err("Runner management stdout ended mid-record".into()),
                Err(error) => break Err(format!("Could not read Runner management stdout: {error}")),
            }
        };
        if let Err(reason) = result {
            let startup = self.link.lock().unwrap().methods.is_none();
            self.fail(Failure::new(if startup { FailureKind::Startup } else { FailureKind::Transport }, reason));
        }
        self.link.lock().unwrap().writer.take();
    }

    fn record(&self, value: serde_json::Result<Value>) -> Result<(), String> {
        let record = value.map_err(|e| format!("Invalid Runner management JSON at column {}", e.column()))?;
        if record["protocol"] != UNIFIED_PROTOCOL {
            if let Some(code) = record["failure_code"].as_str().filter(|code| code.len() <= 100
                && code.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')) {
                return Err(format!("Runner startup reported {code} before protocol readiness"));
            }
            return Err(format!("Expected protocol {UNIFIED_PROTOCOL}. Verify the installed Runner supports this management interface."));
        }
        let mut link = self.link.lock().unwrap();
        match (record["type"].as_str(), &link.methods) {
            (Some("ready"), None) => {
                let methods: Vec<String> = serde_json::from_value(record["methods"].clone())
                    .map_err(|_| "Runner management ready record has no method list")?;
                link.methods = Some(methods);
                self.ready.notify_all();
            }
            (Some("response"), Some(_)) => {
                let id = record["id"].as_str().ok_or("Runner management response has no request ID")?;
                if !record["outcome"].is_string() { return Err("Runner management response has no outcome".into()); }
                let pending = link.pending.get(id).ok_or("Runner management response has an unknown request ID")?;
                if record["domain"] != pending.domain {
                    return Err("Runner management response has a different domain".into());
                }
                let _ = link.pending.remove(id).unwrap().reply.send(Ok(record));
            }
            (Some("event"), Some(_)) if record["event"].is_string() => {
                if !matches!(record["domain"].as_str(), Some("workload" | "project")) {
                    return Err("Runner management event has no recognized domain".into());
                }
                drop(link);
                (self.notify)(Notice::Event { record });
            }
            _ => return Err("Unexpected Runner management record before or after readiness".into()),
        }
        Ok(())
    }

    pub(super) fn methods(&self) -> Result<Vec<String>, Failure> {
        let link = self.link.lock().unwrap();
        let (link, _) = self.ready.wait_timeout_while(link, READY_TIMEOUT, |link|
            link.methods.is_none() && link.failure.is_none() && !link.closing).unwrap();
        if let Some(failure) = &link.failure { return Err(failure.clone()); }
        if let (Some(methods), Some(_)) = (&link.methods, &link.writer) {
            return Ok(methods.clone());
        }
        Err(Failure::new(FailureKind::Startup, format!("Runner did not become ready on {UNIFIED_PROTOCOL}")))
    }

    pub(super) fn request(&self, method: String, params: Value) -> Result<Value, Failure> {
        let enqueue = || {
            let mut link = self.link.lock().unwrap();
            if let Some(failure) = &link.failure { return Err(failure.clone()); }
            if link.closing || !params.is_object()
                || !link.methods.as_ref().is_some_and(|methods| methods.contains(&method)) {
                return Err(Failure::new(FailureKind::Request, format!("Unavailable management request: {method}")));
            }
            let writer = link.writer.clone().ok_or_else(||
                Failure::new(FailureKind::Request, "Runner management stdin is closed"))?;
            link.next_id += 1;
            let id = link.next_id.to_string();
            let mut bytes = serde_json::to_vec(&json!({ "id": id, "method": method, "params": params }))
                .map_err(|e| Failure::new(FailureKind::Request, e.to_string()))?;
            bytes.push(b'\n');
            let (sender, response) = mpsc::channel();
            writer.send(bytes).map_err(|_| Failure::new(FailureKind::Request, "Runner management writer stopped"))?;
            let domain = method.split('.').next().unwrap().to_owned();
            link.pending.insert(id, PendingResponse { domain, reply: sender });
            Ok(response)
        };
        let response = enqueue().map_err(Failure::unsent)?;
        response.recv().map_err(|_| Failure::new(FailureKind::Transport, "Runner management response channel closed"))?
    }

    pub(super) fn close_input(&self) {
        let mut link = self.link.lock().unwrap();
        link.closing = true;
        link.writer.take();
        self.ready.notify_all();
    }

    pub(super) fn closing(&self) -> bool {
        self.link.lock().unwrap().closing
    }
}

pub(super) struct Process {
    pub(super) connection: Arc<Connection>,
    // Job Object and root PID from the contained launch. The job settles before stop returns.
    pub(super) containment: (Arc<crate::desktop_terminal::job::Job>, u32),
    monitor: Option<JoinHandle<Result<(), String>>>,
}

impl Process {
    pub(super) fn unified(verified: &installation::Installation,
        notify: impl Fn(Notice) + Send + Sync + 'static) -> Result<Self, Failure> {
        Self::start(&management_command(verified), notify)
    }

    fn start(command: &Command, notify: impl Fn(Notice) + Send + Sync + 'static) -> Result<Self, Failure> {
        let (child, mut stdin, stdout, mut stderr) = pipes::spawn(command)
            .map_err(|e| Failure::new(FailureKind::Startup, e))?;
        let containment = child.containment();
        let (writer, output) = mpsc::channel::<Vec<u8>>();
        let connection = Arc::new(Connection {
            link: Mutex::new(Link { writer: Some(writer), pending: HashMap::new(), methods: None,
                failure: None, closing: false, next_id: 0 }),
            ready: Condvar::new(),
            notify: Box::new(notify),
        });
        let writing = connection.clone();
        let input = thread::spawn(move || {
            for record in output {
                if let Err(error) = stdin.write_all(&record) {
                    writing.fail(Failure::new(FailureKind::Transport, format!("Runner management stdin write failed: {error}")));
                    break;
                }
            }
        });
        let reading = connection.clone();
        let output = thread::spawn(move || reading.read(BufReader::new(stdout)));
        // Stderr is unstructured and can contain secrets from Runner's children.
        // Drain it concurrently and retain its byte count separately from protocol input.
        let errors = thread::spawn(move || {
            let mut total = 0;
            let mut bytes = [0; 8192];
            loop {
                match stderr.read(&mut bytes) {
                    Ok(0) | Err(_) => return total,
                    Ok(size) => total += size as u64,
                }
            }
        });
        let observing = connection.clone();
        let monitor = thread::spawn(move || {
            let mut deadline = None;
            let exit = loop {
                match child.wait(Duration::from_millis(25)) {
                    Ok(None) => {}
                    exit => break exit,
                }
                let link = observing.link.lock().unwrap();
                if link.writer.is_none() {
                    let grace = if link.methods.is_some() { SHUTDOWN_GRACE } else { Duration::ZERO };
                    if Instant::now() >= *deadline.get_or_insert_with(|| Instant::now() + grace) {
                        break Ok(None);
                    }
                }
            };
            let cleanup = child.settle_tree();
            drop(child);
            observing.link.lock().unwrap().writer.take();
            let _ = input.join();
            let _ = output.join();
            let stderr_size = errors.join().unwrap_or(0);
            let forced = matches!(exit, Ok(None)) && observing.link.lock().unwrap().methods.is_some();
            let wait_failed = exit.is_err();
            let (kind, detail) = match exit {
                Ok(Some(code)) => (FailureKind::ProcessExit, format!("Runner management exited with status {code}")),
                Ok(None) => (FailureKind::Shutdown, "Runner management did not settle after stdin closed".into()),
                Err(error) => (FailureKind::ProcessExit, format!("Could not observe Runner management exit: {error}")),
            };
            let cleanup_detail = cleanup.as_ref().err().map_or(String::new(), |e| format!(". {e}"));
            let detail = format!("{detail} ({stderr_size} stderr bytes){cleanup_detail}");
            observing.fail(Failure::new(kind, detail.clone()));
            (observing.notify)(Notice::Drained);
            // Intentional close suppresses transport notices. Preserve failed
            // native exit observation for the caller joining this monitor.
            if wait_failed { return Err(detail); }
            if forced {
                return cleanup.and(Err("Runner management was terminated after its shutdown deadline. Operation outcomes require verification.".into()));
            }
            cleanup
        });
        Ok(Self { connection, containment, monitor: Some(monitor) })
    }

    pub(super) fn stop(mut self) -> Result<(), String> {
        self.connection.close_input();
        self.monitor.take().unwrap().join().map_err(|_| "Runner management monitor panicked".to_string())?
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Appearance { language: String, theme: String }

fn management_command(verified: &installation::Installation) -> Command {
    // Hold the native handle on the verified interpreter, not the venv redirector.
    let mut command = Command::new(&verified.interpreter);
    command.args(["-I", "-B", "-c", MANAGEMENT_ENTRY]);
    command.args(["manage", "--repo-root"]).arg(&verified.root).current_dir(&verified.root);
    installation::clean_environment(&mut command);
    command.env("__PYVENV_LAUNCHER__", &verified.python);
    command.env("PYTHONIOENCODING", "utf-8");
    command
}

impl Appearance {
    fn title(&self, instance: &crate::hub_instance::Instance, feature: Feature) -> String {
        let base = if self.language == "ko" { feature.korean_title } else { feature.title };
        instance.title(base, &self.language)
    }
}

#[derive(Default)]
pub(super) struct ManagementWindow<D> {
    appearance: Mutex<Option<Appearance>>,
    destination: Mutex<Option<D>>,
    window_open: tauri::async_runtime::Mutex<()>,
}

#[derive(Clone, Copy)]
pub struct Feature {
    pub label: &'static str,
    pub title: &'static str,
    pub korean_title: &'static str,
    pub size: (f64, f64),
    pub minimum: (f64, f64),
    pub single_destination: bool,
}

impl Feature {
    fn event(self, suffix: &str) -> String { format!("{}-{suffix}", self.label) }

    fn check<R: Runtime>(self, window: &Window<R>) -> Result<(), String> {
        if window.label() == self.label { Ok(()) } else { Err(format!("Expected {} window", self.title)) }
    }
}

impl<D: Send + 'static> ManagementWindow<D> {
    fn build<R: Runtime>(app: &tauri::AppHandle<R>, feature: Feature, appearance: &Appearance)
        -> Result<tauri::WebviewWindow<R>, String> {
        let instance = app.state::<crate::hub_instance::Instance>();
        crate::management_window::build(app, feature.label, feature.label,
            appearance.title(&instance, feature), feature.size, feature.minimum)
    }

    pub(super) async fn open<R: Runtime>(&self, window: &Window<R>, feature: Feature, appearance: Appearance,
        destination: Option<D>, activate: bool, closing: impl Fn() -> bool) -> Result<(), String> {
        if window.label() != "main" { return Err(format!("{} opens from the Hub menu", feature.title)); }
        let app = window.app_handle();
        let _opening = self.window_open.lock().await;
        if closing() { return Err("Hub is exiting".into()); }
        self.appearance(window, feature, Some(appearance.clone()))?;
        let activate = activate || window.is_focused().map_err(|e| e.to_string())?;
        if !feature.single_destination {
            *self.destination.lock().unwrap() = destination;
        } else {
            let mut pending = self.destination.lock().unwrap();
            if destination.is_some() && pending.is_some() && app.get_webview_window(feature.label).is_some() {
                return Err("Workload Management already has a pending destination".into());
            }
            if destination.is_some() || app.get_webview_window(feature.label).is_none() {
                *pending = destination;
            }
        }
        let secondary = match app.get_webview_window(feature.label) {
            Some(existing) => existing,
            None => Self::build(app, feature, &appearance)?,
        };
        if closing() {
            let _ = secondary.destroy();
            return Err("Hub is exiting".into());
        }
        secondary.emit(&feature.event("destination"), ()).map_err(|e| e.to_string())?;
        if activate {
            crate::hub_window::activate(&secondary).map_err(|e| e.to_string())?;
        } else {
            let hwnd = secondary.hwnd().map_err(|e| e.to_string())?;
            unsafe { ShowWindow(hwnd.0, SW_SHOWNOACTIVATE); }
        }
        Ok(())
    }

    // Recreate only the surface. Retain any pending destination and the
    // external execution owner. Never submit an operation on restoration.
    pub(super) async fn restore<R: Runtime>(&self, app: &tauri::AppHandle<R>, feature: Feature) -> Result<(), String> {
        let _opening = self.window_open.lock().await;
        if app.get_webview_window(feature.label).is_some() { return Ok(()); }
        let appearance = self.appearance.lock().unwrap().clone().ok_or("Missing management appearance")?;
        let secondary = Self::build(app, feature, &appearance)?;
        if app.get_webview_window("main").is_none() || app.state::<Arc<crate::external_work::ExternalWorkManager>>().closing() {
            let _ = secondary.destroy();
            return Err("Hub is exiting".into());
        }
        let hwnd = secondary.hwnd().map_err(|e| e.to_string())?;
        unsafe { ShowWindow(hwnd.0, SW_SHOWNOACTIVATE); }
        Ok(())
    }

    pub(super) fn destination<R: Runtime>(&self, window: &Window<R>, feature: Feature) -> Result<Option<D>, String> {
        feature.check(window)?;
        Ok(self.destination.lock().unwrap().take())
    }

    pub(super) fn appearance<R: Runtime>(&self, window: &Window<R>, feature: Feature,
        appearance: Option<Appearance>) -> Result<Option<Appearance>, String> {
        match (window.label(), appearance) {
            ("main", Some(value)) => {
                *self.appearance.lock().unwrap() = Some(value.clone());
                if let Some(secondary) = window.app_handle().get_webview_window(feature.label) {
                    let instance = window.state::<crate::hub_instance::Instance>();
                    secondary.set_title(&value.title(&instance, feature)).map_err(|e| e.to_string())?;
                    secondary.emit(&feature.event("appearance"), &value).map_err(|e| e.to_string())?;
                }
                Ok(Some(value))
            }
            (label, None) if label == feature.label => Ok(self.appearance.lock().unwrap().clone()),
            _ => Err(format!("Unexpected {} appearance caller", feature.title)),
        }
    }

}

pub(super) fn hide_on_close<R: Runtime>(window: &Window<R>, event: &WindowEvent, label: &str) {
    if window.label() == label {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            // A nonactivating Win32 show does not update Tao's cached visibility.
            if let Ok(hwnd) = window.hwnd() {
                unsafe { ShowWindow(hwnd.0, SW_HIDE); }
            }
            let _ = window.hide();
        }
    }
}

#[cfg(test)]
#[path = "project_management_tests.rs"]
mod tests;
