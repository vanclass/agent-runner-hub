//! Exact selected Reissue and Settlement requests on Local Control.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    owner: String,
    project: String,
}

impl Target {
    pub fn valid(&self) -> bool {
        match self.owner.as_str() {
            "Workspace" => self.project == "agent-workspace",
            "Project" => !self.project.is_empty(),
            _ => false,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "workload.finalize.inspect")]
    InspectFinalize { api_version: u32, #[serde(skip_serializing)] connection_generation: u64 },
    #[serde(rename = "workload.finalize")]
    Finalize { api_version: u32, #[serde(skip_serializing)] connection_generation: u64,
        approved: bool, selection: FinalizeSelection },
    #[serde(rename = "workload.reissue")]
    Reissue { api_version: u32, selection: IssueSelection },
    #[serde(rename = "workload.settle")]
    Settle { api_version: u32, selection: SettlementSelection, project: Target },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct IssueSelection { issue_run_id: String, evidence: String }

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SettlementSelection { candidate_id: String, evidence: String }

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FinalizeSelection {
    session_id: String, task_number: String, task_workload_id: String, evidence: String,
}

impl FinalizeSelection {
    fn valid(&self) -> bool {
        [&self.session_id, &self.task_number, &self.task_workload_id, &self.evidence]
            .into_iter().all(|s| !s.trim().is_empty())
    }
}

pub(super) fn workload_diagnostics(packet: &Value) -> Value {
    let fields = ["failure_code", "failed_step", "failed_check", "step", "stage", "operation", "expected_result",
        "actual_result", "expected_condition", "failure_detail", "first_unproven_effect", "child_code",
        "child_operation", "child_reason", "recommended_next_action", "path", "relevant_path", "identity",
        "profile_id", "resource_request_id", "receipt", "window_return_code", "exception_type", "owner", "condition"];
    let mut body = Value::Object(fields.into_iter().filter_map(|key|
        packet[key].as_str().map(|text| (key.into(), Value::from(text)))).collect());
    if let Some(items) = packet["secondary_diagnostics"].as_array() {
        body["secondary_diagnostics"] = Value::Array(items.iter().map(workload_diagnostics).collect());
    }
    body
}

impl Request {
    pub fn matches_connection(&self, generation: u64, session: &str) -> bool {
        match self {
            Self::InspectFinalize { connection_generation, .. } => *connection_generation == generation,
            Self::Finalize { connection_generation, selection, .. } =>
                *connection_generation == generation && selection.session_id == session,
            _ => true,
        }
    }

    pub fn operation(&self) -> &'static str {
        match self {
            Self::InspectFinalize { .. } => "workload.finalize.inspect",
            Self::Finalize { .. } => "workload.finalize",
            Self::Reissue { .. } => "workload.reissue",
            Self::Settle { .. } => "workload.settle",
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let (version, evidence, identity_valid) = match self {
            Self::InspectFinalize { api_version, .. } => return (*api_version == 1)
                .then_some(()).ok_or("INVALID_FINALIZE_INSPECTION"),
            Self::Finalize { api_version, approved, selection, .. } =>
                return (*api_version == 1 && *approved && selection.valid())
                    .then_some(()).ok_or("INVALID_FINALIZE_APPROVAL"),
            Self::Reissue { api_version, selection } => (api_version, &selection.evidence,
                selection.issue_run_id.strip_prefix("ir-").is_some_and(|n|
                    !n.is_empty() && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit()))),
            Self::Settle { api_version, selection, project } =>
                (api_version, &selection.evidence, !selection.candidate_id.is_empty() && project.valid()),
        };
        if *version == 1 && identity_valid && evidence.len() == 64
            && evidence.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            Ok(())
        } else {
            Err("INVALID_WORKLOAD_ACTION_REQUEST")
        }
    }

    pub fn response(&self, packet: &Value) -> Result<Value, &'static str> {
        if packet["phase"] != "completed" && packet["status"] == "rejected" {
            return Ok(Value::Null);
        }
        if matches!(self, Self::InspectFinalize { .. } | Self::Finalize { .. }) {
            let mut body = workload_diagnostics(packet);
            if packet["status"] == "rejected" && packet.get("task_operation").is_none() {
                return Ok(body);
            }
            if packet["phase"] != "completed" { return Err("Incomplete Finalize receipt"); }
            if let Self::Finalize { selection, .. } = self {
                let item = super::work::TaskOperation::read(&packet["task_operation"])
                    .filter(|op| op.kind == "finalize"
                        && op.task_number.as_ref().is_none_or(|n| n == &selection.task_number)
                        && op.task_workload_id.as_ref().is_none_or(|id| id == &selection.task_workload_id))
                    .ok_or("Unverified Finalize receipt")?;
                body["task_operation"] = serde_json::json!(item);
                body["owner_status"] = packet["owner_status"].clone();
                return Ok(body);
            }
            let selection: FinalizeSelection = serde_json::from_value(packet["selection"].clone())
                .map_err(|_| "Invalid Finalize selection")?;
            if !selection.valid() { return Err("Empty Finalize selection"); }
            return Ok(serde_json::json!({"selection": selection}));
        }
        let fields = serde_json::to_value(self).map_err(|_| "Unverified workload request")?;
        if packet["phase"] != "completed" || packet["selection"] != fields["selection"]
            || !packet["outcome_unknown"].is_boolean() || !packet["owner_status"].is_string() {
            return Err("Unverified workload receipt");
        }
        let allowed = ["owner_status", "selection", "outcome_unknown", "original_issue_run_id",
            "new_issue_run_id", "issue_run_id", "task_number", "exec_run_id", "execution_id",
            "suspension_id", "outcome", "execution_outcome", "run_mode", "user_input_required",
            "worktree_absent", "first_unproven_effect", "message", "step", "operation",
            "actual_result", "recommended_next_action", "retained_reason", "worktree_name",
            "workspace_statuses", "diagnostics", "reissue_diagnostics", "diagnostics_omitted"];
        let mut body = Value::Object(allowed.into_iter()
            .filter_map(|field| packet.get(field).map(|value| (field.to_owned(), value.clone())))
            .collect::<Map<_, _>>());
        if let Self::Settle { .. } = self {
            if let Some(operation) = super::work::TaskOperation::read(&packet["task_operation"]) {
                body["task_operation"] = serde_json::json!(operation);
            }
        }
        Ok(body)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability { pub version: u32, pub operations: Vec<String> }

impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let mut cap: Self = serde_json::from_value(value.clone()).ok()?;
        cap.operations.retain(|op| matches!(op.as_str(), "workload.reissue" | "workload.settle"
            | "workload.finalize.inspect" | "workload.finalize"));
        (cap.version == 1 && !cap.operations.is_empty()).then_some(cap)
    }
}
