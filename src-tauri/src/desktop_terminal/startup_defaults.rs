use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability {
    version: u32,
    operations: Vec<String>,
    global_settings: Vec<String>,
    provider_settings: Vec<String>,
    run_modes: Vec<String>,
}

impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let cap: Self = serde_json::from_value(value.clone()).ok()?;
        (cap.version == 1 && cap.operations.iter().any(|op| op == "startup_defaults.inspect")).then_some(cap)
    }

    pub fn supports(&self, request: &Request) -> bool {
        let settings = if request.agent_id.is_some() { &self.provider_settings } else { &self.global_settings };
        self.operations.iter().any(|op| op == request.operation()) && settings.contains(&request.setting)
            && (request.setting != "run_mode" || request.value.as_ref().map_or(true, |v| self.run_modes.contains(v)))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    operation: String,
    api_version: u32,
    setting: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<String>,
}

impl Request {
    pub fn operation(&self) -> &'static str {
        match self.operation.as_str() {
            "startup_defaults.inspect" => "startup_defaults.inspect",
            "startup_defaults.set" => "startup_defaults.set",
            _ => "",
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let scoped = match self.setting.as_str() {
            "provider" | "run_mode" => false,
            "account" | "model" | "reasoning_effort" | "service_tier" => true,
            _ => return Err("Invalid startup setting"),
        };
        let write = self.operation() == "startup_defaults.set";
        if self.api_version != 1 || self.operation().is_empty() || scoped != self.agent_id.is_some()
            || write != self.revision.is_some() || write != self.value.is_some()
            || self.reasoning_effort.is_some() && (!write || self.setting != "model")
            || [&self.agent_id, &self.revision, &self.value, &self.reasoning_effort].into_iter()
                .any(|field| field.as_ref().is_some_and(|s| s.trim().is_empty())) {
            return Err("Invalid startup default request");
        }
        Ok(())
    }

    pub fn response(&self, packet: &Value) -> Result<Response, &'static str> {
        let reply: Response = serde_json::from_value(packet.clone()).map_err(|_| "Invalid startup reply")?;
        let saved = &reply.saved;
        let valid = match self.setting.as_str() {
            "model" | "reasoning_effort" => saved["model"].is_string() && saved["reasoning_effort"].is_string(),
            "account" => saved.is_null() || saved.is_string(),
            "service_tier" => matches!(saved.as_str(), Some("default" | "fast")),
            _ => saved.is_string(),
        };
        if packet["phase"] != "completed" || reply.api_version != 1 || reply.setting != self.setting
            || packet.get("agent_id").is_none() || reply.agent_id != self.agent_id
            || (reply.status == "accepted" && (!valid || packet.get("saved").is_none()
                || reply.revision.as_deref().unwrap_or("").is_empty()
                || self.value.is_some() != reply.changed.is_some())) {
            return Err("Unverified startup reply");
        }
        Ok(reply)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Response {
    api_version: u32,
    session_id: String,
    setting: String,
    agent_id: Option<String>,
    status: String,
    code: Option<String>,
    revision: Option<String>,
    #[serde(default)]
    saved: Value,
    changed: Option<bool>,
    warning: Option<AccountWarning>,
    actual_result: Option<String>,
    recommended_next_action: Option<String>,
    reasoning_efforts: Option<Vec<String>>,
    outcome_unknown: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct AccountWarning {
    warning_code: String,
    actual_result: String,
    recommended_next_action: String,
}
