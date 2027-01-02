//! Work v1 mirrors Runner's process/session-lifetime evidence; never executes work.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

pub const RUN_MODES: [&str; 8] = ["pure-direct-run", "direct-run", "task-run", "issue-run", "subagent-run", "design-run", "art-run", "language-run"];
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "work.submit")]
    Submit { api_version: u32, instruction: String,
        #[serde(skip_serializing_if = "Option::is_none")] scoped_destination: Option<super::ScopedDestination>,
        #[serde(skip_serializing_if = "Option::is_none")] reference_ids: Option<Vec<String>>,
        #[serde(skip_serializing_if = "Option::is_none")] checkpoint: Option<String> },
    #[serde(rename = "work.status")]
    Status { api_version: u32, submission_request_id: u64 },
    #[serde(rename = "work.list")]
    List { api_version: u32, after_event_id: u64, limit: u32 },
    #[serde(rename = "work.observe")]
    Observe { api_version: u32, observation_id: String },
    #[serde(rename = "work.history")]
    History { api_version: u32, page: std::collections::BTreeMap<String, String>, cursor: String,
        #[serde(skip_serializing_if = "Option::is_none")] reference_context_version: Option<u8> },
}
impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::Submit { .. } => "work.submit", Self::Status { .. } => "work.status",
            Self::List { .. } => "work.list", Self::Observe { .. } => "work.observe",
            Self::History { .. } => "work.history" }
    }
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid = match self {
            Self::Submit { api_version, .. } => *api_version == 1,
            Self::History { api_version, page, cursor, reference_context_version } => {
                if reference_context_version.is_some_and(|v| v != 1) { return Err("INVALID_WORK_REQUEST"); }
                let keys = match page.get("run_mode").map(String::as_str) {
                    Some("task-run") => "repository_namespace task_number task_workload_id",
                    Some("direct-run" | "pure-direct-run") => "session_id direct_generation_id direct_turn_id",
                    Some("issue-run") => "issue_run_id",
                    Some("subagent-run" | "art-run") => "workload_name role_id subagent_run_id original_session_id invocation_id",
                    _ => return Err("INVALID_WORK_REQUEST"),
                };
                *api_version == 1 && identifier(cursor) && page.len() == keys.split_whitespace().count() + 1
                    && keys.split_whitespace().all(|key| page.get(key).is_some_and(|v| !v.is_empty() && identifier(v)))
            }
            Self::Status { api_version, submission_request_id } => *api_version == 1 && *submission_request_id > 0,
            Self::List { api_version, after_event_id, limit } => *api_version == 1
                && *after_event_id <= MAX_EVENT && (1..=100).contains(limit),
            Self::Observe { api_version, observation_id } => *api_version == 1 && observation_identity(observation_id),
        };
        if valid { Ok(()) } else { Err("INVALID_WORK_REQUEST") }
    }
    pub fn wait_limit(&self) -> Duration { super::COMPLETION_TIMEOUT }
    pub fn response(&self, packet: &Value, id: u64) -> Result<Response, String> {
        let reply: Response = super::features::decode(packet)?;
        if let Some(work) = &reply.work {
            let correlated = match self {
                Self::Submit { .. } => work.submission_request_id == Some(id) && work.origin == "api",
                Self::Status { submission_request_id, .. } => work.submission_request_id == Some(*submission_request_id),
                Self::Observe { observation_id, .. } => &work.observation_id == observation_id,
                Self::List { .. } | Self::History { .. } => false,
            };
            if !correlated || !work.valid() { return Err("Work observation correlation mismatch".into()); }
        } else if packet["status"] == "accepted" && !matches!(self, Self::List { .. } | Self::History { .. }) {
            return Err("Missing work observation".into());
        }
        if packet["status"] == "accepted" {
            if packet["phase"] != "completed" { return Err("Incomplete work response".into()); }
            if let Self::History { cursor, .. } = self {
                if !matches!(reply.coverage.as_deref(), Some("observed" | "incomplete"))
                    || !reply.next_cursor.as_ref().is_some_and(|c| identifier(c) && (c.is_empty() || c != cursor))
                    || reply.items.is_none() {
                    return Err("Malformed work history".into());
                }
            }
            if let Self::List { after_event_id, limit, .. } = self {
                reply.validate_page(*after_event_id, *limit)?;
            }
        }
        if matches!(self, Self::Submit { .. }) && packet["status"] == "accepted"
            && reply.receipt.as_deref() != Some("dispatch_received") { return Err("Missing work dispatch receipt".into()); }
        if reply.code.as_ref().is_some_and(|code| !code.is_empty() && !valid_code(code)) {
            return Err("Malformed work code".into());
        }
        Ok(reply)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability {
    #[serde(skip_serializing_if = "Option::is_none")] pub reference_context_version: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub reference_ids: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub history_version: Option<u32>,
    #[serde(default)] pub pending_publication_revision: bool,
    #[serde(default)] pub product_discussion: bool,
    #[serde(default)] pub discussion_run_id: bool,
    pub version: u32, pub operations: Vec<String>, pub run_modes: Vec<String>,
    pub origins: Vec<String>,
    pub max_page_size: u32,
}
impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let mut cap: Self = serde_json::from_value(value.clone()).ok()?;
        let discovery = cap.origins.len() == 2 && ["api", "terminal"].iter().all(|origin|
            cap.origins.iter().any(|s| s == origin)) && (1..=100).contains(&cap.max_page_size);
        cap.operations.retain(|op| matches!(op.as_str(), "work.submit" | "work.status" | "work.list" | "work.observe" | "work.history"));
        (cap.version == 1 && discovery && !cap.operations.is_empty()
            && RUN_MODES.iter().any(|mode| cap.run_modes.iter().any(|s| s == mode))
            && value["observation_lifetime"] == "process_session" && value["automatic_retry"] == false).then_some(cap)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct WorkIdentity {
    pub kind: String, pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub role_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub workload_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub original_session_id: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Observation {
    #[serde(skip_serializing_if = "Option::is_none")] pub discussion: Option<Value>,
    pub observation_id: String,
    pub origin: String,
    #[serde(deserialize_with = "nullable_submission")] pub submission_request_id: Option<u64>,
    pub run_mode: String, pub state: String, pub admission: String,
    pub work_id: Option<WorkIdentity>, pub execution_id: String, pub event_id: u64, pub started_event_id: u64,
    #[serde(skip_serializing_if = "Option::is_none")] pub interruption_event_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")] pub termination_action: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub operation_id: Option<String>,
    pub terminal: bool, pub outcome: String, pub code: String, pub owner: String, pub owner_revision: u64,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub result: Option<Value>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TaskOperation {
    pub operation_id: String, pub kind: String, pub outcome: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub published_revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub task_workload_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub task_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub delegated_settlement: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub failure_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub task_closed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub task_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub retained_task_release_proven: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub first_unproven_effect: Option<String>,
}
impl TaskOperation {
    pub(super) fn read(value: &Value) -> Option<Self> {
        let item: Self = serde_json::from_value(value.clone()).ok()?;
        (!item.operation_id.is_empty() && identifier(&item.operation_id)
            && matches!(item.kind.as_str(), "finalize" | "settle")
            && matches!(item.outcome.as_str(), "pending" | "succeeded" | "failed" | "retained"
                | "cancelled" | "unknown" | "rejected")).then_some(item)
    }
}
fn identifier(value: &str) -> bool {
    value.len() <= 256 && !value.chars().any(char::is_control)
}
const MAX_EVENT: u64 = 9_007_199_254_740_991;
fn nullable_submission<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<u64>, D::Error> {
    Option::<u64>::deserialize(value)
}
fn observation_identity(value: &str) -> bool {
    value.split_once(':').is_some_and(|(origin, id)| matches!(origin, "api" | "terminal")
        && id.parse::<u64>().is_ok_and(|number| number > 0 && number <= MAX_EVENT && number.to_string() == id))
}
fn valid_code(value: &str) -> bool {
    value.len() <= 96 && value.bytes().next().is_some_and(|b| b.is_ascii_uppercase())
        && value.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}
fn valid_discussion(value: &Value) -> bool {
    let incorporated = match value["state"].as_str() {
        Some("incorporated") => true,
        Some("pending" | "failed" | "interrupted" | "rejected" | "unknown") => false,
        _ => return false,
    };
    value["code"].as_str().is_some_and(|code| code.is_empty() || valid_code(code))
        && (value["target"].is_null() || value["target"].is_object())
        && ["domain", "operation"].iter().all(|key| value[*key].is_null() || value[*key].is_string())
        && if incorporated {
            value["target"].is_object() && value["domain"].is_string() && value["operation"].is_string()
                && super::run::checkpoint_id(&value["discussion_run_id"])
        } else {
            value["discussion_run_id"].is_null()
        }
}

impl Observation {
    fn valid(&self) -> bool {
        RUN_MODES.contains(&self.run_mode.as_str()) && self.valid_envelope()
    }
    pub(super) fn valid_envelope(&self) -> bool {
        if let Some(discussion) = &self.discussion {
            if self.origin != "api" || !matches!(self.run_mode.as_str(), "design-run" | "art-run" | "language-run")
                || !valid_discussion(discussion) { return false; }
        }
        let identity = match (self.observation_id.as_str(), self.origin.as_str(), self.submission_request_id) {
            (observation, "api", Some(id)) => id > 0 && id <= MAX_EVENT && observation == format!("api:{id}"),
            (observation, "terminal", None) => observation.starts_with("terminal:") && observation_identity(observation),
            _ => false,
        };
        let issue_input = self.run_mode == "issue-run"
            && self.work_id.as_ref().is_some_and(|work| work.kind == "issue_input");
        let input = self.work_id.as_ref().is_some_and(|work| matches!(
            (work.kind.as_str(), self.run_mode.as_str()),
            ("direct_input", "direct-run" | "pure-direct-run") | ("task_input", "task-run")
            | ("dialogue_input", "subagent-run" | "design-run" | "art-run" | "language-run")
        ));
        let valid_state = if issue_input {
            self.started_event_id == 0 && matches!(
                (self.state.as_str(), self.admission.as_str(), self.outcome.as_str(), self.terminal),
                ("pending", "pending", "pending", false) | ("delivered", "admitted", "succeeded", true)
                | ("rejected", "rejected", "rejected", true) | ("unknown", "unknown", "unknown", false)
            )
        } else if input {
            self.started_event_id == 0 && self.admission == "admitted" && matches!(
                (self.state.as_str(), self.outcome.as_str(), self.terminal),
                ("accepted" | "pending" | "delivered", "pending", false) | ("delivered", "succeeded", true)
                | ("uncertain" | "unknown", "unknown", false) | ("rejected", "rejected", true)
            )
        } else {
            ["dispatching", "instruction_admitted", "execution_started", "active", "suspended", "incomplete",
                "succeeded", "failed", "interrupted", "unknown", "rejected"].contains(&self.state.as_str())
        };
        identity && self.event_id > 0 && self.event_id <= MAX_EVENT && self.owner_revision <= MAX_EVENT
            && self.interruption_event_id.is_none_or(|id| id <= self.event_id)
            && self.termination_action.as_deref().is_none_or(identifier)
            && self.operation_id.as_deref().is_none_or(identifier)
            && self.started_event_id <= self.event_id && !self.run_mode.is_empty() && identifier(&self.run_mode)
            && valid_state
            && ["pending", "admitted", "rejected", "unknown"].contains(&self.admission.as_str())
            && ["pending", "succeeded", "failed", "interrupted", "incomplete", "unknown", "rejected"].contains(&self.outcome.as_str())
            && (self.code.is_empty() || valid_code(&self.code)) && identifier(&self.execution_id) && identifier(&self.owner)
            && self.work_id.as_ref().is_none_or(|work| (!RUN_MODES.contains(&self.run_mode.as_str())
                || input || issue_input || ["direct_turn", "task", "issue", "subagent_turn"].contains(&work.kind.as_str()))
                && !work.kind.is_empty() && identifier(&work.kind) && !work.id.is_empty() && identifier(&work.id)
                && [&work.role_id, &work.workload_name, &work.original_session_id].iter()
                    .all(|value| value.as_ref().is_none_or(|text| identifier(text))))
            && (self.started_event_id == 0 || self.admission == "admitted")
            && self.result.as_ref().is_none_or(|result| result.is_object())
            && (!self.terminal || self.outcome != "pending")
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct HistoryItem {
    pub sequence: u64, pub kind: String, pub style: String, pub text: String,
    pub final_fragment: bool, pub terminate_line: bool,
    #[serde(skip_serializing_if = "Option::is_none")] pub content_id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub execution_id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub image_id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub reference_id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub start_offset: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub end_offset: Option<Value>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Response {
    #[serde(skip_serializing_if = "Option::is_none")] pub reference_contexts: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub items: Option<Vec<HistoryItem>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub coverage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub next_cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub receipt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub work: Option<Observation>,
    #[serde(skip_serializing_if = "Option::is_none")] pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub outcome_unknown: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub works: Option<Vec<Observation>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub has_more: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub next_after_event_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")] pub latest_event_id: Option<u64>,
}
impl Response {
    fn validate_page(&self, after: u64, limit: u32) -> Result<(), &'static str> {
        let (Some(works), Some(more), Some(next), Some(latest)) =
            (&self.works, self.has_more, self.next_after_event_id, self.latest_event_id)
            else { return Err("Missing work page"); };
        let mut previous = after;
        let valid = works.len() <= limit as usize && works.iter().all(|work| {
            let ordered = work.event_id > previous && work.event_id <= latest;
            previous = work.event_id;
            ordered && work.valid_envelope()
        });
        if !valid || latest > MAX_EVENT || latest < after || next < previous
            || (more && (works.is_empty() || next != previous || next >= latest)) || (!more && next != latest) {
            return Err("Malformed work page cursor");
        }
        Ok(())
    }
}
