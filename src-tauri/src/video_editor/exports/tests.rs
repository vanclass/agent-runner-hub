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
#[ignore = "requires installed staged Runner, owned MP4 and private process temp"]
fn staged_source_retirement_keeps_accepted_export() {
    use super::super::{Editor, Session};
    use std::{env, time::{Duration, Instant}};
    let root = env::var("HUB_MEDIA_ACCEPTANCE_ROOT").unwrap();
    let path = PathBuf::from(env::var_os("HUB_MEDIA_ACCEPTANCE_SOURCE").unwrap());
    let temp = PathBuf::from(env::var_os("HUB_MEDIA_ACCEPTANCE_TEMP").unwrap());
    assert_eq!(temp, env::temp_dir());
    assert_eq!(fs::read_dir(&temp).unwrap().count(), 0);
    let editor = Editor::default();
    let mut session = Session { id: "fixture".into(), service: Service::resolve(&root).unwrap(),
        source: None, previous_fullscreen: None, staged: false, inspection: None };
    editor.check(&mut session, Operation::Status).unwrap();
    assert!(session.staged);
    let initial = editor.open(&mut session, path.clone()).unwrap();
    assert!(initial["media"]["result"]["metadata"].get("sha256").is_none());
    let key = session.source.as_ref().unwrap().asset_key.clone();
    *editor.session.lock().unwrap() = Some(session);
    let fast = editor.analyze("fixture", &key, "fast").unwrap();
    let range: Range = serde_json::from_value(fast["result"]["source_range"].clone()).unwrap();
    let destination = temp.join("export.mp4");
    let accepted = {
        let guard = editor.active("fixture").unwrap();
        let current = guard.as_ref().unwrap();
        editor.exports.admit(Request { source: current.source(&key).unwrap().clone(),
            service: current.service.clone(), destination: destination.clone(),
            mode: ExportMode::Fast, output_format: "mp4".into(), ranges: vec![range] }).unwrap().unwrap()
    };
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| editor.analyze("fixture", &key, "frames"));
        let deadline = Instant::now() + Duration::from_secs(10);
        let request = loop {
            let request = fs::read_dir(&temp).unwrap().flatten()
                .filter(|entry| entry.file_name().to_string_lossy().starts_with("hub-video-"))
                .find_map(|entry| fs::read(entry.path().join("request.json")).ok())
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
            if let Some(request) = request { break request; }
            assert!(Instant::now() < deadline && !worker.is_finished());
            std::thread::sleep(Duration::from_millis(10));
        };
        assert_eq!(request["source_sha256"], fast["result"]["metadata"]["sha256"]);
        let marker = PathBuf::from(request["cancel_path"].as_str().unwrap());
        assert!(marker.is_absolute() && marker.starts_with(&temp) && !marker.exists());
        let seek = tauri::http::Request::builder().header("Range", "bytes=32-63").body(vec![]).unwrap();
        assert_eq!(editor.asset.lock().unwrap().as_mut().unwrap().read(&seek).unwrap().body().len(), 32);
        {
            let mut guard = editor.session.try_lock().expect("inspection held interactive lock");
            editor.clear(&mut guard);
            assert!(marker.is_file());
        }
        editor.exports.work(accepted, || {}, Request::run);
        assert!(worker.join().unwrap().is_err());
        assert!(!marker.exists());
    });
    assert_eq!(fs::read(&destination).unwrap(), fs::read(&path).unwrap());
    fs::remove_file(destination).unwrap();
    assert_eq!(fs::read_dir(temp).unwrap().count(), 0);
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
