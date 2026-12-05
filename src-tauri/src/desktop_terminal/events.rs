use super::{Activity, Protocol, RequestKind, account_usage};
use serde::Serialize;
use serde_json::{Value, json};

const TOPICS: &[(&str, &str, &str)] = &[
    ("runner.observation.changed", "runner", "observation"),
    ("work.changed", "runner", "work"),
    ("recovery.changed", "runner", "recovery"),
    ("generated_images.changed", "runner", "generated_images"),
    ("brief.changed", "runner", "brief"),
    ("run.changed", "runner", "run"),
    (account_usage::TOPIC, "runner", "account"),
];

#[derive(Clone, Debug, Serialize)]
pub struct Notification {
    pub topic: String,
    pub payload: Value,
}

fn payload_for(topic: &str, payload: &Value) -> Option<Value> {
    const SAFE_INTEGER: u64 = 9_007_199_254_740_991;
    let positive = |v: &Value| v.as_u64().is_some_and(|n| (1..=SAFE_INTEGER).contains(&n));
    match topic {
        account_usage::TOPIC => account_usage::project(payload),
        "recovery.changed" => super::recovery::Response::connected_event(payload),
        "work.changed" => {
            let action = payload["change"].as_str()?;
            let work: super::work::Observation = serde_json::from_value(payload["work"].clone()).ok()?;
            (matches!(action, "created" | "updated") && work.valid_envelope())
                .then(|| json!({"change":action, "work":work}))
        }
        "run.changed" => {
            let run: super::run::Observation = serde_json::from_value(payload["run"].clone()).ok()?;
            (run.revision.is_some() && run.valid()).then(|| json!({"run":run}))
        }
        "brief.changed" => {
            let action = payload["action"].as_str()?;
            let request = payload.get("staging_request_id");
            (matches!(action, "staged" | "consumed" | "cleared") && positive(&payload["revision"])
                && payload["count"].as_u64().is_some_and(|n| n <= SAFE_INTEGER)
                && request.is_none_or(positive)).then(|| payload.clone())
        }
        _ => None,
    }
}

#[derive(Default)]
pub(super) struct Delivery {
    discovered: bool,
    topics: Vec<String>,
    pending: Option<u64>,
    active: Option<u64>,
    sequence: u64,
    subscribe: bool,
    observe: bool,
    retried: bool,
}

impl Protocol {
    pub(super) fn discover_events(&mut self, capabilities: &Value) {
        if self.events.discovered { return; }
        self.events.discovered = true;
        let capability = &capabilities["event_delivery"];
        if capability["version"] != 1 { return; }
        self.events.topics = TOPICS.iter().filter(|(topic, kind, owner)|
            capability["event_types"][*topic] == json!({"kind":kind, "owner":owner}))
            .map(|(topic, _, _)| (*topic).into()).collect();
        self.events.subscribe = !self.events.topics.is_empty();
        if self.events.subscribe {
            self.snapshot.state = "connecting".into();
            self.snapshot.observation_current = false;
        }
    }

