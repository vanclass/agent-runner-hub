//! Negotiated Activity projection. A malformed optional payload must not hide v1 history.
use super::{identity, Value};
use super::super::{Protocol, Update};

pub const MAX_SAFE: u64 = (1 << 53) - 1;
pub const MAX_NODES: u64 = 512;

#[derive(Clone, Debug, serde::Serialize)]
pub struct Capability {
    version: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    supported_versions: Option<[u64; 2]>,
    max_nodes: u64,
    readiness_seconds: u64,
}

// Project only the deadline after matching the entire visual handoff contract.
pub fn presentation_seconds(v: &Value) -> Option<u64> {
    let seconds = v["readiness_seconds"].as_u64()?;
    (v["version"] == 1 && v["operation"] == "presentation.activity_ack"
        && v["field"] == "presentation_ready" && v["scope"] == "retained_activity_v1"
        && seconds > 0 && seconds <= i32::MAX as u64 / 1000).then_some(seconds)
}

impl Capability {
    pub fn schema(&self) -> u64 {
        if self.supported_versions.is_some() { 2 } else { 1 }
    }
}

pub fn capability(v: &Value) -> Option<Capability> {
    let max_nodes = v["max_nodes"].as_u64()?;
    let readiness_seconds = v["readiness_seconds"].as_u64()?;
    (v["version"] == 1 && max_nodes > 0 && readiness_seconds > 0).then_some(Capability {
        supported_versions: v["supported_versions"].as_array()
            .filter(|versions| versions.iter().any(|n| n.as_u64() == Some(2)))
            .map(|_| [1, 2]),
        version: 1, max_nodes: max_nodes.min(MAX_NODES), readiness_seconds,
    })
}

impl Protocol {
    pub(in super::super) fn activity_changed(&self, packet: &Value) -> Option<Update> {
        if !self.identity_matches(packet) || packet["event"] != "presentation.activity_changed"
            || self.snapshot.structured_activity.is_none()
            || packet["connection_id"].as_str()? != self.connection.as_deref()? { return None; }
        let stream = packet["stream_id"].as_str().filter(|v| identity(v))?;
        let subscription = packet["subscription_id"].as_str().filter(|v| identity(v))?;
        let sequence = packet["activity_sequence"].as_u64().filter(|s| *s <= MAX_SAFE)?;
        Some(Update::ActivityChanged { generation: self.snapshot.presentation_generation,
            stream: stream.into(), subscription: subscription.into(), sequence })
    }
}

fn only(v: &Value, fields: &[&str]) -> bool {
    v.as_object().is_some_and(|obj| obj.keys().all(|k| fields.contains(&k.as_str())))
}
fn number(v: &Value) -> bool { v.as_u64().is_some_and(|n| n <= MAX_SAFE) }
fn id(v: &Value) -> bool { v.as_str().is_some_and(|s| !s.is_empty()) }
fn coverage(v: &Value) -> bool {
    matches!(v["coverage"].as_str(), Some("complete" | "incomplete"))
        && v["reasons"].as_array().is_some_and(|list| list.iter().all(Value::is_string))
}
fn record(v: &Value, schema: u64) -> bool {
    let elapsed = &v["elapsed"];
    only(v, &["activity_id", "parent_id", "parentage", "kind", "status", "name", "detail",
        "order", "associations", "elapsed", "settlement", "invocation_ordinal"])
        && v.get("invocation_ordinal").is_none_or(|ordinal| schema == 2 && v["kind"] == "issue_role"
            && ordinal.as_u64().is_some_and(|n| (1..=MAX_SAFE).contains(&n)))
        && id(&v["activity_id"]) && v.get("parent_id").is_some()
        && match v["parentage"].as_str() {
            Some("known") => id(&v["parent_id"]) && v["parent_id"] != v["activity_id"],
            Some("root" | "unknown") => v["parent_id"].is_null(),
            _ => false,
        }
        && ["kind", "status", "name", "detail"].iter().all(|k| v[*k].is_string())
        && v["order"].as_i64().is_some_and(|n| n.unsigned_abs() <= MAX_SAFE)
        && v.get("settlement").is_none_or(|s| s == "settled" || s == "unsettled")
        && v.get("elapsed").is_some() && (elapsed.is_null() ||
            only(elapsed, &["active_seconds", "running"]) && elapsed["running"].is_boolean()
            && elapsed["active_seconds"].as_f64().is_some_and(|s| s.is_finite() && s >= 0.0))
        && v["associations"].as_object().is_some_and(|a| a.iter().all(|(key, value)| match key.as_str() {
            "operation_generation" | "task_generation" => number(value),
            "task_number" | "workload_id" | "operation_id" | "operation_category" | "run_mode"
            | "run_id" | "execution_id" | "generation_id" | "invocation_id" | "work_group_id"
            | "candidate_generation_id" | "thread_id" | "turn_id" => value.is_string(),
            _ => false,
        }))
}

pub fn page(v: &Value, schema: u64) -> bool {
    only(v, &["version", "sync_id", "snapshot_sequence", "offset", "next_offset", "total_records",
        "coverage", "reasons", "records"]) && v["version"] == schema && coverage(v)
        && v["sync_id"].as_str().is_some_and(identity) && number(&v["snapshot_sequence"])
        && number(&v["offset"]) && (v["next_offset"].is_null() || number(&v["next_offset"]))
        && v["total_records"].as_u64().is_some_and(|n| n <= MAX_NODES)
        && v["records"].as_array().is_some_and(|list| list.len() <= MAX_NODES as usize && list.iter().all(|r| record(r, schema)))
}

fn delta(v: &Value, schema: u64) -> bool {
    number(&v["sequence"]) && number(&v["commit_sequence"])
        && v["sequence"].as_u64() <= v["commit_sequence"].as_u64()
        && match v["action"].as_str() {
            Some("upsert") => only(v, &["sequence","commit_sequence","type","action","record"]) && record(&v["record"], schema),
            Some("retire") => only(v, &["sequence","commit_sequence","type","action","activity_id"]) && id(&v["activity_id"]),
            Some("coverage") => only(v, &["sequence","commit_sequence","type","action","coverage","reasons"]) && coverage(v),
            _ => false,
        }
}

pub fn project_read(data: &Value, reply: &mut Value, schema: u64) {
    let mut valid = true;
    if let Some(events) = reply["events"].as_array_mut() {
        events.retain(|e| {
            if e["type"] != "structured_activity" || delta(e, schema) { return true; }
            valid = false;
            false
        });
    }
    if valid && only(data, &["sync_id","coverage","resync_required","ready","missing_through"])
        && data["sync_id"].as_str().is_some_and(identity) && data["ready"].is_boolean()
        && data["resync_required"].is_boolean() && matches!(data["coverage"].as_str(), Some("complete" | "incomplete"))
        && (data["missing_through"].is_null() || number(&data["missing_through"])) {
        reply["structured_activity"] = data.clone();
    }
}
