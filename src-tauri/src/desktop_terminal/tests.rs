use super::*;
use std::{io::{BufRead, Write}, sync::mpsc, time::Duration};

#[cfg(windows)]
#[test]
fn control_backlog_returns_loss_for_both_snapshot_and_notification() {
    use super::{control::{events, Snapshot, Update}, stream::Stream};
    use serde_json::json;
    let stream = Stream::new("test".into());
    let (tx, rx) = std::sync::mpsc::channel();
    stream.subscribe(1, std::sync::Arc::new(move |_| tx.send(()).map_err(|_| "closed".into())),
        || Some(Snapshot::default()), false);
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    for notification in [true, false] {
        let mut lost = false;
        for _ in 0..=16 {
            let update = if notification {
                Update::Notification { notification: events::Notification {
                    topic: "work.operation.changed".into(), payload: json!({}) } }
            } else { Update::Snapshot { snapshot: Snapshot::default() } };
            if stream.control(update) { lost = true; break; }
        }
        assert!(lost);
    }
}

#[cfg(windows)]
#[path = "clipboard_acceptance.rs"] mod clipboard_acceptance;
#[cfg(windows)]
#[path = "image_acceptance.rs"] mod image_acceptance;
#[cfg(windows)]
#[path = "session_config_acceptance.rs"] mod session_config_acceptance;
#[cfg(windows)]
#[path = "work_acceptance.rs"] mod work_acceptance;
#[cfg(windows)]
#[path = "recovery_acceptance.rs"] mod recovery_acceptance;

#[test]
#[ignore = "Requires an explicitly configured installed Runner on a native host"]
fn installed_runner_interactive_probe() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").expect("installed workspace root");
    let mut harness = Harness::new();
    let (id, session) = harness.reserve().unwrap();
    let id = harness.sessions.start(id, session, OpenRequest {
        runner_location: Some(root), cols: 100, rows: 35,
        ..Default::default()
    }).unwrap();
    harness.pump_for(Duration::from_secs(12));
    let pty = harness.sessions.owned(&id, "main").unwrap();
    for command in ["/status", "/help", "/hub-unknown\n\u{c548}\u{b155} \u{1f30d}"] {
        pty.write(win32_text(command).as_bytes()).unwrap();
        harness.pump_for(Duration::from_secs(1));
        pty.write(b"\x1b[13;0;13;1;0;1_").unwrap();
        harness.pump_for(Duration::from_secs(3));
    }
    pty.resize(90, 30).unwrap();
    for keys in ["\x1b[27;0;27;1;0;1_", "\x1b[67;0;3;1;8;1_", "\x1b[40;0;0;1;0;1_", "\x1b[13;0;13;1;0;1_"] {
        if harness.exited.contains_key(&id) { break; }
        pty.write(keys.as_bytes()).unwrap();
        harness.pump_for(Duration::from_secs(2));
    }
    harness.pump_for(Duration::from_secs(10));
    println!("{}", String::from_utf8_lossy(&harness.output[&id]));
    let text = String::from_utf8_lossy(&harness.output[&id]);
    assert!(text.contains("/status") && text.contains("hub-unknown") && text.contains("\u{c548}\u{b155}") && text.contains("\u{1f30d}"));
    assert_eq!(harness.exited.get(&id), Some(&Some(0)), "Runner must exit normally");
}

fn win32_text(text: &str) -> String {
    text.encode_utf16().map(|unit| {
        if unit == 10 { "\x1b[13;0;13;1;16;1_".to_string() }
        else { format!("\x1b[0;0;{unit};1;0;1_") }
    }).collect()
}

