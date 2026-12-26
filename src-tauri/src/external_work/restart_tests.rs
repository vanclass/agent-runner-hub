use super::*;
use super::tests::{active, contains, job, ready_schedule};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::async_runtime::{channel, Receiver};

fn manager(schedule: Schedule) -> Arc<ExternalWorkManager> {
    Arc::new(ExternalWorkManager { schedule: Mutex::new(schedule), ..Default::default() })
}

fn snapshot(state: &Schedule) -> Value {
    serde_json::to_value(state.observation(&[])).unwrap()
}

fn target(state: &Schedule, original: WorkerId) -> Value {
    snapshot(state)["restarts"].as_array().unwrap().iter()
        .find(|row| row["workerId"] == original).unwrap().clone()
}

#[test]
fn no_start_for_unconfigured_or_already_retiring_workers() {
    let owner = manager(Schedule::default());
    assert_eq!(serde_json::to_value(owner.restart().unwrap()).unwrap()["targets"], json!([]));
    assert_eq!(owner.settle(), None);
    assert!(owner.restart().is_err());
    let mut state = ready_schedule();
    state.desired = 1;
    state.workers.get_mut(&1).unwrap().phase = Phase::Starting;
    state.retire_eligible();
    let owner = manager(state);
    let first = serde_json::to_value(owner.restart().unwrap()).unwrap();
    let repeated = serde_json::to_value(owner.restart().unwrap()).unwrap();
    assert_eq!(first["targets"].as_array().unwrap().len(), 1);
    assert_eq!(first["targets"][0]["workerId"], 1);
    assert_eq!(first["targets"], repeated["targets"]);
    assert_ne!(first["requestId"], repeated["requestId"]);
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(snapshot(&state)["retiring"], 2);
    assert!(state.reserve_starts().is_empty());
    state.workers.remove(&1);
    let starts = state.reserve_starts();
    assert_eq!(starts.len(), 1);
    let next = starts[0].0;
    state.restarts.finished(1, false, None, None, Some(next));
    drop(state);
    let joined = serde_json::to_value(owner.restart().unwrap()).unwrap();
    assert_eq!(joined["targets"][0]["replacementId"], next);
    assert_eq!(joined["targets"][0]["state"], "restarting");
    let mut state = owner.schedule.lock().unwrap();
    assert!(matches!(state.workers[&next].phase, Phase::Starting));
    state.workers.get_mut(&next).unwrap().phase = Phase::Idle;
    state.restarts.ready(next);
    assert_eq!(target(&state, 1)["state"], "restarted");
    drop(state);
    let later = serde_json::to_value(owner.restart().unwrap()).unwrap();
    assert_eq!(later["targets"][0]["workerId"], next);
}

#[test]
fn busy_then_leased_targets_retain_only_bound_work_across_resize() {
    let mut state = ready_schedule();
    for id in ["busy1", "busy2", "ordinary1", "ordinary2"] { state.queue.push_back(job(id, None).0); }
    state.acquire(1).unwrap();
    state.acquire(2).unwrap();
    let owner = manager(state);
    owner.restart().unwrap();
    {
        let mut state = owner.schedule.lock().unwrap();
        assert_eq!(snapshot(&state)["assigned"], 2);
        for id in [1, 2] {
            assert_eq!(target(&state, id)["state"], "waiting_for_work");
            state.workers.get_mut(&id).unwrap().leases.insert("draft".into());
            state.release(id, true);
            assert_eq!(target(&state, id)["state"], "waiting_for_handles");
            assert!(state.acquire(id).is_none());
        }
    }
    owner.configure("test", 1).unwrap();
    for (name, id) in [("first", 2), ("second", 2), ("cancel", 1)] {
        owner.enqueue_with_lease(job(name, Some(id)).0, Some("draft")).unwrap();
    }
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(state.acquire(2).unwrap().key.id, "first");
    assert!(state.acquire(1).is_none());
    state.release(2, true);
    drop(state);
    owner.release_lease(2, "draft");
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(state.acquire(2).unwrap().key.id, "second");
    state.release(2, true);
    assert!(matches!(state.workers[&2].phase, Phase::Retiring));
    drop(state);
    owner.finished(2, None, None);
    assert_eq!(target(&owner.schedule.lock().unwrap(), 2)["stage"], "capacity");
    owner.release_lease(1, "draft");
    assert_eq!(owner.cancel_matching(|j, waiting| waiting && j.key.id == "cancel").0, 1);
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(snapshot(&state)["retiring"], 1);
    state.desired = 2;
    let starts = state.reserve_starts();
    assert_eq!(starts.len(), 1);
    let growth = starts[0].0;
    state.workers.get_mut(&growth).unwrap().phase = Phase::Idle;
    for id in ["ordinary1", "ordinary2"] {
        assert_eq!(state.acquire(growth).unwrap().key.id, id);
        state.release(growth, true);
    }
    assert_eq!(state.desired, 2);
    assert_eq!(snapshot(&state)["waiting"], 0);
}

