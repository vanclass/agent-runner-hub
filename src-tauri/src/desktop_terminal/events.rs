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

const TOPICS: &[(&str, &str, &str)] = &[
    ("runner.observation.changed", "runner", "observation"),
    ("work.changed", "runner", "work"),
    ("work.operation.changed", "runner", "work"),
    ("recovery.changed", "runner", "recovery"),
    ("generated_images.changed", "runner", "generated_images"),
    ("generated_images.inventory_changed", "runner", "generated_images"),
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
    discovery_retry_used: bool,
    reply_cursor: Option<u64>,
    last_observation_event: u64,
    event_fence: u64,
    concurrent_reply_fence: u64,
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
        let capability = &capabilities["event_delivery"];
        if self.events.discovered && capabilities.get("event_delivery").is_none() { return; }
        self.events.discovered = true;
        #[cfg(windows)]
        let inventory = self.snapshot.generated_image_inventory.is_some();
        #[cfg(not(windows))]
        let inventory = false;
        let topics: Vec<String> = TOPICS.iter().filter(|(topic, kind, owner)|
            (*topic != "generated_images.changed" || !inventory) &&
            (*topic != "generated_images.inventory_changed" || inventory) &&
            capability["version"] == 1 &&
            capability["event_types"][*topic] == json!({"kind":kind, "owner":owner}))
            .map(|(topic, _, _)| (*topic).into()).collect();
        if self.events.topics == topics { return; }
        if self.snapshot.subscription.is_some() { self.retire_delivery(); }
        self.events.topics = topics;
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
        if scheduled || self.events.baseline_required {
            self.events.observation_attempt = Some(self.next);
        }
        if matches!(self.events.subscription, Subscription::Active { .. }) {
            self.events.next_unknown_refresh = Some(Instant::now() + UNKNOWN_REFRESH_INTERVAL);
        }
    }

    pub(super) fn cancel_unknown_refresh(&mut self) {
        if matches!(self.events.subscription, Subscription::Active { .. }) && !self.events.baseline_required
            && self.snapshot.activity != Activity::Unknown && self.snapshot.observation_current {
            self.events.observe_at = None;
            self.events.unknown_retry_used = false;
        }
    }

    pub(super) fn confirm_observation(&mut self) {
        if self.snapshot.subscription.is_none() { return; }
        self.snapshot.observation_current = false;
        self.events.baseline_required = true;
        if self.events.observe_at.is_none() {
            self.events.observe_at = Some(retry_deadline(&mut self.events.baseline_delay));
        }
    }

    pub(super) fn schedule_observation(&mut self) {
        self.events.observe_at = Some(Instant::now());
        self.snapshot.activity_current = false;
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
        } else {
            self.retry_discovery();
        }
    }

    pub(super) fn retry_discovery(&mut self) {
        if !self.events.discovered && !self.events.discovery_retry_used {
            self.events.discovery_retry_used = true;
            self.events.observe_at = Some(retry_deadline(&mut self.events.baseline_delay));
        }
    }

    pub(super) fn complete_observation(&mut self) {
        let full = self.snapshot.observation.is_some();
        self.snapshot.observation_current = full && !self.awaiting_event_coverage();
        if !matches!(self.events.subscription, Subscription::Active { .. }) { return; }
        let covered = self.snapshot.coverage.iter().any(|name| name == "runner.observation.changed");
        if self.events.baseline_required {
            // Even if the first event arrives with the subscription reply, send the baseline read.
            if !full || (self.events.observe_at.is_some() && self.events.baseline_delay.is_zero()) {
                self.snapshot.observation_current = false;
                self.snapshot.activity_current = covered && !self.snapshot.delivery_incomplete;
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
            self.snapshot.control_failure = None;
        }
        self.snapshot.activity_current = covered && !self.snapshot.delivery_incomplete;
        if full && self.snapshot.activity != Activity::Unknown {
            self.cancel_unknown_refresh();
        } else {
            self.refresh_unknown_observation();
        }
    }

    pub(super) fn older_issue_sample(&self, value: &Value) -> bool {
        let Some(previous) = &self.snapshot.observation else { return false; };
        if previous.run_mode != "issue-run" || value["run_mode"] != "issue-run" { return false; }
        let regressed = |id: &str, revision: Option<u64>, next: &Value| {
            !id.is_empty() && next["issue_run_id"] == id && revision.zip(next["state_revision"].as_u64())
                .is_some_and(|(old, new)| new > 0 && new < old)
        };
        previous.issue_run_user_action.as_ref().is_some_and(|a|
            a.schema_version == "issue-run-user-action-v1" &&
            regressed(&a.issue_run_id, a.state_revision, &value["issue_run_user_action"]))
        || previous.issue_run_execution_ownership.as_ref().is_some_and(|o|
            o.schema_version == "issue-run-execution-ownership-v1" &&
            regressed(&o.issue_run_id, o.state_revision, &value["issue_run_execution_ownership"]))
        || previous.issue_run_execution.as_ref().is_some_and(|e|
            e.schema_version == "issue-run-execution-v1" &&
            regressed(&e.issue_run_id, e.state_revision, &value["issue_run_execution"]))
    }

    pub(super) fn observation_cursor(&self, packet: &Value) -> Option<u64> {
        let Subscription::Active { id, .. } = self.events.subscription else { return None; };
        let cursor = &packet["observation_cursor"];
        if cursor["subscription_id"].as_u64() != Some(id) { return None; }
        cursor["sequence"].as_u64()
    }

    pub(super) fn fenced_by_event(&self, request: u64, cursor: Option<u64>) -> bool {
        request <= self.events.event_fence
            && !cursor.is_some_and(|n| n >= self.events.last_observation_event)
    }

    pub(super) fn concurrent_sample(&self, request: u64, cursor: Option<u64>) -> bool {
        request <= self.events.concurrent_reply_fence
            || cursor.zip(self.events.reply_cursor).is_some_and(|(new, old)| new < old)
    }

    pub(super) fn accepted_reply(&mut self, cursor: Option<u64>) {
        if let Some((&id, _)) = self.pending.iter().rev().find(|(_, r)| self.written_bytes > r.wire_start) {
            self.events.concurrent_reply_fence = self.events.concurrent_reply_fence.max(id);
        }
        self.events.reply_cursor = self.events.reply_cursor.max(cursor);
        self.events.reply_activity = cursor.is_none() && self.snapshot.observation.is_some()
            && matches!(self.events.subscription, Subscription::Active { .. });
    }

    pub(super) fn refresh_unknown_observation(&mut self) {
        if (self.snapshot.activity == Activity::Unknown || self.snapshot.observation.is_none())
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
        if state != "accepted" {
            self.snapshot.control_failure.get_or_insert_with(|| result_code(packet)
                .unwrap_or_else(|| "CONTROL_SUBSCRIPTION_REJECTED".into()));
            self.snapshot.delivery_incomplete = true;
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
        // A cursor only covers observation reservations. Consume the envelope
        // even when the reply already replaced this observation.
        let event = valid.then(|| {
            if topic == "runner.observation.changed" {
                if self.events.reply_cursor.is_some_and(|n| n >= expected.unwrap()) {
                    return Some(None);
                }
                self.events.last_observation_event = expected.unwrap();
            }
            self.apply_event(topic, &packet["payload"])
        }).flatten();
        let Some(event) = event else {
            self.snapshot.control_failure.get_or_insert_with(|| "CONTROL_EVENT_GAP".into());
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
                self.events.event_fence = self.events.event_fence.max(id);
            }
            // Event sequences order pushes only. Confirm a conflict using one
            // read issued after the push, coalescing any queued transitions.
            let activity = Activity::read(value);
            let conflict = self.events.reply_activity && (self.events.baseline_required
                || activity != self.snapshot.activity
                || self.snapshot.observation.as_ref().and_then(|o| serde_json::to_value(o).ok())
                    != serde_json::from_value::<super::Observation>(value.clone()).ok()
                        .and_then(|o| serde_json::to_value(o).ok()));
            if conflict || self.older_issue_sample(value) {
                if value["observation_unavailable"] != true {
                    serde_json::from_value::<super::Observation>(value.clone()).ok()?;
                }
                self.events.baseline_required = true;
                self.schedule_observation();
                return Some(None);
            }
            Self::apply_observation(&mut self.snapshot, &mut self.observed_at, value, false).ok()?;
            self.snapshot.observation_serial += 1;
            if self.snapshot.observation.is_some() {
                self.snapshot.observation_failure = None;
            } else if self.events.observation_attempt.is_some() {
                // A partial push may fence the very read meant to recover it.
                // Keep one coalesced opportunity after that receipt settles.
                self.events.unknown_retry_used = false;
            }
            self.complete_observation();
            return Some(None);
        }
        #[cfg(windows)]
        if topic == "generated_images.inventory_changed" {
            let revision = payload["revision"].as_str()?;
            self.images.invalidate_inventory();
            return Some(Some(Notification { topic: topic.into(), payload: json!({"revision":revision}) }));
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

    pub(super) fn delivery_lost(&mut self) {
        if self.snapshot.state == "disconnected" { return; }
        if self.snapshot.subscription.is_some() {
            self.retire_delivery();
            self.retry_subscription();
        } else if !self.awaiting_event_coverage() {
            self.schedule_observation();
        }
        self.snapshot.delivery_incomplete = true;
        self.snapshot.control_failure = Some("CONTROL_EVENT_GAP".into());
    }

    fn retire_delivery(&mut self) {
        // Coverage controls freshness. Only a new observation or successor changes activity.
        self.observation_request_cutoff = self.next;
        self.snapshot.delivery_incomplete |= matches!(self.events.subscription, Subscription::Active { .. });
        self.events.subscription = Subscription::Idle;
        self.events.reply_activity = false;
        self.events.reply_cursor = None;
        self.events.last_observation_event = 0;
        self.events.event_fence = 0;
        self.events.concurrent_reply_fence = 0;
        self.snapshot.activity_current = false;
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
            self.snapshot.control_failure.get_or_insert_with(|| "CONTROL_SUBSCRIPTION_TIMEOUT".into());
            self.snapshot.delivery_incomplete = true;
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
