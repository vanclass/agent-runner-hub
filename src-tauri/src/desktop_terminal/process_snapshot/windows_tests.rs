use super::*;
use crate::desktop_terminal::{job::Job, pty::{attachment::Binding, OpenRequest}};
use std::sync::Arc;
use super::super::{Baseline, Monitor};

#[test]
fn private_coverage_requires_supported_result() {
    let mut counters: PROCESS_MEMORY_COUNTERS_EX2 = unsafe { zeroed() };
    counters.WorkingSetSize = 4096;
    counters.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    assert_eq!(private_bytes(true, &counters), None);
    counters.cb = size_of_val(&counters) as u32;
    assert_eq!(private_bytes(false, &counters), None);
    assert_eq!(private_bytes(true, &counters), Some(0));
    counters.PrivateWorkingSetSize = usize::MAX;
    assert_eq!(private_bytes(true, &counters), None);
}

#[test]
fn held_webview_outlives_timeout_and_monitor() {
    let monitor = Arc::new(Monitor::default());
    monitor.start("first".into());
    let flight = monitor.sampling.clone().try_lock_owned().unwrap();
    let before = monitor.begin("first").unwrap();
    let (queue, ui) = mpsc::channel();
    let worker = monitor.clone();
    let sampling = std::thread::spawn(move || {
        let _flight = flight;
        let start = Instant::now();
        assert!(webview(&worker, |request| queue.send(request).unwrap()).is_none());
        assert!(start.elapsed() >= Duration::from_secs(1));
        assert!(worker.replace("first", before).is_err());
    });
    let late = ui.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(monitor.sampling.try_lock().is_err());
    monitor.retire();
    monitor.start("next".into());
    assert!(monitor.sampling.try_lock().is_err());
    sampling.join().unwrap();
    let _next = monitor.sampling.try_lock().unwrap();
    monitor.begin("next").unwrap();
    for _ in 0..100 {
        assert!(webview(&monitor, |_| panic!("duplicate dispatch")).is_none());
    }
    assert!(late.tx.send(Group::default()).is_err());
    assert!(webview(&monitor, |_| panic!("callback still running")).is_none());
    drop(late);
    let fresh = webview(&monitor, |request| request.tx.send(Group::default()).unwrap());
    assert!(fresh.is_some());
}

#[test]
fn shared_process_counted_once() {
    let group = |pids: &[u32]| Group {
        processes: pids.iter().copied().map(Process::new).collect(),
        complete: true,
        ..Group::default()
    };
    let mut inventory = Inventory {
        webview: group(&[3, 3, std::process::id()]),
        runners: Some(vec![group(&[1, 2]), group(&[2, 5])]),
    };
    inventory.deduplicate();
    let ids: Vec<_> = inventory.groups()
        .flat_map(|g| g.processes.iter().map(|p| p.pid)).collect();
    assert_eq!(ids, [1, 2, 5, 3]);
}

#[test]
fn missing_counter_and_reopen_break_continuity() {
    let monitor = Monitor::default();
    let mut p = Process::new(17);
    let start = Instant::now();
    let mut observe = |id: &str, time, available: bool| {
        let previous = monitor.begin(id).unwrap();
        let mut next = Baseline::new(2);
        let at = start + Duration::from_secs(time);
        let sample = available.then_some(Counter { identity: 123, at, seconds: time as f64 });
        next.observe(&previous, &mut p, sample);
        monitor.replace(id, next).unwrap();
        p.cpu
    };
    monitor.start("old".into());
    assert_eq!(observe("old", 1, true), None);
    assert_eq!(observe("old", 2, true), Some(50.));
    assert_eq!(observe("old", 3, false), None);
    assert_eq!(observe("old", 4, true), None);
    monitor.retire();
    monitor.start("new".into());
    assert_eq!(observe("new", 5, true), None);
    assert!(monitor.begin("old").is_err());
    assert_eq!(observe("new", 6, true), Some(50.));
}

