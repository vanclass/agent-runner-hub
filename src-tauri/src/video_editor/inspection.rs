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
        || !result["metadata"]["streams"].as_array().is_some_and(|streams|
            streams.iter().any(|s| s["kind"] == "video")) {
        return Err(invalid());
    }
    Ok((Some(Evidence {
        token: token.into(), bounds: bounds.clone(), origin: result["metadata"]["start"].clone(),
        fast: None, frames: false, running: None,
    }), String::new()))
}

impl Evidence {
    fn accept(&mut self, data: &Value, capability: &str, digest: &mut String) -> Result<(), Failure> {
        let probe = verified(data)?;
        if data["source_token"] != self.token || (!digest.is_empty() && *digest != probe.metadata.sha256)
            || (!self.bounds.is_null() && self.bounds != data["source_range"])
            || self.origin != data["metadata"]["start"] {
            return Err(Failure::new("SOURCE_CHANGED", "Inspection identity or source timing changed."));
        }
        let states = &data["capabilities"];
        if capability != "frames" && (!matches!(states["fast"].as_str(), Some("ready" | "unsupported"))
            || !data["fast"]["formats"].is_array() || !data["fast"]["boundaries"].is_array()) {
            return Err(invalid());
        }
        if capability != "fast" && (states["frames"] != "ready" ||
            !data["video_frame_pts"].as_array().is_some_and(|p| !p.is_empty() && p.iter().all(Value::is_number))) {
            return Err(invalid());
        }
        if capability != "frames" { self.fast = Some(data["fast"]["formats"].clone()); }
        if capability != "fast" { self.frames = true; }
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
        data["fast"] = json!({"formats":[{"format":"mp4","byte_copy":true}],"boundaries":[]});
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

    fn playback() -> Value {
        json!({"source_token":"a".repeat(64),"range_coordinates":"absolute_source_pts_seconds",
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
