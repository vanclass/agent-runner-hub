use crate::{
    external_work::{Completion, ExternalWorkManager, Job, JobKey, LeaseChange, Observed, Presentation, Request, Update},
    management_desktop::{Connection, Failure, FailureKind},
};
use serde_json::{json, Value};
use std::{sync::Arc, time::{Duration, Instant}};
use tauri::{ipc::Channel, Manager, Runtime, Window};

fn key<R: Runtime>(window: &Window<R>, job_id: String) -> Result<JobKey, Failure> {
    if window.label() != super::FEATURE.label || job_id.is_empty() {
        return Err(unavailable("Expected a Project Management job"));
    }
    Ok(JobKey { owner: window.label().to_owned(), id: job_id })
}

fn unavailable(detail: &str) -> Failure {
    Failure::new(FailureKind::Request, detail).unsent()
}

fn lease_field(method: &str) -> Result<Option<&'static str>, Failure> {
    match method {
        "projects.list" | "projects.order.capture" | "settings.open" | "registration.open"
        | "registration.capabilities" | "registration.recovery" | "operations.list" | "operations.get" => Ok(None),
        "repositories.open" | "settings.migration_accounts" | "godot.manage" => Ok(None),
        "godot.product" => Ok(Some("draft_id")),
        "repositories.review" | "repositories.apply" | "repositories.discard" => Ok(Some("draft_id")),
        "projects.order.apply" => Ok(Some("order_id")),
        "settings.view" | "settings.set" | "settings.invoke" | "settings.submit" | "settings.back"
        | "settings.review" | "settings.apply" | "settings.discard" | "settings.retry_publication"
        | "registration.view" | "registration.refresh" | "registration.invoke" | "registration.submit"
        | "registration.back" | "registration.navigate" | "registration.set" => Ok(Some("draft_id")),
        _ => Err(unavailable("Unavailable Project Management request")),
    }
}

#[tauri::command]
pub(crate) async fn project_management_submit<R: Runtime>(window: Window<R>, job_id: String,
    method: String, params: Value, worker_id: Option<u32>, presentation: Option<Presentation>,
    updates: Channel<Update>) -> Result<Completion, Failure> {
    let key = key(&window, job_id)?;
    let field = lease_field(&method)?;
    let lease = field.and_then(|field| identity(&params[field]).map(|id| local_handle(field, id)));
    // Install consumes the tag catalog held by the Worker that returned it.
    let catalog_install = method == "godot.manage" && params["operation"] == "install";
    if !params.is_object() || field.is_some() != lease.is_some()
        || (lease.is_some() || catalog_install) != worker_id.is_some() {
        return Err(unavailable("Expected the exact originating Worker and connection-local handle"));
    }
    let (reply, mut result) = tauri::async_runtime::channel(1);
    let request = Request { include_methods: method == "projects.list", method: format!("project.{method}"),
        params, affinity: worker_id };
    let presentation = presentation.unwrap_or_else(|| Presentation::independent(format!("{}:{}", key.owner, key.id)));
    let job = Job::new(key, request, Some(observe), updates, reply)
        .presented_as(Some(presentation))
        .following_when(follow_settings_cancellation)
        .retaining(retention);
    window.state::<Arc<ExternalWorkManager>>().inner().enqueue_with_lease(Arc::new(job), lease.as_deref())?;
    result.recv().await.ok_or_else(|| Failure::new(FailureKind::Transport, "External Project response channel closed"))?
}

#[tauri::command]
pub(crate) fn project_management_release_order<R: Runtime>(window: Window<R>, worker_id: u32,
    order_id: String) -> Result<(), Failure> {
    if window.label() != super::FEATURE.label { return Err(unavailable("Expected Project Management window")); }
    window.state::<Arc<ExternalWorkManager>>().release_lease(worker_id, &local_handle("order_id", &order_id));
    Ok(())
}

#[tauri::command]
pub(crate) fn project_management_cancel<R: Runtime>(window: Window<R>, job_id: String) -> Result<bool, Failure> {
    let key = key(&window, job_id)?;
    let (queued, _) = window.state::<Arc<ExternalWorkManager>>()
        .cancel_matching(|job, queued| queued && job.key == key);
    Ok(queued != 0)
}