#[test]
fn retained_rates_replace_history() {
    let start = Instant::now();
    let mut history = Baseline::default();
    let mut step = |pid, id, ms, seconds, count| {
        let mut next = Baseline::new(count);
        let mut p = Process::new(pid);
        p.memory = Some(0);
        let at = start + Duration::from_millis(ms);
        next.observe(&history, &mut p, Some(Counter { identity: id, seconds, at }));
        history = next;
        assert_eq!(p.memory, Some(0));
        p.cpu
    };
    assert_eq!(step(1, 1, 0, 1., 2), None);
    assert_eq!(step(1, 1, 500, 1.5, 2), Some(50.));
    assert_eq!(step(1, 1, 500, 2., 2), None);
    assert_eq!(step(1, 1, 400, 3., 2), None);
    assert_eq!(step(1, 1, 600, 1., 2), None);
    assert_eq!(step(1, 1, 700, 1., 2), Some(0.));
    assert_eq!(step(1, 2, 800, 2., 2), None);
    assert_eq!(step(1, 2, 900, 3., 4), None);
    assert_eq!(step(2, 2, 1000, 4., 4), None);
    assert_eq!(step(1, 2, 1100, 5., 4), None);
}

#[test]
fn sample_identity_and_coverage() {
    let start = Counter { identity: 5, seconds: 1.0, at: Instant::now() };
    let mut end = Counter { identity: 5, seconds: 1.5, at: start.at + Duration::from_secs(1) };
    assert_eq!(end.usage(&start, 2), Some(25.0));
    assert_eq!(end.usage(&start, 0), None);
    end.identity = 6;
    assert_eq!(end.usage(&start, 2), None);
    let job = Job::new().unwrap();
    assert_eq!(members(job.raw_handle()), Some(vec![]));
}

#[test]
#[ignore = "Requires an installed Windows Runner"]
fn installed_process_snapshot() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let sessions = Sessions::default();
    sessions.discover("main").unwrap();
    let launch = |tab: Option<&str>| {
        let request = OpenRequest {
            runner_location: Some(root.clone()), cols: 100, rows: 35, ..Default::default()
        };
        let binding = Binding {
            tab: tab.map(String::from),
            standby: tab.is_none().then(|| "spare".to_string()),
            ..Default::default()
        };
        let (id, session) = sessions.reserve("main", 1, binding, &request, Arc::new(|_| Ok(()))).unwrap();
        sessions.start(id, session, request).unwrap()
    };
    let first = launch(Some("one"));
    let second = launch(Some("two"));
    let spare = launch(None);
    let deadline = Instant::now() + Duration::from_secs(45);
    for id in [&first, &second, &spare] {
        let session = sessions.owned(id, "main").unwrap();
        while session.control_snapshot().unwrap().state == "connecting" && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(session.control_snapshot().unwrap().state, "ready");
    }
    let initial = runners(&sessions, "main").unwrap();
    assert_eq!(initial.len(), 3);
    let mut seen = std::collections::HashSet::new();
    let mut samples = Vec::new();
    for group in initial {
        assert!(group.complete);
        let id = group.session.unwrap();
        let session = sessions.owned(&id, "main").unwrap();
        assert_eq!(group.processes[0].pid as u64, session.pid.load(Ordering::Acquire));
        assert_eq!(group.tab.is_none(), id == spare);
        for process in group.processes {
            assert!(seen.insert(process.pid));
            samples.push((read(process.pid, None).unwrap(), process));
        }
    }
    println!("Sampling owned PIDs: {:?}", seen);
    let first_session = sessions.owned(&first, "main").unwrap();
    first_session.control_command("/help".into()).unwrap();
    sessions.promote("main", 1, &spare, "spare".into(), "three".into()).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    for (before, mut process) in samples {
        let end = read(process.pid, Some(&mut process)).unwrap();
        let cpu = end.usage(&before, processors()).unwrap();
        assert!(process.memory.unwrap() > 0);
        println!("{} {} {:.3}% {} B", process.pid, process.name.unwrap(), cpu, process.memory.unwrap());
    }
    let promoted = runners(&sessions, "main").unwrap();
    assert_eq!(promoted.len(), 3);
    assert!(promoted.iter().any(|g| g.session.as_ref() == Some(&spare) && g.tab.as_deref() == Some("three")));
    let second_session = sessions.owned(&second, "main").unwrap();
    sessions.close(&second, &second_session).unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        let remaining = runners(&sessions, "main").unwrap();
        let snapshot = first_session.control_snapshot().unwrap();
        if remaining.len() == 2 && remaining.iter().all(|g| g.session.as_ref() != Some(&second))
            && snapshot.results.iter().any(|r| r.command == "/help" && r.phase.as_deref() == Some("completed"))
        {
            sessions.close_window("main");
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("Runner exit or command did not settle");
}
