use super::*;
use serde_json::json;
use std::{collections::BTreeSet, sync::Barrier};
use tauri::{async_runtime::{channel, Receiver}, ipc::Channel};

fn job(id: impl ToString, affinity: Option<WorkerId>) -> (Arc<Job>, Receiver<Result<Completion, Failure>>) {
    let (reply, result) = channel(1);
    let request = Request { method: "workload.scopes".into(), params: json!({}), affinity, include_methods: false };
    let key = JobKey { id: id.to_string(), owner: "test".into() };
    (Arc::new(Job::new(key, request, None, Channel::new(|_| Ok(())), reply)), result)
}

fn idle() -> Slot {
    Slot { phase: Phase::Idle, connection: None, lost: false }
}

fn ready_schedule() -> Schedule {
    Schedule {
        desired: 2, sequence: 2,
        installation: Some(Arc::new(Installation { root: "test".into(), python: String::new(), interpreter: String::new() })),
        workers: BTreeMap::from([(1, idle()), (2, idle())]), ..Schedule::default()
    }
}

#[test]
fn concurrent_registration_and_acquisition_assign_each_job_once_in_fifo_order() {
    let state = Mutex::new((ready_schedule(), Vec::new(), Vec::new()));
    let ready = Barrier::new(6);
    thread::scope(|scope| {
        for producer in 0..4 {
            let (state, ready) = (&state, &ready);
            scope.spawn(move || {
                ready.wait();
                for item in 0..25 {
                    let id = format!("{producer}:{item}");
                    let mut state = state.lock().unwrap();
                    state.0.queue.push_back(job(&id, None).0);
                    state.1.push(id);
                }
            });
        }
        for worker in [1, 2] {
            let (state, ready) = (&state, &ready);
            scope.spawn(move || {
                ready.wait();
                loop {
                    let mut state = state.lock().unwrap();
                    if state.2.len() == 100 { break; }
                    if let Some(request) = state.0.acquire(worker) {
                        assert!(state.0.acquire(worker).is_none(), "Assigned Worker acquired twice");
                        state.2.push(request.key.id.clone());
                        state.0.release(worker, true);
                    }
                    drop(state);
                    thread::yield_now();
                }
            });
        }
    });
    let (_, registration, acquisition) = state.into_inner().unwrap();
    assert_eq!(acquisition, registration);
    assert_eq!(acquisition.iter().collect::<BTreeSet<_>>().len(), 100);
}

#[test]
fn shrinking_two_busy_workers_then_growing_dispatches_waiting_request() {
    let mut state = ready_schedule();
    for id in ["a", "b", "c"] { state.queue.push_back(job(id, None).0); }
    assert_eq!(state.acquire(1).unwrap().key.id, "a");
    assert_eq!(state.acquire(2).unwrap().key.id, "b");
    state.desired = 1;
    state.retire_surplus();
    assert!(matches!(state.workers[&1].phase, Phase::Assigned(_)));
    assert!(matches!(state.workers[&2].phase, Phase::Assigned(_)));
    state.release(1, true);
    assert!(matches!(state.workers[&1].phase, Phase::Retiring));
    assert!(state.acquire(1).is_none());
    assert!(state.reserve_starts().is_empty());
    state.desired = 2;
    let starts = state.reserve_starts();
    assert_eq!(starts.len(), 1);
    assert!(state.reserve_starts().is_empty());
    let id = starts[0].0;
    state.workers.get_mut(&id).unwrap().phase = Phase::Idle;
    assert_eq!(state.acquire(id).unwrap().key.id, "c");
    assert!(matches!(state.workers[&2].phase, Phase::Assigned(_)));
}

