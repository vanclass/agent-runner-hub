//! Presentation v1 pull requests; no command/feature completion records.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::mpsc::Sender;

pub type Completion = Sender<Result<Value, String>>;
pub struct Delivery { pub request: Request, pub completion: Option<Completion> }
impl Delivery {
    pub fn settle(&mut self, result: Result<Value, String>) {
        if let Some(completion) = self.completion.take() { let _ = completion.send(result); }
    }
}
impl super::Protocol {
    pub(super) fn expire_presentations(&mut self) {
        for pending in self.pending.values_mut() {
            if pending.started.elapsed() >= super::geometry::LEASE {
                if let Some(completion) = pending.geometry.take() {
                    let _ = completion.send(Err("Terminal geometry request timed out".into()));
                }
            }
            if pending.started.elapsed() > super::COMPLETION_TIMEOUT {
                if let Some(delivery) = &mut pending.presentation {
                    delivery.settle(Err("Presentation timed out; coverage is unverified".into()));
                }
            }
        }
    }
    pub(super) fn has_unsettled_requests(&self) -> bool {
        self.pending.values().any(|p| if p.kind == super::RequestKind::Geometry {
            p.geometry.is_some()
        } else {
            p.presentation.as_ref().is_none_or(|d| d.completion.is_some())
        })
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "presentation.subscribe")]
    Subscribe { api_version: u64, types: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        structured_activity_version: Option<u64> },
    #[serde(rename = "presentation.activity_page")]
    Page { api_version: u64, subscription_id: String, stream_id: String, sync_id: String, offset: u64 },
    #[serde(rename = "presentation.activity_sync")]
    Sync { api_version: u64, subscription_id: String, stream_id: String },
    #[serde(rename = "presentation.activity_ack")]
    Ack { api_version: u64, subscription_id: String, stream_id: String, sync_id: String,
        through_sequence: u64, synchronized: bool,
        #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "visual_flag")]
        presentation_ready: Option<bool> },
    #[serde(rename = "presentation.read")]
    Read { api_version: u64, subscription_id: String, after_sequence: u64,
        #[serde(skip_serializing_if = "Option::is_none")] reference_context_version: Option<u8> },
    #[serde(rename = "presentation.unsubscribe")]
    Unsubscribe { api_version: u64, subscription_id: String },
}
#[path = "structured_activity.rs"]
pub(super) mod activity;
fn visual_flag<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<bool>, D::Error> {
    bool::deserialize(input).map(Some)
}

