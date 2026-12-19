mod monitor;
pub(crate) mod window;
pub(crate) use monitor::Monitor;
use monitor::Baseline;
use super::Sessions;
use serde::Serialize;
use std::{
    sync::Arc,
    time::Instant,
};
use tauri::{Manager, Runtime, State, WebviewWindow};

#[cfg(windows)]
#[path = "windows.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;

#[derive(Serialize)]
pub(crate) struct Snapshot {
    #[serde(rename = "memoryKind")]
    memory_kind: &'static str,
    system: System,
    native: Process,
    webview: Group,
    runners: Option<Vec<Group>>,
    workers: Option<Vec<Worker>>,
}

// PC-wide readings from the same acquisition as the process inventory.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct System {
    cpu: Option<f64>,
    memory_capacity: Option<u64>,
    memory_used: Option<u64>,
}

// Cumulative time of all logical processors. The total includes idle time.
#[derive(Clone, Copy)]
struct Processors {
    idle: u64,
    total: u64,
}

impl Processors {
    fn usage(&self, before: &Self) -> Option<f64> {
        let total = self.total.checked_sub(before.total)?;
        let idle = self.idle.checked_sub(before.idle)?;
        (total > 0 && idle <= total).then(|| 100.0 * (total - idle) as f64 / total as f64)
    }
}

#[derive(Default, Serialize)]
struct Group {
    session: Option<String>,
    tab: Option<String>,
    complete: bool,
    // The launched root PID, present only while it is a verified member of the job.
    #[serde(skip_serializing_if = "Option::is_none")]
    root: Option<u32>,
    processes: Vec<Process>,
}

// A launched Runner management Worker and the members of its contained job.
#[derive(Serialize)]
struct Worker {
    id: u32,
    state: &'static str,
    complete: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    root: Option<u32>,
    processes: Vec<Process>,
}

#[derive(Serialize)]
struct Process {
    pid: u32,
    name: Option<String>,
    // Full image path. Rows group repeated instances of the same executable by it.
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    // Creation time in Unix milliseconds. Together with the PID it identifies one process.
    #[serde(skip_serializing_if = "Option::is_none")]
    created: Option<u64>,
    cpu: Option<f64>,
    memory: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    views: Option<Views>,
}

// Hub views served by one WebView2 process. Shared readings are never divided between views.
#[derive(Debug, PartialEq, Serialize)]
struct Views {
    // window, shared, unidentified or unavailable
    kind: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    windows: Vec<String>,
}

struct Counter {
    identity: u64,
    seconds: f64,
    at: Instant,
}

impl Counter {
    fn usage(&self, before: &Self, processors: u32) -> Option<f64> {
        let elapsed = self.at.duration_since(before.at).as_secs_f64();
        let delta = self.seconds - before.seconds;
        (self.identity == before.identity && processors > 0 && elapsed > 0.0 && delta >= 0.0)
            .then(|| 100.0 * delta / elapsed / processors as f64)
    }
}

#[derive(Default)]
struct Inventory {
    webview: Group,
    runners: Option<Vec<Group>>,
    workers: Option<Vec<Worker>>,
}

impl Inventory {
    // Earlier memberships take precedence when a PID appears more than once.
    fn memberships(&mut self) -> impl Iterator<Item = &mut Vec<Process>> {
        self.runners.iter_mut().flatten().map(|group| &mut group.processes)
            .chain(self.workers.iter_mut().flatten().map(|worker| &mut worker.processes))
            .chain(std::iter::once(&mut self.webview.processes))
    }

    fn collect<R: Runtime>(window: &WebviewWindow<R>, sessions: &Sessions, monitor: &Monitor) -> Self {
        let mut inventory = platform::discover(window, sessions, monitor);
        inventory.deduplicate();
        inventory
    }

    fn deduplicate(&mut self) {
        let mut seen = std::collections::HashSet::from([std::process::id()]);
        for processes in self.memberships() {
            processes.retain(|process| seen.insert(process.pid));
        }
    }
}

impl Process {
    fn new(pid: u32) -> Self {
        Self { pid, name: None, path: None, created: None, cpu: None, memory: None, role: None, views: None }
    }
}

#[tauri::command]
pub async fn hub_process_snapshot<R: Runtime>(
    window: tauri::Window<R>,
    state: State<'_, Arc<Sessions>>,
    monitor: State<'_, Arc<Monitor>>,
    generation: String,
    fresh: Option<bool>,
) -> Result<Option<Snapshot>, String> {
    if window.label() != window::LABEL { return Err("Expected process window".into()); }
    let main = window.get_webview_window("main").ok_or("Hub closed")?;
    // A previous window's acquisition can still be draining during reopen.
    let monitor = monitor.inner().clone();
    let flight = monitor.sampling.clone().lock_owned().await;
    if window.is_minimized().map_err(|e| e.to_string())?
        || !window.is_visible().map_err(|e| e.to_string())?
    {
        let process = window.clone();
        window.run_on_main_thread(move || window::sync_activity(&process)).map_err(|e| e.to_string())?;
        return Ok(None);
    }
    let previous = monitor.begin(&generation)?;
    let before = if fresh == Some(true) { Baseline::default() } else { previous };
    let sessions = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _flight = flight;
        let mut native = Process::new(std::process::id());
        let mut latest = Inventory::collect(&main, &sessions, &monitor);
        let mut next = Baseline::new(platform::processors());
        let cpu = next.observe_system(&before, platform::processor_times());
        let (memory_capacity, memory_used) = platform::physical_memory().unzip();
        let system = System { cpu, memory_capacity, memory_used };
        for p in std::iter::once(&mut native)
            .chain(latest.memberships().flatten())
        {
            let pid = p.pid;
            let after = platform::read(pid, Some(p));
            next.observe(&before, p, after);
        }
        monitor.replace(&generation, next)?;
        Ok(Some(Snapshot {
            memory_kind: platform::MEMORY_KIND,
            system, native, webview: latest.webview, runners: latest.runners, workers: latest.workers,
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

// On-demand metadata for one process of the latest sample.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Details {
    parent: Option<u32>,
    // False when the parent PID no longer identifies a process created before this one.
    parent_running: Option<bool>,
    path: Option<String>,
    purpose: Option<String>,
}

// Waits for any sampling flight, so a request never overlaps an acquisition.
#[tauri::command]
pub async fn hub_process_details<R: Runtime>(
    window: tauri::Window<R>,
    monitor: State<'_, Arc<Monitor>>,
    generation: String,
    pid: u32,
    created: u64,
) -> Result<Option<Details>, String> {
    if window.label() != window::LABEL { return Err("Expected process window".into()); }
    let monitor = monitor.inner().clone();
    let flight = monitor.sampling.clone().lock_owned().await;
    // Only a process from the latest Hub family sample with the same creation identity.
    let Some(identity) = monitor.observed(&generation, pid)?
        .filter(|&identity| platform::unix_ms(identity) == Some(created)) else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || {
        let _flight = flight;
        platform::details(pid, identity)
    })
    .await
    .map_err(|error| error.to_string())
}
