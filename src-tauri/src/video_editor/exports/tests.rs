use super::*;
use serde_json::json;
use std::{fs, sync::mpsc};

#[test]
#[ignore = "requires installed Runner and an owned MP4"]
fn installed_queue_rejects_changed_source_then_publishes_fast_copy() {
    let root = std::env::var("HUB_MEDIA_ACCEPTANCE_ROOT").unwrap();
    let path = PathBuf::from(std::env::var_os("HUB_MEDIA_ACCEPTANCE_SOURCE").unwrap());
    let service = Service::resolve(&root).unwrap();
    let inspected = service.run(Operation::Probe { source: &path }).unwrap().result.unwrap();
    let probe: super::super::Probe = serde_json::from_value(inspected).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let exports = Exports::default();
    let submit = |name: &str, digest: String| {
        exports.admit(Request {
            source: Source { path: path.clone(), asset_key: name.into(), sha256: digest },
            destination: dir.path().join(name), service: service.clone(),
            mode: ExportMode::Fast, output_format: "mp4".into(), ranges: vec![probe.source_range],
        }).unwrap()
    };
    let first = submit("stale.mp4", "0".repeat(64)).unwrap();
    assert!(submit("copy.mp4", probe.metadata.sha256).is_none());
    exports.work(first, || {}, Request::run);
    let snapshot = exports.snapshot();
    let jobs = &snapshot["jobs"];
    assert_eq!(jobs[0]["reply"]["error"]["code"], "SOURCE_CHANGED", "{jobs}");
    assert!(!dir.path().join("stale.mp4").exists());
    assert_eq!(jobs[1]["state"], "completed", "{jobs}");
    assert_eq!(fs::read(dir.path().join("copy.mp4")).unwrap(), fs::read(path).unwrap());
}

#[test]
fn single_worker_owns_leases_and_transfers_fifo_across_failure() {
    let dir = tempfile::tempdir().unwrap();
    let path = |name: &str| dir.path().join(name);
    fs::write(path("a.mp4"), b"a").unwrap();
    fs::write(path("b.mp4"), b"b").unwrap();
    let exports = Exports::default();
    let submit = |asset: &str, name: &str, start: f64| {
        exports.admit(Request {
            service: Service::fixture(asset),
            source: Source { path: path(asset), asset_key: asset.into(), sha256: asset.repeat(4) },
            mode: if name.ends_with("mov") { ExportMode::Fast } else { ExportMode::Exact },
            ranges: vec![Range { start, end: start + 1.0 }],
            output_format: name.split('.').last().unwrap().into(), destination: path(name),
        })
    };
    let first = submit("a.mp4", "One.mov", 8.0).unwrap().unwrap();
    let (started, running) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    std::thread::scope(|scope| {
        let queue = &exports;
        let worker = scope.spawn(move || {
            queue.work(first, || {}, |request| {
                started.send((request.source.asset_key.clone(), request.source.sha256.clone(),
                    request.destination.clone(), request.output_format.clone(), request.ranges[0].start,
                    matches!(request.mode, ExportMode::Fast))).unwrap();
                if request.ranges[0].start == 8.0 {
                    resume.recv().unwrap();
                    Err(Failure::new("MEDIA_PROCESS_START", "fixture"))
                } else {
                    Ok(json!({"ok": false, "result": {"published": true}, "response_error": {"code": "delivery"}}))
                }
            });
        });
        assert_eq!(running.recv().unwrap(), ("a.mp4".into(), "a.mp4".repeat(4), path("One.mov"), "mov".into(), 8.0, true));
        assert!(exports.cancel_waiting(0).is_err());
        assert!(submit("b.mp4", "ONE.mov", 9.0).is_err());
        assert!(submit("b.mp4", "two.mp4", 10.0).unwrap().is_none());
        assert!(submit("b.mp4", "two.mp4", 11.0).is_err());
        assert!(fs::write(path("b.mp4"), b"x").is_err());
        exports.cancel_waiting(1).unwrap();
        assert!(exports.cancel_waiting(1).is_err());
        fs::write(path("b.mp4"), b"b").unwrap();
        assert!(!exports.prepare_exit(false));
        assert!(submit("b.mp4", "two.mp4", 12.0).unwrap().is_none());
        assert!(running.try_recv().is_err());
        release.send(()).unwrap();
        assert!(exports.prepare_exit(true));
        worker.join().unwrap();
        assert_eq!(running.recv().unwrap(), ("b.mp4".into(), "b.mp4".repeat(4), path("two.mp4"), "mp4".into(), 12.0, false));
    });
    let snapshot = exports.snapshot();
    let jobs = &snapshot["jobs"];
    assert_eq!(jobs[0]["state"], "failed");
    assert_eq!(jobs[1]["state"], "canceled");
    assert_eq!(jobs[2]["state"], "completed");
    assert_eq!(jobs[2]["reply"]["response_error"]["code"], "delivery");
    fs::write(path("b.mp4"), b"released").unwrap();
    assert!(submit("a.mp4", "One.mov", 9.0).is_err());
    exports.resume();
    assert!(submit("a.mp4", "One.mov", 9.0).unwrap().is_some());
}
