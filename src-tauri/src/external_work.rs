mod worker;

use crate::{
    desktop_terminal::installation::Installation,
    management_desktop::{Connection, Failure, FailureKind, Notice},
};
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Condvar, Mutex},
    thread,
};
use tauri::{AppHandle, Manager, Runtime, Window};
pub(crate) use worker::{Active, Completion, Job, JobKey, Request, Update};

type WorkerId = u32;

#[derive(Default)]
pub(crate) struct ExternalWorkManager {
    schedule: Mutex<Schedule>,
    changed: Condvar,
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
}

struct Slot {
    phase: Phase,
    connection: Option<Arc<Connection>>,
    lost: bool,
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
    fn live(&self) -> usize {
        self.workers.values().filter(|slot| !matches!(slot.phase, Phase::Retiring)).count()
    }

    fn retire_surplus(&mut self) {
        let mut excess = self.live().saturating_sub(self.desired);
        for slot in self.workers.values_mut().rev() {
            if excess == 0 { break; }
            if matches!(slot.phase, Phase::Idle | Phase::Starting) {
                slot.phase = Phase::Retiring;
                excess -= 1;
            }
        }
    }

    fn reserve_starts(&mut self) -> Vec<(WorkerId, Arc<Installation>)> {
        let Some(installation) = &self.installation else { return Vec::new() };
        if self.closed { return Vec::new(); }
        let missing = self.desired.saturating_sub(self.live() + self.startup_failures);
        (0..missing).map(|_| {
            self.sequence += 1;
            let id = self.sequence;
            self.workers.insert(id, Slot { phase: Phase::Starting, connection: None, lost: false });
            (id, installation.clone())
        }).collect()
    }

    fn acquire(&mut self, id: WorkerId) -> Option<Arc<Job>> {
        let slot = self.workers.get_mut(&id)?;
        if !matches!(slot.phase, Phase::Idle) || slot.lost { return None; }
        if self.queue.front()?.request.affinity.is_some_and(|worker| worker != id) { return None; }
        let job = self.queue.pop_front().unwrap();
        slot.phase = Phase::Assigned(job.clone());
        Some(job)
    }

