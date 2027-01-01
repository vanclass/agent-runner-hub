use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
#[path = "process.rs"] mod process;
#[path = "process_snapshot/mod.rs"] pub(super) mod process_snapshot;
#[path = "startup.rs"] mod startup;
#[path = "runner.rs"] pub(crate) mod runner;
#[path = "control.rs"] pub(super) mod control;
#[cfg(windows)]
use super::job;
#[cfg(windows)]
#[path = "clipboard.rs"] pub(super) mod clipboard;
use process::ProcessKiller;
use startup::InitialCursor;
#[path = "stream.rs"] mod stream;
#[path = "attachment.rs"] pub(super) mod attachment;
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, io::{Read, Write},
    sync::{Arc, Condvar, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}, thread};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    pub runner_location: Option<String>,
    pub program: Option<String>,
    #[serde(default)] pub args: Vec<String>,
    pub cwd: Option<String>,
    #[serde(default)] pub env: BTreeMap<String, String>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyProvenance {
    stream_id: String,
    workspace: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PtyEvent {
    Control { id: String, update: control::Update, receipt: bool,
        #[serde(skip_serializing_if = "Option::is_none")] admissions: Option<serde_json::Value> },
    CaughtUp { id: String, cols: u16, rows: u16 },
    Draining { id: String },
    Output { id: String, sequence: u64, bytes: Vec<u8>, cols: u16, rows: u16,
        #[serde(skip_serializing_if = "Option::is_none")] provenance: Option<PtyProvenance> },
    Exit { id: String, code: Option<u32>, error: Option<String>, settled: bool,
        #[serde(rename = "terminationError", skip_serializing_if = "Option::is_none")]
        termination_error: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] control: Option<control::Snapshot> },
}

type Sink = Arc<dyn Fn(PtyEvent) -> Result<(), String> + Send + Sync>;
type Registry = Arc<Mutex<HashMap<String, Arc<Session>>>>;

pub struct Session {
    owner: String,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    killer: Mutex<Option<ProcessKiller>>,
    #[cfg(windows)] job: Mutex<Option<Arc<job::Job>>>,
    #[cfg(windows)] control: Mutex<Option<Arc<control::Client>>>,
    #[cfg(windows)] geometry: Mutex<Option<control::geometry::NativeTransition>>,
    #[cfg(windows)] clipboard: Mutex<clipboard::ClipboardFiles>,
    closing: AtomicBool,
    exit_finished: AtomicBool,
    startup_ready: Mutex<bool>,
    started: Condvar,
    stream: stream::Stream,
    binding: Mutex<attachment::Binding>,
    pid: AtomicU64,
    started_process: AtomicBool,
    cleanup_complete: AtomicBool,
}

fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if cols == 0 || rows == 0 { return Err("PTY dimensions must be positive".into()); }
    Ok(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
}

impl Session {
    #[cfg(windows)]
    pub fn refresh_observation(&self) -> Result<(), String> {
        let client = self.control.lock().unwrap().clone().ok_or("Runner control unavailable")?;
        if self.closing.load(Ordering::Acquire) { return Err("Runner is closing".into()); }
        client.observe()
    }
    pub fn presentation(&self, request: control::presentation::Request, generation: u64) -> Result<serde_json::Value, String> {
        #[cfg(windows)] {
            let client = self.control.lock().unwrap().clone().ok_or("Runner control unavailable")?;
            if self.closing.load(Ordering::Acquire) { return Err("Runner is closing".into()); }
            client.presentation(request, generation)
        }
        #[cfg(not(windows))] {
            let _ = (request, generation);
            Err("Presentation control is unsupported on this host".into())
        }
    }
    #[cfg(windows)]
    pub fn images_inventory(&self, page: Option<control::generated_images::Page>)
        -> Result<control::generated_images::Collection, control::generated_images::Failure> {
        let client = self.control.lock().unwrap().clone().ok_or_else(control::generated_images::Failure::unavailable)?;
        if self.closing.load(Ordering::Acquire) { return Err(control::generated_images::Failure::unavailable()); }
        client.images_inventory(page)
    }
    #[cfg(windows)]
    pub fn images_list(&self) -> Result<control::generated_images::Inventory, control::generated_images::Failure> {
        let client = self.control.lock().unwrap().clone().ok_or_else(control::generated_images::Failure::unavailable)?;
        if self.closing.load(Ordering::Acquire) { return Err(control::generated_images::Failure::unavailable()); }
        client.images_list()
    }
    #[cfg(windows)]
    #[cfg(test)]
    pub fn image_read(&self, id: &str) -> Result<control::generated_images::Verified, control::generated_images::Failure> {
        self.acquire_image(id, None)
    }
    #[cfg(windows)]
    pub fn acquire_image(&self, id: &str, retained: Option<(control::generated_images::RetainedSelector, serde_json::Value)>)
        -> Result<control::generated_images::Verified, control::generated_images::Failure> {
        let client = self.control.lock().unwrap().clone().ok_or_else(control::generated_images::Failure::unavailable)?;
        if self.closing.load(Ordering::Acquire) { return Err(control::generated_images::Failure::unavailable()); }
        let image = client.acquire_image(id, retained)?;
        if self.closing.load(Ordering::Acquire) { return Err(control::generated_images::Failure::unavailable()); }
        Ok(image)
    }
    #[cfg(windows)]
    pub fn confirm_original(&self, original: control::generated_images::Original, path: &str)
        -> Result<control::generated_images::Metadata, &'static str> {
        let client = self.control.lock().unwrap().clone().ok_or("unavailable")?;
        if self.closing.load(Ordering::Acquire) { return Err("unavailable"); }
        let image = client.confirm_original(original, path).map_err(|_| "unavailable")?;
        if self.closing.load(Ordering::Acquire) { return Err("unavailable"); }
        Ok(image)
    }
    pub fn control_snapshot(&self) -> Result<control::Snapshot, String> {
        #[cfg(windows)]
        {
            let mut snapshot = self.control.lock().unwrap().as_ref().map(|c| c.snapshot()).ok_or("Runner control is unavailable")?;
            snapshot.clipboard_staging = cfg!(feature = "native-io") && snapshot.state == "ready"
                && snapshot.references.capability.is_some()
                && !self.closing.load(Ordering::Acquire)
                && self.job.lock().unwrap().is_some();
            return Ok(snapshot);
        }
        #[cfg(not(windows))]
        { Err("Runner control is supported only on Windows".into()) }
    }

    pub fn control_command(&self, command: String, ticket: Option<String>, connection_generation: Option<u64>)
        -> Result<control::features::Admission, String> {
        #[cfg(windows)]
        {
            let client = self.control.lock().unwrap().clone().ok_or("Runner control is unavailable")?;
            return client.command(command, ticket, connection_generation);
        }
        #[cfg(not(windows))]
        { let _ = (command, ticket, connection_generation); Err("Runner control is supported only on Windows".into()) }
    }

    pub fn control_reference(&self, request: control::references::ReferenceRequest) -> Result<control::references::ReferenceAdmission, String> {
        #[cfg(windows)]
        {
            let client = self.control.lock().unwrap().clone().ok_or("Runner control is unavailable")?;
            return Ok(client.reference(request));
        }
        #[cfg(not(windows))]
        { let _ = request; Err("Runner control is supported only on Windows".into()) }
    }

    pub fn control_feature(&self, request: control::features::Request) -> Result<control::features::Admission, String> {
        #[cfg(windows)] {
            let client = self.control.lock().unwrap().clone().ok_or("Runner control is unavailable")?;
            if self.closing.load(Ordering::Acquire) { return Err("Runner session is closing".into()); }
            return Ok(client.feature(request));
        }
        #[cfg(not(windows))]
        { let _ = request; Err("Runner control is supported only on Windows".into()) }
    }

    pub fn stage_clipboard(&self, png: &[u8], root: &std::path::Path) -> Result<String, String> {
        #[cfg(windows)] {
            let snapshot = self.control_snapshot()?;
            let ready = snapshot.state == "ready" && cfg!(feature = "native-io")
                && self.job.lock().unwrap().is_some() && snapshot.references.capability.is_some();
            if !ready { return Err("Clipboard staging requires an available authenticated Runner".into()); }
            let mut files = self.clipboard.lock().map_err(|_| "Clipboard staging is unavailable")?;
            if self.closing.load(Ordering::Acquire) { return Err("Runner session is closing".into()); }
            return files.stage(png, root);
        }
        #[cfg(not(windows))]
        { let _ = (png, root); Err("Clipboard staging is supported only on Windows".into()) }
    }

    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let mut ready = self.startup_ready.lock().map_err(|e| e.to_string())?;
        while !*ready && !self.closing.load(Ordering::Acquire) {
            ready = self.started.wait(ready).map_err(|e| e.to_string())?;
        }
        drop(ready);
        let mut writer = self.writer.lock().map_err(|e| e.to_string())?;
        if self.closing.load(Ordering::Acquire) { return Err("PTY is closing".into()); }
        writer.as_mut().ok_or("PTY has exited")?.write_all(bytes).map_err(|e| e.to_string())
    }

    #[cfg(windows)]
    pub fn terminal_geometry(&self, request: control::geometry::Request, generation: u64)
        -> Result<serde_json::Value, String> {
        use control::geometry::{NativeResize, NativeTransition, Request};
        use std::time::Instant;
        let client = self.control.lock().unwrap().clone().ok_or("Runner control unavailable")?;
        let mut geometry = self.geometry.lock().map_err(|e| e.to_string())?;
        if let Request::Prepare { old_rows, old_columns, rows, columns } = &request {
            if geometry.as_ref().is_some_and(|fit| matches!(fit.resize, NativeResize::Submitted { .. }
                | NativeResize::Applied | NativeResize::Uncertain)) {
                return Err("PTY has an unresolved geometry transition".into());
            }
            let reply = client.geometry(request.clone(), generation)?;
            if reply["status"] == "accepted" && reply["transition_phase"] == "preparing" {
                let token = reply["transition"].as_str().ok_or("Missing terminal geometry transition")?;
                *geometry = Some(NativeTransition { generation, token: token.into(),
                    previous: (*old_rows, *old_columns), target: (*rows, *columns), resize: NativeResize::Ready });
            }
            return Ok(reply);
        }
        let token = match &request {
            Request::Apply { transition, .. } | Request::Finish { transition, .. }
            | Request::Cancel { transition } | Request::Status { transition }
            | Request::Recover { transition, .. } => transition,
            Request::Prepare { .. } => unreachable!(),
        };
        let fit = geometry.as_mut().filter(|fit| fit.generation == generation && &fit.token == token)
            .ok_or("Terminal geometry transition does not belong to this PTY and control generation")?;
        match &request {
            Request::Apply { rows, columns, .. } => {
                if fit.resize != NativeResize::Ready || (*rows, *columns) != fit.target {
                    return Err("Native resize is unavailable for this terminal geometry transition".into());
                }
                return self.apply_geometry(&client, request, fit);
            }
            Request::Recover { rows, columns, .. } | Request::Finish { rows, columns, .. }
                if fit.settled_size() != Some((*rows, *columns)) => {
                return Err("Native terminal resize settlement is unverified".into());
            }
            Request::Cancel { .. } if !matches!(fit.resize, NativeResize::Ready | NativeResize::NotStarted) => {
                return Err("A native resize may have been submitted for this transition".into());
            }
            _ => {}
        }
        let status = matches!(&request, Request::Status { .. });
        let mut reply = client.geometry(request, generation)?;
        if status {
            fit.settle_from_status(&reply, Instant::now());
            reply["native_resize_settled"] = serde_json::json!(fit.settled_size()
                .is_some_and(|size| NativeTransition::readback_matches(&reply, size)));
        } else if reply["status"] == "accepted"
            && matches!(reply["transition_phase"].as_str(), Some("finished" | "recovered" | "cancelled")) {
            *geometry = None;
        }
        Ok(reply)
    }

    #[cfg(windows)]
    fn apply_geometry(&self, client: &control::Client, request: control::geometry::Request,
        fit: &mut control::geometry::NativeTransition) -> Result<serde_json::Value, String> {
        use control::geometry::{NativeResize, LEASE};
        use std::time::{Duration, Instant};
        let (rows, columns) = fit.target;
        if rows > i16::MAX as u16 || columns > i16::MAX as u16 {
            return Err("Terminal geometry exceeds the native coordinate range".into());
        }
        let target = size(columns, rows)?;
        let sent = Instant::now();
        fit.resize = NativeResize::NotStarted;
        let mut reply = client.geometry(request, fit.generation)?;
        if reply["status"] != "accepted" || reply["transition_phase"] != "applying" {
            if reply["status"] == "rejected" && reply["code"] == "TERMINAL_GEOMETRY_NOT_READY" {
                fit.resize = NativeResize::Ready;
            }
            return Ok(reply);
        }
        let remaining = reply["remaining_ms"].as_u64().filter(|ms| *ms > 0 && *ms <= LEASE.as_millis() as u64)
            .ok_or("Invalid terminal geometry lease")?;
        let deadline = sent + Duration::from_millis(remaining);
        let master = self.master.lock().map_err(|e| e.to_string())?;
        let snapshot = client.snapshot();
        let mut outcome = "not_started";
        if let Some(master) = master.as_ref().filter(|_| !self.closing.load(Ordering::Acquire)
            && snapshot.state == "ready" && snapshot.presentation_generation == fit.generation && Instant::now() < deadline) {
            if master.resize(target).is_ok() {
                self.stream.resize(target.cols, target.rows);
                fit.resize = NativeResize::Submitted { deadline };
                outcome = "submitted";
            } else {
                fit.resize = NativeResize::Uncertain;
                outcome = "uncertain";
            }
        }
        reply["native_resize"] = serde_json::json!(outcome);
        Ok(reply)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        let dimensions = size(cols, rows)?;
        if self.closing.load(Ordering::Acquire) { return Err("PTY is closing".into()); }
        let master = self.master.lock().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        if self.job.lock().map_err(|e| e.to_string())?.is_some() {
            return Err("Controlled Runner PTYs require a coordinated resize".into());
        }
        master.as_ref().ok_or("PTY has exited")?.resize(dimensions).map_err(|e| e.to_string())?;
        self.stream.resize(cols, rows);
        Ok(())
    }

    pub fn acknowledge(&self, epoch: u64, sequence: u64) -> Result<(), String> {
        self.stream.acknowledge(epoch, sequence)
    }

    #[cfg(windows)]
    fn stop_control(&self) {
        // The worker may be publishing to the stream while attachment reads
        // the current snapshot. Never join that worker under the client lock.
        let client = self.control.lock().unwrap().clone();
        if let Some(control) = client { control.close(); }
    }

    fn releasable(&self) -> bool {
        self.exit_finished.load(Ordering::Acquire) && self.cleanup_complete.load(Ordering::Acquire)
    }

    fn confirmed(&self, contained: bool) -> Option<String> {
        self.killer.lock().unwrap().take();
        if !contained {
            self.cleanup_complete.store(true, Ordering::Release);
            return None;
        }
        #[cfg(windows)]
        let cleanup = {
            let mut clipboard = self.clipboard.lock().unwrap();
            if self.cleanup_complete.load(Ordering::Acquire) { return None; }
            let error = clipboard.release_after_termination().err();
            if error.is_none() { self.cleanup_complete.store(true, Ordering::Release); }
            error
        };
        #[cfg(not(windows))]
        let cleanup: Option<String> = None;
        self.stream.confirm_termination();
        cleanup
    }

    pub fn close(&self) -> Result<(), String> {
        self.closing.store(true, Ordering::Release);
        {
            let _ready = self.startup_ready.lock().map_err(|e| e.to_string())?;
            self.started.notify_all();
        }
        #[cfg(windows)]
        self.stop_control();
        #[cfg(windows)]
        {
            // An empty job before spawn cannot confirm a process that's still being created.
            let started = self.started_process.load(Ordering::Acquire);
            let containment = self.job.lock().map_err(|e| e.to_string())?.as_ref().map(|job| job.terminate());
            if let Some(result) = containment {
                if result.is_err() {
                    if let Some(killer) = self.killer.lock().map_err(|e| e.to_string())?.as_mut() { let _ = killer.kill(); }
                } else if started {
                    if let Some(error) = self.confirmed(true) { eprintln!("PTY clipboard cleanup: {error}"); }
                }
                return result;
            }
        }
        self.killer.lock().map_err(|e| e.to_string())?.as_mut().map_or(Ok(()), ProcessKiller::kill)
    }
}

