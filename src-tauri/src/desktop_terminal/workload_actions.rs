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

impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::Reissue { .. } => "workload.reissue", Self::Settle { .. } => "workload.settle" }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let (version, evidence, identity_valid) = match self {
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
        cap.operations.retain(|op| matches!(op.as_str(), "workload.reissue" | "workload.settle"));
        (cap.version == 1 && !cap.operations.is_empty()).then_some(cap)
    }
}
