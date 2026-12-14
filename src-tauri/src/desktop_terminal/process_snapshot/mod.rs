use super::Sessions;
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{Runtime, State, WebviewWindow};

#[cfg(windows)]
#[path = "windows.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;

#[derive(Serialize)]
pub(crate) struct Snapshot {
    native: Process,
    webview: Group,
    runners: Option<Vec<Group>>,
}

#[derive(Default, Serialize)]
struct Group {
    session: Option<String>,
    tab: Option<String>,
    complete: bool,
    processes: Vec<Process>,
}

#[derive(Serialize)]
struct Process {
    pid: u32,
    name: Option<String>,
    cpu: Option<f64>,
    memory: Option<u64>,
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
}

impl Inventory {
    fn groups(&mut self) -> impl Iterator<Item = &mut Group> {
        self.runners.iter_mut().flatten().chain(std::iter::once(&mut self.webview))
    }

    fn collect<R: Runtime>(window: &WebviewWindow<R>, sessions: &Sessions) -> Self {
        let mut inventory = platform::discover(window, sessions);
        inventory.deduplicate();
        inventory
    }

    fn deduplicate(&mut self) {
        let mut seen = std::collections::HashSet::from([std::process::id()]);
        for group in self.groups() {
            group.processes.retain(|process| seen.insert(process.pid));
        }
    }
}

impl Process {
    fn new(pid: u32) -> Self {
        Self { pid, name: None, cpu: None, memory: None }
    }
}

#[tauri::command]
pub async fn hub_process_snapshot<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Arc<Sessions>>,
) -> Result<Snapshot, String> {
    if window.label() != "main" {
        return Err("Only the Hub can inspect its processes".into());
    }
    let sessions = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut initial = Inventory::collect(&window, &sessions);
        let mut native = Process::new(std::process::id());
        let before: HashMap<_, _> = std::iter::once(&native)
            .chain(initial.groups().flat_map(|group| &group.processes))
            .filter_map(|p| platform::read(p.pid, None).map(|sample| (p.pid, sample)))
            .collect();

        // One shared interval amortizes timer granularity across all processes.
        std::thread::sleep(Duration::from_millis(300));

        let mut latest = Inventory::collect(&window, &sessions);
        let processors = platform::processors();
        for p in std::iter::once(&mut native)
            .chain(latest.groups().flat_map(|group| &mut group.processes))
        {
            let pid = p.pid;
            let after = platform::read(pid, Some(p));
            p.cpu = after.and_then(|end| end.usage(before.get(&pid)?, processors));
        }
        Snapshot { native, webview: latest.webview, runners: latest.runners }
    })
    .await
    .map_err(|error| error.to_string())
}
