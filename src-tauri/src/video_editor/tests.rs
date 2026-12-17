use super::{DropSelection, ExportMode, Operation, Probe, Range, Service};
use serde::Deserialize;
use std::{env, fs, path::PathBuf};

#[test]
fn native_drop_admission_is_exact_and_single_use() {
    let path = PathBuf::from(r"C:\selected\clip.mp4");
    let other = path.with_file_name("other.mp4");
    let mut selection = DropSelection { session_id: "editor".into(), path: None };
    assert_eq!(selection.take("editor", &path), None);
    selection.record(std::slice::from_ref(&path));
    assert_eq!(selection.take("previous-editor", &path), None);
    assert_eq!(selection.take("editor", &path), Some(path.clone()));
    assert_eq!(selection.take("editor", &path), None);
    selection.record(std::slice::from_ref(&path));
    assert_eq!(selection.take("editor", &other), None);
    assert_eq!(selection.take("editor", &path), None);

    selection.record(std::slice::from_ref(&path));
    selection.record(&[path.clone(), other]);
    assert_eq!(selection.take("editor", &path), None);
    selection.record(std::slice::from_ref(&path));
    selection.record(&[]);
    assert_eq!(selection.take("editor", &path), None);
}

#[test]
#[ignore = "requires an installed Runner and a task-owned non-zero A/V fixture"]
fn installed_runner_export_and_existing_destination() {
    let root = env::var("HUB_MEDIA_ACCEPTANCE_ROOT").expect("installed Runner root");
    let source = PathBuf::from(env::var_os("HUB_MEDIA_ACCEPTANCE_SOURCE").expect("owned six-second fixture"));
    let output = tempfile::tempdir().unwrap();
    let service = Service::resolve(&root).unwrap();
    let status = service.run(Operation::Status).unwrap();
    assert_eq!(status.result.unwrap()["status"], "ready");
    let original = fs::read(&source).unwrap();
    let probed = service.run(Operation::Probe { source: &source }).unwrap();
    let probe = Probe::deserialize(probed.result.as_ref().unwrap()).unwrap();
    assert_eq!(probe.source_range.start, 7.0);
    let ranges = [Range { start: 8.0, end: 9.0 }, Range { start: 11.0, end: 12.0 }];
    let destination = output.path().join("edited.mp4");
    let edit = || service.run(Operation::Edit { source: &source, destination: &destination, ranges: &ranges,
        source_sha256: &probe.metadata.sha256, mode: ExportMode::Exact, output_format: "mp4" }).unwrap();
    let published = edit();
    assert!(published.ok, "{}", serde_json::to_string(&published).unwrap());
    let result = published.result.unwrap();
    assert_eq!(result["published"], true);
    assert_eq!(result["released"], true);
    let original_output = fs::read(&destination).unwrap();
    assert!(original_output.len() > 1000);

    let collision = edit();
    assert!(!collision.ok);
    let diagnostic = serde_json::to_value(collision).unwrap();
    assert_eq!(diagnostic["error"]["code"], "DESTINATION_EXISTS");
    assert_eq!(diagnostic["error"]["phase"], "publish");
    assert_eq!(fs::read(&destination).unwrap(), original_output);
    assert_eq!(fs::read(&source).unwrap(), original);

    let protected = output.path().join("protected.mp4");
    fs::write(&protected, &original).unwrap();
    let conflict = service.run(Operation::Edit {
        source: &protected,
        destination: &protected,
        ranges: &ranges,
        source_sha256: &probe.metadata.sha256,
        mode: ExportMode::Exact,
        output_format: "mp4",
    }).unwrap();
    assert!(!conflict.ok);
    let diagnostic = serde_json::to_value(conflict).unwrap();
    assert_eq!(diagnostic["error"]["code"], "SOURCE_DESTINATION_CONFLICT");
    assert_eq!(fs::read(&protected).unwrap(), original);
}