#[test]
fn failed_targets_keep_diagnostics_and_ignore_stale_readiness() {
    for (launched, stage) in [(false, "startup"), (true, "readiness")] {
        let owner = manager(ready_schedule());
        owner.restart().unwrap();
        let mut state = owner.schedule.lock().unwrap();
        state.restarts.finished(1, true, None, Some(&"Job termination failed: OS error 5".into()), None);
        state.restarts.finished(2, true, None, None, Some(3));
        let error = Failure::new(FailureKind::Startup, "management protocol diagnostic");
        state.restarts.finished(3, launched, Some(&error), None, None);
        let failed = snapshot(&state);
        state.restarts.ready(3);
        state.restarts.finished(3, true, None, None, None);
        assert_eq!(snapshot(&state), failed);
        assert_eq!(target(&state, 1)["stage"], "termination");
        assert!(target(&state, 1)["failure"]["detail"].as_str().unwrap().contains("OS error 5"));
        assert_eq!(target(&state, 2)["stage"], stage);
        assert_eq!(target(&state, 2)["failure"]["detail"], error.detail());
        assert_eq!(target(&state, 2)["state"], "failed");
    }
}

#[test]
fn loss_and_shutdown_during_replacement_are_terminal() {
    let mut state = ready_schedule();
    state.workers.get_mut(&1).unwrap().leases.insert("draft".into());
    let owner = manager(state);
    owner.restart().unwrap();
    owner.notice(1, Notice::Failure { failure: Failure::new(FailureKind::ProcessExit, "exit 23") });
    let mut state = owner.schedule.lock().unwrap();
    state.restarts.finished(1, true, None, None, Some(4));
    state.restarts.finished(2, true, None, None, Some(3));
    state.workers.clear();
    drop(state);
    owner.settle();
    let mut state = owner.schedule.lock().unwrap();
    state.restarts.ready(3);
    assert!(state.reserve_starts().is_empty());
    assert_eq!(target(&state, 1)["failure"]["detail"], "exit 23");
    assert_eq!(target(&state, 2)["stage"], "shutdown");
}

#[test]
fn failed_start_does_not_strand_jobs_before_peer_termination() {
    let owner = manager(ready_schedule());
    owner.restart().unwrap();
    let (queued, mut result) = job("pending", None);
    owner.enqueue(queued).unwrap();
    let mut state = owner.schedule.lock().unwrap();
    state.workers.remove(&1);
    let starts = state.reserve_starts();
    assert_eq!(starts.len(), 1);
    state.restarts.finished(1, true, None, None, Some(3));
    drop(state);
    owner.finished(3, Some(Failure::new(FailureKind::Startup, "launch error 2")), None);
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(target(&state, 1)["stage"], "startup");
    assert_eq!(state.queue.len(), 1);
    state.workers.remove(&2);
    assert_eq!(state.reserve_starts()[0].0, 4);
    state.restarts.finished(2, true, None, None, Some(4));
    state.restarts.ready(4);
    state.workers.get_mut(&4).unwrap().phase = Phase::Idle;
    assert_eq!(target(&state, 2)["state"], "restarted");
    assert_eq!(state.acquire(4).unwrap().key.id, "pending");
    assert!(result.try_recv().is_err());
}

struct Installed(Arc<ExternalWorkManager>);

impl Drop for Installed {
    fn drop(&mut self) { self.0.settle(); }
}

