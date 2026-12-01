// The Runner Local Control v1 geometry extension uses the same authenticated envelope.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

pub const LEASE: Duration = Duration::from_secs(5);
const OPERATIONS: [&str; 5] = ["terminal_geometry.prepare", "terminal_geometry.apply",
    "terminal_geometry.status", "terminal_geometry.finish", "terminal_geometry.cancel"];

pub fn supported(capability: &Value) -> bool {
    capability["version"] == 1 && capability["operations"].as_array()
        .is_some_and(|ops| OPERATIONS.iter().all(|operation| ops.contains(&json!(operation))))
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "terminal_geometry.prepare")]
    Prepare { old_rows: u16, old_columns: u16, rows: u16, columns: u16 },
    #[serde(rename = "terminal_geometry.apply")]
    Apply { transition: String, #[serde(skip_serializing)] rows: u16, #[serde(skip_serializing)] columns: u16 },
    #[serde(rename = "terminal_geometry.status")]
    Status { transition: String },
    #[serde(rename = "terminal_geometry.finish")]
    Finish { transition: String, rows: u16, columns: u16 },
    #[serde(rename = "terminal_geometry.cancel")]
    Cancel { transition: String },
}

pub fn response(packet: &Value) -> Result<Value, String> {
    if packet["phase"] != "completed" || packet["outcome_unknown"] == true {
        return Err("Runner terminal geometry response is unconfirmed".into());
    }
    // The authenticated identity remains native-only.
    Ok(json!({ "status": packet["status"], "code": super::result_code(packet),
        "transition": packet["transition"], "transition_phase": packet["transition_phase"],
        "remaining_ms": packet["remaining_ms"], "native_rows": packet["native_rows"],
        "native_columns": packet["native_columns"] }))
}
