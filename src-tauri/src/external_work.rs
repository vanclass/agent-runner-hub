mod worker;
mod observation;
mod restart;

use crate::{
    desktop_terminal::installation::Installation,
    management_desktop::{Connection, Failure, FailureKind, Notice},
};
use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    sync::{Arc, Condvar, Mutex},
    thread,
};
use tauri::{ipc::Channel, AppHandle, Manager, Runtime, Window};
pub(crate) use observation::Presentation;
pub(crate) use worker::{Active, Completion, Job, JobKey, LeaseChange, Observed, Request, Update};

type WorkerId = u32;
type Containment = (Arc<crate::desktop_terminal::job::Job>, u32);
const WATCH_UPDATES: &str = "project.operations.watch_updates";
pub(super) const UPDATE_SETTLED: &str = "project_update_settled";

#[derive(Default)]
pub(crate) struct ExternalWorkManager {
    schedule: Mutex<Schedule>,
    changed: Condvar,
    // Shutdown excludes new launches without serializing independent starts.
    launching: std::sync::RwLock<()>,
    project_notices: Mutex<Option<ProjectNotices>>,
}

type ProjectNotices = Arc<dyn Fn(Option<WorkerId>, Notice) + Send + Sync>;

pub(crate) struct WorkerProcesses {
    pub(crate) id: WorkerId,
    pub(crate) state: &'static str,
    pub(crate) job: Arc<crate::desktop_terminal::job::Job>,
    pub(crate) root: u32,
}

#[derive(Default)]
struct Schedule {
    verified: Option<Arc<Installation>>,
    installation: Option<Arc<Installation>>,
    installation_claimed: bool,
    desired: usize,
    sequence: WorkerId,
    queue: VecDeque<Arc<Job>>,
    workers: BTreeMap<WorkerId, Slot>,
    startup_failures: usize,
    last_startup_failure: Option<Failure>,
    closed: bool,
    shutdown_problem: Option<String>,
    observer: Option<Channel<serde_json::Value>>,
    update_watcher: Option<WorkerId>,
    restarts: restart::Restarts,
}

struct Slot {
    phase: Phase,
    connection: Option<Arc<Connection>>,
    containment: Option<Containment>,
    lost: bool,
    leases: HashSet<String>,
    surplus: bool,
    supports_update_watch: bool,
}

impl Slot {
    fn accepts_affinity(&self) -> bool {
        !self.lost && matches!(self.phase, Phase::Idle | Phase::Assigned(_))
    }
}

enum Phase {
    Starting,
    Idle,
    Assigned(Arc<Job>),
    Retiring,
}

impl Schedule {
    fn finish_removed(&self, jobs: Vec<Arc<Job>>, failure: Failure) {
        let result = Err(failure.clone());
        let settled = jobs.iter().map(|job| (job.as_ref(), &result)).collect::<Vec<_>>();
        self.publish_observation(&settled);
        for job in jobs {
            job.finish(Err(failure.clone()));
        }
    }

    fn live(&self) -> usize {
        self.workers.values().filter(|slot| !matches!(slot.phase, Phase::Retiring)).count()
    }

    fn retire_eligible(&mut self) {
        let affine = self.queue.iter().filter_map(|job| job.request.affinity).collect::<HashSet<_>>();
        let can_retire = |id: WorkerId, slot: &Slot| slot.leases.is_empty() && !affine.contains(&id)
            && matches!(slot.phase, Phase::Idle | Phase::Starting);
        for (&id, slot) in &mut self.workers {
            if self.restarts.reserved(id) {
                if can_retire(id, slot) {
                    slot.phase = Phase::Retiring;
                }
                self.restarts.waiting(id, &slot.phase);
            }
        }
        let mut excess = self.live().saturating_sub(self.desired);
        for (&id, slot) in self.workers.iter_mut().rev() {
            slot.surplus = false;
            if excess != 0 && can_retire(id, slot) {
                slot.phase = Phase::Retiring;
                excess -= 1;
            }
        }
        for slot in self.workers.values_mut().rev().filter(|slot| !matches!(slot.phase, Phase::Retiring)).take(excess) {
            slot.surplus = true;
        }
    }

    fn retiring_connections(&self) -> Vec<Arc<Connection>> {
        self.workers.values().filter(|slot| matches!(slot.phase, Phase::Retiring))
            .filter_map(|slot| slot.connection.clone()).collect()
    }