#[test]
#[ignore = "Requires an explicitly configured installed Runner on Windows"]
fn installed_runners_independent_and_owned_shutdown() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let mut harness = Harness::new();
    let mut unrelated = Harness::new();
    let untouched = unrelated.open("wait"); unrelated.ready(&untouched);
    let first = harness.open_runner(&root);
    let second = harness.open_runner(&root);
    let first_pty = harness.sessions.owned(&first, "main").unwrap();
    let second_pty = harness.sessions.owned(&second, "main").unwrap();
    harness.pump_for(Duration::from_secs(12));
    assert!(!Arc::ptr_eq(&first_pty, &second_pty));
    let control_deadline = std::time::Instant::now() + Duration::from_secs(35);
    while std::time::Instant::now() < control_deadline &&
        [first_pty.control_snapshot().unwrap(), second_pty.control_snapshot().unwrap()].iter().any(|s| s.state == "connecting") {
        harness.pump_for(Duration::from_millis(100));
    }
    let connected = first_pty.control_snapshot().unwrap();
    assert_eq!(connected.state, "ready", "{:?}; {}", connected.detail,
        String::from_utf8_lossy(harness.output.get(&first).map(Vec::as_slice).unwrap_or_default()));
    assert_eq!(second_pty.control_snapshot().unwrap().state, "ready");
    assert!(connected.generated_images_supported, "Installed Runner must advertise Task 4504 after authentication");
    assert!(second_pty.control_snapshot().unwrap().generated_images_supported);
    #[cfg(windows)]
    {
        assert!(first_pty.images_list().unwrap().images.is_empty());
        assert!(second_pty.images_list().unwrap().images.is_empty());
        assert_eq!(first_pty.image_read(&"f".repeat(32)).err().unwrap().state, "unavailable");
    }
    assert!(first_pty.control_snapshot().unwrap().observation.is_some());
    first_pty.control_command("/status".into(), None, None).unwrap();
    harness.pump_for(Duration::from_secs(3));
    let first_control = first_pty.control_snapshot().unwrap();
    assert_eq!(first_control.results.last().unwrap().state, "accepted");
    assert!(connected.coverage.iter().any(|topic| topic == "runner.observation.changed"));
    assert!(harness.updates[&first].iter().any(|update| matches!(update,
        control::Update::Snapshot { snapshot } if snapshot.results.last().is_some_and(|r| r.state == "accepted"))));
    let serial = first_control.observation_serial;
    harness.pump_for(Duration::from_millis(1300));
    assert_eq!(first_pty.control_snapshot().unwrap().observation_serial, serial, "idle Runner must not observe again");
    assert!(second_pty.control_snapshot().unwrap().results.is_empty());
    first_pty.control_command("/model".into(), None, None).unwrap();
    harness.pump_for(Duration::from_secs(2));
    assert_eq!(first_pty.control_snapshot().unwrap().results.last().unwrap().state, "pending-interaction");
    first_pty.write(b"\x1b[27;0;27;1;0;1_").unwrap();
    harness.pump_for(Duration::from_secs(2));
    assert_eq!(first_pty.control_snapshot().unwrap().results.last().unwrap().state, "rejected");
    assert_eq!(first_pty.control_snapshot().unwrap().results.last().unwrap().owner_status.as_deref(), Some("CANCELLED"));
    first_pty.write((win32_text("/hub-first\n\u{c548}\u{b155} \u{1f30d}") + "\x1b[13;0;13;1;0;1_").as_bytes()).unwrap();
    second_pty.write((win32_text("/hub-second\n\u{4e16}\u{754c}") + "\x1b[13;0;13;1;0;1_").as_bytes()).unwrap();
    harness.pump_for(Duration::from_secs(4));
    let a = String::from_utf8_lossy(&harness.output[&first]);
    let b = String::from_utf8_lossy(&harness.output[&second]);
    assert!(a.contains("hub-first") && a.contains("\u{c548}\u{b155}") && a.contains("\u{1f30d}") && !a.contains("hub-second"));
    assert!(b.contains("hub-second") && !b.contains("hub-first"));
    for index in 0..8 {
        let selected = if index % 2 == 0 { &first_pty } else { &second_pty };
        selected.resize(90 + index, 30).unwrap();
    }
    first_pty.close().unwrap();
    harness.exited(&first);
    assert_eq!(first_pty.control_snapshot().unwrap().state, "disconnected");
    assert_eq!(second_pty.control_snapshot().unwrap().state, "ready");
    assert!(harness.sessions.owned(&first, "main").is_err());
    second_pty.write((win32_text("/status") + "\x1b[13;0;13;1;0;1_").as_bytes()).unwrap();
    harness.pump_for(Duration::from_secs(3));
    assert!(Arc::ptr_eq(&second_pty, &harness.sessions.owned(&second, "main").unwrap()));
    assert!(String::from_utf8_lossy(&harness.output[&second]).contains("/status"));
    harness.sessions.close_window("main");
    harness.exited(&second);
    assert!(harness.sessions.sessions.lock().unwrap().is_empty());
    let untouched_pty = unrelated.sessions.owned(&untouched, "main").unwrap();
    untouched_pty.resize(90, 30).unwrap();
    untouched_pty.close().unwrap(); unrelated.exited(&untouched);
    println!("Actual installed Runners: isolated Unicode/multiline I/O, stable sessions, individual termination, empty jobs on window shutdown; unrelated owned fixture survived.");
}

