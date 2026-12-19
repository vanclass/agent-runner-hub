//! Language Run is a Product feature. Never forward caller-supplied envelope fields.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Capability {
    version: u32,
    operations: Vec<String>,
    pub(super) domains: Vec<String>,
    subjects: Vec<String>,
    details: Vec<String>,
    decisions: Vec<String>,
}
impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let cap: Self = serde_json::from_value(value.clone()).ok()?;
        (cap.version == 1 && value["automatic_retry"] == false && value["run_mode"] == "language-run")
            .then_some(cap)
    }
    pub fn supports(&self, request: &Request) -> bool {
        let choices = match request.operation() {
            "language.detail" => &self.details,
            "language.subject" => &self.subjects,
            "language.run" => &self.decisions,
            op => return self.operations.iter().any(|v| v == op),
        };
        self.operations.iter().any(|op| op == request.operation())
            && choices.iter().any(|v| request.0["action"] == *v)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Request(Value);
impl Request {
    pub fn operation(&self) -> &'static str {
        match self.0["operation"].as_str() {
            Some("language.product") => "language.product",
            Some("language.bind") => "language.bind",
            Some("language.subject") => "language.subject",
            Some("language.detail") => "language.detail",
            Some("language.run") => "language.run",
            Some("language.resume") => "language.resume",
            Some("language.leave") => "language.leave",
            _ => "",
        }
    }
    pub fn validate(&self) -> Result<(), &'static str> {
        let v = &self.0;
        let invalid = Err("INVALID_LANGUAGE_REQUEST");
        let action = v["action"].as_str().unwrap_or("");
        let fields = match self.operation() {
            "language.product" => "project product",
            "language.bind" => "project product product_id binding",
            "language.leave" | "language.resume" => "checkpoint",
            "language.detail" if matches!(action, "response" | "summary" | "exact" | "review") =>
                "checkpoint action offset",
            "language.run" if matches!(action, "approve" | "reject" | "withdraw" | "renew") =>
                "checkpoint action",
            "language.subject" => match action {
                "list" if v.get("product").is_some() => "checkpoint action offset product",
                "list" => "checkpoint action offset",
                "inspect" | "exact" => "checkpoint action offset id",
                "new" if v["domain"] == "system" => "checkpoint action domain name",
                "modify" => "checkpoint action id",
                "rename" | "fresh" => "checkpoint action id name",
                "copy" => "checkpoint action product id name",
                _ => return invalid,
            },
            _ => return invalid,
        };
        let mut keys: Vec<_> = fields.split_whitespace().collect();
        if matches!(action, "new" | "fresh" | "copy") && v.get("subdomain").is_some() {
            keys.extend(["subdomain", "reason"]);
        }
        if v["api_version"] != 1 || v.as_object().is_none_or(|map| map.len() != keys.len() + 2)
            || !keys.iter().all(|&key| if key == "offset" { v[key].is_u64() }
                else { v[key].as_str().is_some_and(|s| !s.trim().is_empty() && !s.contains('\0')) }) {
            return invalid;
        }
        Ok(())
    }
    pub fn response(&self, packet: &Value) -> Result<Value, &'static str> {
        if packet["status"] == "accepted" && (packet["phase"] != "completed" || match self.operation() {
            "language.product" => !packet["target"].is_object(),
            "language.leave" => !packet["run_mode"].is_string(),
            _ => !packet["language_run"].is_object(),
        }) {
            return Err("Missing Language result");
        }
        let mut fields = serde_json::Map::new();
        for key in ["target", "language_run", "document", "publication", "owner_status", "reason", "run_mode"] {
            if let Some(value) = packet.get(key) { fields.insert(key.to_owned(), value.clone()); }
        }
        Ok(Value::Object(fields))
    }
}