#[derive(Default)]
pub struct Sessions {
    sessions: Registry,
    attachment: Mutex<attachment::Document>,
    next: AtomicU64,
    #[cfg(windows)]
    pub tray: std::sync::OnceLock<std::sync::mpsc::SyncSender<()>>,
}

impl Sessions {
    fn activity_changed(&self) {
        #[cfg(windows)]
        if let Some(sender) = self.tray.get() { let _ = sender.try_send(()); }
    }

    pub fn owned(&self, id: &str, owner: &str) -> Result<Arc<Session>, String> {
        let sessions = self.sessions.lock().map_err(|e| e.to_string())?;
        let session = sessions.get(id).ok_or("Unknown or exited PTY")?;
        if session.owner != owner { return Err("PTY belongs to another window".into()); }
        Ok(session.clone())
    }

    pub fn close_window(&self, owner: &str) {
        if owner != "main" { return; }
        let sessions = {
            let mut document = self.attachment.lock().unwrap();
            document.shutdown = true;
            self.sessions.lock().unwrap().iter().filter(|(_, s)| s.owner == owner)
                .map(|(id, s)| (id.clone(), s.clone())).collect::<Vec<_>>()
        };
        for (id, session) in sessions {
            if let Err(error) = self.close(&id, &session, true) { eprintln!("PTY termination: {error}"); }
        }
    }