#[test]
#[ignore = "Child fixture, launched only by the PTY tests"]
fn child_fixture() {
    let mode = std::env::var("DESKTOP_PTY_TEST_CHILD").expect("owned child marker");
    println!("ready: \u{c548}\u{b155} \u{1f30d}");
    std::io::stdout().flush().unwrap();
    if mode == "echo" {
        let mut line = String::new();
        std::io::stdin().lock().read_line(&mut line).unwrap();
        print!("received:{line}");
        std::io::stdout().flush().unwrap();
    } else {
        loop {
            if mode == "output" { print!("\x1b[32moutput\x1b[0m"); std::io::stdout().flush().unwrap(); }
            else { thread::park(); }
        }
    }
}

#[test]
fn confirmed_close_reconciles_late_failed_exit_without_losing_output() {
    for retry_after_finish in [false, true] {
        let h = Harness::new();
        let (id, s) = h.reserve().unwrap();
        let next = || h.events.recv_timeout(Duration::from_secs(5)).unwrap();
        s.stream.append(b"first".to_vec(), None);
        assert!(matches!(next(), PtyEvent::Output { sequence: 1, .. }));
        if !retry_after_finish { s.confirmed(true); }
        s.stream.append(b"last".to_vec(), None);
        s.stream.finish(PtyEvent::Exit { id, code: Some(1), settled: false, error: Some("read".into()),
            termination_error: Some("earlier failure".into()), control: None });
        if retry_after_finish { s.confirmed(true); }
        assert!(matches!(next(), PtyEvent::Draining { .. }));
        s.acknowledge(1, 1).unwrap();
        assert!(matches!(next(), PtyEvent::Output { sequence: 2, .. }));
        s.acknowledge(1, 2).unwrap();
        assert!(matches!(next(), PtyEvent::Exit { settled: true, termination_error: None,
            error: Some(error), .. } if error == "read"));
    }
}

#[test]
fn settlement_does_not_overtake_outstanding_output() {
    let h = Harness::new();
    let (id, s) = h.reserve().unwrap();
    let next = || h.events.recv_timeout(Duration::from_secs(5)).unwrap();
    s.stream.append(b"first".to_vec(), None);
    assert!(matches!(next(), PtyEvent::Output { sequence: 1, .. }));
    s.stream.append(b"last".to_vec(), None);
    s.stream.finish(PtyEvent::Exit { id, code: Some(0), settled: true, error: None,
        termination_error: None, control: None });
    assert!(matches!(next(), PtyEvent::Draining { .. }));
    s.acknowledge(1, 1).unwrap();
    assert!(matches!(next(), PtyEvent::Output { sequence: 2, .. }));
    s.acknowledge(1, 2).unwrap();
    assert!(matches!(next(), PtyEvent::Exit { settled: true, .. }));
}