    fn committed(&self) -> usize {
        self.workers.iter().filter(|(id, slot)|
            !matches!(slot.phase, Phase::Retiring) || self.restarts.reserved(**id)).count()
    }

    fn reserve_starts(&mut self) -> Vec<(WorkerId, Arc<Installation>)> {
        let Some(installation) = &self.installation else { return Vec::new() };
        if self.closed { return Vec::new(); }
        // An explicit retirement still owns its capacity until containment settles.
        let missing = self.desired.saturating_sub(self.committed() + self.startup_failures);
        (0..missing).map(|_| {
            self.sequence += 1;
            let id = self.sequence;
            self.workers.insert(id, Slot { phase: Phase::Starting, connection: None, containment: None, lost: false,
                leases: HashSet::new(), surplus: false, supports_update_watch: false });
            (id, installation.clone())
        }).collect()
    }

    fn acquire(&mut self, id: WorkerId) -> Option<Arc<Job>> {
        let affinity = self.queue.front()?.request.affinity;
        if self.workers.values().filter(|slot| matches!(slot.phase, Phase::Assigned(_))).count() >= self.desired {
            return None;
        }
        let slot = self.workers.get(&id)?;
        if !matches!(slot.phase, Phase::Idle) || slot.lost { return None; }
        let position = match affinity {
            Some(worker) if worker == id => 0,
            Some(_) => return None,
            None if !self.restarts.reserved(id) && !slot.surplus => 0,
            // Bypass an ordinary head only if it has no unreserved Worker,
            // including one already starting or finishing another assignment.
            None if self.restarts.reserved(id) && !self.workers.iter().any(|(&other, slot)|
                !slot.surplus && !slot.lost && !self.restarts.reserved(other)
                    && !matches!(slot.phase, Phase::Retiring)) =>
                self.queue.iter().position(|job| job.request.affinity == Some(id))?,
            None => return None,
        };
        let job = self.queue.remove(position).unwrap();
        let slot = self.workers.get_mut(&id).unwrap();
        slot.phase = Phase::Assigned(job.clone());
        self.restarts.waiting(id, &slot.phase);
        job.publish(Update::Assigned { worker_id: id });
        Some(job)
    }

    fn release(&mut self, id: WorkerId, reusable: bool) {
        let slot = self.workers.get_mut(&id).unwrap();
        slot.phase = if self.closed || slot.lost || !reusable { Phase::Retiring } else { Phase::Idle };
        self.retire_eligible();
    }

    fn remove_queued(&mut self, mut matches: impl FnMut(&Job, &BTreeMap<WorkerId, Slot>) -> bool) -> Vec<Arc<Job>> {
        let mut removed = Vec::new();
        self.queue.retain(|job| {
            if !matches(job, &self.workers) { return true; }
            removed.push(job.clone());
            false
        });
        removed
    }

    fn remove_unavailable_affinities(&mut self) -> Vec<Arc<Job>> {
        self.remove_queued(|job, workers| job.request.affinity.is_some_and(|id|
            !workers.get(&id).is_some_and(Slot::accepts_affinity)))
    }

    fn active(&self, mut matches: impl FnMut(&Job) -> bool) -> Vec<Active> {
        self.workers.iter().filter_map(|(&worker_id, slot)| match &slot.phase {
            Phase::Assigned(job) if matches(job) => Some(Active {
                worker_id, job: job.clone(), connection: slot.connection.as_ref()?.clone(),
            }),
            _ => None,
        }).collect()
    }
}

fn unavailable(kind: FailureKind, detail: impl Into<String>) -> Failure {
    Failure::new(kind, detail).unsent()
}

fn affinity_failure() -> Failure {
    unavailable(FailureKind::Request, "The originating Runner management process was retired or lost")
}

impl ExternalWorkManager {
    pub(crate) fn project_notices(&self, sink: impl Fn(Option<WorkerId>, Notice) + Send + Sync + 'static) {
        *self.project_notices.lock().unwrap() = Some(Arc::new(sink));
    }

    fn emit_project(&self, worker: Option<WorkerId>, notice: Notice) {
        let sink = self.project_notices.lock().unwrap().clone();
        if let Some(sink) = sink { sink(worker, notice); }
    }