#[tauri::command]
pub(crate) async fn project_management_continue<R: Runtime>(window: Window<R>, job_id: String,
    worker_id: u32, method: String, mut params: Value) -> Result<Option<Value>, Failure> {
    let key = key(&window, job_id)?;
    let Some(origin) = window.state::<Arc<ExternalWorkManager>>().active(&key, worker_id) else { return Ok(None) };
    if method == "operations.get" {
        origin.observe_if(|reply| Identity::new(&origin.job.request, reply).ok().and_then(|id| id.operation)
            .is_some_and(|id| params["operation_id"] == id));
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        origin.continue_with(&format!("project.{method}"), |reply| {
            let admitted = Identity::new(&origin.job.request, reply)?;
            let exact_draft = params["draft_id"] == admitted.draft && params["interaction_id"] == admitted.interaction;
            match method.as_str() {
                "operations.cancel" if admitted.operation.is_some_and(|id| params["operation_id"] == id) => {}
                "settings.cancel_action" | "settings.invoke" | "settings.submit"
                    if !admitted.registration && admitted.operation.is_none() && exact_draft => {
                        if method != "settings.cancel_action" {
                            params.as_object_mut().unwrap().remove("interaction_id");
                        }
                    }
                _ => return Err(unavailable("Continuation does not match the active Project operation or interaction")),
            }
            Ok(Some(params))
        })
    }).await.map_err(|error| Failure::new(FailureKind::Transport, error.to_string()))?
}

fn identity(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| !id.is_empty())
}

fn settings_cancellation(view: &Value, interaction: &str) -> bool {
    view["closed"] == false && view["operation_id"].is_null()
        && view["interaction_id"] == interaction
        && view["cancellation"]["continuation"] == "settings.cancel_action"
        && view["cancellation"]["interaction_id"] == interaction
}

fn follow_settings_cancellation(request: &Request, reply: &Value) -> bool {
    let view = &reply["result"];
    reply["outcome"] == "success"
        && matches!(request.method.as_str(), "project.settings.invoke" | "project.settings.submit")
        && view["draft_id"] == request.params["draft_id"]
        && identity(&view["interaction_id"]).is_some_and(|id| settings_cancellation(view, id))
}

fn local_handle(field: &str, id: &str) -> String {
    format!("{field}:{id}")
}

fn retention(request: &Request, completed: &Completion) -> Option<LeaseChange> {
    let result = &completed.response["result"];
    match request.method.as_str() {
        "project.projects.order.capture" => identity(&result["order_id"])
            .map(|id| LeaseChange::Retain(local_handle("order_id", id))),
        "project.projects.order.apply" => identity(&request.params["order_id"])
            .map(|id| LeaseChange::Release(local_handle("order_id", id))),
        "project.repositories.open" =>
            identity(&result["draft_id"]).map(|id| LeaseChange::Retain(local_handle("draft_id", id))),
        "project.repositories.apply" | "project.repositories.discard" if result["closed"] == true =>
            identity(&request.params["draft_id"]).map(|id| LeaseChange::Release(local_handle("draft_id", id))),
        "project.settings.open" | "project.registration.open" if result["closed"] == false =>
            identity(&result["draft_id"]).map(|id| LeaseChange::Retain(local_handle("draft_id", id))),
        _ => {
            let view = completed.observed.draft.as_ref().unwrap_or(result);
            let draft = identity(&request.params["draft_id"])?;
            (view["draft_id"] == draft && view["closed"] == true ||
                completed.response["diagnostic"]["failure_code"] == "PROJECT_MANAGEMENT_DRAFT_UNKNOWN")
                .then(|| LeaseChange::Release(local_handle("draft_id", draft)))
        }
    }
}

struct Identity<'a> {
    draft: &'a str,
    interaction: &'a str,
    operation: Option<&'a str>,
    registration: bool,
    settings_apply: bool,
}

