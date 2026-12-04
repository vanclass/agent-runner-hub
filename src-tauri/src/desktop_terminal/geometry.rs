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

pub fn recovery_supported(capability: &Value) -> bool {
    supported(capability) && capability["operations"].as_array()
        .is_some_and(|ops| ops.contains(&json!("terminal_geometry.recover")))
}

#[derive(Clone, Debug, Deserialize, Serialize)]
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
    #[serde(rename = "terminal_geometry.recover")]
    Recover { transition: String, rows: u16, columns: u16 },
}

#[cfg(windows)]
pub type Dimensions = (u16, u16);

#[cfg(windows)]
#[derive(Clone, Copy, PartialEq)]
pub enum NativeResize {
    Ready,
    NotStarted,
    Submitted { deadline: std::time::Instant },
    Uncertain,
    Applied,
}

#[cfg(windows)]
pub struct NativeTransition {
    pub generation: u64,
    pub token: String,
    pub previous: Dimensions,
    pub target: Dimensions,
    pub resize: NativeResize,
}

#[cfg(windows)]
impl NativeTransition {
    pub fn settle_from_status(&mut self, reply: &Value, now: std::time::Instant) {
        // During the authenticated writer hold, apply has confirmed the distinct
        // previous size and the PTY owner has sent exactly one resize. A target
        // readback in that interval witnesses the change under the exclusive
        // writer contract. After expiry, a matching snapshot alone can't do so.
        if let NativeResize::Submitted { deadline } = self.resize {
            if now < deadline && reply["status"] == "accepted" && reply["transition_phase"] == "applying"
                && self.previous != self.target && Self::readback_matches(reply, self.target) {
                self.resize = NativeResize::Applied;
            }
        }
    }

    pub fn settled_size(&self) -> Option<Dimensions> {
        match self.resize {
            NativeResize::NotStarted => Some(self.previous),
            NativeResize::Applied => Some(self.target),
            _ => None,
        }
    }

    pub fn readback_matches(reply: &Value, (rows, columns): Dimensions) -> bool {
        reply["native_rows"] == rows && reply["native_columns"] == columns
    }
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