    pub(super) fn follow_up(&mut self, key: &str) -> Result<Option<Vec<u8>>, &'static str> {
        if self.connection.is_none() || self.recovering_direct() || self.pending.len() >= 32 {
            return Ok(None);
        }
        if self.events.subscribe {
            let fields = json!({"operation":"events.subscribe", "api_version":1,
                "event_types":self.events.topics});
            let bytes = self.request_fields(None, None, Some(fields), key)?;
            self.pending.get_mut(&self.next).unwrap().kind = RequestKind::Subscribe;
            self.events.subscribe = false;
            self.events.pending = Some(self.next);
            return Ok(Some(bytes));
        }
        if self.events.observe && self.events.pending.is_none()
            && !self.pending.values().any(|request| request.kind == RequestKind::Observe && !request.completion_expired) {
            return self.request(None, key).map(Some);
        }
        Ok(None)
    }

    pub(super) fn start_observation(&mut self) {
        self.events.observe = false;
    }

    pub(super) fn schedule_observation(&mut self) {
        self.events.observe = true;
        self.snapshot.observation_current = false;
    }

    pub(super) fn complete_observation(&mut self) {
        self.snapshot.observation_current = !self.events.observe && self.snapshot.observation.is_some();
        if self.snapshot.observation_current && self.events.active.is_some() {
            self.events.retried = false;
            self.snapshot.delivery_incomplete = false;
        }
    }

    pub(super) fn subscription_reply(&mut self, id: u64, packet: &Value) {
        self.events.pending = None;
        if packet["status"] == "accepted" && packet["api_version"] == 1
            && packet["subscription_id"].as_u64() == Some(id)
            && packet["event_types"] == json!(self.events.topics) {
            if self.events.retried {
                // Requests issued before coverage returned cannot seed the new baseline.
                self.observation_request_cutoff = self.next;
            }
            self.events.active = Some(id);
            self.events.sequence = 0;
            self.snapshot.coverage = self.events.topics.clone();
            self.snapshot.subscription = Some(id);
            self.schedule_observation();
        } else if self.snapshot.state == "connecting" {
            self.schedule_observation();
        }
    }

    pub(super) fn notification(&mut self, packet: Value) -> Result<Option<Notification>, &'static str> {
        if !self.identity_matches(&packet) || packet["connection_id"].as_str() != self.connection.as_deref()
            || self.events.active.is_none() || packet["subscription_id"].as_u64() != self.events.active {
            return Ok(None);
        }
        let topic = packet["event_type"].as_str().unwrap_or_default();
        let source = &packet["source"];
        let expected = self.events.sequence.checked_add(1);
        let valid = expected.is_some() && expected == packet["sequence"].as_u64()
            && packet.get("request_id").is_none() && packet.get("key").is_none()
            && self.events.topics.iter().any(|name| name == topic)
            && TOPICS.iter().any(|(name, kind, owner)| *name == topic
                && source == &json!({"kind":kind, "owner":owner}));
        let event = valid.then(|| self.apply_event(topic, &packet["payload"])).flatten();
        let Some(event) = event else {
            self.retire_delivery();
            // Try once until a fresh observation establishes a new baseline.
            self.events.subscribe = !self.events.retried;
            self.events.retried = true;
            return Ok(None);
        };
        self.events.sequence = expected.ok_or("Runner event sequence exhausted")?;
        Ok(event)
    }

    fn apply_event(&mut self, topic: &str, payload: &Value) -> Option<Option<Notification>> {
        if topic == "runner.observation.changed" {
            Self::apply_observation(&mut self.snapshot, &mut self.observed_at, &payload["observation"], false).ok()?;
            self.snapshot.observation_serial += 1;
            self.snapshot.observation_failure = None;
            // Already-transmitted requests may return a view sampled before the event.
            if let Some((&id, _)) = self.pending.iter().rev()
                .find(|(_, request)| self.written_bytes > request.wire_start) {
                self.observation_request_cutoff = self.observation_request_cutoff.max(id);
            }
            self.complete_observation();
            return Some(None);
        }
        #[cfg(windows)]
        if topic == "generated_images.changed" {
            let inventory = super::generated_images::event_inventory(payload, self.image_capability.as_ref()?)?;
            let payload = serde_json::to_value(&inventory).ok()?;
            self.images.publish(inventory);
            return Some(Some(Notification { topic: topic.into(), payload }));
        }
        Some(Some(Notification { topic: topic.into(), payload: payload_for(topic, payload)? }))
    }

    pub(super) fn awaiting_event_coverage(&self) -> bool {
        self.events.retried && self.events.active.is_none()
    }

    pub(super) fn retire_delivery(&mut self) {
        self.snapshot.activity = Activity::Unknown;
        self.observation_request_cutoff = self.next;
        self.snapshot.delivery_incomplete |= self.events.active.is_some();
        self.events.active = None;
        self.events.observe = false;
        self.snapshot.subscription = None;
        self.snapshot.coverage.clear();
        self.snapshot.observation_current = false;
    }
}