#[test]
fn affinity_and_cancellation_do_not_skip_the_fifo_head_or_reassign_work() {
    let mut state = ready_schedule();
    state.queue.push_back(job("original", None).0);
    state.acquire(1).unwrap();
    state.queue.push_back(job("affine", Some(1)).0);
    state.queue.push_back(job("other", None).0);
    assert!(state.acquire(2).is_none());
    assert_eq!(state.remove_queued(|job, _| job.key.id == "affine").len(), 1);
    assert_eq!(state.acquire(2).unwrap().key.id, "other");
    state.release(1, false);
    state.release(2, true);
    assert!(matches!(state.workers[&1].phase, Phase::Retiring));
    assert!(matches!(state.workers[&2].phase, Phase::Idle));
    assert_eq!(state.reserve_starts().len(), 1);
    assert!(state.queue.is_empty());
}

#[test]
fn simultaneous_settlement_retires_only_the_surplus() {
    let mut state = ready_schedule();
    for id in ["a", "b", "waiting"] { state.queue.push_back(job(id, None).0); }
    state.acquire(1).unwrap();
    state.acquire(2).unwrap();
    state.desired = 1;
    let scheduler = Mutex::new(state);
    let completed = Barrier::new(2);
    thread::scope(|scope| {
        for worker in [1, 2] {
            let (scheduler, completed) = (&scheduler, &completed);
            scope.spawn(move || {
                completed.wait();
                scheduler.lock().unwrap().release(worker, true);
            });
        }
    });
    let mut state = scheduler.into_inner().unwrap();
    assert_eq!(state.live(), 1);
    let survivor = [1, 2].into_iter().find(|id| matches!(state.workers[id].phase, Phase::Idle)).unwrap();
    assert_eq!(state.acquire(survivor).unwrap().key.id, "waiting");
    assert!(state.acquire(3 - survivor).is_none());
}

#[test]
fn one_startup_failure_leaves_unrelated_fifo_work_available() {
    let mut state = ready_schedule();
    state.workers.get_mut(&2).unwrap().phase = Phase::Starting;
    state.queue.push_back(job("waiting", None).0);
    let owner = Arc::new(ExternalWorkManager { schedule: Mutex::new(state), changed: Condvar::new() });
    owner.finished(2, Some(Failure::new(FailureKind::Startup, "Unavailable interpreter")), None);
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(state.startup_failures, 1);
    assert_eq!(state.acquire(1).unwrap().key.id, "waiting");
    assert!(state.queue.is_empty());
}

#[test]
fn startup_failure_settles_unsent_jobs_without_respawn_loop() {
    let owner = Arc::new(ExternalWorkManager::default());
    let (first, mut response) = job("first", None);
    let _ = std::fs::metadata("missing-external-runner-test.exe").unwrap_err();
    let root = std::env::current_dir().unwrap().to_string_lossy().into_owned();
    owner.remember_installation(Installation { root: root.clone(), python: String::new(),
        interpreter: format!("{root}\\missing-external-runner-test.exe") });
    owner.configure(&root, 2).unwrap();
    owner.enqueue(first).unwrap();
    let failure = response.blocking_recv().unwrap().err().unwrap();
    assert!(failure.was_unsent());
    assert!(failure.detail().contains("Could not launch contained Runner"));
    let state = owner.schedule.lock().unwrap();
    assert!(state.queue.is_empty());
    assert!(state.workers.is_empty());
    assert_eq!(state.startup_failures, 2);
}

#[test]
#[ignore = "Requires the normally installed Runner at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_unified_process_supports_both_domains_on_the_same_worker() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let verified = crate::desktop_terminal::installation::resolve(&root).unwrap();
    let process = crate::management_desktop::Process::unified(&verified, |_| {}).unwrap();
    let methods = process.connection.methods().unwrap();
    assert!(methods.iter().any(|method| method == "workload.scopes"));
    assert!(methods.iter().any(|method| method == "project.projects.list"));
    let connection = process.connection.clone();
    let observations = ["workload.scopes", "project.projects.list", "workload.scopes"].map(|method| {
        let response = connection.request(method.into(), json!({})).unwrap();
        assert_eq!(response["domain"], method.split('.').next().unwrap());
        assert_eq!(response["outcome"], "success");
        response["id"].clone()
    });
    assert_eq!(observations, [json!("1"), json!("2"), json!("3")]);
    process.stop().unwrap();
}