impl<'a> Identity<'a> {
    fn new(request: &'a Request, reply: &'a Value) -> Result<Self, Failure> {
        let value = &reply["result"];
        let registration = request.method.starts_with("project.registration.");
        let invoke = request.method == "project.settings.invoke";
        let settings_apply = request.method == "project.settings.apply"
            || invoke && request.params["action_id"] == "apply";
        let apply = settings_apply || request.method == "project.settings.retry_publication"
            || invoke && request.params["action_id"] == "retry_publish";
        let draft = identity(&value["draft_id"]).filter(|id| request.params["draft_id"] == *id);
        let interaction = identity(&value["interaction_id"]);
        let operation = (registration || apply).then(|| identity(&value["operation_id"])).flatten();
        match (draft, interaction) {
            (Some(draft), Some(interaction)) if (!registration || operation == Some(interaction))
                && (!apply || operation.is_some()) => Ok(Self {
                    draft, interaction, operation, registration,
                    settings_apply,
                }),
            _ => Err(Failure::new(FailureKind::Transport, "Runner accepted a Project request without its matching draft receipt")),
        }
    }

    fn matching_view(&self, view: &Value) -> bool {
        view["draft_id"] == self.draft
            && (!self.settings_apply || view["interaction_id"] == self.interaction)
            && (!(self.registration || self.settings_apply) || view["operation_id"].as_str() == self.operation)
    }

    fn matching_event(&self, event: &Value) -> bool {
        event["draft_id"] == self.draft && event["interaction_id"] == self.interaction
            && event["operation_id"].as_str() == self.operation
    }

    fn matching_operation(&self, value: &Value) -> bool {
        self.operation.is_some_and(|id| value["request_id"] == id
            && (value["operation_id"].is_null() || value["operation_id"] == id)
            && (value["draft_id"].is_null() && !self.registration || value["draft_id"] == self.draft))
    }
}

fn observe(job: &Job, worker_id: u32, connection: &Connection, reply: &Value) -> Result<Observed, Failure> {
    let identity = Identity::new(&job.request, reply)?;
    let view_method = if identity.registration { "project.registration.view" } else { "project.settings.view" };
    let interval = Duration::from_millis(if identity.operation.is_some() { 1000 } else { 500 });
    let deadline = Instant::now() + Duration::from_secs(120);
    let mut delay = Duration::ZERO;
    let mut operation = None;
    let mut interaction = None;
    let mut last_operation = None;
    let mut last_view = reply["result"].clone();
    loop {
        let (events, ended, requested) = job.project_evidence(delay);
        let mut relevant = false;
        for event in events.iter().filter(|event| identity.matching_event(event)) {
            relevant = true;
            let receipt = &event["operation"];
            if identity.matching_operation(receipt) && receipt["terminal"] == true && receipt["outcome"].is_string() {
                operation = Some(receipt.clone());
            }
            if identity.operation.is_none() && event["event"] == "completion" {
                interaction = Some(event.clone());
            }
        }
        // EOF stops new requests but Runner may still deliver its final receipt.
        if connection.closing() || ended {
            if operation.is_some() || ended && interaction.as_ref().is_some_and(|event| event["outcome"].is_string()) {
                return Ok(Observed { operation, interaction, ..Observed::default() });
            }
            if !ended {
                delay = Duration::from_secs(120);
                continue;
            }
        }
        if ended {
            return Err(Failure::new(FailureKind::ProcessExit, "The originating Runner exited before Project settlement was verified"));
        }
        let bounded = Instant::now() < deadline;
        // Some Settings capabilities only expose settlement in the draft view.
        // Keep observing that exact interaction at a lower rate after foreground checks end.
        let draft_only = identity.operation.is_none();
        delay = if bounded || operation.is_some() { interval }
            else if draft_only { Duration::from_secs(5) }
            else { Duration::from_secs(120) };
        if !bounded && !relevant && !requested && !draft_only && operation.is_none() { continue; }

        if let Some(id) = identity.operation {
            // Registration completion carries the full connection-local receipt. A failed
            // durable Apply can have extra recovery evidence on the live session.
            if operation.as_ref().map_or(true, |item| !identity.registration && item["outcome"] != "success") {
                let response = match connection.request("project.operations.get".into(), json!({ "operation_id": id })) {
                    Err(_) if connection.closing() => continue,
                    result => result?,
                };
                let item = &response["result"]["operation"];
                if identity.matching_operation(item) {
                    if last_operation.as_ref() != Some(item) {
                        job.publish(Update::Progress { worker_id, response: response.clone(), related: None });
                        last_operation = Some(item.clone());
                    }
                    if item["terminal"] == true && item["outcome"].is_string() { operation = Some(item.clone()); }
                }
            }
            if operation.is_none() { continue; }
        }

        let response = match connection.request(view_method.into(), json!({ "draft_id": identity.draft })) {
            Err(_) if connection.closing() => continue,
            Err(error) if operation.is_some() => {
                return Ok(Observed { operation: presentation_failure(operation, error.detail(), None),
                    interaction, ..Observed::default() });
            }
            result => result?,
        };
        let view = &response["result"];
        if !identity.matching_view(view) {
            if operation.is_some() {
                let diagnostic = response.get("diagnostic").filter(|value| value.is_object());
                let operation = presentation_failure(operation, "Runner did not return the matching draft view", diagnostic);
                return Ok(Observed { operation, interaction, ..Observed::default() });
            }
            return Err(Failure::new(FailureKind::Transport, "Runner did not return the Project operation's draft view"));
        }
        let cleanup_pending = draft_only && settings_cancellation(view, identity.interaction);
        if view["busy"] == false && !cleanup_pending {
            return Ok(Observed { operation, draft: Some(view.clone()), interaction });
        }
        if *view != last_view {
            last_view = view.clone();
            job.publish(Update::Progress { worker_id, response, related: None });
        }
    }
}

