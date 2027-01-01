#[cfg(test)]
mod tests;

use super::{ExportMode, Failure, Operation, Range, Service, Source};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs::{File, OpenOptions},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::PathBuf,
    sync::{Arc, Condvar, Mutex},
};
use tauri::{AppHandle, Emitter, Runtime};
use windows_sys::Win32::{Globalization::{CompareStringOrdinal, CSTR_EQUAL}, Storage::FileSystem::FILE_SHARE_READ};

pub(super) struct Request {
    pub source: Source,
    pub service: Service,
    pub destination: PathBuf,
    pub ranges: Vec<Range>,
    pub mode: ExportMode,
    pub output_format: String,
}

impl Request {
    fn run(&self) -> Result<Value, Failure> {
        super::serialize(self.service.run(Operation::Edit {
            source: &self.source.path, destination: &self.destination,
            ranges: &self.ranges, source_sha256: &self.source.sha256,
            mode: self.mode, output_format: &self.output_format,
        })?)
    }
}

struct Pending {
    request: Request,
    _lease: File,
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum State { Queued, Running, Completed, Failed, Canceled, Uncertain }

#[derive(Serialize)]
struct Job {
    id: usize,
    destination: PathBuf,
    mode: ExportMode,
    state: State,
    reply: Option<Value>,
    failure: Option<Failure>,
    #[serde(skip)]
    reservation: Option<Vec<u16>>,
    #[serde(skip)]
    pending: Option<Pending>,
}

#[derive(Default, Serialize)]
struct Queue {
    jobs: Vec<Job>,
    draining: bool,
    revision: u64,
}

impl Queue {
    fn active(&self) -> bool {
        self.jobs.iter().any(|job| job.reservation.is_some())
    }

    fn enqueue(&mut self, request: Request, lease: File, key: Vec<u16>) -> Result<bool, Failure> {
        if self.draining {
            return Err(Failure::new("EXPORT_DRAINING", "Hub is exiting."));
        }
        if self.jobs.iter().filter_map(|job| job.reservation.as_ref()).any(|other| {
            // Both buffers are live UTF-16 paths with explicit lengths.
            unsafe { CompareStringOrdinal(key.as_ptr(), key.len() as i32,
                other.as_ptr(), other.len() as i32, 1) == CSTR_EQUAL }
        }) {
            return Err(Failure::new("DESTINATION_RESERVED", request.destination.display().to_string()));
        }
        let start = !self.active();
        self.jobs.push(Job {
            id: self.jobs.len(), destination: request.destination.clone(), mode: request.mode,
            state: State::Queued, reply: None, failure: None,
            reservation: Some(key), pending: Some(Pending { request, _lease: lease }),
        });
        self.revision += 1;
        Ok(start)
    }

    fn take_next(&mut self) -> Option<(usize, Pending)> {
        let job = self.jobs.iter_mut().find(|job| job.pending.is_some())?;
        job.state = State::Running;
        self.revision += 1;
        Some((job.id, job.pending.take().unwrap()))
    }

    fn finish(&mut self, id: usize, outcome: Result<Value, Failure>) {
        let job = &mut self.jobs[id];
        job.state = match outcome {
            Ok(reply) => {
                let published = reply["result"]["published"] == true;
                job.reply = Some(reply);
                if published { State::Completed } else { State::Failed }
            }
            Err(error) => {
                let uncertain = error.destination.is_some();
                job.failure = Some(error);
                if uncertain { State::Uncertain } else { State::Failed }
            }
        };
        job.reservation = None;
        self.revision += 1;
    }
}

#[derive(Default)]
pub(super) struct Exports {
    queue: Mutex<Queue>,
    idle: Condvar,
}

fn changed<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to("main", "video-exports-changed", ());
    let _ = app.emit_to(super::window::LABEL, "video-exports-changed", ());
}

impl Exports {
    pub fn submit<R: Runtime>(self: &Arc<Self>, app: &AppHandle<R>, request: Request) -> Result<Value, Failure> {
        let first = self.admit(request)?;
        changed(app);
        if let Some(first) = first {
            let exports = self.clone();
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || exports.work(first, || changed(&app), Request::run));
        }
        Ok(Value::Bool(true))
    }

    fn admit(&self, request: Request) -> Result<Option<(usize, Pending)>, Failure> {
        let path = &request.destination;
        let parent = path.parent().ok_or_else(|| Failure::new("DESTINATION_INVALID", "Missing parent"))?
            .canonicalize().map_err(|e| Failure::new("DESTINATION_INVALID", e.to_string()))?;
        let name = path.file_name().ok_or_else(|| Failure::new("DESTINATION_INVALID", "Missing filename"))?;
        let key = parent.join(name).as_os_str().encode_wide().collect();
        let lease = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(&request.source.path)
            .map_err(|e| Failure::new("SOURCE_INVALID", e.to_string()))?;
        let mut queue = self.queue.lock().unwrap();
        let start = queue.enqueue(request, lease, key)?;
        Ok(if start { queue.take_next() } else { None })
    }

    fn work(&self, first: (usize, Pending), notify: impl Fn(), execute: impl Fn(&Request) -> Result<Value, Failure>) {
        let mut next = Some(first);
        while let Some((id, pending)) = next {
            notify();
            let outcome = execute(&pending.request);
            drop(pending);
            // Settlement and transfer of worker ownership are one transition.
            let mut queue = self.queue.lock().unwrap();
            queue.finish(id, outcome);
            next = queue.take_next();
            if next.is_none() { self.idle.notify_all(); }
            drop(queue);
            notify();
        }
    }

    pub fn snapshot(&self) -> Value {
        serde_json::json!(&*self.queue.lock().unwrap())
    }

    pub fn cancel<R: Runtime>(&self, app: &AppHandle<R>, id: usize) -> Result<Value, Failure> {
        self.cancel_waiting(id)?;
        changed(app);
        Ok(Value::Null)
    }

    fn cancel_waiting(&self, id: usize) -> Result<(), Failure> {
        let mut queue = self.queue.lock().unwrap();
        let job = queue.jobs.get_mut(id).filter(|job| job.pending.is_some())
            .ok_or_else(|| Failure::new("EXPORT_NOT_WAITING", "Export is no longer waiting."))?;
        let pending = job.pending.take();
        job.state = State::Canceled;
        job.reservation = None;
        queue.revision += 1;
        if !queue.active() { self.idle.notify_all(); }
        drop(queue);
        drop(pending);
        Ok(())
    }

    pub fn folder(&self, id: usize) -> Result<Value, Failure> {
        let path = self.queue.lock().unwrap().jobs.get(id)
            .filter(|job| matches!(job.state, State::Completed))
            .and_then(|job| job.destination.parent()).map(PathBuf::from)
            .ok_or_else(|| Failure::new("EXPORT_FOLDER", "No published destination."))?;
        crate::desktop_folder::open(&path).map_err(|e| Failure::new("EXPORT_FOLDER", e))?;
        Ok(Value::Null)
    }

    pub fn prepare_exit(&self, wait: bool) -> bool {
        let mut queue = self.queue.lock().unwrap();
        if !wait && queue.active() { return false; }
        queue.draining = true;
        while queue.active() { queue = self.idle.wait(queue).unwrap(); }
        true
    }

    pub fn resume(&self) {
        self.queue.lock().unwrap().draining = false;
    }
}
