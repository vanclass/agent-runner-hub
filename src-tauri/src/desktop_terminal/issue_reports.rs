use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability { version: u32, pub operations: Vec<String> }

impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let mut cap: Self = serde_json::from_value(value.clone()).ok()?;
        cap.operations.retain(|op| matches!(op.as_str(), "issue_reports.list" | "issue_reports.read"));
        (cap.version == 1 && !cap.operations.is_empty()).then_some(cap)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Page { run_mode: String, issue_run_id: String }

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "issue_reports.list")]
    List { api_version: u32, page: Page, offset: u64 },
    #[serde(rename = "issue_reports.read")]
    Read { api_version: u32, page: Page, offset: u64, purpose: String, report_id: String, sha256: String },
}

impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::List { .. } => "issue_reports.list", Self::Read { .. } => "issue_reports.read" }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let page = match self {
            Self::List { api_version: 1, page, .. } => page,
            Self::Read { api_version: 1, page, offset, purpose, report_id, sha256 }
                if matches!(purpose.as_str(), "interim" | "final") && !report_id.trim().is_empty()
                && (if *offset == 0 { sha256.is_empty() } else {
                    sha256.len() == 64 && sha256.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                }) => page,
            _ => return Err("Invalid report selector"),
        };
        if page.run_mode != "issue-run" || page.issue_run_id.trim().is_empty() {
            return Err("Invalid IssueRun page");
        }
        Ok(())
    }

    pub fn response(&self, packet: &Value) -> Result<Value, String> {
        let mut body = super::workload_actions::workload_diagnostics(packet);
        if packet["status"] != "accepted" { return Ok(body); }
        let fields: &[&str] = match self {
            Self::List { page, .. } if packet["page"] == serde_json::json!(page) =>
                &["page", "reports", "diagnostics", "coverage", "total_count", "unaccepted_interim_count",
                  "issue_status", "completion_status", "final_report_status", "next_offset"],
            Self::Read { page, purpose, report_id, offset, sha256, .. }
                if packet["report"]["page"] == serde_json::json!(page)
                && packet["report"]["purpose"] == *purpose && packet["report"]["report_id"] == *report_id
                && packet["offset"] == *offset && (sha256.is_empty() || packet["sha256"] == *sha256) =>
                &["report", "offset", "sha256", "total_bytes", "data_base64", "next_offset"],
            _ => return Err("Report selection changed".into()),
        };
        for &field in fields {
            body[field] = packet.get(field).ok_or("Missing report field")?.clone();
        }
        Ok(body)
    }
}
