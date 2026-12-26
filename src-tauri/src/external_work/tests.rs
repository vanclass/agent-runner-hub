use super::*;
use serde_json::json;
use std::{collections::BTreeSet, sync::Barrier};
use tauri::{async_runtime::{channel, Receiver}, ipc::Channel};

pub(super) fn job(id: impl ToString, affinity: Option<WorkerId>) -> (Arc<Job>, Receiver<Result<Completion, Failure>>) {
    let (reply, result) = channel(1);
    let request = Request { method: "workload.scopes".into(), params: json!({}), affinity, include_methods: false };
    let key = JobKey { id: id.to_string(), owner: "test".into() };
    (Arc::new(Job::new(key, request, None, Channel::new(|_| Ok(())), reply)), result)
}

fn idle() -> Slot {
    Slot { phase: Phase::Idle, connection: None, containment: None, lost: false, leases: HashSet::new(), surplus: false,
        supports_update_watch: false }
}

pub(super) fn ready_schedule() -> Schedule {
    Schedule {
        desired: 2, sequence: 2,
        installation: Some(Arc::new(Installation { root: "test".into(), python: String::new(), interpreter: String::new() })),
        workers: BTreeMap::from([(1, idle()), (2, idle())]), ..Schedule::default()
    }
}

#[test]
fn observation_tracks_capacity_and_terminal_results_independently_of_presentation() {
    let mut state = ready_schedule();
    state.workers.get_mut(&2).unwrap().leases.insert("draft".into());
    assert_eq!(serde_json::to_value(state.observation(&[])).unwrap()["idleWithLeases"], 1);
    for id in ["query-a", "query-b", "action"] { state.queue.push_back(job(id, None).0); }
    let first = state.acquire(1).unwrap();
    let second = state.acquire(2).unwrap();
    state.desired = 1;
    state.retire_eligible();
    let busy = serde_json::to_value(state.observation(&[])).unwrap();
    assert_eq!(busy["assigned"], 2);
    assert_eq!(busy["capacity"], 1);
    assert_eq!(busy["waiting"], 1);
    assert_eq!(busy["jobs"][0]["key"]["id"], "action");
    assert_eq!(busy["jobs"][2]["workerId"], 2);
    state.release(1, false);
    state.workers.get_mut(&2).unwrap().lost = true;
    let failed = Err(unavailable(FailureKind::Transport, "Worker lost"));
    let snapshot = serde_json::to_value(state.observation(&[(first.as_ref(), &failed)])).unwrap();
    assert_eq!(snapshot["unavailable"], 1);
    assert_eq!(snapshot["retiring"], 1);
    assert_eq!(snapshot["terminal"][0]["state"], "failed");
    state.release(2, false);
    let cancelled = Err(unavailable(FailureKind::Cancelled, "Cancelled"));
    let snapshot = serde_json::to_value(state.observation(&[(second.as_ref(), &cancelled)])).unwrap();
    assert_eq!(snapshot["assigned"], 0);
    assert_eq!(snapshot["terminal"][0]["state"], "cancelled");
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
    state.retire_eligible();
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
fn surplus_leases_survive_unrelated_work_and_only_run_their_affine_head() {
    let mut state = ready_schedule();
    for worker in state.workers.values_mut() { worker.leases.insert("draft".into()); }
    state.queue.push_back(job("unrelated", None).0);
    assert!(state.acquire(2).is_some());
    state.release(2, true);
    state.desired = 1;
    state.retire_eligible();
    assert!(state.workers[&2].surplus);
    assert!(state.reserve_starts().is_empty());
    state.queue.push_back(job("first", None).0);
    state.queue.push_back(job("affine", Some(2)).0);
    assert!(state.acquire(2).is_none());
    assert_eq!(state.acquire(1).unwrap().key.id, "first");
    assert!(state.acquire(2).is_none());
    state.release(1, true);
    assert!(state.acquire(1).is_none());
    assert_eq!(state.acquire(2).unwrap().key.id, "affine");
    state.workers.get_mut(&2).unwrap().leases.clear();
    state.release(2, true);
    assert!(matches!(state.workers[&2].phase, Phase::Retiring));
    assert_eq!(state.live(), 1);
}

#[test]
fn losing_the_base_worker_promotes_the_surviving_affine_worker() {
    let mut state = ready_schedule();
    for slot in state.workers.values_mut() { slot.leases.insert("settings".into()); }
    state.desired = 1;
    state.retire_eligible();
    assert!(state.workers[&2].surplus);
    state.queue.push_back(job("lost", Some(1)).0);
    state.queue.push_back(job("unrelated", None).0);
    let owner = Arc::new(ExternalWorkManager { schedule: Mutex::new(state), ..ExternalWorkManager::default() });
    owner.finished(1, None, None);
    let mut state = owner.schedule.lock().unwrap();
    assert_eq!(state.acquire(2).unwrap().key.id, "unrelated");
    assert_eq!(state.workers[&2].leases.len(), 1);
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
    let owner = Arc::new(ExternalWorkManager { schedule: Mutex::new(state), ..ExternalWorkManager::default() });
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
fn installed_workers_acquire_workload_and_project_queries_from_one_fifo() {
    let verified = crate::desktop_terminal::installation::resolve(&std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap()).unwrap();
    let root = verified.root.clone();
    let owner = Arc::new(ExternalWorkManager::default());
    owner.remember_installation(verified);
    owner.configure(&root, 2).unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    loop {
        let state = owner.schedule.lock().unwrap();
        if state.workers.values().filter(|slot| matches!(slot.phase, Phase::Idle)).count() == 2 &&
            (state.update_watcher.is_some() || !state.workers.values().any(|slot| slot.supports_update_watch)) {
            break;
        }
        drop(state);
        if std::time::Instant::now() >= deadline {
            owner.settle();
            panic!("Two installed Runner management processes did not become ready");
        }
        thread::sleep(std::time::Duration::from_millis(20));
    }
    let watcher = owner.schedule.lock().unwrap().update_watcher;
    let assignments = Arc::new(Mutex::new(Vec::new()));
    let mut replies = Vec::new();
    let methods = ["workload.scopes", "workload.scopes", "workload.scopes", "project.projects.list",
        "project.operations.get", "workload.scopes"];
    for (i, method) in methods.into_iter().enumerate() {
        let (reply, receive) = channel(1);
        let log = assignments.clone();
        let updates = Channel::new(move |body: tauri::ipc::InvokeResponseBody| {
            let update: serde_json::Value = body.deserialize().unwrap();
            if update["kind"] == "assigned" { log.lock().unwrap().push((i, update["workerId"].as_u64().unwrap())); }
            Ok(())
        });
        let key = JobKey { id: i.to_string(), owner: "mixed".into() };
        let params = if method == "project.operations.get" { json!({"operation_id": "hub-fixture-unregistered-operation"}) }
            else { json!({}) };
        let request = Request { method: method.into(), params, affinity: None, include_methods: false };
        owner.enqueue(Arc::new(Job::new(key, request, None, updates, reply))).unwrap();
        replies.push(receive);
    }
    let results: Vec<_> = replies.into_iter().map(|mut reply| reply.blocking_recv().unwrap()).collect();
    let replacement = watcher.map(|id| {
        let mut state = owner.schedule.lock().unwrap();
        assert_eq!(state.update_watcher, Some(id));
        let (&survivor, slot) = state.workers.iter_mut().find(|(worker, _)| **worker != id).unwrap();
        // Keep the peer available through the same retention rule as a live Project draft.
        slot.leases.insert("fixture-retained-draft".into());
        survivor
    });
    if let Some(survivor) = replacement {
        owner.configure(&root, 1).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let state = owner.schedule.lock().unwrap();
            if state.update_watcher == Some(survivor) {
                assert_eq!(state.workers.len(), 1);
                assert!(matches!(state.workers[&survivor].phase, Phase::Idle));
                assert!(state.queue.is_empty());
                break;
            }
            if std::time::Instant::now() >= until {
                drop(state);
                owner.settle();
                panic!("The remaining Worker did not take over Project Update observation");
            }
            drop(state);
            thread::sleep(std::time::Duration::from_millis(20));
        }
    }
    assert_eq!(owner.settle(), Some(true));
    let assigned = assignments.lock().unwrap();
    assert_eq!(assigned.iter().map(|(i, _)| *i).collect::<Vec<_>>(), [0, 1, 2, 3, 4, 5]);
    assert_eq!(assigned.iter().map(|(_, worker)| *worker).collect::<BTreeSet<_>>().len(), 2);
    for (i, result) in results.into_iter().enumerate() {
        let response = result.unwrap().response;
        if i == 4 {
            assert_eq!(response["outcome"], "rejected");
            assert_eq!(response["diagnostic"]["failure_code"], "PROJECT_MANAGEMENT_OPERATION_UNKNOWN");
        } else {
            assert_eq!(response["outcome"], "success");
        }
    }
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

#[test]
fn process_inventory_lists_launched_workers_with_their_phase() {
    let mut state = ready_schedule();
    let job = Arc::new(crate::desktop_terminal::job::Job::new().unwrap());
    state.workers.get_mut(&1).unwrap().containment = Some((job.clone(), 41));
    state.workers.get_mut(&2).unwrap().containment = Some((job.clone(), 42));
    state.workers.get_mut(&2).unwrap().phase = Phase::Retiring;
    // A slot that has not launched its process has no ownership evidence yet.
    state.workers.insert(3, Slot { phase: Phase::Starting, ..idle() });
    let owner = ExternalWorkManager { schedule: Mutex::new(state), ..ExternalWorkManager::default() };
    let workers = owner.processes();
    let listed: Vec<_> = workers.iter().map(|worker| (worker.id, worker.state, worker.root)).collect();
    assert_eq!(listed, [(1, "idle", 41), (2, "retiring", 42)]);
    assert!(workers.iter().all(|worker| Arc::ptr_eq(&worker.job, &job)));
    owner.schedule.lock().unwrap().workers.remove(&2);
    assert_eq!(owner.processes().len(), 1);
}

// Active members of a job. Exited processes no longer count.
pub(super) fn active(job: &crate::desktop_terminal::job::Job) -> u32 {
    use windows_sys::Win32::System::JobObjects::*;
    let mut state: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
    assert_ne!(unsafe { QueryInformationJobObject(job.raw_handle(), JobObjectBasicAccountingInformation,
        (&raw mut state).cast(), std::mem::size_of_val(&state) as u32, std::ptr::null_mut()) }, 0);
    state.ActiveProcesses
}

pub(super) fn contains(job: &crate::desktop_terminal::job::Job, pid: u32) -> Option<bool> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::{JobObjects::IsProcessInJob, Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION}};
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() { return None; }
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut result = 0;
    (unsafe { IsProcessInJob(process.as_raw_handle(), job.raw_handle(), &mut result) } != 0).then_some(result != 0)
}

