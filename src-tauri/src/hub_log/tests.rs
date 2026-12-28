use super::*;
use std::path::PathBuf;
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("hub-log-{}-{}", std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        Self(root)
    }
    fn call(&self, days: u32, event: Option<Event>, now: u64) -> Result<History, String> {
        Storage::Persistent(self.0.clone()).transact(Request { retention_days: days, event }, now)
    }
}
impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
fn event(code: &str) -> Event {
    Event { component: "configuration".into(), operation: "apply".into(), runner: "owned-runner".into(),
        target: "Project/Example".into(), expected: "completed-receipt".into(), actual: "rejected".into(),
        code: code.into(), next_action: "inspect-configuration-receipt".into() }
}
#[test]
fn activation_failure_preserves_foreground_evidence() {
    let entry = Event { component: "system".into(), operation: "desktop-work-popup/activate-hub".into(),
        actual: "SetForegroundWindow returned 0 (a different window still foreground)".into(),
        ..event("WORK_POPUP_ACTIVATE_FAILED") };
    let fixture = Fixture::new();
    fixture.call(1, Some(entry.clone()), 1).unwrap();
    assert_eq!(fixture.call(1, None, 2).unwrap().records[0].event, entry);
}
#[test]
fn projected_fields_round_trip_without_truncation() {
    let fixture = Fixture::new();
    let entries = [
        Event { runner: "러너".into(), ..event("STARTED") },
        Event { target: format!("Project/{}", "한".repeat(256)), ..event("BOUND") },
        Event { code: ["A".repeat(128), "B".repeat(128)].join("/"), ..event("NESTED") },
        Event { component: "project".into(), next_action: "inspect-project-operation".into(), ..event("GUIDANCE") },
        Event { operation: "desktop-work-popup/watch-menu".into(),
            actual: "Menu watch failed / Win32 5".into(), ..event("MENU") },
    ];
    for entry in &entries {
        fixture.call(u32::MAX, Some(entry.clone()), 1).unwrap();
    }
    let history = fixture.call(1, None, 2).unwrap();
    assert!(history.issue.is_none());
    assert_eq!(history.records.into_iter().map(|r| r.event).collect::<Vec<_>>(), entries);
}
#[test]
fn work_completion_url_diagnostics_survive_native_storage() {
    let fixture = Fixture::new();
    for (operation, actual) in [
        ("work-completion-url/open-page", "settings navigation/departed route/dispatched"),
        ("desktop-work-popup/completion-url", "revision destination/incomplete route/dispatched"),
        ("desktop-work-popup/completion-url", "revision focus/lost route/reused check_conversation"),
        ("desktop-work-popup/completion-url", "revision renderer/missing route/reused"),
        ("desktop-work-popup/completion-url", "revision send/incomplete route/reused timeout check_conversation delivery/unknown"),
        ("desktop-work-popup/completion-url", "revision send/invoked route/reused delivery/unknown"),
    ] {
        let invoked = actual.contains("send/invoked");
        let target = if invoked {
            "Chrome event/abc attempt/2 build/ff phase/post check/invoke last/1:1:111111111u end/1:1:111111111u"
        } else if actual.contains("renderer/missing") {
            "Chrome event/abc attempt/1 build/ff phase/pre check/empty_set last/1:1:1111111111 end/0:0:1111111uuu follow/same/1:1:111111111u/document"
        } else { "Chrome" };
        let entry = Event { component: "system".into(), operation: operation.into(), runner: String::new(),
            target: target.into(),
            expected: "confirmed-outcome".into(), actual: actual.into(),
            code: if invoked { "WORK_POPUP_BROWSER_INVOKED" } else { "WORK_POPUP_BROWSER_INTERRUPTED" }.into(),
            next_action: if invoked { "none" } else if actual.contains("check_conversation") {
                "check-conversation"
            } else { "inspect-browser" }.into() };
        fixture.call(1, Some(entry), 100).unwrap();
    }
    let history = fixture.call(1, None, 101).unwrap();
    assert_eq!(history.records.len(), 6);
}

