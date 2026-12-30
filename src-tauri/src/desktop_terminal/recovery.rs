//! Exact recovery contracts consumed through authenticated local control.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "family", deny_unknown_fields)]
pub enum Reference {
    #[serde(rename = "direct-run")]
    Direct { version: u32, session_id: String, generation_id: String, thread_id: String,
        resume_id: String, source_exec_run_id: String },
    #[serde(rename = "task-run")]
    Task { version: u32, repository_namespace: String, task_number: String, task_workload_id: String },
    #[serde(rename = "issue-run")]
    Issue { version: u32, issue_run_id: String, created_by_runner_session_id: String, creation_provenance_digest: String },
    #[serde(rename = "design-run")]
    Design { version: u32, run_id: String, digest: String },
    #[serde(rename = "art-run")]
    Art { version: u32, run_id: String, digest: String },
    #[serde(rename = "subagent-run")]
    Subagent { version: u32, role_id: String, workload_name: String, subagent_run_id: String, original_session_id: String },
}
fn valid_identity(s: &str) -> bool {
    let base = s.split('.').next().unwrap().to_ascii_uppercase();
    !s.is_empty() && s.len() <= 255 && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)) && !s.ends_with('.')
        && !matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !(base.len() == 4 && (base.starts_with("COM") || base.starts_with("LPT"))
            && matches!(base.as_bytes()[3], b'1'..=b'9'))
}
impl Reference {
    pub fn valid(&self) -> bool {
        if let Self::Design { version, run_id, digest } | Self::Art { version, run_id, digest } = self {
            return *version == 1 && run_id.len() == 32 && digest.len() == 64
                && run_id.bytes().chain(digest.bytes()).all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        }
        let value = serde_json::to_value(self).unwrap();
        value["version"] == 1 && value.as_object().unwrap().iter().all(|(key, v)| {
            if key == "version" || key == "family" { return true; }
            let Some(s) = v.as_str() else { return false; };
            if matches!(key.as_str(), "thread_id" | "resume_id") && s.is_empty() { return true; }
            valid_identity(s)
        }) && !matches!(self, Self::Direct { thread_id, resume_id, .. } if thread_id.is_empty() && resume_id.is_empty())
    }
    pub fn successor(&self) -> Option<&str> {
        match self { Self::Direct { session_id, .. } => Some(session_id), _ => None }
    }
    fn family(&self) -> &'static str {
        match self { Self::Direct { .. } => "direct-run", Self::Task { .. } => "task-run",
            Self::Design { .. } => "design-run", Self::Art { .. } => "art-run",
            Self::Issue { .. } => "issue-run", Self::Subagent { .. } => "subagent-run" }
    }
    fn matches_mode(&self, mode: &str) -> bool {
        mode == self.family() || match self {
            Self::Direct { .. } => mode == "pure-direct-run",
            // Language consultation keeps its own mode while the Advisor owns the recoverable allocation.
            Self::Subagent { role_id, .. } => mode == "language-run" && role_id == "language_advisor",
            _ => false,
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "recovery.reference")]
    Reference { api_version: u32, observation_id: String },
    #[serde(rename = "recovery.recover")]
    Recover { api_version: u32, reference: Reference, #[serde(skip_serializing)] connection_generation: Option<u64> ,
        #[serde(skip_serializing_if = "Option::is_none")] replay_history: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] direct_turn_id: Option<String> },
    #[serde(rename = "recovery.adopt")]
    Adopt { api_version: u32, reference: Reference, #[serde(skip_serializing)] connection_generation: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")] project: Option<super::workload_actions::Target>,
        #[serde(skip_serializing_if = "Option::is_none")] replay_history: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] direct_turn_id: Option<String> },
    #[serde(rename = "recovery.observe")]
    Observe { api_version: u32, reference: Reference },
    #[serde(rename = "recovery.current")]
    Current { api_version: u32 },
}
impl Request {
    pub fn mutation_reference(&self) -> Option<&Reference> {
        match self { Self::Recover { reference, .. } | Self::Adopt { reference, .. } => Some(reference), _ => None }
    }

    pub fn operation(&self) -> &'static str { match self {
        Self::Reference { .. } => "recovery.reference", Self::Recover { .. } => "recovery.recover",
        Self::Adopt { .. } => "recovery.adopt",
        Self::Observe { .. } => "recovery.observe", Self::Current { .. } => "recovery.current",
    } }
    pub fn validate(&self) -> Result<(), &'static str> {
        if let Self::Recover { reference, replay_history, direct_turn_id, .. }
            | Self::Adopt { reference, replay_history, direct_turn_id, .. } = self {
            if replay_history.is_some() && matches!(reference,
                Reference::Subagent { .. } | Reference::Design { .. } | Reference::Art { .. })
                || direct_turn_id.as_ref().is_some_and(|turn| !matches!(reference, Reference::Direct { .. })
                    || *replay_history == Some(false) || !valid_identity(turn)) {
                return Err("INVALID_RECOVERY_REQUEST");
            }
        }
        let valid = match self {
            Self::Adopt { api_version, reference, project, .. } => *api_version == 1 && reference.valid()
                && match reference {
                    Reference::Task { .. } => project.as_ref().is_some_and(super::workload_actions::Target::valid),
                    _ => project.is_none(),
                },
            Self::Reference { api_version, observation_id } => *api_version == 1 && observation_id.split_once(':').is_some_and(|(origin, id)|
                matches!(origin, "api" | "terminal") && !id.starts_with('0') && id.parse::<u64>().is_ok_and(|n| n > 0)),
            Self::Recover { api_version, reference, .. } | Self::Observe { api_version, reference } => *api_version == 1 && reference.valid(),
            Self::Current { api_version } => *api_version == 1,
        };
        if valid { Ok(()) } else { Err("INVALID_RECOVERY_REQUEST") }
    }
    pub fn response(&self, packet: &Value) -> Result<Response, String> {
        let mut reply: Response = super::features::decode(packet)?;
        // Output diagnostics are independent of the adoption receipt.
        reply.historical_replay = packet.get("historical_replay").and_then(|value| serde_json::from_value(value.clone()).ok());
        reply.evidence_code = packet["evidence_code"].as_str().filter(|code| !code.is_empty() && code.len() <= 100
            && code.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')).map(str::to_owned);
        if reply.reference.as_ref().is_some_and(|r| !r.valid()) { return Err("Invalid recovery reference".into()); }
        if matches!(self, Self::Current { .. }) {
            if packet["phase"] != "completed" { return Err("Incomplete connected recovery observation".into()); }
            reply.validate_current(packet)?;
            return Ok(reply);
        }
        if let Self::Observe { reference, .. } = self {
            if packet["phase"] != "completed" { return Err("Incomplete lifecycle observation".into()); }
            reply.validate_lifecycle(reference, packet)?;
            return Ok(reply);
        }
        if let Self::Reference { observation_id, .. } = self {
            if packet["status"] == "accepted" && packet["phase"] == "completed" && reply.reference.is_some()
                && reply.observation_id.as_ref() == Some(observation_id) && reply.recovery_status.is_none() { return Ok(reply); }
        }
        let outcome = reply.recovery_status.as_deref().ok_or("Unverified recovery result")?;
        if !(matches!(outcome, "recovered" | "absent" | "blocked" | "identity_conflict" | "interaction_required" | "unverified" | "partial")
            || outcome == "cancelled" && matches!(self, Self::Adopt { .. })) {
            return Err("Unknown recovery outcome".into());
        }
        if let Some(reference) = self.mutation_reference() {
            if reply.reference.as_ref() != Some(reference) { return Err("Crossed recovery result".into()); }
            if reply.run_mode.as_deref().is_some_and(|mode| !reference.matches_mode(mode)) {
                return Err("Crossed recovery run mode".into());
            }
        }
        if outcome == "recovered" && (packet["status"] != "accepted" || packet["phase"] != "completed" || reply.outcome_unknown != Some(false)) {
            return Err("Unconfirmed recovery success".into());
        }
        Ok(reply)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Response {
    pub recovery_status: Option<String>, pub reference: Option<Reference>, pub observation_id: Option<String>,
    pub code: Option<String>, pub owner_status: Option<String>, pub outcome_unknown: Option<bool>,
    pub lifecycle_version: Option<u32>, pub disposition: Option<String>, pub terminal: Option<bool>,
    pub authoritative: Option<bool>, pub ownership: Option<String>, pub evidence: Option<Value>,
    pub connected_version: Option<u32>, pub reference_status: Option<String>, pub lifecycle: Option<Box<Response>>,
    pub run_mode: Option<String>, pub eligibility: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_result: Option<String>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub evidence_code: Option<String>,
    #[serde(skip_deserializing)]
    pub historical_replay: Option<HistoricalReplay>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct HistoricalReplay {
    pub status: Option<String>, pub diagnostics: Vec<String>,
    pub disposition: Option<String>, pub reason: Option<String>, pub scope: Option<String>,
    pub direct_turn_id: Option<String>, pub source: Option<String>, pub provenance_coverage: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability {
    #[serde(default)] pub replay_history: bool,
    #[serde(default)] pub direct_turn_id: bool,
    pub version: u32, pub operations: Vec<String>, pub lifecycle_version: Option<u32>,
    pub connected_version: Option<u32>, pub connected_run_modes: Option<Vec<String>>,
    pub eligibility_version: Option<u32>, pub families: Vec<String>,
}
impl Response {
    pub(super) fn connected_event(packet: &Value) -> Option<Value> {
        let reply: Self = serde_json::from_value(packet.clone()).ok()?;
        if reply.reference.as_ref().is_some_and(|r| !r.valid()) || !packet["code"].is_string() {
            return None;
        }
        reply.validate_current(packet).ok()?;
        Some(packet.clone())
    }

    fn validate_current(&self, packet: &Value) -> Result<(), &'static str> {
        let status = self.reference_status.as_deref().ok_or("Missing connected status")?;
        if packet["status"] != "accepted" || self.connected_version != Some(1)
            || !matches!(status, "present" | "absent" | "unverified" | "identity_conflict" | "unsupported") {
            return Err("Invalid connected recovery observation");
        }
        match (status, &self.reference, &self.lifecycle, self.run_mode.as_deref()) {
            ("present", Some(reference), Some(lifecycle), Some(mode)) if reference.matches_mode(mode)
                && lifecycle.run_mode.as_deref() == Some(if mode == "language-run" { reference.family() } else { mode })
                && matches!(lifecycle.eligibility.as_deref(), Some("eligible" | "ineligible")) =>
                lifecycle.validate_lifecycle(reference, &packet["lifecycle"]),
            ("absent", None, None, Some("pure-direct-run" | "direct-run" | "task-run" | "issue-run"
                | "subagent-run" | "language-run" | "design-run" | "art-run")) => Ok(()),
            ("unverified" | "identity_conflict" | "unsupported", None, None, _) => Ok(()),
            _ => Err("Inconsistent connected recovery evidence"),
        }
    }
    fn validate_lifecycle(&self, reference: &Reference, packet: &Value) -> Result<(), &'static str> {
        let disposition = self.disposition.as_deref().ok_or("Missing lifecycle disposition")?;
        let terminal = matches!(disposition, "completed" | "discarded");
        if packet["status"] != "accepted"
            || self.reference.as_ref() != Some(reference) || self.lifecycle_version != Some(1)
            || !matches!(disposition, "completed" | "discarded" | "suspended" | "incomplete" | "in_use" | "identity_conflict" | "absent" | "unverified")
            || self.terminal != Some(terminal) || self.authoritative.is_none()
            || self.recovery_status.is_some() || self.observation_id.is_some() || self.owner_status.is_some() || self.outcome_unknown.is_some()
            || !self.code.as_deref().is_some_and(|s| s.len() <= 100 && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')) {
            return Err("Invalid lifecycle observation");
        }
        let verified = matches!(disposition, "completed" | "discarded" | "suspended" | "incomplete" | "in_use");
        let ownership = if disposition == "in_use" { "in_use" } else if verified { "available" } else { "unavailable" };
        if self.authoritative != Some(verified) || self.ownership.as_deref() != Some(ownership)
            || if verified { !valid_evidence(self.evidence.as_ref(), reference, disposition) } else { self.evidence.is_some() } {
            return Err("Inconsistent lifecycle evidence");
        }
        if self.run_mode.as_deref().is_some_and(|mode| !reference.matches_mode(mode))
            || self.eligibility.as_deref().is_some_and(|value| match value {
                "unknown" => false,
                "eligible" => !verified || self.run_mode.is_none(),
                "ineligible" => !verified,
                _ => true,
            }) {
            return Err("Invalid recovery eligibility");
        }
        Ok(())
    }
}
fn valid_digest(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.len() == 64
        && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}
fn valid_evidence(value: Option<&Value>, reference: &Reference, disposition: &str) -> bool {
    let Some(e) = value.filter(|e| e.is_object()) else { return false; };
    let safe = |s: &str| s.len() <= 100
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    let (owner, extra, count) = match reference {
        Reference::Task { .. } => ("task_workload", &[][..], 2),
        Reference::Issue { .. } => ("issue_lifecycle", &["ownership_revision"][..], 1),
        Reference::Direct { .. } => ("direct_generation", &["session_revision", "sealed"][..], 3),
        Reference::Subagent { role_id, original_session_id, .. } => return e["owner"] == "subagent_session"
            && valid_digest(&e["digests"]["session"]) && e["state"].as_str().is_some_and(safe)
            && e["role_id"] == *role_id && e["original_session_id"] == *original_session_id && e["eligible"].is_boolean(),
        Reference::Design { digest, .. } | Reference::Art { digest, .. } => return e["owner"] == reference.family()
            && e["digests"]["checkpoint"] == *digest
            && ["project", "product", "domain"].iter().all(|key| e[*key].is_string())
            && (e["operation"].is_null() || e["operation"].is_string()),
    };
    e["owner"] == owner && e["revision"].as_u64().is_some()
        && match (reference, disposition) {
            (Reference::Task { .. }, "completed") => e["state"] == "completed",
            (Reference::Issue { .. }, "completed") => e["state"] == "finalized",
            (Reference::Task { .. } | Reference::Issue { .. }, "discarded") => e["state"] == "aborted",
            (Reference::Direct { .. }, "completed") => e["state"] == "completed" && e["phase"] == "exited",
            (Reference::Direct { .. }, "discarded") => e["sealed"] == true,
            _ => true,
        }
        && ["state", "phase"].iter().all(|key| e[*key].as_str().is_some_and(safe))
        && extra.iter().all(|key| if *key == "sealed" { e[*key].is_boolean() } else { e[*key].as_u64().is_some() })
        && e["digests"].as_object().is_some_and(|d| (0..count).all(|i|
            d.get(&i.to_string()).is_some_and(valid_digest)))
}
impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let cap: Self = serde_json::from_value(value.clone()).ok()?;
        let mut cap = cap;
        let includes = |key: &str, required: &[&str]| value[key].as_array().is_some_and(|items|
            required.iter().all(|entry| items.iter().any(|item| item.as_str() == Some(*entry))));
        if cap.lifecycle_version != Some(1) || !includes("lifecycle_dispositions", &[
            "completed", "discarded", "suspended", "incomplete", "in_use", "identity_conflict", "absent", "unverified"]) {
            cap.lifecycle_version = None;
            cap.operations.retain(|op| op != "recovery.observe");
        }
        (cap.version == 1
            && value["reference_version"] == 1 && value["automatic_retry"] == false && value["instruction_replay"] == false
            && cap.families.iter().any(|family| matches!(family.as_str(),
                "direct-run" | "task-run" | "issue-run" | "subagent-run" | "design-run" | "art-run"))
            && includes("outcomes", &["recovered", "absent", "blocked", "identity_conflict", "interaction_required", "unverified", "partial"])).then_some(cap)
    }
    pub fn supports(&self, request: &Request) -> bool {
        if let Request::Recover { replay_history, direct_turn_id, .. }
            | Request::Adopt { replay_history, direct_turn_id, .. } = request {
            if replay_history.is_some() && !self.replay_history || direct_turn_id.is_some() && !self.direct_turn_id {
                return false;
            }
        }
        self.operations.iter().any(|op| op == request.operation()) && match request {
            Request::Current { .. } => self.connected_version == Some(1) && self.eligibility_version == Some(1)
                && self.connected_run_modes.as_ref().is_some_and(|modes| !modes.is_empty()),
            Request::Observe { .. } if self.lifecycle_version != Some(1) => false,
            Request::Observe { reference, .. } | Request::Recover { reference, .. } | Request::Adopt { reference, .. } =>
                self.families.iter().any(|family| family == reference.family()),
            Request::Reference { .. } => true,
        }
    }
}
