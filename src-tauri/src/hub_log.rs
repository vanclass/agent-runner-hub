use serde::{Deserialize, Serialize};
use std::{fs::{self, OpenOptions}, io::Write, path::{Path, PathBuf}, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};
use tauri::{Runtime, State, Window};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Event {
    pub component: String,
    pub operation: String,
    pub runner: String,
    pub target: String,
    pub expected: String,
    pub actual: String,
    pub code: String,
    pub next_action: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record { pub sequence: u64, pub timestamp: u64, #[serde(flatten)] pub event: Event }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request { pub retention_days: u32, pub event: Option<Event> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History { pub records: Vec<Record>, pub issue: Option<String> }
pub struct Store(Mutex<Storage>);

enum Storage {
    Persistent(PathBuf),
    Memory(Vec<Record>),
}

impl Store {
    #[cfg(windows)]
    pub fn record_native(&self, event: Event) -> Result<(), String> {
        // Only the preferences owner can select a shorter retention window.
        let history = self.transact(Request { retention_days: u32::MAX, event: Some(event) })?;
        history.issue.map_or(Ok(()), Err)
    }

    fn transact(&self, request: Request) -> Result<History, String> {
        let mut storage = self.0.lock().map_err(|_| "HUB_LOG_LOCK_FAILED")?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "HUB_LOG_CLOCK_FAILED")?.as_millis() as u64;
        storage.transact(request, now)
    }

    pub fn new(app_data: Option<&Path>) -> Self {
        Self(Mutex::new(match app_data {
            Some(root) => Storage::Persistent(root.join("hub-logs")),
            None => Storage::Memory(Vec::new()),
        }))
    }
}

fn safe(value: &str) -> bool {
    value.len() <= 256 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:/ -".contains(&b))
}
fn valid(event: &Event) -> bool {
    let target = safe(&event.target) || (event.component == "project"
        && event.target.chars().count() <= 256
        && event.target.chars().all(|c| c.is_alphanumeric() || "_. /-".contains(c)));
    target && [&event.component, &event.operation, &event.runner, &event.expected,
        &event.actual, &event.code, &event.next_action].iter().all(|s| safe(s))
}

fn restore(root: &Path) -> Result<History, String> {
    fs::create_dir_all(root).map_err(|_| "HUB_LOG_DIRECTORY_FAILED")?;
    let path = root.join("events.jsonl");
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return Err("HUB_LOG_READ_FAILED".into()),
    };
    let mut records = Vec::new();
    let mut damaged = false;
    for line in bytes.split(|b| *b == b'\n').filter(|line| !line.is_empty()) {
        match serde_json::from_slice::<Record>(line) {
            Ok(record) if valid(&record.event) && record.sequence > records.last().map_or(0, |r: &Record| r.sequence) => records.push(record),
            _ => damaged = true,
        }
    }
    // Keep every original byte and expose salvageable history on damage.
    Ok(History { records, issue: damaged.then(|| "HUB_LOG_PARSE_FAILED".into()) })
}

fn prune(root: &Path, records: &[Record]) -> std::io::Result<()> {
    let staging = root.join("events.staging");
    let result = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&staging)?;
        for record in records { serde_json::to_writer(&mut file, record)?; file.write_all(b"\n")?; }
        file.sync_all()?;
        drop(file);
        fs::rename(&staging, root.join("events.jsonl"))
    })();
    if result.is_err() { let _ = fs::remove_file(&staging); }
    result
}

fn append(root: &Path, record: &Record) -> std::io::Result<()> {
    let mut encoded = serde_json::to_vec(record)?;
    encoded.push(b'\n');
    let mut file = OpenOptions::new().append(true).create(true).open(root.join("events.jsonl"))?;
    file.write_all(&encoded)?;
    file.sync_all()
}

impl Storage {
    fn transact(&mut self, request: Request, now: u64) -> Result<History, String> {
        if request.retention_days == 0 || request.event.as_ref().is_some_and(|event| !valid(event)) {
            return Err("HUB_LOG_INVALID_REQUEST".into());
        }
        let mut history = match self {
            Self::Persistent(root) => restore(root)?,
            Self::Memory(records) => History { records: records.clone(), issue: None },
        };
        if history.issue.is_some() { return Ok(history); }

        let sequence = history.records.last().map_or(now.max(1), |r| r.sequence.saturating_add(1).max(now));
        let cutoff = now.saturating_sub(u64::from(request.retention_days) * 86_400_000);
        if history.records.iter().any(|record| record.timestamp < cutoff) {
            let retained = history.records.iter().filter(|record| record.timestamp >= cutoff)
                .cloned().collect::<Vec<_>>();
            if let Self::Persistent(root) = self {
                if prune(root, &retained).is_err() {
                    history.issue = Some("HUB_LOG_PRUNE_FAILED".into());
                    return Ok(history);
                }
            }
            history.records = retained;
        }
        if let Some(event) = request.event {
            let record = Record { sequence, timestamp: now, event };
            if let Self::Persistent(root) = self {
                if append(root, &record).is_err() {
                    history.issue = Some("HUB_LOG_WRITE_FAILED".into());
                    return Ok(history);
                }
            }
            history.records.push(record);
        }
        if let Self::Memory(records) = self { records.clone_from(&history.records); }
        Ok(history)
    }
}

#[tauri::command]
pub async fn hub_log<R: Runtime>(window: Window<R>, store: State<'_, std::sync::Arc<Store>>, request: Request) -> Result<History, String> {
    if window.label() != "main" { return Err("HUB_LOG_MAIN_WINDOW_ONLY".into()); }
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.transact(request))
        .await.map_err(|_| "HUB_LOG_WORKER_FAILED")?
}

#[cfg(test)]
mod tests;
