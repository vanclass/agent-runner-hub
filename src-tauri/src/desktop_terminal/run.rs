//! Independent invocation receipts and mode-specific initiation evidence.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "run.invoke")]
    Invoke { api_version: u32, #[serde(default, deserialize_with = "present_text", skip_serializing_if = "Option::is_none")] text: Option<String> },
    #[serde(rename = "run.status")]
    Status { api_version: u32, invocation_request_id: u64 },
}
fn present_text<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}
impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::Invoke { .. } => "run.invoke", Self::Status { .. } => "run.status" }
    }
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid = match self {
            Self::Invoke { api_version, .. } => *api_version == 1,
            Self::Status { api_version, invocation_request_id } => *api_version == 1 && (1..=MAX_SAFE).contains(invocation_request_id),
        };
        if valid { Ok(()) } else { Err("INVALID_RUN_REQUEST") }
    }
    pub fn response(&self, packet: &Value, id: u64) -> Result<Response, String> {
        let reply: Response = super::features::decode(packet)?;
        if packet["status"] == "accepted" {
            let run = reply.run.as_ref().ok_or("Missing Run observation")?;
            let original = match self { Self::Invoke { .. } => id, Self::Status { invocation_request_id, .. } => *invocation_request_id };
            if packet["phase"] != "completed" || run.invocation_request_id != original || !run.valid()
                || matches!(self, Self::Invoke { .. }) && reply.receipt.as_deref() != Some("request_accepted") {
                return Err("Unconfirmed Run receipt or initiation authority".into());
            }
        } else if !matches!(packet["status"].as_str(), Some("rejected" | "failure"))
            || reply.outcome_unknown.is_none() || reply.run.is_some() {
            return Err("Malformed Run rejection".into());
        }
        Ok(reply)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability { pub version: u32, pub operations: Vec<String>, pub run_modes: Vec<String> }
impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let cap: Self = serde_json::from_value(value.clone()).ok()?;
        (cap.version == 1 && cap.operations.iter().any(|op| matches!(op.as_str(), "run.invoke" | "run.status"))
            && cap.run_modes.iter().any(|mode| matches!(mode.as_str(), "issue-run" | "design-run" | "art-run"))
            && value["observation_lifetime"] == "process_session" && value["automatic_retry"] == false
            && value["receipt"] == "request_accepted").then_some(cap)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DesignTarget {
    #[serde(flatten)]
    binding: std::collections::BTreeMap<String, Value>,
    project: String, generation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    product: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    product_id: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ReferenceIntegrity {
    path: String, purpose: String, expected: String, observed: Option<String>, status: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Design {
    #[serde(skip_serializing_if = "Option::is_none")]
    concept_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    applicability: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    inheritance_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proposal: Option<Value>,
    #[serde(default, deserialize_with = "checkpoint")]
    discussion_run_id: Option<String>,
    target: Option<DesignTarget>, domain: String, registered: bool, concept: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    operation: Option<String>,
    revision: Option<String>, reference_integrity: Vec<ReferenceIntegrity>,
}

pub(super) fn checkpoint_id(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.len() == 32 && s.bytes().all(|b|
        b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

fn checkpoint<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    let value = Value::deserialize(d)?;
    Ok(checkpoint_id(&value).then(|| value.as_str().unwrap().to_owned()))
}

pub(super) fn art_view<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    let mut art = Option::<Value>::deserialize(d)?;
    if let Some(id) = art.as_mut().and_then(|v| v.get_mut("discussion_run_id")) {
        if !checkpoint_id(id) { *id = Value::Null; }
    }
    Ok(art)
}

const MAX_SAFE: u64 = 9_007_199_254_740_991;
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Observation {
    #[serde(skip_serializing_if = "Option::is_none")] pub design: Option<Design>,
    #[serde(default, deserialize_with = "art_view", skip_serializing_if = "Option::is_none")] pub art: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub repository_execution: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub publication_revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub revision: Option<u64>,
    pub invocation_request_id: u64, pub request_status: String, pub initiation_status: String,
    pub dispatch_status: String, pub issue_run_id: String, pub authority_digest: String, pub state_revision: u64,
    pub lifecycle_status: String, pub lifecycle_terminal: bool, pub terminal_reason: String,
    pub outcome: String, pub owner_status: String, pub outcome_unknown: bool,
    #[serde(skip_serializing_if = "Option::is_none")] pub user_input_required: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub code: Option<String>,
}
impl Observation {
    pub(super) fn valid(&self) -> bool {
        let authority = !self.issue_run_id.is_empty() && self.issue_run_id.len() <= 256
            && !self.issue_run_id.chars().any(char::is_control) && self.authority_digest.len() == 64
            && self.authority_digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && self.state_revision > 0 && self.state_revision <= MAX_SAFE && !self.lifecycle_status.is_empty();
        self.revision.is_none_or(|revision| (1..=MAX_SAFE).contains(&revision))
            && self.invocation_request_id > 0 && self.invocation_request_id <= MAX_SAFE && self.request_status == "accepted"
            && matches!(self.dispatch_status.as_str(), "dispatching" | "returned" | "unknown")
            && match self.initiation_status.as_str() {
                "started" if self.art.is_some() => {
                    let art = self.art.as_ref().unwrap();
                    self.design.is_none() && self.dispatch_status == "returned" && !self.outcome_unknown
                        && self.issue_run_id.is_empty() && self.authority_digest.is_empty() && self.state_revision == 0
                        && self.lifecycle_status.is_empty() && !self.lifecycle_terminal
                        && art["domain"].is_string() && art["operation"].is_string() && art["target"].is_object()
                },
                "started" if self.design.is_some() => {
                    let design = self.design.as_ref().unwrap();
                    let allocated = self.repository_execution.as_ref().is_some_and(|e|
                        e["requested"] == true && e["execution_id"].as_str().is_some_and(|id| id.len() == 32
                            && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))));
                    self.dispatch_status == "returned" && !self.outcome_unknown
                        && self.issue_run_id.is_empty() && self.authority_digest.is_empty() && self.state_revision == 0
                        && self.lifecycle_status.is_empty() && !self.lifecycle_terminal
                        && !design.domain.is_empty() && design.target.is_some()
                        && if matches!(self.outcome.as_str(), "published" | "unchanged") {
                            self.owner_status == "SUCCESS" && design.registered
                                && self.publication_revision.as_ref().is_some_and(|id| !id.is_empty())
                                && design.concept.as_ref().is_some_and(|path| !path.is_empty())
                        } else { allocated }
                },
                "started" => authority,
                "pending" | "not_started" | "unknown" => self.issue_run_id.is_empty() && self.authority_digest.is_empty()
                    && self.state_revision == 0 && self.lifecycle_status.is_empty() && !self.lifecycle_terminal
                    && match self.initiation_status.as_str() {
                        "pending" => self.dispatch_status == "dispatching" && !self.outcome_unknown,
                        "not_started" => self.dispatch_status == "returned" && !self.outcome_unknown,
                        _ => self.outcome_unknown,
                    },
                _ => false,
            }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Response {
    #[serde(skip_serializing_if = "Option::is_none")] pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub receipt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub run: Option<Observation>,
    #[serde(skip_serializing_if = "Option::is_none")] pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub outcome_unknown: Option<bool>,
}
