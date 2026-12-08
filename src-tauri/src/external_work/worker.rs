use crate::management_desktop::{Connection, Failure, FailureKind};
use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, Condvar, Mutex};
use tauri::{async_runtime::Sender, ipc::Channel};

use super::WorkerId;

#[derive(PartialEq, Eq, Serialize)]
pub(crate) struct JobKey {
    pub owner: String,
    pub id: String,
}

pub(crate) struct Request {
    pub method: String,
    pub params: Value,
    // Process-local handles (such as Project drafts) may pin a subsequent FIFO
    // job. A retired/lost handle fails without falling back to another Worker.
    pub affinity: Option<WorkerId>,
    pub include_methods: bool,
}

impl Request {
    fn domain(&self) -> &str {
        self.method.split_once('.').map_or("", |(domain, _)| domain)
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub(crate) enum Update {
    Queued,
    Assigned { worker_id: WorkerId },
    Accepted { worker_id: WorkerId, response: Value },
    Progress { worker_id: WorkerId, response: Value, related: Option<Value> },
    Event { record: Value },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Completion {
    pub(crate) worker_id: WorkerId,
    pub(crate) response: Value,
    #[serde(flatten)]
    pub(crate) observed: Observed,
    #[serde(skip_serializing_if = "Option::is_none")]
    follow_failure: Option<Failure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    methods: Option<Vec<String>>,
}

impl Completion {
    pub(super) fn terminal_evidence(&self) -> (&Value, Option<&Failure>) {
        (&self.response, self.follow_failure.as_ref())
    }
}

#[derive(Default, Serialize)]
pub(crate) struct Observed {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) operation: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) draft: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) interaction: Option<Value>,
}

pub(crate) enum LeaseChange {
    Retain(String),
    Release(String),
}

type Follow = fn(&Job, WorkerId, &Connection, &Value) -> Result<Observed, Failure>;
type FollowCondition = fn(&Request, &Value) -> bool;
type Retention = fn(&Request, &Completion) -> Option<LeaseChange>;
type Reply = Sender<Result<Completion, Failure>>;

pub(crate) struct Job {
    pub key: JobKey,
    pub request: Request,
    pub(super) presentation: Option<super::Presentation>,
    follow: Option<Follow>,
    follow_condition: Option<FollowCondition>,
    retention: Option<Retention>,
    updates: Channel<Update>,
    reply: Reply,
    admission: Mutex<Admission>,
    changed: Condvar,
}

#[derive(Default)]
struct Admission {
    response: Option<Value>,
    sealed: bool,
    continuations: usize,
    notices: Vec<Value>,
    connection_ended: bool,
    observe_requested: bool,
}

impl Job {
    pub(crate) fn new(key: JobKey, request: Request, follow: Option<Follow>, updates: Channel<Update>, reply: Reply) -> Self {
        Self { key, request, presentation: None, follow, follow_condition: None, retention: None, updates, reply,
            admission: Mutex::default(), changed: Condvar::new() }
    }

    pub(crate) fn following_when(mut self, condition: FollowCondition) -> Self {
        self.follow_condition = Some(condition);
        self
    }

    pub(crate) fn presented_as(mut self, presentation: Option<super::Presentation>) -> Self {
        self.presentation = presentation;
        self
    }

    pub(crate) fn retaining(mut self, retention: Retention) -> Self {
        self.retention = Some(retention);
        self
    }

    pub(super) fn lease_change(&self, completion: &Completion) -> Option<LeaseChange> {
        self.retention.and_then(|retention| retention(&self.request, completion))
    }

    pub(crate) fn publish(&self, update: Update) {
        let _ = self.updates.send(update);
    }

    pub(super) fn event(&self, record: Value) {
        if record["domain"] != self.request.domain() { return; }
        if record["domain"] == "project" {
            if record["draft_id"].is_string() && record["draft_id"] == self.request.params["draft_id"]
                && matches!(record["event"].as_str(), Some("completion" | "user_action" | "release_result" | "shutdown")) {
                self.admission.lock().unwrap().notices.push(record);
                self.changed.notify_all();
            }
        } else {
            self.publish(Update::Event { record });
        }
    }