    fn watch_project_updates(self: &Arc<Self>) {
        let (id, connection) = {
            let mut state = self.schedule.lock().unwrap();
            if state.closed || state.update_watcher.is_some() { return; }
            let Some((&id, slot)) = state.workers.iter().find(|(_, slot)|
                slot.supports_update_watch && slot.accepts_affinity()) else { return };
            let connection = slot.connection.as_ref().unwrap().clone();
            state.update_watcher = Some(id);
            (id, connection)
        };
        let owner = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let detail = match connection.request(WATCH_UPDATES.into(), serde_json::json!({})) {
                Ok(reply) if reply["outcome"] == "success" && reply["result"]["watching"] == true => return,
                Ok(reply) => reply["diagnostic"]["failure_code"].as_str().filter(|code|
                    code.len() <= 128 && code.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_'))
                    .unwrap_or("Runner did not confirm the Project Update subscription").to_owned(),
                Err(failure) => failure.detail().to_owned(),
            };
            let state = owner.schedule.lock().unwrap();
            if !state.closed && state.update_watcher == Some(id) && state.workers[&id].accepts_affinity() {
                drop(state);
                owner.emit_project(Some(id), Notice::UpdateWatchFailure { detail });
            }
        });
    }

    pub(crate) fn remember_installation(&self, value: Installation) {
        self.schedule.lock().unwrap().verified = Some(Arc::new(value));
    }

    fn restart(&self) -> Result<restart::Receipt, Failure> {
        let mut state = self.schedule.lock().unwrap();
        if state.closed { return Err(unavailable(FailureKind::Shutdown, "Hub is exiting")); }
        let Schedule { restarts, workers, .. } = &mut *state;
        restarts.capture(workers);
        state.retire_eligible();
        let receipt = state.restarts.receipt();
        state.publish_observation(&[]);
        // Wake an in-progress readiness wait as well as idle service loops.
        let retired = state.retiring_connections();
        drop(state);
        for connection in retired { connection.close_input(); }
        self.changed.notify_all();
        Ok(receipt)
    }

    fn configure(self: &Arc<Self>, root: &str, count: u8) -> Result<(), Failure> {
        if count == 0 { return Err(unavailable(FailureKind::Request, "Expected at least one external Runner")); }
        let (starts, retired) = {
            let mut state = self.schedule.lock().unwrap();
            if state.closed { return Err(unavailable(FailureKind::Shutdown, "Hub is exiting")); }
            let switching = state.installation.as_ref().is_some_and(|value| value.root != root);
            if switching && state.installation_claimed {
                return Err(unavailable(FailureKind::Startup, "Exit Hub before switching the active management installation"));
            }
            if switching || state.installation.is_none() {
                state.installation = Some(state.verified.as_ref().filter(|value| value.root == root).cloned()
                    .ok_or_else(|| unavailable(FailureKind::Startup, "No verified Runner installation is selected"))?);
                state.restarts.interrupt("installation", "The selected Runner installation changed");
                for slot in state.workers.values_mut() { slot.phase = Phase::Retiring; }
                state.last_startup_failure = None;
            }
            if switching || state.desired != usize::from(count) {
                state.desired = count.into();
                state.startup_failures = 0;
                state.retire_eligible();
            }
            let retired = state.retiring_connections();
            let starts = state.reserve_starts();
            let affinities = state.remove_unavailable_affinities();
            state.finish_removed(affinities, affinity_failure());
            (starts, retired)
        };
        for connection in retired { connection.close_input(); }
        self.changed.notify_all();
        self.start(starts);
        Ok(())
    }

    pub(crate) fn claim_root(&self, root: &str) -> Result<(), String> {
        let mut state = self.schedule.lock().unwrap();
        if state.closed { return Err("Hub is exiting".into()); }
        match &state.installation {
            Some(installation) if installation.root == root => {
                state.installation_claimed = true;
                Ok(())
            }
            Some(_) => Err("Exit Hub before switching the active management installation".into()),
            None => Err("No verified Runner installation is selected".into()),
        }
    }

    pub(crate) fn closing(&self) -> bool { self.schedule.lock().unwrap().closed }

    // Launched Workers keep their slot until the contained job settles after retirement.
    pub(crate) fn processes(&self) -> Vec<WorkerProcesses> {
        let state = self.schedule.lock().unwrap();
        state.workers.iter().filter_map(|(&id, slot)| {
            let (job, root) = slot.containment.clone()?;
            let phase = match slot.phase {
                Phase::Starting => "starting",
                Phase::Idle => "idle",
                Phase::Assigned(_) => "busy",
                Phase::Retiring => "retiring",
            };
            Some(WorkerProcesses { id, state: phase, job, root })
        }).collect()
    }

    pub(crate) fn enqueue(self: &Arc<Self>, job: Arc<Job>) -> Result<(), Failure> {
        self.enqueue_with_lease(job, None)
    }

    pub(crate) fn enqueue_with_lease(self: &Arc<Self>, job: Arc<Job>, lease: Option<&str>) -> Result<(), Failure> {
        let starts = {
            let mut state = self.schedule.lock().unwrap();
            if state.closed { return Err(unavailable(FailureKind::Shutdown, "Hub is exiting")); }
            if state.installation.is_none() {
                return Err(unavailable(FailureKind::Startup, "No verified Runner installation is selected"));
            }
            if let Some(id) = job.request.affinity {
                if !state.workers.get(&id).is_some_and(|slot| slot.accepts_affinity()
                    && lease.map_or(true, |lease| slot.leases.contains(lease))) {
                    return Err(unavailable(FailureKind::Request, "The originating Runner management process is unavailable"));
                }
            }
            let duplicate = state.queue.iter().any(|queued| queued.key == job.key)
                || state.workers.values().any(|slot| matches!(&slot.phase, Phase::Assigned(active) if active.key == job.key));
            if duplicate {
                return Err(unavailable(FailureKind::Request, "External work request is already registered"));
            }
            // A new request can recover a pool whose startup failed. A failed
            // start does not spin or resubmit any previously dispatched work.
            if state.queue.is_empty() {
                state.startup_failures = 0;
            }
            state.installation_claimed = true;
            job.publish(Update::Queued);
            state.queue.push_back(job.clone());
            let starts = state.reserve_starts();
            state.publish_observation(&[]);
            starts
        };
        self.start(starts);
        self.changed.notify_all();
        Ok(())
    }

    pub(crate) fn cancel_matching(&self, mut matches: impl FnMut(&Job, bool) -> bool) -> (usize, Vec<Active>) {
        let (count, active) = {
            let mut state = self.schedule.lock().unwrap();
            let queued = state.remove_queued(|job, _| matches(job, true));
            let active = state.active(|job| matches(job, false));
            state.retire_eligible();
            let count = queued.len();
            state.finish_removed(queued, unavailable(FailureKind::Cancelled, "Cancelled while waiting for an external Runner"));
            (count, active)
        };
        self.changed.notify_all();
        (count, active)
    }

    pub(crate) fn active(&self, key: &JobKey, worker: WorkerId) -> Option<Active> {
        let state = self.schedule.lock().unwrap();
        let slot = state.workers.get(&worker)?;
        let Phase::Assigned(job) = &slot.phase else { return None };
        if &job.key != key || slot.lost { return None; }
        Some(Active { worker_id: worker, job: job.clone(), connection: slot.connection.clone()? })
    }

    pub(crate) fn release_lease(&self, worker: WorkerId, lease: &str) {
        let mut state = self.schedule.lock().unwrap();
        if let Some(slot) = state.workers.get_mut(&worker) { slot.leases.remove(lease); }
        state.retire_eligible();
        state.publish_observation(&[]);
        self.changed.notify_all();
    }

    fn start(self: &Arc<Self>, starts: Vec<(WorkerId, Arc<Installation>)>) {
        for (id, installation) in starts {
            let owner = self.clone();
            if let Err(error) = thread::Builder::new().name(format!("external-runner-{id}"))
                .spawn(move || owner.worker(id, &installation)) {
                self.finished(id, Some(Failure::new(FailureKind::Startup, error.to_string())), None);
            }
        }
    }

    fn notice(&self, id: WorkerId, notice: Notice) {
        let mut state = self.schedule.lock().unwrap();
        let Some(slot) = state.workers.get_mut(&id) else { return };
        match notice {
            Notice::Failure { ref failure } => {
                slot.lost = true;
                if let Phase::Assigned(job) = &slot.phase { job.connection_ended(); }
                let affected_project = !slot.leases.is_empty() ||
                    matches!(&slot.phase, Phase::Assigned(job) if job.request.method.starts_with("project."));
                state.restarts.lost(id, failure);
                let watching = !state.closed && state.update_watcher == Some(id) &&
                    !matches!(state.workers[&id].phase, Phase::Retiring);
                let affinities = state.remove_unavailable_affinities();
                state.finish_removed(affinities, affinity_failure());
                drop(state);
                self.changed.notify_all();
                if affected_project { self.emit_project(Some(id), Notice::Failure { failure: failure.clone() }); }
                if watching {
                    self.emit_project(Some(id), Notice::UpdateWatchFailure { detail: failure.detail().to_owned() });
                }
            }
            Notice::Event { record } => {
                if record["domain"] == "project" && record["event"] == UPDATE_SETTLED {
                    let watching = !slot.lost && !matches!(slot.phase, Phase::Retiring) &&
                        !state.closed && state.update_watcher == Some(id);
                    drop(state);
                    if watching { self.emit_project(Some(id), Notice::Event { record }); }
                    return;
                }
                let job = match &slot.phase { Phase::Assigned(job) => Some(job.clone()), _ => None };
                drop(state);
                if let Some(job) = job { job.event(record.clone()); }
                if record["domain"] == "project" { self.emit_project(Some(id), Notice::Event { record }); }
            }
            Notice::Drained => {
                if let Phase::Assigned(job) = &slot.phase { job.connection_ended(); }
            }
            Notice::UpdateWatchFailure { .. } => {}
        }
    }

    fn worker(self: Arc<Self>, id: WorkerId, installation: &Installation) {
        let launching = self.launching.read().unwrap();
        if self.stopping(id) {
            drop(launching);
            self.finished(id, None, None);
            return;
        }
        let owner = self.clone();
        let process = match crate::management_desktop::Process::unified(installation, move |notice| owner.notice(id, notice)) {
            Ok(process) => process,
            Err(failure) => {
                drop(launching);
                self.finished(id, Some(failure), None);
                return;
            }
        };
        let connection = &process.connection;
        {
            let mut state = self.schedule.lock().unwrap();
            let slot = state.workers.get_mut(&id).unwrap();
            slot.connection = Some(connection.clone());
            slot.containment = Some(process.containment.clone());
        }
        drop(launching);
        let failure = if self.stopping(id) {
            None
        } else {
            match connection.methods().and_then(worker::require_management_domains) {
                Ok(methods) => {
                    self.serve(id, connection, &methods);
                    None
                }
                Err(failure) => Some(failure),
            }
        };
        let cleanup = process.stop().err();
        self.finished(id, failure, cleanup);
    }

    fn stopping(&self, id: WorkerId) -> bool {
        let state = self.schedule.lock().unwrap();
        state.closed || matches!(state.workers[&id].phase, Phase::Retiring)
    }

    fn serve(self: &Arc<Self>, id: WorkerId, connection: &Connection, methods: &[String]) {
        let mut state = self.schedule.lock().unwrap();
        if !state.closed && !state.workers[&id].lost && matches!(state.workers[&id].phase, Phase::Starting) {
            let slot = state.workers.get_mut(&id).unwrap();
            slot.phase = Phase::Idle;
            slot.supports_update_watch = methods.iter().any(|method| method == WATCH_UPDATES);
            state.restarts.ready(id);
            state.publish_observation(&[]);
        }
        drop(state);
        self.watch_project_updates();
        let mut state = self.schedule.lock().unwrap();
        loop {
            if state.closed || state.workers[&id].lost || matches!(state.workers[&id].phase, Phase::Retiring) { return; }
            let Some(job) = state.acquire(id) else {
                state = self.changed.wait(state).unwrap();
                continue;
            };
            state.publish_observation(&[]);
            drop(state);
            // Notify the other idle Workers when the FIFO head moves.
            self.changed.notify_all();
            let (result, reusable) = job.execute(id, connection, methods);
            state = self.schedule.lock().unwrap();
            if let Some(change) = result.as_ref().ok().and_then(|reply| job.lease_change(reply)) {
                let leases = &mut state.workers.get_mut(&id).unwrap().leases;
                match change {
                    LeaseChange::Retain(lease) => { leases.insert(lease); }
                    LeaseChange::Release(lease) => { leases.remove(&lease); }
                }
            }
            if !reusable {
                let failure = match &result {
                    Ok(reply) => reply.terminal_evidence().1,
                    Err(error) => Some(error),
                };
                if let Some(error) = failure { state.restarts.lost(id, error); }
            }
            state.release(id, reusable);
            state.publish_observation(&[(job.as_ref(), &result)]);
            job.finish(result);
            if matches!(state.workers[&id].phase, Phase::Retiring) {
                let invalidated = !state.closed && !state.workers[&id].lost && !state.workers[&id].leases.is_empty();
                let affinities = state.remove_unavailable_affinities();
                state.finish_removed(affinities, affinity_failure());
                drop(state);
                if invalidated {
                    self.emit_project(Some(id), Notice::Failure {
                        failure: Failure::new(FailureKind::Transport, "The originating Runner could no longer verify its assignment"),
                    });
                }
                self.changed.notify_all();
                return;
            }
            self.changed.notify_all();
        }
    }

    fn finished(self: &Arc<Self>, id: WorkerId, failure: Option<Failure>, cleanup: Option<String>) {
        let starts = {
            let mut state = self.schedule.lock().unwrap();
            if state.update_watcher == Some(id) { state.update_watcher = None; }
            let slot = state.workers.remove(&id).unwrap();
            let retired = matches!(slot.phase, Phase::Retiring);
            if let Some(problem) = &cleanup {
                state.shutdown_problem = Some(problem.clone());
            }
            let failure = failure.filter(|_| !retired && !state.closed);
            if let Some(error) = &failure {
                state.startup_failures += 1;
                state.last_startup_failure = Some(error.clone());
            }
            state.retire_eligible();
            let affinities = state.remove_unavailable_affinities();
            let starts = state.reserve_starts();
            state.restarts.finished(id, slot.containment.is_some(), failure.as_ref(), cleanup.as_ref(),
                starts.first().map(|(worker, _)| *worker));
            let stranded = if state.committed() == 0 { state.queue.drain(..).collect() } else { Vec::new() };
            let error = state.last_startup_failure.clone().map(Failure::unsent).unwrap_or_else(||
                unavailable(FailureKind::Startup, "No Runner management Worker is available"));
            state.finish_removed(affinities, affinity_failure());
            if !stranded.is_empty() { state.finish_removed(stranded, error); }
            starts
        };
        self.changed.notify_all();
        self.watch_project_updates();
        self.start(starts);
    }

    fn settle(&self) -> Option<bool> {
        let (queued, connections, had_workers) = {
            let _launching = self.launching.write().unwrap();
            let mut state = self.schedule.lock().unwrap();
            state.closed = true;
            state.restarts.interrupt("shutdown", "Hub is exiting");
            let queued = state.queue.drain(..).collect::<Vec<_>>();
            let result = Err(unavailable(FailureKind::Shutdown, "Hub is exiting"));
            let settled = queued.iter().map(|job| (job.as_ref(), &result)).collect::<Vec<_>>();
            state.publish_observation(&settled);
            let connections = state.workers.values().filter_map(|slot| slot.connection.clone()).collect::<Vec<_>>();
            (queued, connections, !state.workers.is_empty())
        };
        for connection in connections { connection.close_input(); }
        for job in queued { job.finish(Err(unavailable(FailureKind::Shutdown, "Hub is exiting"))); }
        self.changed.notify_all();
        let state = self.changed.wait_while(self.schedule.lock().unwrap(), |state| !state.workers.is_empty()).unwrap();
        if let Some(error) = &state.shutdown_problem {
            eprintln!("External Work Manager shutdown: {error}");
            Some(false)
        } else if had_workers { Some(true) } else { None }
    }
}

