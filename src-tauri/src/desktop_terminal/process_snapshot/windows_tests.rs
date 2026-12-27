use super::*;
use crate::desktop_terminal::{job::Job, pty::{attachment::Binding, OpenRequest}};
use std::sync::Arc;
use super::super::{Baseline, Monitor, Processors};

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
fn physical_memory_requires_valid_capacity() {
    let mut status: MEMORYSTATUSEX = unsafe { zeroed() };
    assert_eq!(physical(true, &status), None);
    status.ullTotalPhys = 16 << 30;
    status.ullAvailPhys = 12 << 30;
    assert_eq!(physical(false, &status), None);
    assert_eq!(physical(true, &status), Some((16 << 30, 4 << 30)));
    status.ullAvailPhys = 16 << 30;
    assert_eq!(physical(true, &status), Some((16 << 30, 0)));
    status.ullAvailPhys = (16 << 30) + 1;
    assert_eq!(physical(true, &status), None);
}

#[test]
fn system_cpu_follows_process_continuity() {
    let times = |idle, total| Some(Processors { idle, total });
    let mut history = Baseline::default();
    let mut step = |count, sample| {
        let mut next = Baseline::new(count);
        let cpu = next.observe_system(&history, sample);
        history = next;
        cpu
    };
    assert_eq!(step(4, times(100, 400)), None);
    assert_eq!(step(4, times(400, 800)), Some(25.));
    assert_eq!(step(4, times(400, 800)), None);
    assert_eq!(step(4, times(1_000_399, 1_000_800)), Some(1e-4));
    assert_eq!(step(4, times(1_000_399, 1_000_700)), None);
    assert_eq!(step(4, times(1_000_500, 1_000_800)), None);
    assert_eq!(step(4, None), None);
    assert_eq!(step(4, times(1_000_600, 1_000_900)), None);
    assert_eq!(step(4, times(1_000_600, 1_001_000)), Some(100.));
    assert_eq!(step(8, times(1_000_700, 1_001_100)), None);
    assert_eq!(step(0, times(1_000_800, 1_001_200)), None);
    assert_eq!(step(0, times(1_000_900, 1_001_300)), None);
    let start = Processors { idle: 10, total: 20 };
    assert_eq!(Processors { idle: 9, total: 30 }.usage(&start), None);
    assert_eq!(Processors { idle: 30, total: 25 }.usage(&start), None);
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
    let worker = |pids: &[u32]| Worker {
        id: 1, state: "idle", complete: true, root: pids.first().copied(),
        processes: pids.iter().copied().map(Process::new).collect(),
    };
    let mut inventory = Inventory {
        webview: group(&[3, 3, 6, std::process::id()]),
        runners: Some(vec![group(&[1, 2]), group(&[2, 5])]),
        workers: Some(vec![worker(&[5, 6, 7])]),
    };
    inventory.deduplicate();
    let ids: Vec<_> = inventory.memberships().map(|processes| processes.iter().map(|p| p.pid).collect::<Vec<_>>()).collect();
    assert_eq!(ids, [vec![1, 2], vec![5], vec![6, 7], vec![3]]);
}

#[test]
fn webview_roles_and_view_associations() {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND_BROWSER), "browser");
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND_RENDERER), "renderer");
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND_GPU), "gpu");
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND_UTILITY), "utility");
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND_SANDBOX_HELPER), "sandboxHelper");
    assert_eq!(webview::role(COREWEBVIEW2_PROCESS_KIND(99)), "unknown");
    let views = [(7, "Hub".to_string()), (9, "Process Management".to_string()), (11, "Hub".to_string())];
    let associate = |role, frames: Option<&[Option<u32>]>| webview::associate(role, frames, &views);
    let kind = |role, frames: Option<&[Option<u32>]>| associate(role, frames).kind;
    assert_eq!(associate("renderer", Some(&[Some(7), Some(7)])),
        super::super::Views { kind: "window", windows: vec!["Hub".into()] });
    assert_eq!(associate("renderer", Some(&[Some(7), Some(9)])).windows, ["Hub", "Process Management"]);
    assert_eq!(kind("renderer", Some(&[Some(7), Some(9)])), "shared");
    assert_eq!(associate("renderer", Some(&[Some(7), Some(11), Some(7)])),
        super::super::Views { kind: "shared", windows: vec!["Hub".into(), "Hub".into()] });
    // A frame outside every Hub view keeps the renderer from being attributed to one window.
    assert_eq!(kind("renderer", Some(&[Some(7), Some(3)])), "shared");
    assert_eq!(kind("renderer", Some(&[Some(7), None])), "shared");
    assert_eq!(kind("renderer", Some(&[Some(3)])), "unidentified");
    assert_eq!(kind("renderer", Some(&[])), "unidentified");
    assert_eq!(kind("renderer", None), "unavailable");
    for role in ["browser", "gpu", "utility", "sandboxHelper"] {
        assert_eq!(associate(role, None), super::super::Views { kind: "shared", windows: vec![] });
    }
    assert_eq!(kind("unknown", Some(&[Some(7)])), "unidentified");
}