#[test]
fn attachment_replay_owns_the_cursor_and_geometry_until_exit() {
    let h = Harness::new();
    let (id, s) = h.reserve().unwrap();
    h.sessions.retire(Some(1));
    s.stream.resize(80, 24);
    s.stream.append(b"one".to_vec(), Some(PtyProvenance { stream_id: "s".into(), workspace: "w".into() }));
    s.stream.resize(90, 30);
    s.stream.append(b"two".to_vec(), None);
    let inventory = h.sessions.discover("main").unwrap();
    assert_eq!(inventory["sessions"][0]["high"], 2);
    assert_eq!(h.sessions.activity()[0]["activity"], "unknown");
    h.sessions.subscribe("main", 2, &id, h.sink.clone()).unwrap();
    h.sessions.retire(Some(1));
    assert!(h.sessions.attached("main", 1, &id).is_err());
    s.stream.resize(100, 35);
    s.stream.append(b"three".to_vec(), None);
    s.stream.finish(PtyEvent::Exit { id, code: Some(0), settled: true, error: None,
        termination_error: None, control: None });
    let next = || h.events.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(matches!(next(), PtyEvent::Output { sequence: 1, cols: 80, provenance: Some(_), .. }));
    assert!(s.acknowledge(1, 1).is_err());
    assert!(s.acknowledge(2, 2).is_err());
    s.acknowledge(2, 1).unwrap();
    assert!(matches!(next(), PtyEvent::Output { sequence: 2, rows: 30, .. }));
    s.acknowledge(2, 2).unwrap();
    assert!(matches!(next(), PtyEvent::CaughtUp { cols: 90, rows: 30, .. }));
    assert!(matches!(next(), PtyEvent::Draining { .. }));
    assert!(matches!(next(), PtyEvent::Output { sequence: 3, cols: 100, .. }));
    s.acknowledge(2, 3).unwrap();
    assert!(matches!(next(), PtyEvent::Exit { settled: true, .. }));
}

#[test]
fn late_admission_reaches_only_the_replacement_attachment() {
    let h = Harness::new();
    let (id, s) = h.reserve().unwrap();
    h.sessions.discover("main").unwrap();
    h.sessions.subscribe("main", 2, &id, h.sink.clone()).unwrap();
    assert!(matches!(h.events.recv_timeout(Duration::from_secs(5)).unwrap(), PtyEvent::CaughtUp { .. }));
    let admission = control::features::Admission::Submitted { id: 9, generation: 4 };
    let mut snapshot = control::Snapshot { presentation_generation: 3, ..Default::default() };
    snapshot.features.generation = 4;
    snapshot.results.push(control::CommandResult {
        execution_outcome: None, accepted_work_group_ids: None, group_results: None,
        issue_run_id: None, report_id: None,
        ticket: None, user_pause_status: None, execution_completed: None,
        diagnostics: Vec::new(),
        task_operation: None,
        stage: None, availability: None, art: None,
        domains: None, concepts: None, subjects: None, publication_revision: None, outcome: None, user_input_required: None,
        id: 9, command: "/help".into(), state: "accepted".into(), phase: Some("completed".into()),
        presentation_disposition: None, code: None, owner_status: None, changed: None, settings_change_count: None,
    });
    s.stream.admitted(1, "pending".into(), "command", &admission, || Some(snapshot));
    let PtyEvent::Control { admissions: Some(items), .. } = h.events.recv_timeout(Duration::from_secs(5)).unwrap()
        else { panic!("expected a correlated control receipt"); };
    assert_eq!(items[0]["ticket"], "pending");
    assert_eq!(items[0]["outcome"], "accepted");
    assert_eq!(items[0]["connection"], 3);
    assert!(s.acknowledge(1, 0).is_err());
    s.acknowledge(2, 0).unwrap();
}

#[test]
fn lost_sink_never_stops_retention_and_eviction_exposes_gap() {
    let h = Harness::new();
    let (id, s) = h.reserve().unwrap();
    let (tx, rx) = mpsc::channel();
    s.stream.subscribe(1, Arc::new(move |_| { tx.send(()).unwrap(); Err("lost".into()) }), || None, false);
    s.stream.append(vec![1], None);
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    for _ in 0..520 { s.stream.append(vec![0; 8192], None); }
    assert!(!s.closing.load(Ordering::Acquire));
    h.sessions.discover("main").unwrap();
    h.sessions.subscribe("main", 2, &id, h.sink.clone()).unwrap();
    assert_eq!(s.stream.high(), 521);
    assert!(matches!(h.events.recv_timeout(Duration::from_secs(5)).unwrap(),
        PtyEvent::Output { sequence, .. } if sequence > 1 && sequence <= 521));
}

