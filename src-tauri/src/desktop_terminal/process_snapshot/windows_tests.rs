use super::*;
use crate::desktop_terminal::{job::Job, pty::{attachment::Binding, OpenRequest}};
use std::sync::Arc;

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
