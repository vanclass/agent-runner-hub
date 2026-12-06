use super::{absolute_ranges, Operation, Probe, Range, Service};
use serde::Deserialize;
use std::{env, fs, path::PathBuf};

#[test]
fn retains_exact_source_end_and_offsets_interior_selections() {
    let source = Range { start: 7.0, end: 13.021 };
    let ranges = [Range { start: 1.0, end: 2.0 }, Range { start: 4.0, end: source.end - source.start }];
    let absolute = absolute_ranges(source, &ranges);
    assert_eq!(absolute.iter().map(|range| (range.start, range.end)).collect::<Vec<_>>(),
        vec![(8.0, 9.0), (11.0, 13.021)]);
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
    let ranges = absolute_ranges(probe.source_range, &[
        Range { start: 1.0, end: 2.0 },
        Range { start: 4.0, end: 5.0 },
    ]);
    let destination = output.path().join("edited.mp4");
    let edit = || service.run(Operation::Edit { source: &source, destination: &destination, ranges: &ranges,
        source_sha256: &probe.metadata.sha256 }).unwrap();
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
}
