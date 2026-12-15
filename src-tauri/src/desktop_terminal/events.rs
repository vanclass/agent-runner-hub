use super::{Activity, Protocol, RequestKind, account_usage, result_code};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::BTreeSet, time::{Duration, Instant}};

const RETRY_MIN: Duration = Duration::from_millis(250);
const RETRY_MAX: Duration = Duration::from_secs(8);
const UNKNOWN_REFRESH_INTERVAL: Duration = Duration::from_secs(1);

fn retry_deadline(delay: &mut Duration) -> Instant {
    *delay = (*delay * 2).clamp(RETRY_MIN, RETRY_MAX);
    Instant::now() + *delay
}

pub(super) fn fatal_read_failure(packet: &Value) -> bool {
    matches!(result_code(packet).as_deref(), Some("AUTHENTICATION_FAILED" | "SESSION_IDENTITY_MISMATCH"
        | "UNSUPPORTED_VERSION" | "UNSUPPORTED_OPERATION" | "INVALID_REQUEST" | "REQUEST_ID_NOT_INCREASING"))
}

const TOPICS: &[(&str, &str, &str)] = &[
    ("runner.observation.changed", "runner", "observation"),
    ("work.changed", "runner", "work"),
    ("work.operation.changed", "runner", "work"),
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
        "work.operation.changed" => Some(json!({
            "operation": super::work::TaskOperation::read(&payload["operation"])?
        })),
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
enum Subscription {
    #[default]
    Idle,
    Scheduled(Instant),
    Pending(u64),
    Active { id: u64, sequence: u64 },
}

#[derive(Default)]
pub(super) struct Delivery {
    discovered: bool,
    topics: Vec<String>,
    subscription: Subscription,
    subscribe_delay: Duration,
    baseline_required: bool,
    // A reply may have passed events still queued on the same subscription.
    reply_activity: bool,
    baseline_delay: Duration,
    observe_at: Option<Instant>,
    observation_attempt: Option<u64>,
    unknown_retry_used: bool,
    next_unknown_refresh: Option<Instant>,
    retired_reads: BTreeSet<u64>,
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
        if !self.events.topics.is_empty() {
            self.events.subscription = Subscription::Scheduled(Instant::now());
            self.snapshot.state = "connecting".into();
            self.snapshot.observation_current = false;
        }
    }

    pub(super) fn follow_up(&mut self, key: &str, now: Instant) -> Result<Option<Vec<u8>>, &'static str> {
        if self.connection.is_none() || self.snapshot.state == "disconnected"
            || self.recovering_direct() || self.pending.len() >= 32 {
            return Ok(None);
        }
        if matches!(self.events.subscription, Subscription::Scheduled(at) if now >= at) {
            let fields = json!({"operation":"events.subscribe", "api_version":1,
                "event_types":self.events.topics});
            let bytes = self.request_fields(None, None, Some(fields), key)?;
            self.pending.get_mut(&self.next).unwrap().kind = RequestKind::Subscribe;
            self.events.subscription = Subscription::Pending(self.next);
            return Ok(Some(bytes));
        }
        if self.events.observe_at.is_some_and(|at| now >= at) && !self.awaiting_event_coverage()
            && self.pending_observation().is_none() {
            return self.request(None, key).map(Some);
        }
        Ok(None)
    }

    pub(super) fn pending_observation(&self) -> Option<u64> {
        self.pending.iter().find_map(|(&id, request)|
            (request.kind == RequestKind::Observe && !request.completion_expired).then_some(id))
    }

    pub(super) fn start_observation(&mut self) {
        let scheduled = self.events.observe_at.take().is_some();
        if matches!(self.events.subscription, Subscription::Active { .. }) {
            if scheduled || self.events.baseline_required {
                self.events.observation_attempt = Some(self.next);
            }
            self.events.next_unknown_refresh = Some(Instant::now() + UNKNOWN_REFRESH_INTERVAL);
        }
    }

    pub(super) fn cancel_unknown_refresh(&mut self) {
        if matches!(self.events.subscription, Subscription::Active { .. }) && !self.events.baseline_required
            && self.snapshot.activity != Activity::Unknown {
            self.events.observe_at = None;
            self.events.unknown_retry_used = false;
        }
    }

    pub(super) fn schedule_observation(&mut self) {
        self.events.observe_at = Some(Instant::now());
        self.snapshot.observation_current = false;
    }

    pub(super) fn timed_event_observation(&self, id: u64) -> bool {
        self.events.observation_attempt == Some(id)
    }

    pub(super) fn observation_finished(&mut self, id: u64, accepted: bool, superseded: bool) {
        if self.timed_event_observation(id) { self.events.observation_attempt = None; }
        if superseded {
            if self.events.baseline_required && self.events.observe_at.is_none() {
                self.events.observe_at = Some(retry_deadline(&mut self.events.baseline_delay));
            }
            return;
        }
        if accepted {
            self.complete_observation();
        } else if self.events.baseline_required {
            self.events.observe_at = Some(retry_deadline(&mut self.events.baseline_delay));
        }
    }

    fn complete_observation(&mut self) {
        let full = self.snapshot.observation.is_some();
        self.snapshot.observation_current = full && !self.awaiting_event_coverage();
        if !matches!(self.events.subscription, Subscription::Active { .. }) { return; }
        if self.events.baseline_required {
            // Even if the first event arrives with the subscription reply, send the baseline read.
            if !full || (self.events.observe_at.is_some() && self.events.baseline_delay.is_zero()) {
                self.snapshot.observation_current = false;
                if self.events.observe_at.is_none() {
                    self.events.observe_at = Some(retry_deadline(&mut self.events.baseline_delay));
                }
                return;
            }
            self.events.baseline_required = false;
            self.events.subscribe_delay = Duration::ZERO;
            self.events.baseline_delay = Duration::ZERO;
            self.events.observe_at = None;
            self.snapshot.delivery_incomplete = false;
        }
        if self.snapshot.activity != Activity::Unknown {
            self.cancel_unknown_refresh();
        } else {
            self.refresh_unknown_observation();
        }
    }

    pub(super) fn accepted_reply(&mut self) {
        self.events.reply_activity = self.snapshot.observation.is_some()
            && matches!(self.events.subscription, Subscription::Active { .. });
    }

    pub(super) fn refresh_unknown_observation(&mut self) {
        if self.snapshot.activity == Activity::Unknown
            && matches!(self.events.subscription, Subscription::Active { .. })
            && !self.events.baseline_required && !self.events.unknown_retry_used {
            self.events.unknown_retry_used = true;
            if self.events.observe_at.is_none() {
                self.schedule_unknown_observation();
            }
        }
    }

    pub(super) fn subscription_reply(&mut self, id: u64, state: &str, packet: &Value) -> Result<(), &'static str> {
        if !matches!(self.events.subscription, Subscription::Pending(pending) if pending == id) {
            return Ok(());
        }
        if fatal_read_failure(packet) { return Err("Runner rejected the event subscription protocol"); }
        if state != "accepted" {
            self.snapshot.delivery_incomplete = true;
            self.snapshot.activity = Activity::Unknown;
            self.retry_subscription();
            return Ok(());
        }
        if packet["api_version"] != 1 || packet["subscription_id"].as_u64() != Some(id)
            || packet["event_types"] != json!(self.events.topics) {
            return Err("Malformed Runner event subscription acceptance");
        }
        // Requests issued before coverage returned cannot seed its baseline.
        self.observation_request_cutoff = self.next;
        self.events.subscription = Subscription::Active { id, sequence: 0 };
        self.snapshot.coverage = self.events.topics.clone();
        self.snapshot.subscription = Some(id);
        self.events.baseline_required = true;
        self.schedule_observation();
        Ok(())
    }

    pub(super) fn notification(&mut self, packet: Value) -> Result<Option<Notification>, &'static str> {
        let Subscription::Active { id, sequence } = self.events.subscription else { return Ok(None); };
        if !self.identity_matches(&packet) || packet["connection_id"].as_str() != self.connection.as_deref()
            || packet["subscription_id"].as_u64() != Some(id) {
            return Ok(None);
        }
        let topic = packet["event_type"].as_str().unwrap_or_default();
        let source = &packet["source"];
        let expected = sequence.checked_add(1);
        let valid = expected.is_some() && expected == packet["sequence"].as_u64()
            && packet.get("request_id").is_none() && packet.get("key").is_none()
            && self.events.topics.iter().any(|name| name == topic)
            && TOPICS.iter().any(|(name, kind, owner)| *name == topic
                && source == &json!({"kind":kind, "owner":owner}));
        let event = valid.then(|| self.apply_event(topic, &packet["payload"])).flatten();
        let Some(event) = event else {
            self.retire_delivery();
            self.retry_subscription();
            return Ok(None);
        };
        self.events.subscription = Subscription::Active { id, sequence: expected.unwrap() };
        Ok(event)
    }

    fn apply_event(&mut self, topic: &str, payload: &Value) -> Option<Option<Notification>> {
        if topic == "runner.observation.changed" {
            let value = &payload["observation"];
            // Already-transmitted requests may return a view sampled before the event.
            if let Some((&id, _)) = self.pending.iter().rev()
                .find(|(_, request)| self.written_bytes > request.wire_start) {
                self.observation_request_cutoff = self.observation_request_cutoff.max(id);
            }
            // Event sequences order pushes only. Confirm a conflict using one
            // read issued after the push, coalescing any queued transitions.
            let activity = Activity::read(value);
            let conflict = self.events.reply_activity && (self.events.baseline_required
                || activity != self.snapshot.activity);
            // A Turn or prompt can occupy the request consumer. Surface active
            // work and requests for input while the confirming read is queued.
            if conflict && !matches!(activity, Activity::Running | Activity::Attention | Activity::Mixed) {
                if value["observation_unavailable"] != true {
                    serde_json::from_value::<super::Observation>(value.clone()).ok()?;
                }
                self.events.baseline_required = true;
                self.schedule_observation();
                return Some(None);
            }
            Self::apply_observation(&mut self.snapshot, &mut self.observed_at, value, false).ok()?;
            self.snapshot.observation_serial += 1;
            self.snapshot.observation_failure = None;
            self.complete_observation();
            if conflict {
                self.events.baseline_required = true;
                self.events.observe_at = Some(Instant::now());
            }
            return Some(None);
        }
        #[cfg(windows)]
        if topic == "generated_images.changed" {
            let inventory = super::generated_images::event_inventory(payload, self.image_capability.as_ref()?)?;
            let payload = serde_json::to_value(&inventory).ok()?;
            self.images.publish(inventory);
            return Some(Some(Notification { topic: topic.into(), payload }));
        }
        let payload = payload_for(topic, payload)?;
        if topic == "work.changed" && !self.events.baseline_required && self.snapshot.activity == Activity::Unknown
            && self.events.observe_at.is_none() && self.pending_observation().is_none() {
            self.schedule_unknown_observation();
        }
        Some(Some(Notification { topic: topic.into(), payload }))
    }

    pub(super) fn awaiting_event_coverage(&self) -> bool {
        matches!(self.events.subscription, Subscription::Scheduled(_) | Subscription::Pending(_))
    }

    fn retire_delivery(&mut self) {
        self.snapshot.activity = Activity::Unknown;
        self.observation_request_cutoff = self.next;
        self.snapshot.delivery_incomplete |= matches!(self.events.subscription, Subscription::Active { .. });
        self.events.subscription = Subscription::Idle;
        self.events.reply_activity = false;
        self.events.baseline_required = false;
        self.events.baseline_delay = Duration::ZERO;
        self.events.observe_at = None;
        self.events.unknown_retry_used = false;
        self.events.next_unknown_refresh = None;
        self.snapshot.subscription = None;
        self.snapshot.coverage.clear();
        self.snapshot.observation_current = false;
    }

    fn retry_subscription(&mut self) {
        self.events.subscription = Subscription::Scheduled(retry_deadline(&mut self.events.subscribe_delay));
    }

    fn schedule_unknown_observation(&mut self) {
        let now = Instant::now();
        self.events.observe_at = Some(self.events.next_unknown_refresh.map_or(now, |at| at.max(now)));
    }

    pub(super) fn retire_timed_event_read(&mut self, id: u64) -> bool {
        if matches!(self.events.subscription, Subscription::Pending(pending) if pending == id) {
            self.snapshot.delivery_incomplete = true;
            self.snapshot.activity = Activity::Unknown;
            self.retry_subscription();
        } else if self.timed_event_observation(id) {
            let superseded = id <= self.observation_request_cutoff;
            self.observation_request_cutoff = self.observation_request_cutoff.max(id);
            self.observation_finished(id, false, superseded);
        } else {
            return false;
        }
        // Keep correlation for late replies without holding a live request slot.
        self.events.retired_reads.insert(id);
        true
    }

    pub(super) fn discard_retired_read_reply(&mut self, id: u64, finished: bool) -> bool {
        if finished { self.events.retired_reads.remove(&id) } else { self.events.retired_reads.contains(&id) }
    }

    pub(super) fn close_event_delivery(&mut self) {
        self.retire_delivery();
        self.events = Delivery::default();
    }
}
