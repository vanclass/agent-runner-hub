use crate::{
    external_work::{Active, Completion, ExternalWorkManager, Job, JobKey, Observed, Presentation, Request, Update},
    management_desktop::{Connection, Failure, FailureKind},
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{sync::Arc, thread, time::Duration};
use tauri::{ipc::Channel, Manager, Runtime, Window};

const OBSERVATION_INTERVAL: Duration = Duration::from_millis(500);

fn allowed(owner: &str, method: &str, params: &Value) -> bool {
    let export = matches!(method, "workload.inventory" | "workload.export.prepare" | "workload.export.start");
    match owner {
        "main" => {
            let kind = &params["scope"]["kind"];
            export || (method == "workload.actions.resolve" && params["workload"]["kind"] == *kind
                && ((params["action"] == "settle" && kind == "task-run")
                    || (params["action"] == "recover" && (kind == "design-run" || kind == "art-run"))))
        }
        super::LABEL => export || matches!(method, "workload.scopes" | "workload.projects" | "workload.actions.discover"
            | "workload.actions.resolve" | "workload.tag.read" | "workload.tag.write" | "workload.cleanup.start"
            | "workload.cleanup.bulk"),
        _ => false,
    }
}

#[tauri::command]
pub(crate) async fn workload_management_submit<R: Runtime>(window: Window<R>, job_id: String, root: Option<String>,
    method: String, params: Value, presentation: Option<Presentation>, updates: Channel<Update>) -> Result<Completion, Failure> {
    if !allowed(window.label(), &method, &params) || job_id.is_empty() {
        return Err(Failure::new(FailureKind::Request, "Unavailable workload management request").unsent());
    }
    let manager = window.state::<Arc<ExternalWorkManager>>();
    if let Some(root) = root { manager.claim_root(&root).map_err(|detail| Failure::new(FailureKind::Startup, detail).unsent())?; }
    let (reply, mut result) = tauri::async_runtime::channel(1);
    let key = JobKey { owner: window.label().to_owned(), id: job_id };
    let request = Request { include_methods: method == "workload.scopes", method, params, affinity: None };
    let job = Job::new(key, request, Some(observe), updates, reply).presented_as(presentation);
    manager.inner().enqueue(Arc::new(job))?;
    result.recv().await.ok_or_else(|| Failure::new(FailureKind::Transport, "External workload response channel closed"))?
}

fn observe(job: &Job, worker_id: u32, connection: &Connection, response: &Value) -> Result<Observed, Failure> {
    let id = response["result"]["operation_id"].as_str().filter(|id| !id.is_empty())
        .ok_or_else(|| Failure::new(FailureKind::Transport, "Runner accepted work without an operation ID"))?;
    let mut last = None;
    loop {
        let receipt = connection.request("workload.operations.get".into(), json!({ "operation_id": id }))?;
        let operation = &receipt["result"];
        let state = operation["state"].as_str();
        if receipt["outcome"] != "success" || operation["operation_id"] != id
            || !matches!(state, Some("pending" | "queued" | "running" | "settled")) {
            return Err(Failure::new(FailureKind::Transport, "Runner did not return the expected workload operation receipt"));
        }
        if state == Some("settled") {
            if operation["result"].is_object() || operation["results"].is_array() {
                return Ok(Observed { operation: Some(operation.clone()), ..Observed::default() });
            }
            return Err(Failure::new(FailureKind::Transport, "Runner settled work without a result"));
        }
        let reservations = if job.request.method == "workload.cleanup.bulk" {
            connection.request("workload.cleanup.reservations".into(), json!({})).ok()
                .filter(|reply| reply["outcome"] == "success" && reply["result"]["reservations"].is_array())
        } else { None };
        let evidence = (operation.clone(), reservations.as_ref().map(|reply| reply["result"].clone()));
        if last.as_ref() != Some(&evidence) {
            job.publish(Update::Progress { worker_id, response: receipt, related: reservations });
            last = Some(evidence);
        }
        thread::sleep(OBSERVATION_INTERVAL);
    }
}

#[derive(Default, Serialize)]
pub(crate) struct Cancellation {
    queued: usize,
    replies: Vec<CancellationReply>,
    failures: Vec<Failure>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CancellationReply {
    worker_id: u32,
    response: Value,
}

fn cleanup_matches(job: &Job, selector: &Value, queued_job: bool) -> bool {
    if job.request.params["scope"] != selector["scope"] { return false; }
    match job.request.method.as_str() {
        "workload.cleanup.start" => selector["workload"].is_null() || job.request.params["workload"] == selector["workload"],
        "workload.cleanup.bulk" => selector["workload"].is_null() || !queued_job,
        _ => false,
    }
}

#[tauri::command]
pub(crate) async fn workload_management_cancel<R: Runtime>(window: Window<R>, job_id: Option<String>,
    selector: Option<Value>) -> Result<Cancellation, Failure> {
    let manager = window.state::<Arc<ExternalWorkManager>>();
    let owner = window.label();
    let (queued, active) = match (job_id, selector.as_ref()) {
        (Some(id), None) if owner == "main" || owner == super::LABEL => {
            let key = JobKey { owner: owner.to_owned(), id };
            manager.cancel_matching(|job, _| job.key == key)
        }
        (None, Some(selector)) if owner == super::LABEL && selector["scope"].is_object() => {
            manager.cancel_matching(|job, queued| job.key.owner == owner && cleanup_matches(job, selector, queued))
        }
        _ => return Err(Failure::new(FailureKind::Request, "Expected a workload job or cleanup selector").unsent()),
    };
    let continuations = active.into_iter().map(|origin| {
        let selector = selector.clone();
        tauri::async_runtime::spawn_blocking(move || continue_cancellation(origin, selector))
    }).collect::<Vec<_>>();
    let mut result = Cancellation { queued, ..Cancellation::default() };
    for continuation in continuations {
        match continuation.await {
            Ok(Ok(Some(reply))) => result.replies.push(reply),
            Ok(Ok(None)) => {}
            Ok(Err(failure)) => result.failures.push(failure),
            Err(error) => result.failures.push(Failure::new(FailureKind::Transport, error.to_string())),
        }
    }
    Ok(result)
}

fn continue_cancellation(origin: Active, selector: Option<Value>) -> Result<Option<CancellationReply>, Failure> {
    let method = match origin.job.request.method.as_str() {
        "workload.export.start" => "workload.export.cancel",
        "workload.cleanup.start" | "workload.cleanup.bulk" => "workload.cleanup.cancel",
        _ => return Ok(None),
    };
    let response = origin.continue_with(method, |receipt| {
        let operation_id = receipt["result"]["operation_id"].as_str().filter(|id| !id.is_empty())
            .ok_or_else(|| Failure::new(FailureKind::Transport, "No Runner receipt was available for cancellation"))?;
        if method == "workload.export.cancel" {
            Ok(Some(json!({ "operation_id": operation_id })))
        } else {
            let params = selector.unwrap_or_else(|| origin.job.request.params.clone());
            // A bulk request carries a policy. Cancellation takes only the scope
            // and optional exact workload.
            let mut target = json!({ "scope": params["scope"] });
            if !params["workload"].is_null() { target["workload"] = params["workload"].clone(); }
            Ok(Some(target))
        }
    })?;
    Ok(response.map(|response| CancellationReply { worker_id: origin.worker_id, response }))
}

#[test]
#[ignore = "Requires HUB_DISPOSABLE_RUNNER_ROOT and fresh HUB_EXPORT_WORKLOAD and HUB_CANCEL_WORKLOAD fixtures"]
fn restart_preserves_export_and_cancellation() {
    crate::external_work::restart_tests::exports(observe, |origin| {
        continue_cancellation(origin, None).unwrap().unwrap().response
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_resolves_only_settlement_and_product_recovery() {
        let resolve = |action: &str, scope: &str, workload: &str| allowed("main", "workload.actions.resolve",
            &serde_json::json!({"action": action, "scope": {"kind": scope}, "workload": {"kind": workload}}));
        assert!(resolve("settle", "task-run", "task-run"));
        assert!(resolve("recover", "design-run", "design-run"));
        assert!(resolve("recover", "art-run", "art-run"));
        for (action, scope, workload) in [("recover", "task-run", "task-run"), ("settle", "design-run", "design-run"),
            ("recover", "design-run", "art-run"), ("reissue", "art-run", "art-run")] {
            assert!(!resolve(action, scope, workload), "{action} {scope} {workload}");
        }
        assert!(!allowed("main", "workload.cleanup.start", &Value::Null));
    }
}