#[test]
fn promotion_and_edits_follow_instance_membership() {
    let h = Harness::new();
    let binding = attachment::Binding { standby: Some("pool".into()), ..Default::default() };
    let (id, _) = h.sessions.reserve("main", 1, binding, &OpenRequest::default(), h.sink.clone()).unwrap();
    h.sessions.promote("main", 1, &id, "pool".into(), "tab".into()).unwrap();
    h.sessions.checkpoint("main", 1, "draft".into(), 2, "new".into()).unwrap();
    h.sessions.checkpoint("main", 1, "draft".into(), 1, "old".into()).unwrap();
    h.sessions.close_window("auxiliary");
    let snapshot = h.sessions.discover("main").unwrap();
    assert_eq!(snapshot["sessions"][0]["binding"]["tab"], "tab");
    assert_eq!(snapshot["sessions"][0]["binding"]["standby"], "pool");
    assert_eq!(snapshot["edits"]["draft"][1], "new");
    assert!(h.sessions.checkpoint("main", 1, "draft".into(), 3, String::new()).is_err());
    assert!(h.sessions.promote("main", 1, &id, "pool".into(), "other".into()).is_err());
    assert!(Harness::new().sessions.discover("main").unwrap()["edits"].get("draft").is_none());
}

struct Harness {
    sessions: Arc<Sessions>,
    events: mpsc::Receiver<PtyEvent>,
    sink: Sink,
    output: HashMap<String, Vec<u8>>,
    updates: HashMap<String, Vec<control::Update>>,
    exited: HashMap<String, Option<u32>>,
}

impl Harness {
    fn new() -> Self {
        let (sender, events) = mpsc::channel();
        let sessions = Arc::new(Sessions::default());
        sessions.discover("main").unwrap();
        Self { sessions, events,
            sink: Arc::new(move |event| sender.send(event).map_err(|e| e.to_string())),
            output: HashMap::new(), updates: HashMap::new(), exited: HashMap::new() }
    }
    fn reserve(&self) -> Result<(String, Arc<Session>), String> {
        self.sessions.reserve("main", 1, Default::default(), &OpenRequest::default(), self.sink.clone())
    }

    fn open(&self, mode: &str) -> String {
        let (id, session) = self.reserve().unwrap();
        self.sessions.start(id, session, OpenRequest {
            program: Some(std::env::current_exe().unwrap().to_string_lossy().into_owned()),
            args: vec!["--ignored".into(), "--exact".into(), "desktop_terminal::pty::tests::child_fixture".into(), "--nocapture".into()],
            env: [("DESKTOP_PTY_TEST_CHILD".into(), mode.into())].into(),
            cols: 80, rows: 24, ..Default::default()
        }).unwrap()
    }
    fn open_runner(&self, location: &str) -> String {
        let (id, session) = self.reserve().unwrap();
        self.sessions.start(id, session, OpenRequest {
            runner_location: Some(location.into()), cols: 100, rows: 35, ..Default::default()
        }).unwrap()
    }
    fn event(&mut self) {
        let event = self.events.recv_timeout(Duration::from_secs(30)).unwrap_or_else(|error| {
            let output: HashMap<_, _> = self.output.iter().map(|(id, bytes)| (id, String::from_utf8_lossy(bytes))).collect();
            panic!("owned PTY must settle: {error}; output={output:?}; exits={:?}", self.exited);
        });
        self.accept(event);
    }
    fn pump_for(&mut self, duration: Duration) {
        let until = std::time::Instant::now() + duration;
        while let Some(remaining) = until.checked_duration_since(std::time::Instant::now()) {
            match self.events.recv_timeout(remaining) {
                Ok(event) => self.accept(event),
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(error) => panic!("PTY event channel: {error}"),
            }
        }
    }
    fn accept(&mut self, event: PtyEvent) {
        match event {
            PtyEvent::CaughtUp { .. } | PtyEvent::Draining { .. } => {}
            PtyEvent::Control { id, update, .. } => {
                self.sessions.owned(&id, "main").unwrap().acknowledge(1, 0).unwrap();
                self.updates.entry(id).or_default().push(update);
            }
            PtyEvent::Output { id, sequence, bytes, .. } => {
                self.output.entry(id.clone()).or_default().extend(bytes);
                self.sessions.owned(&id, "main").unwrap().acknowledge(1, sequence).unwrap();
            }
            PtyEvent::Exit { id, code, error, settled, termination_error, .. } => {
                assert!(error.is_none(), "PTY stream/wait failure: {error:?}");
                assert!(settled, "PTY process settlement failed: {termination_error:?}");
                self.sessions.release_settled(&id);
                self.exited.insert(id, code);
            }
        }
    }
    fn ready(&mut self, id: &str) {
        while !String::from_utf8_lossy(self.output.get(id).map(Vec::as_slice).unwrap_or_default()).contains("ready:") { self.event(); }
    }
    fn exited(&mut self, id: &str) {
        while !self.exited.contains_key(id) { self.event(); }
    }
}