#[test]
fn purpose_exposes_only_known_argument_forms() {
    let args = |line: &str| line.split(' ').map(String::from).collect::<Vec<_>>();
    let purpose = |name, line| purpose(name, &args(line));
    assert_eq!(purpose("python.exe", "python.exe -Xagent_runner_hub=Runner -I -m runner run --repo-root D:\\private"),
        Some("python -m runner run".into()));
    assert_eq!(purpose("python.exe", "python.exe -B -m runner.agents.codex.computer_use.mcp"),
        Some("python -m runner.agents.codex.computer_use.mcp".into()));
    for line in [
        "python.exe -m module positionalCredential",
        "python.exe -m privateToken",
        "python.exe -m private.payload run",
        "python.exe -- -m runner run",
        "python.exe -c",
    ] {
        assert_eq!(purpose("python.exe", line), None);
    }
    assert_eq!(purpose("python.exe", "python.exe -m runner privateToken"),
        Some("python -m runner".into()));
    assert_eq!(purpose("python.exe", "python.exe -m runner.agents.codex.computer_use.mcp positionalCredential"),
        Some("python -m runner.agents.codex.computer_use.mcp".into()));
    assert_eq!(purpose("python.exe", "python.exe -I -B -c import(secret)"), Some("python -c".into()));
    assert_eq!(purpose("python.exe", "python.exe -X utf8 -B -"), Some("python -".into()));
    assert_eq!(purpose("pythonw.exe", "pythonw.exe C:\\work\\privateToken.py --key=value"), None);
    assert_eq!(purpose("python.exe", "python.exe C:\\work\\odd$name.py"), None);
    assert_eq!(purpose("python.exe", "python.exe -m"), None);
    assert_eq!(purpose("msedgewebview2.exe", "msedgewebview2.exe --embedded-browser-webview=1"), Some("browser".into()));
    assert_eq!(purpose("msedgewebview2.exe",
        "msedgewebview2.exe --type=utility --utility-sub-type=network.mojom.NetworkService --lang=ko"),
        Some("utility: network.mojom.NetworkService".into()));
    assert_eq!(purpose("msedgewebview2.exe", "msedgewebview2.exe --type=renderer"), Some("renderer".into()));
    assert_eq!(purpose("msedgewebview2.exe", "msedgewebview2.exe --type=privateToken"), None);
    assert_eq!(purpose("msedgewebview2.exe", "msedgewebview2.exe --type=utility --utility-sub-type=private.payload"),
        Some("utility".into()));
    assert_eq!(purpose("msedgewebview2.exe", "msedgewebview2.exe --type=gpu-process"), Some("gpu-process".into()));
    assert_eq!(purpose("conhost.exe", "conhost.exe 0x4"), Some("console host".into()));
    assert_eq!(purpose("OpenConsole.exe", "OpenConsole.exe privateToken"), Some("console host".into()));
    assert_eq!(purpose("codex.exe", "codex.exe app-server --stdio"), None);
}

#[test]
fn creation_identity_and_details_follow_the_live_process() {
    assert_eq!(unix_ms(116_444_736_000_000_000), Some(0));
    assert_eq!(unix_ms(116_444_736_000_000_000 + 12_345_678), Some(1234));
    assert_eq!(unix_ms(1), None);
    let pid = std::process::id();
    let mut own = Process::new(pid);
    let counter = read(pid, Some(&mut own)).unwrap();
    assert_eq!(own.created, unix_ms(counter.identity));
    assert!(own.path.as_deref().is_some_and(|path| path.ends_with(own.name.as_deref().unwrap())));
    let details = details(pid, counter.identity).unwrap();
    assert_eq!(details.path, own.path);
    assert!(details.parent.is_some_and(|parent| parent != pid));
    assert_ne!(details.parent_running, Some(false));
    // A different creation time no longer identifies this process.
    assert!(super::details(pid, counter.identity + 1).is_none());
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
    first_session.control_command("/help".into(), None, None).unwrap();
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
    sessions.close(&second, &second_session, false).unwrap();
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

#[test]
#[ignore = "Prints actual host readings and overhead for manual comparison"]
fn host_system_readings() {
    let processors = processors();
    let pid = std::process::id();
    let mut history = Baseline::new(processors);
    let mut native = Process::new(pid);
    history.observe_system(&Baseline::default(), processor_times());
    let sample = read(pid, Some(&mut native));
    history.observe(&Baseline::default(), &mut native, sample);
    let start = Instant::now();
    let rounds = 1000;
    for _ in 0..rounds {
        std::hint::black_box((processor_times(), physical_memory()));
    }
    let system = start.elapsed() / rounds;
    let start = Instant::now();
    for _ in 0..rounds {
        std::hint::black_box(read(pid, Some(&mut Process::new(pid))));
    }
    let process = start.elapsed() / rounds;
    println!("overhead system={system:?} process={process:?} per sample");
    for _ in 0..5 {
        std::thread::sleep(Duration::from_secs(1));
        let mut next = Baseline::new(processors);
        let cpu = next.observe_system(&history, processor_times()).unwrap();
        let sample = read(pid, Some(&mut native));
        next.observe(&history, &mut native, sample);
        history = next;
        let (capacity, used) = physical_memory().unwrap();
        let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap();
        println!("{:.3} cpu={cpu:.2}% capacity={capacity} used={used} ({:.2}%) self_cpu={:.3}% self_private={}",
            unix.as_secs_f64(), 100.0 * used as f64 / capacity as f64, native.cpu.unwrap(), native.memory.unwrap());
    }
}
