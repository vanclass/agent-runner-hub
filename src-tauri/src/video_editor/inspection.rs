use super::{Editor, ExportMode, Failure, Operation, Probe, Range, serialize};
use serde::Deserialize;
use serde_json::Value;
use std::{fs::File, path::PathBuf, sync::{Condvar, Mutex}};

fn invalid() -> Failure {
    Failure::new("MEDIA_RESPONSE_UNVERIFIED", "Missing or inconsistent video inspection evidence.")
}

pub(super) fn supported(status: &Value) -> Result<bool, Failure> {
    let Some(info) = status.get("inspection") else { return Ok(false) };
    if info == false || info["playback"] == false { return Ok(false); }
    if info["playback"] == true && info["cancel_path"] == true &&
        info["analyze"].as_array().is_some_and(|list|
            ["fast", "frames", "both"].iter().all(|key| list.iter().any(|item| item == *key))) {
        return Ok(true);
    }
    Err(Failure::new("MEDIA_INSPECTION_UNSUPPORTED", "Incomplete staged inspection declaration."))
}

fn identity(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn verified(result: &Value) -> Result<Probe, Failure> {
    let probe = Probe::deserialize(result).map_err(|_| invalid())?;
    if !identity(&probe.metadata.sha256) || probe.range_coordinates != "absolute_source_pts_seconds"
        || probe.source_range.end <= probe.source_range.start {
        return Err(invalid());
    }
    Ok(probe)
}

pub(super) struct Evidence {
    token: String,
    bounds: Value,
    origin: Value,
    fast: Option<Value>,
    frames: bool,
    running: Option<PathBuf>,
}

impl Drop for Evidence {
    fn drop(&mut self) {
        if let Some(marker) = self.running.take() {
            if let Err(error) = File::create_new(marker) {
                eprintln!("Video inspection cancellation failed: {error}");
            }
        }
    }
}

fn valid_origin(metadata: &Value) -> bool {
    metadata.get("start").is_some_and(|v| v.is_null() || v.is_number())
        && metadata["streams"].as_array().is_some_and(|streams|
            streams.iter().any(|s| s["kind"] == "video"))
}

pub(super) fn acquire(result: &Value, staged: bool) -> Result<(Option<Evidence>, String), Failure> {
    if !staged {
        if !result["video_frame_pts"].is_array() || !result["fast"].is_object() {
            return Err(Failure::new("MEDIA_INSPECTION_UNSUPPORTED", "Missing frame and Fast inspection fields."));
        }
        return Ok((None, verified(result)?.metadata.sha256));
    }
    let token = result["source_token"].as_str().filter(|s| identity(s)).ok_or_else(invalid)?;
    let bounds = &result["source_range"];
    let timing = match result["timing"].as_str() {
        Some("provisional") => Range::deserialize(bounds).is_ok_and(|r| r.start < r.end),
        Some("unavailable") => bounds.is_null(),
        _ => false,
    };
    if !timing || result["range_coordinates"] != "absolute_source_pts_seconds"
        || !valid_origin(&result["metadata"])
        || result["capabilities"]["fast"] != "pending" || result["capabilities"]["frames"] != "pending" {
        return Err(invalid());
    }
    Ok((Some(Evidence {
        token: token.into(), bounds: bounds.clone(), origin: result["metadata"]["start"].clone(),
        fast: None, frames: false, running: None,
    }), String::new()))
}

fn has_error(value: &Value) -> bool {
    value.as_str().is_some_and(|code| !code.trim().is_empty())
}

fn fast_formats(fast: &Value, state: &str) -> Result<Value, Failure> {
    let formats = fast["formats"].as_array().ok_or_else(invalid)?;
    let boundaries = fast["boundaries"].as_array().ok_or_else(invalid)?;
    let error = &fast["boundary_error"];
    if !error.is_null() && (state == "ready" || !has_error(error))
        || formats.iter().any(|f| !f["format"].is_string()
            || !f["byte_copy"].is_boolean() || !f["stream_copy"].is_boolean())
        || boundaries.iter().any(|edge| !edge["time"].is_number())
    {
        return Err(invalid());
    }
    Ok(fast["formats"].clone())
}

fn frame_evidence(data: &Value, capability: &str) -> Result<bool, Failure> {
    let error = &data["video_frame_pts_error"];
    match (capability, data["capabilities"]["frames"].as_str()) {
        ("fast", Some("pending")) => Ok(false),
        ("frames" | "both", Some("failed" | "unsupported")) if has_error(error) => Ok(false),
        ("frames" | "both", Some("ready")) if error.is_null() => {
            let points = data["video_frame_pts"].as_array().ok_or_else(invalid)?;
            if points.is_empty() || !points.iter().all(Value::is_number)
                || points.windows(2).any(|pair| pair[0].as_f64() > pair[1].as_f64()) {
                return Err(invalid());
            }
            Ok(true)
        }
        _ => Err(invalid()),
    }
}

impl Evidence {
    fn accept(&mut self, data: &Value, capability: &str, digest: &mut String) -> Result<(), Failure> {
        let probe = verified(data)?;
        if data["source_token"] != self.token || (!digest.is_empty() && *digest != probe.metadata.sha256)
            || (!self.bounds.is_null() && self.bounds != data["source_range"])
            || !valid_origin(&data["metadata"]) || self.origin != data["metadata"]["start"] {
            return Err(Failure::new("SOURCE_CHANGED", "Inspection identity or source timing changed."));
        }
        let states = &data["capabilities"];
        // Validate the entire response before committing any new export authority.
        let fast = match (capability, states["fast"].as_str()) {
            ("frames", Some("pending")) => None,
            ("fast" | "both", Some("failed")) if has_error(&data["fast"]["boundary_error"]) => None,
            ("fast" | "both", Some(state @ ("ready" | "unsupported"))) =>
                Some(fast_formats(&data["fast"], state)?),
            _ => return Err(invalid()),
        };
        let frames = frame_evidence(data, capability)?;
        if let Some(formats) = fast { self.fast = Some(formats); }
        self.frames |= frames;
        self.bounds = data["source_range"].clone();
        *digest = probe.metadata.sha256;
        Ok(())
    }

    pub(super) fn allow(&self, mode: ExportMode, ranges: &[Range], format: &str) -> Result<(), Failure> {
        let bounds = Range::deserialize(&self.bounds).map_err(|_| invalid())?;
        let whole = matches!(ranges, [r] if r.start == bounds.start && r.end == bounds.end);
        let eligible = match mode {
            ExportMode::Exact => self.frames,
            ExportMode::Fast => self.fast.as_ref().and_then(Value::as_array).is_some_and(|formats|
                formats.iter().any(|f| f["format"] == format &&
                    (f["stream_copy"] == true || whole && f["byte_copy"] == true))),
        };
        if !eligible || ranges.is_empty() || ranges.iter().any(|r|
            r.start < bounds.start || r.end > bounds.end || r.end <= r.start) {
            return Err(invalid());
        }
        Ok(())
    }
}

// Retired sources can still be settling. Only final shutdown joins those workers.
#[derive(Default)]
pub(super) struct Active {
    count: Mutex<usize>,
    settled: Condvar,
}

impl Active {
    pub(super) fn wait(&self) {
        drop(self.settled.wait_while(self.count.lock().unwrap(), |n| *n != 0).unwrap());
    }
}

struct Worker<'a>(&'a Active);