#[test]
#[ignore = "Requires HUB_DISPOSABLE_RUNNER_ROOT"]
fn restart_preserves_registration_draft() {
    crate::external_work::restart_tests::registration(retention, observe);
}

#[test]
fn accepted_settings_binds_distinct_interaction_and_durable_operation() {
    let request = Request { method: "project.settings.apply".into(), affinity: Some(2),
        params: json!({"draft_id":"draft","review_id":"review"}), include_methods: false };
    let reply = json!({"outcome":"accepted","result":{"draft_id":"draft","busy":true,
        "interaction_id":"interaction","operation_id":"op"}});
    let Ok(identity) = Identity::new(&request, &reply) else { panic!("missing Apply identity") };
    let mut view = json!({"draft_id":"draft","interaction_id":"interaction","operation_id":"op",
        "busy":false,"review_id":"remaining"});
    assert!(identity.matching_view(&view));
    assert!(identity.matching_operation(&json!({"request_id":"op","owner":"Workspace",
        "operation":"workspace_components","terminal":true,"outcome":"partial"})));
    assert!(identity.matching_event(&view));
    for field in ["draft_id", "interaction_id", "operation_id"] {
        let previous = view[field].take();
        assert!(!identity.matching_view(&view));
        assert!(!identity.matching_event(&view));
        let mut missing = reply.clone();
        missing["result"][field] = Value::Null;
        assert!(Identity::new(&request, &missing).is_err());
        view[field] = previous;
    }
}

fn presentation_failure(mut operation: Option<Value>, reason: &str, details: Option<&Value>) -> Option<Value> {
    if let Some(receipt) = operation.as_mut().and_then(Value::as_object_mut) {
        let diagnostic = json!({
            "failure_code": "PROJECT_MANAGEMENT_PRESENTATION_FAILED",
            "operation": "project.view",
            "actual_result": reason,
            "details": details,
            "recommended_next_action": "Reopen the view to read the retained result."
        });
        if receipt.get("presentation_diagnostic").is_some_and(Value::is_object) {
            if let Some(items) = receipt.entry("presentation_diagnostics").or_insert_with(|| json!([])).as_array_mut() {
                items.push(diagnostic);
            }
        } else {
            receipt.insert("presentation_diagnostic".into(), diagnostic);
        }
    }
    operation
}