    fn release(&mut self, id: WorkerId, reusable: bool) {
        let surplus = self.live() > self.desired;
        let slot = self.workers.get_mut(&id).unwrap();
        slot.phase = if self.closed || slot.lost || !reusable || surplus { Phase::Retiring } else { Phase::Idle };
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

fn fail_affinities(jobs: Vec<Arc<Job>>) {
    for job in jobs {
        job.finish(Err(unavailable(FailureKind::Request, "The originating Runner management process was retired or lost")));
    }
}

impl ExternalWorkManager {
    pub(crate) fn remember_installation(&self, value: Installation) {
        self.schedule.lock().unwrap().verified = Some(Arc::new(value));
    }

    fn configure(self: &Arc<Self>, root: &str, count: u8) -> Result<(), Failure> {
        if count == 0 { return Err(unavailable(FailureKind::Request, "Expected at least one external Runner")); }
        let (starts, retired, affinities) = {
            let mut state = self.schedule.lock().unwrap();
            if state.closed { return Err(unavailable(FailureKind::Shutdown, "Hub is exiting")); }
            let switching = state.installation.as_ref().is_some_and(|value| value.root != root);
            if switching && state.installation_claimed {
                return Err(unavailable(FailureKind::Startup, "Exit Hub before switching the active management installation"));
            }
            if switching || state.installation.is_none() {
                state.installation = Some(state.verified.as_ref().filter(|value| value.root == root).cloned()
                    .ok_or_else(|| unavailable(FailureKind::Startup, "No verified Runner installation is selected"))?);
                for slot in state.workers.values_mut() { slot.phase = Phase::Retiring; }
                state.last_startup_failure = None;
            }
            if switching || state.desired != usize::from(count) {
                state.desired = count.into();
                state.startup_failures = 0;
                state.retire_surplus();
            }
            let retired = state.workers.values().filter(|slot| matches!(slot.phase, Phase::Retiring))
                .filter_map(|slot| slot.connection.clone()).collect::<Vec<_>>();
            (state.reserve_starts(), retired, state.remove_unavailable_affinities())
        };
        fail_affinities(affinities);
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

    pub(crate) fn enqueue(self: &Arc<Self>, job: Arc<Job>) -> Result<(), Failure> {
        let starts = {
            let mut state = self.schedule.lock().unwrap();
            if state.closed { return Err(unavailable(FailureKind::Shutdown, "Hub is exiting")); }
            if state.installation.is_none() {
                return Err(unavailable(FailureKind::Startup, "No verified Runner installation is selected"));
            }
            if let Some(id) = job.request.affinity {
                if !state.workers.get(&id).is_some_and(Slot::accepts_affinity) {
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
            state.queue.push_back(job.clone());
            state.reserve_starts()
        };
        job.publish(Update::Queued);
        self.start(starts);
        self.changed.notify_all();
        Ok(())
    }

    pub(crate) fn cancel_matching(&self, mut matches: impl FnMut(&Job, bool) -> bool) -> (usize, Vec<Active>) {
        let (queued, active) = {
            let mut state = self.schedule.lock().unwrap();
            let queued = state.remove_queued(|job, _| matches(job, true));
            let active = state.active(|job| matches(job, false));
            (queued, active)
        };
        for job in &queued {
            job.finish(Err(unavailable(FailureKind::Cancelled, "Cancelled while waiting for an external Runner")));
        }
        self.changed.notify_all();
        (queued.len(), active)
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
            Notice::Failure { .. } => {
                slot.lost = true;
                let affinities = state.remove_unavailable_affinities();
                drop(state);
                fail_affinities(affinities);
                self.changed.notify_all();
            }
            Notice::Event { record } => {
                if let Phase::Assigned(job) = &slot.phase {
                    let job = job.clone();
                    drop(state);
                    job.event(record);
                }
            }
            Notice::Drained => {}
        }
    }

    fn worker(self: Arc<Self>, id: WorkerId, installation: &Installation) {
        if self.stopping(id) {
            self.finished(id, None, None);
            return;
        }
        let owner = self.clone();
        let process = match crate::management_desktop::Process::unified(installation, move |notice| owner.notice(id, notice)) {
            Ok(process) => process,
            Err(failure) => {
                self.finished(id, Some(failure), None);
                return;
            }
        };
        let connection = &process.connection;
        {
            let mut state = self.schedule.lock().unwrap();
            state.workers.get_mut(&id).unwrap().connection = Some(connection.clone());
        }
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

    fn serve(&self, id: WorkerId, connection: &Connection, methods: &[String]) {
        let mut state = self.schedule.lock().unwrap();
        if matches!(state.workers[&id].phase, Phase::Starting) {
            state.workers.get_mut(&id).unwrap().phase = Phase::Idle;
        }
        loop {
            if state.closed || state.workers[&id].lost || matches!(state.workers[&id].phase, Phase::Retiring) { return; }
            let Some(job) = state.acquire(id) else {
                state = self.changed.wait(state).unwrap();
                continue;
            };
            drop(state);
            // Notify the other idle Workers when the FIFO head moves.
            self.changed.notify_all();
            let reusable = job.execute(id, connection, methods);
            state = self.schedule.lock().unwrap();
            state.release(id, reusable);
            if matches!(state.workers[&id].phase, Phase::Retiring) {
                let affinities = state.remove_unavailable_affinities();
                drop(state);
                fail_affinities(affinities);
                self.changed.notify_all();
                return;
            }
            self.changed.notify_all();
        }
    }

    fn finished(self: &Arc<Self>, id: WorkerId, failure: Option<Failure>, cleanup: Option<String>) {
        let (affinity, stranded, error, starts) = {
            let mut state = self.schedule.lock().unwrap();
            let retired = matches!(state.workers.remove(&id).unwrap().phase, Phase::Retiring);
            if let Some(problem) = cleanup {
                state.shutdown_problem = Some(problem);
            }
            if let Some(failure) = failure.filter(|_| !retired && !state.closed) {
                state.startup_failures += 1;
                state.last_startup_failure = Some(failure);
            }
            let affinities = state.remove_unavailable_affinities();
            let starts = state.reserve_starts();
            let stranded = if state.live() == 0 { state.queue.drain(..).collect() } else { Vec::new() };
            (affinities, stranded, state.last_startup_failure.clone(), starts)
        };
        self.changed.notify_all();
        fail_affinities(affinity);
        for job in stranded {
            job.finish(Err(error.clone().map(Failure::unsent).unwrap_or_else(||
                unavailable(FailureKind::Startup, "No Runner management Worker is available"))));
        }
        self.start(starts);
    }

    fn settle(&self) -> Option<bool> {
        let (queued, connections, had_workers) = {
            let mut state = self.schedule.lock().unwrap();
            state.closed = true;
            let queued = state.queue.drain(..).collect::<Vec<_>>();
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
pub(crate) fn external_work_configure<R: Runtime>(window: Window<R>, root: String, count: u8) -> Result<(), Failure> {
    if window.label() != "main" { return Err(unavailable(FailureKind::Request, "Expected main Hub window")); }
    window.state::<Arc<ExternalWorkManager>>().inner().configure(&root, count)
}

#[tauri::command]
pub(crate) async fn external_work_settle<R: Runtime>(window: Window<R>) -> Result<Option<bool>, String> {
    if window.label() != "main" { return Err("Expected main Hub window".into()); }
    let owner = window.state::<Arc<ExternalWorkManager>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || owner.settle()).await.map_err(|error| error.to_string())
}

pub(crate) fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Arc<ExternalWorkManager>>().settle();
}

#[cfg(test)]
mod tests;