impl Drop for Worker<'_> {
    fn drop(&mut self) {
        *self.0.count.lock().unwrap() -= 1;
        self.0.settled.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn declaration_and_cancel_marker_are_source_scoped() {
        assert!(!supported(&json!({"status":"ready"})).unwrap());
        assert!(supported(&json!({"inspection":{"playback":true, "cancel_path":true,
            "analyze":["fast","frames","both"]}})).unwrap());
        assert!(supported(&json!({"inspection":{"playback":true}})).is_err());
        let directory = tempfile::tempdir().unwrap();
        let marker = directory.path().join("cancel");
        let (mut evidence, _) = acquire(&playback(), true).unwrap();
        evidence.as_mut().unwrap().running = Some(marker.clone());
        assert!(!marker.exists());
        assert!(evidence.as_ref().unwrap().allow(ExportMode::Exact,
            &[Range { start: 1., end: 2. }], "mp4").is_err());
        drop(evidence);
        assert!(marker.is_file());
    }

    #[test]
    fn only_matching_proof_advances_the_current_source() {
        let mut data = playback();
        let (evidence, mut digest) = acquire(&data, true).unwrap();
        let mut evidence = evidence.unwrap();
        let ranges = [Range { start: 1., end: 2. }];
        data["metadata"]["sha256"] = json!("b".repeat(64));
        data["capabilities"] = json!({"fast":"unsupported","frames":"pending"});
        data["fast"] = json!({"formats":[{"format":"mp4","byte_copy":true,"stream_copy":false}],
            "boundaries":[],"boundary_error":"FAST_CODEC_UNSUPPORTED"});
        evidence.accept(&data, "fast", &mut digest).unwrap();
        evidence.allow(ExportMode::Fast, &ranges, "mp4").unwrap();
        data["capabilities"] = json!({"fast":"pending","frames":"ready"});
        data["video_frame_pts"] = json!([1, 1.5]);
        data["metadata"]["sha256"] = json!("c".repeat(64));
        assert!(evidence.accept(&data, "frames", &mut digest).is_err());
        assert!(!evidence.frames);
        data["metadata"]["sha256"] = json!(digest);
        evidence.accept(&data, "frames", &mut digest).unwrap();
        evidence.allow(ExportMode::Fast, &ranges, "mp4").unwrap();
        evidence.allow(ExportMode::Exact, &ranges, "mp4").unwrap();
    }

    fn analysis() -> Value {
        let mut data = playback();
        data["metadata"]["sha256"] = json!("b".repeat(64));
        data["capabilities"] = json!({"fast":"ready","frames":"ready"});
        data["fast"] = json!({"formats":[{"format":"mp4","byte_copy":true,"stream_copy":true}],
            "boundaries":[{"time":1},{"time":1.5},{"time":2}]});
        data["video_frame_pts"] = json!([1, 1.5]);
        data
    }

    #[test]
    fn partial_results_authorize_only_verified_exports_and_retry_independently() {
        for failed in ["fast", "frames"] {
            let (evidence, mut digest) = acquire(&playback(), true).unwrap();
            let mut evidence = evidence.unwrap();
            let mut data = analysis();
            data["capabilities"][failed] = json!("failed");
            if failed == "frames" {
                data["video_frame_pts"] = json!([]);
                data["video_frame_pts_error"] = json!("TIMING_UNPROVEN");
            } else {
                data["fast"]["boundary_error"] = json!("PACKET_EVIDENCE_INVALID");
            }
            evidence.accept(&data, "both", &mut digest).unwrap();
            assert_eq!(digest, "b".repeat(64));
            let ranges = [Range { start: 1., end: 1.5 }];
            assert_eq!(evidence.allow(ExportMode::Exact, &ranges, "mp4").is_ok(), failed == "fast");
            assert_eq!(evidence.allow(ExportMode::Fast, &ranges, "mp4").is_ok(), failed == "frames");
            let mut retry = analysis();
            let other = if failed == "fast" { "frames" } else { "fast" };
            retry["capabilities"][other] = json!("pending");
            retry["source_token"] = json!("d".repeat(64));
            assert!(evidence.accept(&retry, failed, &mut digest).is_err());
            retry["source_token"] = data["source_token"].clone();
            evidence.accept(&retry, failed, &mut digest).unwrap();
            evidence.allow(ExportMode::Exact, &ranges, "mp4").unwrap();
            evidence.allow(ExportMode::Fast, &ranges, "mp4").unwrap();
        }
    }

    #[test]
    fn invalid_evidence_never_partially_commits() {
        let (evidence, mut digest) = acquire(&playback(), true).unwrap();
        let mut evidence = evidence.unwrap();
        for (pointer, value) in [
            ("/metadata/sha256", json!("bad")), ("/metadata/start", Value::Null),
            ("/metadata/streams", json!([])), ("/source_range/start", json!(0)),
            ("/source_token", json!("d".repeat(64))), ("/video_frame_pts", json!([1, null])),
            ("/capabilities/frames", json!("failed")), ("/fast/formats", json!([{}])),
        ] {
            let mut data = analysis();
            *data.pointer_mut(pointer).unwrap() = value;
            assert!(evidence.accept(&data, "both", &mut digest).is_err(), "{pointer}");
            assert!(digest.is_empty() && !evidence.frames && evidence.fast.is_none());
        }
    }

    fn playback() -> Value {
        json!({"source_token":"a".repeat(64),"range_coordinates":"absolute_source_pts_seconds",
            "capabilities":{"fast":"pending","frames":"pending"},
            "metadata":{"start":1,"streams":[{"kind":"video"}]},
            "timing":"provisional","source_range":{"start":1,"end":2}})
    }
}