    pub(super) fn finish(&self, result: Result<Completion, Failure>) {
        let _ = self.reply.try_send(result);
    }

    pub(super) fn connection_ended(&self) {
        self.admission.lock().unwrap().connection_ended = true;
        self.changed.notify_all();
    }

    pub(crate) fn project_evidence(&self, wait: std::time::Duration) -> (Vec<Value>, bool, bool) {
        let (mut state, _) = self.changed.wait_timeout_while(self.admission.lock().unwrap(), wait,
            |state| state.notices.is_empty() && !state.connection_ended && !state.observe_requested).unwrap();
        (std::mem::take(&mut state.notices), state.connection_ended, std::mem::take(&mut state.observe_requested))
    }

    pub(super) fn execute(&self, worker_id: WorkerId, connection: &Connection, methods: &[String])
        -> (Result<Completion, Failure>, bool) {
        let result = connection.request(self.request.method.clone(), self.request.params.clone())
            .map(|response| {
                let mut observation = Observed::default();
                let mut follow_failure = None;
                if response["outcome"] == "accepted"
                    || self.follow_condition.is_some_and(|condition| condition(&self.request, &response)) {
                    self.admission.lock().unwrap().response = Some(response.clone());
                    self.changed.notify_all();
                    self.publish(Update::Accepted { worker_id, response: response.clone() });
                    let observed = self.follow.ok_or_else(|| Failure::new(FailureKind::Transport,
                        "No observer is bound to this accepted Runner management operation"))
                        .and_then(|follow| follow(self, worker_id, connection, &response));
                    match observed {
                        Ok(value) => observation = value,
                        Err(failure) => follow_failure = Some(failure.after_admission()),
                    }
                }
                Completion { worker_id, response, observed: observation, follow_failure,
                    methods: self.request.include_methods.then(|| methods.to_vec()) }
            });
        // A continuation may already be in flight when the terminal receipt
        // arrives. Finish its round trip before offering this Worker another job.
        let mut state = self.admission.lock().unwrap();
        state.sealed = true;
        self.changed.notify_all();
        drop(self.changed.wait_while(state, |state| state.continuations != 0).unwrap());
        let reusable = match &result {
            Ok(completion) => completion.follow_failure.is_none(),
            Err(failure) => failure.was_unsent(),
        };
        (result, reusable)
    }
}

pub(crate) struct Active {
    pub worker_id: WorkerId,
    pub job: Arc<Job>,
    pub(super) connection: Arc<Connection>,
}

impl Active {
    pub(crate) fn observe_if(&self, matches: impl FnOnce(&Value) -> bool) {
        let mut state = self.job.admission.lock().unwrap();
        if !state.sealed && state.response.as_ref().is_some_and(matches) {
            state.observe_requested = true;
            self.job.changed.notify_all();
        }
    }

    pub(crate) fn continue_with(&self, method: &str,
        params: impl FnOnce(&Value) -> Result<Option<Value>, Failure>) -> Result<Option<Value>, Failure> {
        if method.split_once('.').map(|(domain, _)| domain) != Some(self.job.request.domain()) {
            return Err(Failure::new(FailureKind::Request, "Continuation domain differs from the assigned request").unsent());
        }
        let mut state = self.job.changed.wait_while(self.job.admission.lock().unwrap(),
            |state| !state.sealed && state.response.is_none()).unwrap();
        if state.sealed { return Ok(None); }
        let Some(params) = params(state.response.as_ref().unwrap())? else { return Ok(None) };
        state.continuations += 1;
        drop(state);
        let result = self.connection.request(method.to_owned(), params);
        self.job.admission.lock().unwrap().continuations -= 1;
        self.job.changed.notify_all();
        result.map(Some)
    }
}

pub(super) fn require_management_domains(methods: Vec<String>) -> Result<Vec<String>, Failure> {
    if methods.iter().any(|method| method.starts_with("project."))
        && methods.iter().any(|method| method.starts_with("workload.")) {
        Ok(methods)
    } else {
        Err(Failure::new(FailureKind::Startup, "Runner management did not advertise both domains"))
    }
}
