//! Authenticated release of the exact Task or Issue claim selected by the user.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "workload.detach.inspect")]
    Inspect { api_version: u32, #[serde(skip_serializing)] connection_generation: u64 },
    #[serde(rename = "workload.detach")]
    Detach { api_version: u32, #[serde(skip_serializing)] connection_generation: u64, selection: Selection },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Selection { run_mode: String, workload_id: String, claim_id: String }

fn supported_mode(mode: &str) -> bool { matches!(mode, "task-run" | "issue-run") }

impl Selection {
    fn valid(&self) -> bool {
        supported_mode(&self.run_mode) && [&self.workload_id, &self.claim_id].iter()
            .all(|value| !value.is_empty() && value.chars().count() <= 256)
    }
}

impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::Inspect { .. } => "workload.detach.inspect", Self::Detach { .. } => "workload.detach" }
    }

    pub fn connection_generation(&self) -> u64 {
        match self {
            Self::Inspect { connection_generation, .. } | Self::Detach { connection_generation, .. } =>
                *connection_generation,
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let valid = match self {
            Self::Inspect { api_version, .. } => *api_version == 1,
            Self::Detach { api_version, selection, .. } => *api_version == 1 && selection.valid(),
        };
        valid.then_some(()).ok_or("INVALID_WORKLOAD_DETACH_REQUEST")
    }

    pub fn response(&self, packet: &Value) -> Result<Value, &'static str> {
        if packet["phase"].is_null() && packet["status"] == "rejected" {
            return Ok(Value::Null);
        }
        let valid = packet["phase"] == "completed" && match self {
            Self::Inspect { .. } if packet["status"] == "failure" =>
                packet["outcome_unknown"] == false && packet["selection"].is_null(),
            Self::Inspect { .. } => packet["status"] == "accepted" && packet["outcome_unknown"].is_boolean()
                && match packet["available"].as_bool() {
                    Some(true) => serde_json::from_value::<Selection>(packet["selection"].clone())
                        .is_ok_and(|selection| selection.valid()),
                    Some(false) => packet["selection"].is_null(),
                    None => false,
                },
            Self::Detach { selection, .. } => {
                let unknown = packet["outcome_unknown"] == true || packet["detach_status"] == "unknown";
                // The dispatch exception envelope can report uncertainty without echoing a selection.
                if unknown { packet["selection"].is_null() || packet["selection"] == serde_json::json!(selection) }
                else {
                    packet["outcome_unknown"] == false && packet["selection"] == serde_json::json!(selection)
                        && match packet["detach_status"].as_str() {
                            Some("detached") => packet["status"] == "accepted" && packet["owner_status"] == "SUCCESS",
                            Some("not_detached") => packet["owner_status"].is_string(),
                            _ => false,
                        }
                }
            }
        };
        if !valid { return Err("Unverified workload detach receipt"); }
        let mut body = super::workload_actions::workload_diagnostics(packet);
        for field in ["available", "selection", "detach_status", "owner_status", "outcome_unknown"] {
            if let Some(value) = packet.get(field) { body[field] = value.clone(); }
        }
        Ok(body)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability { pub version: u32, pub operations: Vec<String>, pub run_modes: Vec<String> }

impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let mut cap: Self = serde_json::from_value(value.clone()).ok()?;
        cap.operations.retain(|op| matches!(op.as_str(), "workload.detach.inspect" | "workload.detach"));
        cap.run_modes.retain(|mode| supported_mode(mode));
        (cap.version == 1 && value["automatic_retry"] == false
            && cap.operations.iter().any(|op| op == "workload.detach.inspect")
            && cap.operations.iter().any(|op| op == "workload.detach")
            && !cap.run_modes.is_empty()).then_some(cap)
    }

    pub fn supports(&self, request: &Request) -> bool {
        match request {
            Request::Inspect { .. } => true,
            Request::Detach { selection, .. } => self.run_modes.contains(&selection.run_mode),
        }
    }
}