impl Editor {
    pub(super) fn analyze(&self, id: &str, key: &str, capability: &str) -> Result<Value, Failure> {
        let _worker;
        let directory = tempfile::Builder::new().prefix("hub-inspection-").tempdir()
            .map_err(|e| Failure::new("MEDIA_REQUEST_FILES", e.to_string()))?;
        let marker = directory.path().join("cancel");
        let (service, source, token) = {
            let mut guard = self.active(id)?;
            let session = guard.as_mut().unwrap();
            let source = session.source(key)?.clone();
            let evidence = session.inspection.as_mut().ok_or_else(invalid)?;
            if evidence.running.is_some() || !matches!(capability, "fast" | "frames" | "both")
                || capability != "frames" && evidence.fast.is_some()
                || capability != "fast" && evidence.frames {
                return Err(invalid());
            }
            evidence.running = Some(marker.clone());
            *self.analyses.count.lock().unwrap() += 1;
            _worker = Worker(&self.analyses);
            (session.service.clone(), source, evidence.token.clone())
        };
        let response = service.run(Operation::Analyze {
            source: &source.path, source_token: &token, capability, cancel_path: &marker,
            source_sha256: (!source.sha256.is_empty()).then_some(source.sha256.as_str()),
        });
        let reply = {
            let mut guard = self.active(id)?;
            let session = guard.as_mut().unwrap();
            session.source(key)?;
            let evidence = session.inspection.as_mut().ok_or_else(invalid)?;
            if evidence.running.as_ref() != Some(&marker) { return Err(invalid()); }
            evidence.running = None;
            let reply = response?;
            if reply.ok {
                evidence.accept(reply.result.as_ref().ok_or_else(invalid)?, capability,
                    &mut session.source.as_mut().unwrap().sha256)?;
            }
            reply
        };
        serialize(reply)
    }
}