#[test]
fn rejected_append_does_not_prune_or_advance_the_sequence() {
    let fixture = Fixture::new();
    let day = 86_400_000;
    fixture.call(30, Some(event("FIRST")), day).unwrap();
    let path = fixture.0.join("events.jsonl");
    let before = fs::read(&path).unwrap();
    for (bad, field) in [
        (event("BAD!"), "code"),
        (Event { runner: "한".repeat(257), ..event("NAME") }, "runner"),
        (Event { actual: "private\ntext".into(), ..event("RAW") }, "actual"),
    ] {
        assert_eq!(fixture.call(1, Some(bad), 3 * day).err(), Some(format!("HUB_LOG_INVALID_REQUEST:{field}")));
        assert_eq!(fs::read(&path).unwrap(), before);
    }
    fixture.call(30, Some(event("LAST")), day).unwrap();
    let records = fixture.call(30, None, day).unwrap().records;
    assert_eq!(records.iter().map(|r| (r.sequence, r.event.code.as_str())).collect::<Vec<_>>(),
        [(day, "FIRST"), (day + 1, "LAST")]);
}
#[cfg(windows)]
#[test]
fn recovery_and_concurrent_requests_share_one_persistent_order() {
    let fixture = Fixture::new();
    let store = Store::new(Some(&fixture.0));
    store.record_native(Event { component: "system".into(), operation: "view-recovery".into(),
        target: "main".into(), actual: "reload rendered epoch 2".into(), ..event("HUB_VIEW_RESTORED") }).unwrap();
    std::thread::scope(|scope| {
        for index in 0..8 {
            let store = &store;
            scope.spawn(move || {
                let code = if index % 2 == 0 { format!("EXPORT_{index}") } else { "BAD!".into() };
                let event = Event { component: "workload".into(), operation: "export.start".into(),
                    actual: "success".into(), ..event(&code) };
                let result = store.transact(Request { retention_days: 1, event: Some(event) });
                if index % 2 == 0 { assert!(result.unwrap().issue.is_none()); }
                else { assert_eq!(result.err().as_deref(), Some("HUB_LOG_INVALID_REQUEST:code")); }
            });
        }
    });
    drop(store);
    let history = Store::new(Some(&fixture.0)).transact(Request { retention_days: 1, event: None }).unwrap();
    assert!(history.issue.is_none());
    assert_eq!(history.records.len(), 5);
    assert!(history.records.windows(2).all(|pair| pair[0].sequence < pair[1].sequence));
}

#[test]
fn memory_history_is_independent_and_retains_by_age() {
    let mut first = Storage::Memory(Vec::new());
    let mut second = Storage::Memory(Vec::new());
    let day = 86_400_000;
    first.transact(Request { retention_days: 1, event: Some(event("FIRST")) }, day).unwrap();
    assert!(second.transact(Request { retention_days: 1, event: None }, day).unwrap().records.is_empty());
    let retained = first.transact(Request { retention_days: 1, event: Some(event("SECOND")) }, 3 * day).unwrap();
    assert_eq!(retained.records.len(), 1);
    assert_eq!(retained.records[0].event.code, "SECOND");
}
#[test]
fn disk_roundtrip_restart_order_and_age_cleanup() {
    let fixture = Fixture::new();
    let day = 86_400_000;
    let first = fixture.call(30, Some(event("FIRST")), day).unwrap().records;
    let second = fixture.call(30, Some(event("SECOND")), 2 * day).unwrap().records;
    assert_eq!(second[0].sequence, first[0].sequence);
    assert_eq!(fixture.call(30, None, 2 * day).unwrap().records.len(), 2);
    let retained = fixture.call(1, None, 3 * day).unwrap().records;
    assert_eq!(retained.len(), 1); assert_eq!(retained[0].event.code, "SECOND");
    let third = fixture.call(1, Some(event("THIRD")), 3 * day).unwrap().records;
    assert!(third[1].sequence > third[0].sequence);
    assert_eq!(fixture.call(30, None, 3 * day).unwrap().records.len(), 2);
}
#[test]
fn parse_failure_preserves_original_and_salvages_valid_lines() {
    let fixture = Fixture::new();
    fixture.call(30, Some(event("VALID")), 1).unwrap();
    let path = fixture.0.join("events.jsonl");
    OpenOptions::new().append(true).open(&path).unwrap().write_all(b"{broken\n").unwrap();
    let before = fs::read(&path).unwrap();
    let result = fixture.call(30, Some(event("UNSAVED")), 2).unwrap();
    assert_eq!(result.issue.as_deref(), Some("HUB_LOG_PARSE_FAILED"));
    assert_eq!(result.records.len(), 1); assert_eq!(before, fs::read(path).unwrap());
}
#[test]
fn io_failures_never_replace_valid_history() {
    let fixture = Fixture::new();
    fixture.call(30, Some(event("VALID")), 1).unwrap();
    let path = fixture.0.join("events.jsonl"); let before = fs::read(&path).unwrap();
    fs::create_dir(fixture.0.join("events.staging")).unwrap();
    let failed_prune = fixture.call(1, None, 2 * 86_400_000).unwrap();
    assert_eq!(failed_prune.issue.as_deref(), Some("HUB_LOG_PRUNE_FAILED"));
    assert_eq!(failed_prune.records.len(), 1);
    assert_eq!(before, fs::read(&path).unwrap());
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true); fs::set_permissions(&path, permissions.clone()).unwrap();
    let failed_write = fixture.call(30, Some(event("UNSAVED")), 2).unwrap();
    permissions.set_readonly(false); fs::set_permissions(&path, permissions).unwrap();
    assert_eq!(failed_write.issue.as_deref(), Some("HUB_LOG_WRITE_FAILED"));
    assert_eq!(failed_write.records.len(), 1);
    assert_eq!(before, fs::read(&path).unwrap());
    fs::remove_file(&path).unwrap(); fs::create_dir(path).unwrap();
    assert_eq!(fixture.call(30, None, 1).err().as_deref(), Some("HUB_LOG_READ_FAILED"));
    assert!(fixture.call(0, Some(event("INVALID")), 1).is_err());
}