#[test]
#[ignore = "Requires the normally installed Runner at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_worker_inventory_follows_startup_reuse_and_retirement() {
    let verified = crate::desktop_terminal::installation::resolve(&std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap()).unwrap();
    let root = verified.root.clone();
    let owner = Arc::new(ExternalWorkManager::default());
    owner.remember_installation(verified);
    owner.configure(&root, 2).unwrap();
    let wait = |label: &str, ready: &dyn Fn(&[WorkerProcesses]) -> bool| {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(45);
        loop {
            let workers = owner.processes();
            if ready(&workers) { return workers; }
            if std::time::Instant::now() >= deadline {
                owner.settle();
                panic!("{label}: {:?}", workers.iter().map(|w| (w.id, w.state, w.root)).collect::<Vec<_>>());
            }
            thread::sleep(std::time::Duration::from_millis(20));
        }
    };
    let started = wait("startup", &|workers| workers.len() == 2 && workers.iter().all(|w| w.state == "idle"));
    for worker in &started {
        // The launch handle's job contains the root before any Runner code runs.
        assert_eq!(contains(&worker.job, worker.root), Some(true), "worker {} root", worker.id);
        assert_eq!(contains(&worker.job, std::process::id()), Some(false));
    }
    let identity: Vec<_> = started.iter().map(|w| (w.id, w.root)).collect();
    println!("Started workers (id, root): {identity:?}");
    for round in 0..3 {
        let (first, mut reply) = job(format!("reuse-{round}"), None);
        owner.enqueue(first).unwrap();
        assert_eq!(reply.blocking_recv().unwrap().unwrap().response["outcome"], "success");
    }
    let reused = wait("reuse", &|workers| workers.len() == 2 && workers.iter().all(|w| w.state == "idle"));
    assert_eq!(reused.iter().map(|w| (w.id, w.root)).collect::<Vec<_>>(), identity);
    owner.configure(&root, 1).unwrap();
    let remaining = wait("retirement", &|workers| workers.len() == 1);
    let retired = started.iter().find(|w| w.id != remaining[0].id).unwrap();
    assert_eq!((remaining[0].id, remaining[0].root), identity.iter().copied().find(|(id, _)| *id == remaining[0].id).unwrap());
    // The retired slot leaves only after its contained job has settled.
    assert_eq!(active(&retired.job), 0);
    assert!(active(&remaining[0].job) > 0);
    println!("Retired worker {} root {}; remaining {:?}", retired.id, retired.root, (remaining[0].id, remaining[0].root));
    owner.settle();
    assert!(owner.processes().is_empty());
}