impl Drop for Harness {
    fn drop(&mut self) { self.sessions.close_window("main"); }
}

#[test]
fn independent_unicode_input_resize_exit_and_termination() {
    let mut harness = Harness::new();
    let first = harness.open("echo");
    let second = harness.open("wait");
    assert_ne!(first, second);
    harness.ready(&first); harness.ready(&second);
    let session = harness.sessions.owned(&first, "main").unwrap();
    assert!(harness.sessions.owned(&first, "another-window").is_err());
    assert!(session.resize(0, 30).is_err());
    session.resize(100, 32).unwrap();
    session.write("input \u{4e16}\u{754c}\r\n".as_bytes()).unwrap();
    harness.exited(&first);
    let output = String::from_utf8(harness.output[&first].clone()).expect("complete UTF-8 stream");
    assert!(output.contains("\u{c548}\u{b155} \u{1f30d}"), "{output}");
    assert!(output.contains("received:input \u{4e16}\u{754c}"), "{output}");
    assert_eq!(harness.exited[&first], Some(0));
    let remaining = harness.sessions.owned(&second, "main").unwrap();
    remaining.resize(90, 28).unwrap();
    remaining.close().unwrap();
    remaining.close().unwrap();
    harness.exited(&second);
}

#[test]
fn native_shell_output() {
    let mut harness = Harness::new();
    let (program, args) = if cfg!(windows) { ("cmd.exe", vec!["/d", "/c", "echo ready: native"]) }
        else { ("/bin/sh", vec!["-c", "printf 'ready: native\\n'"]) };
    let (id, session) = harness.reserve().unwrap();
    let id = harness.sessions.start(id, session, OpenRequest {
        program: Some(program.into()), args: args.into_iter().map(String::from).collect(),
        cols: 80, rows: 24, ..Default::default()
    }).unwrap();
    harness.ready(&id);
    harness.exited(&id);
    assert_eq!(harness.exited[&id], Some(0));
}

#[test]
fn termination_unblocks_unacknowledged_output() {
    let mut harness = Harness::new();
    let id = harness.open("output");
    let event = harness.events.recv_timeout(Duration::from_secs(30)).unwrap();
    assert!(matches!(event, PtyEvent::Output { .. }));
    let session = harness.sessions.owned(&id, "main").unwrap();
    session.close().unwrap();
    harness.accept(event);
    harness.exited(&id);
}

#[test]
fn shutdown_cancels_pending_creation_and_rejects_late_requests() {
    let harness = Harness::new();
    let (id, session) = harness.reserve().unwrap();
    harness.sessions.close_window("main");
    assert!(harness.sessions.start(id.clone(), session, OpenRequest {
        cols: 80, rows: 24, ..Default::default()
    }).unwrap_err().detail.contains("cancelled"));
    assert!(harness.sessions.owned(&id, "main").is_err());
    assert!(harness.reserve().is_err());
}

#[test]
fn missing_runner_path_releases_reservation_without_an_exit_event() {
    let harness = Harness::new();
    let (id, session) = harness.reserve().unwrap();
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("absent-codex_workspace");
    let failure = harness.sessions.start(id.clone(), session, OpenRequest {
        runner_location: Some(path.to_string_lossy().into_owned()),
        cols: 80, rows: 24, ..Default::default()
    }).unwrap_err();
    assert_eq!(failure.code, "missing-installation");
    assert!(harness.sessions.owned(&id, "main").is_err());
    assert!(harness.events.try_recv().is_err());
}
