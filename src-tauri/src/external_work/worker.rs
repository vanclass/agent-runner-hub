use crate::management_desktop::{Connection, Failure, FailureKind};
use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, Condvar, Mutex};
use tauri::{async_runtime::Sender, ipc::Channel};

use super::WorkerId;

#[derive(PartialEq, Eq)]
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
    worker_id: WorkerId,
    response: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    operation: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    follow_failure: Option<Failure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    methods: Option<Vec<String>>,
}

type Follow = fn(&Job, WorkerId, &Connection, &Value) -> Result<Value, Failure>;
type Reply = Sender<Result<Completion, Failure>>;

pub(crate) struct Job {
    pub key: JobKey,
    pub request: Request,
    follow: Option<Follow>,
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
}

impl Job {
    pub(crate) fn new(key: JobKey, request: Request, follow: Option<Follow>, updates: Channel<Update>, reply: Reply) -> Self {
        Self { key, request, follow, updates, reply, admission: Mutex::default(), changed: Condvar::new() }
    }

    pub(crate) fn publish(&self, update: Update) {
        let _ = self.updates.send(update);
    }

    pub(super) fn event(&self, record: Value) {
        if record["domain"] == self.request.domain() {
            self.publish(Update::Event { record });
        }
    }

    pub(super) fn finish(&self, result: Result<Completion, Failure>) {
        let _ = self.reply.try_send(result);
    }

    pub(super) fn execute(&self, worker_id: WorkerId, connection: &Connection, methods: &[String]) -> bool {
        self.publish(Update::Assigned { worker_id });
        let result = connection.request(self.request.method.clone(), self.request.params.clone())
            .map(|response| {
                let mut operation = None;
                let mut follow_failure = None;
                if response["outcome"] == "accepted" {
                    self.admission.lock().unwrap().response = Some(response.clone());
                    self.changed.notify_all();
                    self.publish(Update::Accepted { worker_id, response: response.clone() });
                    let observed = self.follow.ok_or_else(|| Failure::new(FailureKind::Transport,
                        "No observer is bound to this accepted Runner management operation"))
                        .and_then(|follow| follow(self, worker_id, connection, &response));
                    match observed {
                        Ok(value) => operation = Some(value),
                        Err(failure) => follow_failure = Some(failure.after_admission()),
                    }
                }
                Completion { worker_id, response, operation, follow_failure,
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
        self.finish(result);
        reusable
    }
}

pub(crate) struct Active {
    pub worker_id: WorkerId,
    pub job: Arc<Job>,
    pub(super) connection: Arc<Connection>,
}

impl Active {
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