#[tauri::command]
pub(crate) fn external_work_observe<R: Runtime>(window: Window<R>, updates: Channel<serde_json::Value>) -> Result<(), Failure> {
    if window.label() != "main" { return Err(unavailable(FailureKind::Request, "Expected main Hub window")); }
    window.state::<Arc<ExternalWorkManager>>().schedule.lock().unwrap().subscribe(updates);
    Ok(())
}

#[tauri::command]
pub(crate) fn external_work_restart<R: Runtime>(window: Window<R>) -> Result<restart::Receipt, Failure> {
    if window.label() != "main" { return Err(unavailable(FailureKind::Request, "Expected main Hub window")); }
    window.state::<Arc<ExternalWorkManager>>().restart()
}

#[tauri::command]
pub(crate) fn external_work_configure<R: Runtime>(window: Window<R>, root: String, count: u8) -> Result<(), Failure> {
    if window.label() != "main" { return Err(unavailable(FailureKind::Request, "Expected main Hub window")); }
    window.state::<Arc<ExternalWorkManager>>().inner().configure(&root, count)
}

#[tauri::command]
pub(crate) async fn external_work_settle<R: Runtime>(window: Window<R>) -> Result<Option<bool>, String> {
    if window.label() != "main" { return Err("Expected main Hub window".into()); }
    let owner = window.state::<Arc<ExternalWorkManager>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settled = owner.settle();
        owner.emit_project(None, Notice::Drained);
        settled
    }).await.map_err(|error| error.to_string())
}

pub(crate) fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    let manager = app.state::<Arc<ExternalWorkManager>>();
    manager.settle();
    manager.project_notices.lock().unwrap().take();
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) mod restart_tests;