impl Installed {
    fn new(count: u8) -> Self {
        let root = std::env::var("HUB_DISPOSABLE_RUNNER_ROOT").unwrap();
        let verified = crate::desktop_terminal::installation::resolve(&root).unwrap();
        let root = verified.root.clone();
        let pool = Self(manager(Schedule::default()));
        pool.0.remember_installation(verified);
        pool.0.configure(&root, count).unwrap();
        pool.wait(|s| s["idle"] == count);
        pool
    }

    fn wait(&self, ready: impl Fn(&Value) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            let status = snapshot(&self.0.schedule.lock().unwrap());
            if ready(&status) { return; }
            assert!(Instant::now() < deadline, "Unexpected pool state: {status}");
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn replaced(&self, original: &WorkerProcesses) -> WorkerId {
        self.wait(|s| s["restarts"].as_array().unwrap().iter().any(|row|
            row["workerId"] == original.id && row["state"] == "restarted"));
        let row = target(&self.0.schedule.lock().unwrap(), original.id);
        let next = row["replacementId"].as_u64().unwrap() as WorkerId;
        let worker = self.0.processes().into_iter().find(|w| w.id == next).unwrap();
        assert_ne!(worker.root, original.root);
        assert_eq!(active(&original.job), 0);
        assert_eq!(contains(&worker.job, worker.root), Some(true));
        println!("Worker {} PID {} settled, verified Worker {next} PID {}", original.id, original.root, worker.root);
        next
    }
}

#[test]
#[ignore = "Requires HUB_DISPOSABLE_RUNNER_ROOT"]
fn shutdown_during_replacement_startup_and_pending_handle() {
    let pool = Installed::new(2);
    let owner = &pool.0;
    let (tx, rx) = std::sync::mpsc::channel();
    let mut state = owner.schedule.lock().unwrap();
    state.workers.get_mut(&1).unwrap().leases.insert("fixture".into());
    state.subscribe(Channel::new(move |body: tauri::ipc::InvokeResponseBody| {
        let _ = tx.send(body.deserialize::<Value>().unwrap());
        Ok(())
    }));
    drop(state);
    owner.restart().unwrap();
    let revision = loop {
        let status = rx.recv_timeout(Duration::from_secs(15)).unwrap();
        if let Some(row) = status["restarts"].as_array().unwrap().iter().find(|r| r["replacementId"] == 3) {
            assert_eq!(row["state"], "restarting");
            break row["revision"].as_u64().unwrap();
        }
    };
    assert_eq!(owner.settle(), Some(true));
    let state = owner.schedule.lock().unwrap();
    assert_eq!(state.sequence, 3);
    assert!(state.workers.is_empty());
    assert_eq!(target(&state, 1)["stage"], "shutdown");
    assert_eq!(target(&state, 2)["stage"], "shutdown");
    assert!(target(&state, 2)["revision"].as_u64().unwrap() > revision);
}

#[test]
#[ignore = "Requires HUB_DISPOSABLE_RUNNER_ROOT"]
fn contained_loss_preserves_diagnostic_and_restores_capacity() {
    let pool = Installed::new(1);
    let owner = &pool.0;
    let worker = owner.processes().pop().unwrap();
    owner.schedule.lock().unwrap().workers.get_mut(&worker.id).unwrap().leases.insert("fixture".into());
    owner.restart().unwrap();
    assert_eq!(contains(&worker.job, worker.root), Some(true));
    assert_eq!(contains(&worker.job, std::process::id()), Some(false));
    // The verified launcher can itself own a management child. The fixture's
    // launch job, rather than a global PID search, owns this exact tree.
    worker.job.terminate().unwrap();
    assert_eq!(active(&worker.job), 0);
    pool.wait(|s| s["idle"] == 1);
    let row = target(&owner.schedule.lock().unwrap(), worker.id);
    assert_eq!(row["state"], "failed");
    assert_eq!(row["stage"], "original");
    assert_eq!(row["failure"]["kind"], "process_exit");
    let recovered = owner.processes().pop().unwrap();
    assert_ne!(recovered.id, worker.id);
    println!("Lost PID {}: {}, recovered PID {}", worker.root, row["failure"]["detail"], recovered.root);
}

#[test]
#[ignore = "Requires HUB_DISPOSABLE_RUNNER_ROOT"]
fn supersede_starting_process_and_reassign_watcher_once() {
    let root = std::env::var("HUB_DISPOSABLE_RUNNER_ROOT").unwrap();
    let verified = crate::desktop_terminal::installation::resolve(&root).unwrap();
    let root = verified.root.clone();
    let pool = Installed(manager(Schedule::default()));
    let owner = &pool.0;
    owner.remember_installation(verified);
    owner.configure(&root, 1).unwrap();
    pool.wait(|s| s["starting"] == 1 && !owner.processes().is_empty());
    let initial = owner.processes().pop().unwrap();
    assert_eq!(initial.state, "starting");
    let request = serde_json::to_value(owner.restart().unwrap()).unwrap();
    let joined = serde_json::to_value(owner.restart().unwrap()).unwrap();
    assert_eq!(request["targets"][0]["requestId"], joined["targets"][0]["requestId"]);
    let replacement = pool.replaced(&initial);
    assert_eq!(replacement, 2);
    pool.wait(|_| {
        let state = owner.schedule.lock().unwrap();
        !state.workers[&replacement].supports_update_watch || state.update_watcher == Some(replacement)
    });
    assert_eq!(owner.schedule.lock().unwrap().sequence, 2);
}

type Follow = fn(&Job, WorkerId, &Connection, &Value) -> Result<Observed, Failure>;

pub(crate) fn exports(observe: Follow, cancel: impl Fn(Active) -> Value) {
    let pool = Installed::new(2);
    let owner = &pool.0;
    for (key, variable) in [("complete", "HUB_EXPORT_WORKLOAD"), ("cancel", "HUB_CANCEL_WORKLOAD")] {
        let identity = std::env::var(variable).unwrap();
        assert!(identity.starts_with("hub-probe-"));
        let params = json!({"scope":{"kind":"direct-run"}, "workload":{"kind":"direct-run",
            "identity":identity, "target_folder":"", "role_id":"", "run_id":""}});
        let request = Request { method: "workload.export.start".into(), params, affinity: None, include_methods: false };
        let (reply, mut result) = channel(1);
        let (tx, rx) = std::sync::mpsc::channel();
        let updates = Channel::new(move |body: tauri::ipc::InvokeResponseBody| {
            let update: Value = body.deserialize().unwrap();
            if update["kind"] == "accepted" { tx.send(update).unwrap(); }
            Ok(())
        });
        let job_key = JobKey { owner: "exports".into(), id: key.into() };
        let export = Arc::new(Job::new(job_key, request, Some(observe), updates, reply));
        owner.enqueue(export.clone()).unwrap();
        let admission = rx.recv_timeout(Duration::from_secs(15)).unwrap();
        let id = admission["workerId"].as_u64().unwrap() as WorkerId;
        let workers = owner.processes();
        let busy = workers.iter().find(|w| w.id == id).unwrap();
        let idle = workers.iter().find(|w| w.id != id).unwrap();
        let start = Instant::now();
        owner.restart().unwrap();
        assert_eq!(target(&owner.schedule.lock().unwrap(), id)["state"], "waiting_for_work");
        if key == "complete" {
            let (query, mut response) = job("during", None);
            owner.enqueue(query).unwrap();
            let next = pool.replaced(idle);
            let completed = response.blocking_recv().unwrap().unwrap();
            assert_eq!(completed.worker_id, next);
            assert_eq!(completed.response["outcome"], "success");
            assert!(owner.active(&export.key, id).is_some());
            println!("Workload query on {next} after {:?}, export still assigned to {id}", start.elapsed());
        } else {
            let origin = owner.active(&export.key, id).unwrap();
            let answer = cancel(origin);
            assert_eq!(answer["outcome"], "success", "{}", answer["diagnostic"]);
        }
        let completed = result.blocking_recv().unwrap().unwrap();
        assert_eq!(completed.worker_id, id);
        assert_eq!(admission["response"], completed.response);
        let observed = completed.observed.operation.unwrap();
        assert_eq!(observed["state"], "settled");
        println!("{key} result {} after {:?}", observed["result"]["status"], start.elapsed());
        assert_eq!(observed["result"]["status"], if key == "cancel" { "cancelled" } else { "success" });
        pool.replaced(busy);
        pool.wait(|s| s["idle"] == 2);
    }
}

// Hold the real draft receipt at the follow boundary until a direct observation arrives.
fn wait_for_observation(job: &Job, _: WorkerId, _: &Connection, _: &Value) -> Result<Observed, Failure> {
    let (_, _, requested) = job.project_evidence(Duration::from_secs(15));
    if !requested { return Err(Failure::new(FailureKind::Request, "Expected direct observation")); }
    Ok(Observed::default())
}

pub(crate) fn registration(retention: fn(&Request, &Completion) -> Option<LeaseChange>, observe: Follow) {
    let pool = Installed::new(1);
    let owner = &pool.0;
    let original = owner.processes().pop().unwrap();
    let (accepted, admission) = std::sync::mpsc::channel();
    let submit = |method: &str, params: Value, lease: Option<&str>| -> Receiver<Result<Completion, Failure>> {
        let request = Request { method: format!("project.registration.{method}"), params,
            affinity: lease.map(|_| original.id), include_methods: false };
        let key = JobKey { owner: "project".into(), id: method.into() };
        let (reply, result) = channel(1);
        let sender = accepted.clone();
        let updates = Channel::new(move |body: tauri::ipc::InvokeResponseBody| {
            let event: Value = body.deserialize().unwrap();
            if event["kind"] == "accepted" { sender.send(event).unwrap(); }
            Ok(())
        });
        let job = if method == "open" {
            Job::new(key, request, Some(wait_for_observation), updates, reply)
                .following_when(|_, reply| reply["outcome"] == "success")
        } else {
            Job::new(key, request, Some(observe), updates, reply)
        }.retaining(retention);
        owner.enqueue_with_lease(Arc::new(job), lease).unwrap();
        result
    };
    let mut opening = submit("open", json!({"kind":"new", "language":"en"}), None);
    let receipt = admission.recv_timeout(Duration::from_secs(15)).unwrap();
    owner.restart().unwrap();
    let key = JobKey { owner: "project".into(), id: "open".into() };
    let origin = owner.active(&key, original.id).unwrap();
    let direct = origin.continue_with("project.registration.view", |reply| {
        Ok(Some(json!({"draft_id":reply["result"]["draft_id"], "language":"en"})))
    }).unwrap().unwrap();
    assert_eq!(direct["outcome"], "success");
    origin.observe_if(|reply| reply == &receipt["response"]);
    let open = opening.blocking_recv().unwrap().unwrap();
    assert_eq!(open.response["outcome"], "success", "{}", open.response["diagnostic"]);
    let draft = open.response["result"]["draft_id"].as_str().unwrap();
    let lease = format!("draft_id:{draft}");
    owner.restart().unwrap();
    assert_eq!(target(&owner.schedule.lock().unwrap(), original.id)["state"], "waiting_for_handles");
    let (ordinary, mut result) = job("ordinary", None);
    owner.enqueue(ordinary).unwrap();
    let view = submit("view", json!({"draft_id":draft,"language":"en"}), Some(&lease)).blocking_recv().unwrap().unwrap();
    assert_eq!(view.worker_id, original.id);
    assert_eq!(view.response["result"]["draft_id"], draft);
    assert_eq!(snapshot(&owner.schedule.lock().unwrap())["waiting"], 1);
    let back = submit("back", json!({"draft_id":draft,"interaction_id":view.response["result"]["interaction_id"]}),
        Some(&lease)).blocking_recv().unwrap().unwrap();
    assert_eq!(back.worker_id, original.id);
    assert_eq!(back.response["outcome"], "accepted");
    let settled = back.observed.operation.as_ref().unwrap();
    assert_eq!(settled["terminal"], true);
    assert_eq!(back.observed.draft.as_ref().unwrap()["closed"], true, "{}", settled["outcome"]);
    let next = pool.replaced(&original);
    assert_eq!(result.blocking_recv().unwrap().unwrap().worker_id, next);
    println!("Draft viewed and closed on {}, queued query delivered by {next}", original.id);
}