    fn insert(&self, owner: String, binding: attachment::Binding) -> Result<(String, Arc<Session>), String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed).to_string();
        let session = Arc::new(Session { owner, master: Mutex::new(None), writer: Mutex::new(None),
            killer: Mutex::new(None), closing: AtomicBool::new(false), exit_finished: AtomicBool::new(false),
            #[cfg(windows)] job: Mutex::new(None),
            #[cfg(windows)] control: Mutex::new(None),
            #[cfg(windows)] geometry: Mutex::new(None),
            #[cfg(windows)] clipboard: Mutex::new(clipboard::ClipboardFiles::default()),
            startup_ready: Mutex::new(!cfg!(windows)), started: Condvar::new(),
            stream: stream::Stream::new(id.clone()), binding: Mutex::new(binding),
            pid: AtomicU64::new(0), started_process: AtomicBool::new(false), cleanup_complete: AtomicBool::new(false) });
        let mut sessions = self.sessions.lock().map_err(|e| e.to_string())?;
        sessions.insert(id.clone(), session.clone());
        self.activity_changed();
        for member in sessions.values() { member.stream.budget(sessions.len()); }
        Ok((id, session))
    }

    pub fn close(&self, id: &str, session: &Session, exit_received: bool) -> Result<bool, String> {
        session.close()?;
        #[cfg(windows)]
        // Only a failed Exit needs a second settlement path. A successful Exit
        // may still be queued behind terminal receipts, including during replay.
        if exit_received && session.exit_finished.load(Ordering::Acquire) && session.job.lock().unwrap().is_some() {
            self.release_settled(id);
            return Ok(true);
        }
        let _ = (id, exit_received);
        Ok(false)
    }

    pub fn start(&self, id: String, session: Arc<Session>, request: OpenRequest) -> Result<String, runner::LaunchFailure> {
        let result = self.start_inner(id.clone(), session.clone(), request);
        if result.is_err() {
            session.stream.failed_launch(PtyEvent::Exit { id: id.clone(), code: None, error: Some("PTY creation failed".into()),
                settled: true, termination_error: None, control: None });
            self.sessions.lock().unwrap().remove(&id);
        }
        self.activity_changed();
        result
    }

    fn start_inner(&self, id: String, session: Arc<Session>, request: OpenRequest) -> Result<String, runner::LaunchFailure> {
        if session.closing.load(Ordering::Acquire) { return Err("PTY creation cancelled".to_string().into()); }
        let contained = request.runner_location.is_some();
        let request = match request.runner_location.as_deref() {
            Some(location) => runner::prepare(location, request.cols, request.rows)?,
            None => request,
        };
        let pair = native_pty_system().openpty(size(request.cols, request.rows)?).map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let default = if cfg!(windows) { std::env::var("COMSPEC").unwrap_or("cmd.exe".into()) }
            else { std::env::var("SHELL").unwrap_or("/bin/zsh".into()) };
        let mut command = CommandBuilder::new(request.program.unwrap_or(default));
        if contained {
            for (key, _) in std::env::vars_os() {
                if key.to_string_lossy().starts_with("AGENT_RUNNER_") { command.env_remove(key); }
            }
            command.env_remove("PYTHONPATH"); command.env_remove("PYTHONHOME");
            #[cfg(windows)] {
                let job = Arc::new(job::Job::new()?);
                job.configure(&mut command);
                *session.job.lock().unwrap() = Some(job);
            }
        }
        command.args(request.args);
        if let Some(cwd) = request.cwd { command.cwd(cwd); }
        for (key, value) in request.env { command.env(key, value); }
        command.env("TERM", "xterm-256color");
        #[cfg(windows)]
        let mut provenance = if contained {
            let stream_id = control::random_hex::<16>()?;
            let workspace = command.get_cwd().ok_or_else(|| "Missing verified Runner Workspace".to_string())?
                .to_string_lossy().into_owned();
            command.env("AGENT_RUNNER_PTY_PROVENANCE", &stream_id);
            Some(PtyProvenance { stream_id, workspace })
        } else { None };
        #[cfg(not(windows))]
        let mut provenance = None;
        #[cfg(windows)]
        let control_launch = if contained { Some(control::Launch::new(&mut command)?) } else { None };
        *session.master.lock().unwrap() = Some(pair.master);
        *session.writer.lock().unwrap() = Some(writer);
        let output_session = session.clone();
        session.stream.resize(request.cols, request.rows);
        let output = thread::spawn(move || -> Result<(), String> {
            let mut bytes = [0u8; 8192];
            let mut cursor = InitialCursor::new(cfg!(windows));
            let mut delivery_error = None;
            loop {
                let count = match reader.read(&mut bytes) {
                    Ok(0) => break,
                    Ok(count) => count,
                    Err(error) => { let _ = output_session.close(); return Err(error.to_string()); }
                };
                let (answer, forwarded) = cursor.push(&bytes[..count]);
                if answer {
                    // ConPTY startup must complete even if the renderer has already gone away.
                    if let Some(writer) = output_session.writer.lock().unwrap().as_mut() {
                        if let Err(error) = writer.write_all(b"\x1b[1;1R") {
                            // Release the writer lock before requesting termination.
                            delivery_error = Some(error.to_string());
                        }
                    }
                    if delivery_error.is_some() { let _ = output_session.close(); break; }
                    *output_session.startup_ready.lock().unwrap() = true;
                    output_session.started.notify_all();
                }
                if forwarded.is_empty() { continue; }
                output_session.stream.append(forwarded, provenance.take());
            }
            delivery_error.map_or(Ok(()), Err)
        });
        let spawned = if session.closing.load(Ordering::Acquire) { Err("PTY creation cancelled".into()) }
            else { pair.slave.spawn_command(command).map_err(|e| e.to_string()) };
        drop(pair.slave);
        let mut child = match spawned {
            Ok(child) => child,
            Err(error) => {
                let _ = session.close();
                session.master.lock().unwrap().take();
                session.writer.lock().unwrap().take();
                let _ = output.join();
                return Err(error.into());
            }
        };
        let mut startup_error = None;
        #[cfg(not(windows))]
        if contained {
            let snapshot = control::Snapshot { state: "disconnected".into(),
                detail: Some("Runner control is supported only on Windows".into()), ..Default::default() };
            session.stream.control(control::Update::Snapshot { snapshot });
        }
        #[cfg(windows)]
        if let Some(launch) = control_launch {
            if let Some(pid) = child.process_id() {
                let weak = Arc::downgrade(&session);
                let tray = self.tray.get().cloned();
                *session.control.lock().unwrap() = Some(launch.bind_with_updates(pid, cfg!(feature = "native-io"),
                    move |update| {
                        if let (Some(tray), control::Update::Snapshot { .. }) = (&tray, &update) {
                            let _ = tray.try_send(());
                        }
                        weak.upgrade().is_some_and(|session| session.stream.control(update))
                    }));
            } else {
                startup_error = Some("Runner process identity is unavailable".to_string());
            }
        }
        session.pid.store(child.process_id().unwrap_or_default().into(), Ordering::Release);
        match ProcessKiller::capture(child.as_ref()) {
            Ok(killer) => *session.killer.lock().unwrap() = Some(killer),
            Err(error) => { startup_error.get_or_insert(error); }
        }
        if startup_error.is_some() || session.closing.load(Ordering::Acquire) {
            if let Err(error) = session.close() { eprintln!("PTY cancellation: {error}"); }
            if session.killer.lock().unwrap().is_none() {
                if let Err(error) = process::terminate_child(child.as_mut()) { eprintln!("PTY cancellation: {error}"); }
            }
        }
        session.started_process.store(true, Ordering::Release);
        #[cfg(windows)]
        let tray = self.tray.get().cloned();
        let exit_id = id.clone();
        thread::spawn(move || {
            let status = child.wait();
            #[cfg(windows)]
            session.stop_control();
            // A root exit does not release descendants. Settle its job before publishing Exit.
            #[cfg(windows)]
            let containment = session.job.lock().unwrap().as_ref().map(|job| job.terminate());
            #[cfg(not(windows))]
            let containment: Option<Result<(), String>> = None;
            let settled = containment.as_ref().map_or(status.is_ok(), Result::is_ok);
            let cleanup = if settled { session.confirmed(containment.is_some()) } else { None };
            let termination_error = containment.and_then(Result::err);
            // Close ConPTY away from its reader while that reader can still drain output.
            session.master.lock().unwrap().take();
            session.writer.lock().unwrap().take();
            *session.startup_ready.lock().unwrap() = true;
            session.started.notify_all();
            let read_result = output.join().unwrap_or_else(|_| Err("PTY reader panicked".into()));
            let error = startup_error.or_else(|| status.as_ref().err().map(ToString::to_string))
                .or_else(|| read_result.err()).or(cleanup);
            let code = status.ok().map(|s| s.exit_code());
            let control = session.control_snapshot().ok();
            session.exit_finished.store(true, Ordering::Release);
            session.stream.finish(PtyEvent::Exit { id: exit_id, code, error, settled, termination_error, control });
            #[cfg(windows)]
            if let Some(tray) = tray { let _ = tray.try_send(()); }
        });
        Ok(id)
    }
}

impl Drop for Sessions {
    fn drop(&mut self) {
        if let Ok(sessions) = self.sessions.lock() {
            for session in sessions.values() { let _ = session.close(); }
        }
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