impl Request {
    pub(super) fn visual(&self) -> bool {
        matches!(self, Self::Ack { presentation_ready: Some(_), .. })
    }
    pub(super) fn structured(&self) -> bool {
        matches!(self, Self::Subscribe { structured_activity_version: Some(_), .. }
            | Self::Page { .. } | Self::Sync { .. } | Self::Ack { .. })
    }
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid = match self {
            Self::Page { api_version, subscription_id, stream_id, sync_id, offset } =>
                *api_version == 1 && identity(subscription_id) && identity(stream_id) && identity(sync_id)
                    && *offset < activity::MAX_NODES,
            Self::Sync { api_version, subscription_id, stream_id } =>
                *api_version == 1 && identity(subscription_id) && identity(stream_id),
            Self::Ack { api_version, subscription_id, stream_id, sync_id, through_sequence, .. } =>
                *api_version == 1 && identity(subscription_id) && identity(stream_id) && identity(sync_id)
                    && *through_sequence <= activity::MAX_SAFE,
            Self::Subscribe { api_version, types, structured_activity_version } => {
                let has = |kind: &str| types.iter().any(|value| value == kind);
                *api_version == 1 && has("log") && structured_activity_version.is_none_or(|v| matches!(v, 1 | 2))
                    && (has("work") || has("activity"))
                    && (!has("content") || has("work"))
                    && types.len() == 1 + usize::from(has("work")) + usize::from(has("activity"))
                        + usize::from(has("content"))
            }
            Self::Read { api_version, subscription_id, reference_context_version, .. } =>
                *api_version == 1 && identity(subscription_id) && reference_context_version.is_none_or(|v| v == 1),
            Self::Unsubscribe { api_version, subscription_id } => *api_version == 1 && identity(subscription_id),
        };
        if valid { Ok(()) } else { Err("Invalid presentation request") }
    }
    pub fn response(&self, packet: &Value, schema: u64) -> Result<Value, String> {
        if packet["status"] != "accepted" || packet["outcome_unknown"] == true {
            return Err(format!("Presentation request rejected: {}", super::result_code(packet).unwrap_or_default()));
        }
        if let Self::Unsubscribe { .. } = self {
            return if packet["unsubscribed"] == true { Ok(json!({"unsubscribed":true})) }
                else { Err("Invalid presentation release".into()) };
        }
        match self {
            Self::Page { subscription_id, stream_id, .. } | Self::Sync { subscription_id, stream_id, .. }
            | Self::Ack { subscription_id, stream_id, .. } => {
                if packet["subscription_id"] != *subscription_id || packet["stream_id"] != *stream_id {
                    return Err("Activity binding changed".into());
                }
                let mut reply = json!({"subscription_id":subscription_id, "stream_id":stream_id});
                if matches!(self, Self::Ack { .. }) {
                    reply["ready"] = packet["ready"].as_bool().ok_or("Invalid Activity acknowledgement")?.into();
                    if self.visual() {
                        reply["presenting"] = packet["presenting"].as_bool().ok_or("Invalid presentation grant")?.into();
                    }
                } else {
                    let page = &packet["structured_activity"];
                    if !activity::page(page, schema) || matches!(self, Self::Page { sync_id, offset, .. }
                        if page["sync_id"] != *sync_id || page["offset"] != *offset) {
                        return Err("Invalid Activity page".into());
                    }
                    reply["structured_activity"] = page.clone();
                }
                return Ok(reply);
            }
            _ => {}
        }
        if packet["api_version"] != 1 || !packet["stream_id"].as_str().is_some_and(identity)
            || !packet["subscription_id"].as_str().is_some_and(identity) {
            return Err("Invalid presentation identity".into());
        }
        if let Self::Read { subscription_id, .. } = self {
            if packet["subscription_id"] != *subscription_id { return Err("Presentation subscription changed".into()); }
        }
        let fields: &[&str] = match self {
            Self::Subscribe { .. } => &["api_version", "stream_id", "subscription_id", "snapshot_sequence", "activities", "closed", "first_sequence"],
            _ => &["api_version", "stream_id", "subscription_id", "events", "reference_contexts", "next_sequence", "through_sequence", "caught_up", "coverage", "missing_range", "closed"],
        };
        // Never expose the authenticated envelope (or private pipe identity) to the WebView.
        let mut reply = Value::Object(fields.iter().map(|key| ((*key).into(), packet[*key].clone())).collect());
        let data = &packet["structured_activity"];
        if self.structured() && activity::page(data, schema) && data["snapshot_sequence"] == packet["snapshot_sequence"] {
            reply["structured_activity"] = data.clone();
        } else if matches!(self, Self::Read { .. }) {
            activity::project_read(data, &mut reply, schema);
        }
        Ok(reply)
    }
}
fn identity(value: &str) -> bool { value.len() == 32 && value.bytes().all(|b| b.is_ascii_hexdigit()) }
pub fn supported(cap: &Value) -> bool {
    cap["version"] == 1 && cap["delivery"] == "pull" && cap["read_only"] == true
        && cap["lifetime"] == "process_session"
        && ["presentation.subscribe", "presentation.read", "presentation.unsubscribe"].iter().all(|op|
            cap["operations"].as_array().is_some_and(|ops| ops.contains(&json!(op))))
}
