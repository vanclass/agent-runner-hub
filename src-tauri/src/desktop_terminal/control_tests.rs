use super::*;
#[path = "presentation_tests.rs"]
mod presentation_tests;
#[path = "recovery_tests.rs"]
mod recovery_tests;
#[path = "interaction_tests.rs"]
mod interaction_tests;
#[path = "account_usage_tests.rs"]
mod account_usage_tests;
#[path = "session_config_tests.rs"]
mod session_config_tests;
#[path = "work_tests.rs"]
mod work_tests;
#[path = "brief_tests.rs"]
mod brief_tests;
#[path = "run_tests.rs"]
mod run_tests;
#[path = "reference_tests.rs"]
mod references;
#[cfg(windows)]
#[path = "generated_control_tests.rs"]
mod generated;
fn hello() -> Value {
    json!({"version":1,"process_id":42,"session_id":"expected","connection_id":"0123456789abcdef0123456789abcdef",
        "event":"hello","operations":["observe","command"],"interaction_owner":"runner_terminal"})
}
fn packet(id: u64, status: &str, phase: &str) -> Value {
    let mut value = hello();
    value.as_object_mut().unwrap().remove("event");
    value["request_id"] = json!(id);
    value["status"] = json!(status);
    value["phase"] = json!(phase);
    value
}
fn observation() -> Value {
    json!({"run_mode":"task-run","target":{"binding_state":"bound","owner":"Project","project":"Example"},
        "selection":{"account":"a","model":"m","reasoning_effort":"medium","service_tier":"default",
            "source":"execution","next_model":"next","next_reasoning_effort":"high","next_service_tier":"default"},
        "execution":{"lifecycle_state":"INTERACTIVE_READY","owned_execution_alive":false,"workflow_kind":""},
        "attention":{"foreground_interaction_active":false,"restart_confirmation_required":false,
            "termination_confirmation_active":false,"account_setup_required":false,"awaiting_user_command_reason":"",
            "suspension_status":"","suspension_reason":""},"commands":[]})
}
fn ready() -> Protocol {
    let mut protocol = Protocol::new(42, "expected".into());
    protocol.hello(&hello()).unwrap();
    assert_eq!(protocol.snapshot.state, "connecting");
    protocol.request(None, "private-key").unwrap();
    let mut observed = packet(1, "accepted", "completed");
    observed["observation"] = observation();
    protocol.response(observed).unwrap();
    protocol
}

#[test]
fn workload_detach_binds_exact_claim_to_the_authenticated_connection() {
    let mut p = ready();
    let selection = json!({"run_mode":"issue-run","workload_id":"ir-7","claim_id":"opaque/保留+claim"});
    let request = |operation: &str, generation, selected| {
        let mut body = json!({"operation":operation,"api_version":1,"connection_generation":generation});
        if selected { body["selection"] = selection.clone(); }
        serde_json::from_value::<features::Request>(json!({"feature":"workload_detach","request":body})).unwrap()
    };
    let generation = p.snapshot.presentation_generation;
    let inspect = || request("workload.detach.inspect", generation, false);
    assert!(p.feature_request(inspect(), "private").is_err());
    let capabilities = json!({"workload_detach":{"version":1,"operations":["workload.detach.inspect","workload.detach"],
        "run_modes":["issue-run"],"automatic_retry":false}});
    p.snapshot.features.discover(&capabilities);
    let wire: Value = serde_json::from_slice(&p.feature_request(inspect(), "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "workload.detach.inspect");
    assert_eq!(wire["api_version"], 1);
    assert!(wire.get("selection").is_none() && wire.get("connection_generation").is_none());
    let mut inspected = packet(p.next, "accepted", "completed");
    inspected["available"] = json!(true);
    inspected["outcome_unknown"] = json!(false);
    inspected["selection"] = selection.clone();
    p.response(inspected).unwrap();
    let reply = &p.snapshot.features.results.last().unwrap().reply;
    assert!(matches!(reply, Some(features::Response::WorkloadDetach(value)) if value["selection"] == selection));
    for status in ["accepted", "failure"] {
        p.feature_request(inspect(), "private").unwrap();
        let mut event = packet(p.next, status, "completed");
        event["outcome_unknown"] = json!(status == "accepted");
        if status == "accepted" {
            event["available"] = json!(true);
            event["selection"] = selection.clone();
        }
        event["actual_result"] = json!("claim record");
        p.response(event).unwrap();
        let result = p.snapshot.features.results.last().unwrap();
        assert_eq!(result.state, status);
        assert!(matches!(&result.reply, Some(features::Response::WorkloadDetach(value))
            if value["actual_result"] == "claim record" && (status == "failure" || value["selection"] == selection)));
    }
    assert!(p.feature_request(request("workload.detach", generation + 1, true), "private").is_err());
    workload_detach_receipts(&mut p, || request("workload.detach", generation, true), selection.clone(), capabilities);
}

fn workload_detach_receipts(p: &mut Protocol, request: impl Fn() -> features::Request, selection: Value, capabilities: Value) {
    for (status, detach_status, expected) in [
        ("accepted", "detached", "accepted"), ("rejected", "not_detached", "rejected"),
        ("failure", "unknown", "outcome-unknown"), ("accepted", "crossed", "outcome-unknown"),
    ] {
        let wire: Value = serde_json::from_slice(&p.feature_request(request(), "private").unwrap()).unwrap();
        assert_eq!(wire["selection"], selection);
        assert_eq!(wire["connection_id"], hello()["connection_id"]);
        assert!(wire.get("connection_generation").is_none());
        p.response(packet(p.next, "accepted", "queued")).unwrap();
        assert_eq!(p.snapshot.features.results.last().unwrap().state, "queued");
        assert!(p.snapshot.features.results.last().unwrap().reply.is_none());
        let mut result = packet(p.next, status, "completed");
        if detach_status == "detached" {
            let detach = p.next;
            let serial = p.snapshot.observation_serial;
            p.request(None, "private").unwrap();
            let observe = p.next;
            p.pending.get_mut(&detach).unwrap().started = Instant::now() - COMPLETION_TIMEOUT - Duration::from_secs(1);
            assert!(p.expire_completion());
            assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
            let mut read = packet(observe, "accepted", "completed");
            read["capabilities"] = capabilities.clone();
            read["observation"] = observation();
            p.response(read).unwrap();
            assert_eq!(p.snapshot.observation_serial, serial + 1);
            assert!(p.pending.contains_key(&detach));
            assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
        }
        result["selection"] = selection.clone();
        result["detach_status"] = json!(if detach_status == "crossed" { "detached" } else { detach_status });
        result["owner_status"] = json!(if status == "accepted" { "SUCCESS" } else { "REJECTED" });
        result["outcome_unknown"] = json!(detach_status == "unknown");
        if detach_status == "crossed" { result["selection"]["claim_id"] = json!("another claim"); }
        let mut wrong_connection = result.clone();
        wrong_connection["connection_id"] = json!("different connection");
        assert!(p.response(wrong_connection).is_err());
        p.response(result).unwrap();
        assert_eq!(p.snapshot.features.results.last().unwrap().state, expected);
    }
}

fn follow_up(p: &mut Protocol, now: Instant) -> Option<Value> {
    p.follow_up("private-key", now).unwrap().map(|bytes| serde_json::from_slice(&bytes).unwrap())
}

fn next_retry(p: &mut Protocol) -> Value {
    follow_up(p, Instant::now() + Duration::from_secs(9)).unwrap()
}

#[test]
fn issue_ownership_replaces_at_equal_revision_but_regression_and_concurrent_replies_need_confirmation() {
    let mut p = event_control();
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    next_retry(&mut p);
    let issue = |id, revision, status| {
        let mut reply = ordered(id, 2, 0, "idle");
        reply["observation"]["run_mode"] = json!("issue-run");
        reply["observation"]["issue_run_execution_ownership"] = json!({
            "schema_version":"issue-run-execution-ownership-v1", "issue_run_id":"ir-197",
            "state_revision":revision, "status":status
        });
        reply
    };
    p.response(issue(p.next, 33, "absent")).unwrap();
    p.request(None, "private").unwrap();
    p.response(issue(p.next, 33, "present")).unwrap();
    let serial = p.snapshot.observation_serial;
    p.request(None, "private").unwrap();
    p.response(issue(p.next, 32, "absent")).unwrap();
    assert_eq!(p.snapshot.observation_serial, serial);
    assert_eq!(p.snapshot.observation.as_ref().unwrap().issue_run_execution_ownership.as_ref().unwrap().status, "present");
    next_retry(&mut p);
    p.request(Some("/status".into()), "private").unwrap();
    p.written_bytes = p.queued_bytes;
    p.response(issue(p.next - 1, 34, "absent")).unwrap();
    p.response(issue(p.next, 34, "present")).unwrap();
    assert!(!p.snapshot.observation_current);
    assert_eq!(p.snapshot.observation_serial, serial + 1);
    next_retry(&mut p);
    p.response(issue(p.next, 34, "present")).unwrap();
    assert!(p.snapshot.observation_current);
    assert_eq!(p.snapshot.observation_serial, serial + 2);
}

fn event_control() -> Protocol {
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&hello()).unwrap();
    p.request(None, "private-key").unwrap();
    let mut initial = packet(1, "accepted", "completed");
    initial["observation"] = observation();
    initial["observation"]["activity"] = json!("idle");
    initial["capabilities"]["event_delivery"] = json!({"version":1, "event_types":{
        "runner.observation.changed":{"kind":"runner","owner":"observation"},
        "work.changed":{"kind":"runner","owner":"work"},
        "work.operation.changed":{"kind":"runner","owner":"work"}
    }});
    p.response(initial).unwrap();
    p
}

fn subscription_accepted(request: &Value) -> Value {
    let id = request["request_id"].as_u64().unwrap();
    let mut reply = packet(id, "accepted", "completed");
    reply["api_version"] = json!(1);
    reply["subscription_id"] = json!(id);
    reply["event_types"] = request["event_types"].clone();
    reply
}

fn ordered(id: u64, subscription: u64, sequence: u64, activity: &str) -> Value {
    let mut reply = observed(id, activity);
    reply["observation_cursor"] = json!({"subscription_id":subscription,"sequence":sequence});
    reply
}

#[test]
fn reply_cursor_consumes_only_prior_observations_and_recovers_after_loss() {
    let mut p = event_control();
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    let id = subscribe["request_id"].as_u64().unwrap();
    next_retry(&mut p);
    p.response(ordered(p.next, id, 2, "running")).unwrap();
    let serial = p.snapshot.observation_serial;
    let mut event = hello();
    event["subscription_id"] = json!(id);
    event["sequence"] = json!(1);
    event["source"] = json!({"kind":"runner","owner":"work"});
    event["event_type"] = json!("work.operation.changed");
    event["payload"]["operation"] = json!({"operation_id":"one","kind":"finalize","outcome":"pending"});
    assert!(p.notification(event.clone()).unwrap().is_some());
    event["sequence"] = json!(2);
    event["source"]["owner"] = json!("observation");
    event["event_type"] = json!("runner.observation.changed");
    event["payload"] = json!({"observation":observed(1,"suspended")["observation"]});
    p.notification(event.clone()).unwrap();
    assert_eq!(p.snapshot.observation_serial, serial);
    assert_eq!(p.snapshot.activity, Activity::Running);
    p.request(None, "private").unwrap();
    p.written_bytes = p.queued_bytes;
    event["sequence"] = json!(3);
    p.notification(event).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Suspended);
    p.response(ordered(p.next, id, 3, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    p.request(None, "private").unwrap();
    p.pending.get_mut(&p.next).unwrap().started = Instant::now() - COMPLETION_TIMEOUT;
    assert!(p.expire_completion());
    assert!(p.snapshot.activity_current && !p.snapshot.observation_current);
    p.request(Some("/status".into()), "private").unwrap();
    p.response(ordered(p.next, id, 3, "running")).unwrap();
    assert!(p.snapshot.observation_current && p.snapshot.observation_failure.is_none());

    p.delivery_lost();
    assert!(p.snapshot.delivery_incomplete && !p.snapshot.activity_current && p.snapshot.coverage.is_empty());
    let renewed = next_retry(&mut p);
    p.response(subscription_accepted(&renewed)).unwrap();
    assert!(p.snapshot.delivery_incomplete);
    next_retry(&mut p);
    p.response(observed(p.next, "idle")).unwrap();
    assert!(p.snapshot.activity_current && p.snapshot.observation_current && !p.snapshot.delivery_incomplete);
}

#[test]
fn discovery_failure_has_one_retry_and_partial_activity_gets_one_repair() {
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&hello()).unwrap();
    p.request(None, "private").unwrap();
    p.response(packet(p.next, "failure", "completed")).unwrap();
    next_retry(&mut p);
    p.response(packet(p.next, "failure", "completed")).unwrap();
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    let mut p = event_control();
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    next_retry(&mut p);
    p.response(observed(p.next, "idle")).unwrap();
    p.request(None, "private").unwrap();
    let mut partial = observed(p.next, "running");
    partial["observation_unavailable"] = json!(true);
    p.response(partial).unwrap();
    assert!(p.snapshot.activity_current && !p.snapshot.observation_current);
    next_retry(&mut p);
    p.response(observed(p.next, "running")).unwrap();
    assert!(p.snapshot.observation_current);
}

fn observed(id: u64, activity: &str) -> Value {
    let mut reply = packet(id, "accepted", "completed");
    reply["observation"] = observation();
    reply["observation"]["activity"] = json!(activity);
    reply
}

#[test]
fn suspended_snapshot_and_newer_attention_event_survive_late_baseline() {
    let mut p = ready();
    p.request(None, "private").unwrap();
    let mut reply = observed(p.next, "suspended");
    reply["observation"]["attention"]["suspension_status"] = json!("active");
    reply["observation"]["execution"]["lifecycle_state"] = json!("TASK_SUSPENDED");
    p.response(reply).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Suspended);
    assert_eq!(p.snapshot.observation.as_ref().unwrap().attention.suspension_status, "active");

    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.written_bytes = p.queued_bytes;
    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["sequence"] = json!(1);
    event["payload"]["observation"] = observed(1, "attention")["observation"].clone();
    event["payload"]["observation"]["attention"]["account_setup_required"] = json!(true);
    p.notification(event.clone()).unwrap();
    p.response(observed(baseline, "idle")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert!(p.snapshot.observation.as_ref().unwrap().attention.account_setup_required);
    event["sequence"] = json!(2);
    event["payload"]["observation"] = observed(2, "running")["observation"].clone();
    p.notification(event).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(!p.snapshot.observation.as_ref().unwrap().attention.account_setup_required);
}

#[test]
fn work_disposition_survives_the_native_snapshot_independently_of_activity() {
    let mut p = ready();
    p.request(None, "private").unwrap();
    let mut reply = observed(p.next, "idle");
    let execution = json!({"lifecycle_state":"INTERACTIVE_READY","owned_execution_alive":false,"workflow_kind":"",
        "task_phase_active":false,"recovery_supervision_active":true,"task_authority_retained":true,
        "fresh_work_eligible":false,"work_disposition":"continuation","work_blocker":"workload",
        "work_blocking_reason":"A retained workload needs recovery.","work_next_command":"/resume"});
    reply["observation"]["execution"] = execution.clone();
    p.response(reply).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Idle);
    assert_eq!(serde_json::to_value(&p.snapshot).unwrap()["observation"]["execution"], execution);
}

#[test]
fn accepted_command_unknown_refreshes_once_without_replaying_the_command() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.response(observed(baseline, "running")).unwrap();
    let early = Instant::now() + Duration::from_millis(100);
    p.request(Some("/status".into()), "private").unwrap();
    let older = p.next;
    p.request(Some("/status".into()), "private").unwrap();
    let newer = p.next;
    p.response(observed(newer, "unknown")).unwrap();
    p.response(observed(older, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Unknown);
    assert!(p.snapshot.results.iter().all(|result| result.state == "accepted"));
    assert!(follow_up(&mut p, early).is_none());
    let refresh = next_retry(&mut p);
    assert_eq!(refresh["operation"], "observe");
    p.response(observed(refresh["request_id"].as_u64().unwrap(), "unknown")).unwrap();
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    p.request(None, "private").unwrap();
    p.response(observed(p.next, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
}

fn expire_read(p: &mut Protocol, id: u64) {
    p.written_bytes = p.queued_bytes;
    p.pending.get_mut(&id).unwrap().started = Instant::now() - COMPLETION_TIMEOUT - Duration::from_secs(1);
    assert!(p.expire_completion());
    assert!(!p.pending.contains_key(&id));
}
#[test]
fn unknown_activity_reobserves_once_then_coalesces_valid_work_triggers() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.response(observed(baseline, "unknown")).unwrap();
    let before_cooldown = Instant::now() + Duration::from_millis(100);
    let one_shot = next_retry(&mut p)["request_id"].as_u64().unwrap();
    p.response(observed(one_shot, "unknown")).unwrap();
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());

    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"work"});
    event["event_type"] = json!("work.changed");
    event["payload"] = json!({"change":"updated","work":{
        "observation_id":"api:1","origin":"api","submission_request_id":1,"run_mode":"task-run",
        "state":"active","admission":"admitted","work_id":{"kind":"task","id":"fixture"},
        "execution_id":"","event_id":2,"started_event_id":1,"terminal":false,"outcome":"pending",
        "code":"","owner":"input_consumer","owner_revision":0
    }});
    let serial = p.snapshot.observation_serial;
    for sequence in 1..=3 {
        event["sequence"] = json!(sequence);
        assert!(p.notification(event.clone()).unwrap().is_some());
    }
    assert!(follow_up(&mut p, before_cooldown).is_none());
    assert_eq!(p.snapshot.activity, Activity::Unknown);
    assert_eq!(p.snapshot.observation_serial, serial);
    let refresh = next_retry(&mut p)["request_id"].as_u64().unwrap();
    event["sequence"] = json!(4);
    assert!(p.notification(event.clone()).unwrap().is_some());
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    p.response(observed(refresh, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    event["sequence"] = json!(5);
    assert!(p.notification(event.clone()).unwrap().is_some());
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());

    event["sequence"] = json!(6);
    event["payload"]["work"] = Value::Null;
    assert!(p.notification(event).unwrap().is_none());
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.delivery_incomplete);
    assert_eq!(next_retry(&mut p)["operation"], "events.subscribe");
}

#[test]
fn geometry_v1_uses_the_hello_identity_and_keeps_apply_dimensions_native() {
    let mut advertised = hello();
    advertised["terminal_geometry"] = json!({"version":1,"operations":[
        "terminal_geometry.prepare", "terminal_geometry.apply", "terminal_geometry.status",
        "terminal_geometry.finish", "terminal_geometry.cancel"]});
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&advertised).unwrap();
    assert!(p.public_snapshot().terminal_geometry_supported);
    p.snapshot.state = "ready".into();
    let generation = p.snapshot.presentation_generation;
    let recover = || geometry::Request::Recover { transition: "a".repeat(32), rows: 20, columns: 40 };
    assert!(!p.public_snapshot().terminal_geometry_recovery_supported);
    assert!(p.geometry_request(recover(), generation, std::sync::mpsc::channel().0, "private").is_err());
    let request = || geometry::Request::Apply { transition: "a".repeat(32), rows: 20, columns: 40 };
    let (send, receive) = std::sync::mpsc::channel();
    assert!(p.geometry_request(request(), generation + 1, send.clone(), "private").is_err());
    let wire: Value = serde_json::from_slice(&p.geometry_request(request(), generation, send, "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "terminal_geometry.apply");
    assert_eq!(wire["connection_id"], advertised["connection_id"]);
    assert_eq!(wire["transition"], "a".repeat(32));
    assert!(wire.get("rows").is_none() && wire.get("columns").is_none());
    let mut reply = packet(p.next, "rejected", "completed");
    reply["code"] = json!("TERMINAL_GEOMETRY_NOT_READY");
    let mut foreign = reply.clone();
    foreign["session_id"] = json!("foreign");
    assert!(p.response(foreign).is_err());
    p.response(reply).unwrap();
    let result = receive.recv().unwrap().unwrap();
    assert_eq!(result["code"], "TERMINAL_GEOMETRY_NOT_READY");
    assert!(result.get("connection_id").is_none() && p.snapshot.results.is_empty());

    advertised["terminal_geometry"]["operations"].as_array_mut().unwrap().push(json!("terminal_geometry.recover"));
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&advertised).unwrap();
    assert!(p.public_snapshot().terminal_geometry_recovery_supported);
    p.snapshot.state = "ready".into();
    let (send, receive) = std::sync::mpsc::channel();
    let wire: Value = serde_json::from_slice(&p.geometry_request(recover(), p.snapshot.presentation_generation, send, "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "terminal_geometry.recover");
    assert_eq!(wire["transition"], "a".repeat(32));
    assert_eq!(wire["rows"], 20);
    assert_eq!(wire["columns"], 40);
    let mut reply = packet(p.next, "accepted", "completed");
    reply["transition_phase"] = json!("recovered");
    p.response(reply).unwrap();
    assert_eq!(receive.recv().unwrap().unwrap()["transition_phase"], "recovered");
}
#[cfg(windows)]
#[test]
fn geometry_settlement_cannot_be_inferred_after_expiry() {
    use geometry::{NativeResize, NativeTransition};
    use std::time::Instant;
    let deadline = Instant::now() + geometry::LEASE;
    let mut fit = NativeTransition { generation: 1, token: "a".repeat(32),
        previous: (20, 80), target: (20, 40), resize: NativeResize::Submitted { deadline } };
    let mut reply = json!({"status":"accepted", "transition_phase":"applying", "native_rows":20, "native_columns":80});
    fit.settle_from_status(&reply, Instant::now());
    assert_eq!(fit.settled_size(), None);
    reply["native_columns"] = json!(40);
    fit.settle_from_status(&reply, deadline);
    assert_eq!(fit.settled_size(), None);
    reply["transition_phase"] = json!("unconfirmed");
    fit.settle_from_status(&reply, Instant::now());
    assert_eq!(fit.settled_size(), None);
    reply["transition_phase"] = json!("applying");
    fit.settle_from_status(&reply, Instant::now());
    assert_eq!(fit.settled_size(), Some((20, 40)));

    fit.resize = NativeResize::Uncertain;
    fit.settle_from_status(&reply, Instant::now());
    assert_eq!(fit.settled_size(), None);
    fit.resize = NativeResize::NotStarted;
    assert_eq!(fit.settled_size(), Some((20, 80)));
}

#[test]
fn event_coverage_precedes_baseline_and_gap_restarts_delivery() {
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&hello()).unwrap();
    p.request(None, "private-key").unwrap();
    let mut initial = packet(1, "accepted", "completed");
    initial["observation"] = observation();
    initial["capabilities"]["event_delivery"] = json!({"version":1,
        "event_types":{"runner.observation.changed":{"kind":"runner","owner":"observation"}}});
    p.response(initial.clone()).unwrap();
    assert_eq!(p.snapshot.state, "connecting");
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    assert_eq!(subscribe["operation"], "events.subscribe");
    let mut reply = packet(2, "accepted", "completed");
    reply["api_version"] = json!(1);
    reply["subscription_id"] = json!(2);
    reply["event_types"] = subscribe["event_types"].clone();
    p.response(reply.clone()).unwrap();
    follow_up(&mut p, Instant::now()).unwrap();
    p.written_bytes = p.queued_bytes;
    let mut event = hello();
    event.as_object_mut().unwrap().extend(json!({"event":"notification","subscription_id":2,"sequence":1,
        "source":{"kind":"runner","owner":"observation"},"event_type":"runner.observation.changed",
        "payload":{"observation":observation()}})
        .as_object().unwrap().clone());
    event["payload"]["observation"]["selection"]["model"] = json!("pushed");
    event["payload"]["observation"]["activity"] = json!("mixed");
    event["payload"]["observation"]["issue_run_activity_groups"] = json!({"active":2,"suspended":1});
    event["payload"]["observation"]["account_exhaustion"] = json!(true);
    event["payload"]["observation"]["auto_resume"] = json!({
        "enabled": true, "phase": "waiting", "mode": "custom_interval"
    });
    p.notification(event.clone()).unwrap();
    initial["request_id"] = json!(3);
    p.response(initial.clone()).unwrap();
    assert!(p.snapshot.observation_current);
    let pushed = p.snapshot.observation.as_ref().unwrap();
    assert_eq!(pushed.selection.model, "pushed");
    assert_eq!(pushed.account_exhaustion, Some(true));
    let auto_resume = pushed.auto_resume.as_ref().unwrap();
    assert_eq!(auto_resume.enabled, Some(true));
    assert_eq!(auto_resume.phase.as_deref(), Some("waiting"));
    assert_eq!(auto_resume.mode.as_deref(), Some("custom_interval"));
    event["sequence"] = json!(2);
    event["payload"]["observation"]["account_exhaustion"] = Value::Null;
    event["payload"]["observation"]["auto_resume"] = json!({"enabled": null});
    p.notification(event.clone()).unwrap();
    let unknown = p.snapshot.observation.as_ref().unwrap();
    assert!(unknown.account_exhaustion.is_none());
    let auto_resume = unknown.auto_resume.as_ref().unwrap();
    assert!(auto_resume.enabled.is_none() && auto_resume.phase.is_none() && auto_resume.mode.is_none());
    assert!(follow_up(&mut p, Instant::now()).is_none());
    p.request(None, "private-key").unwrap();
    let mut failure = packet(p.next, "failure", "completed");
    failure["code"] = json!("DISPATCH_FAILED");
    p.response(failure).unwrap();
    assert!(!p.snapshot.observation_current && !p.snapshot.delivery_incomplete);
    assert_eq!(p.snapshot.activity, Activity::Mixed);
    assert_eq!(p.snapshot.observation.as_ref().unwrap().issue_run_activity_groups.as_ref().unwrap().active, 2);

    p.request(None, "private-key").unwrap();
    p.written_bytes = p.queued_bytes;
    let obsolete = p.next;
    event["sequence"] = json!(4);
    assert!(p.notification(event.clone()).unwrap().is_none());
    assert!(p.snapshot.coverage.is_empty() && p.snapshot.delivery_incomplete);
    assert_eq!(p.snapshot.activity, Activity::Mixed);
    let serial = p.snapshot.observation_serial;
    initial["request_id"] = json!(obsolete);
    initial["observation"]["activity"] = json!("running");
    p.response(initial.clone()).unwrap();
    assert_eq!(p.snapshot.observation_serial, serial);
    assert_eq!(p.snapshot.activity, Activity::Mixed);
    assert!(p.notification(event.clone()).unwrap().is_none());
    let replacement = next_retry(&mut p);
    assert_eq!(replacement["operation"], "events.subscribe");
    let id = replacement["request_id"].as_u64().unwrap();
    p.request(None, "private-key").unwrap();
    initial["request_id"] = json!(p.next);
    reply["request_id"] = json!(id);
    reply["subscription_id"] = json!(id);
    p.response(reply).unwrap();
    p.response(initial.clone()).unwrap();
    assert!(p.snapshot.delivery_incomplete && !p.snapshot.observation_current);
    assert_eq!(p.snapshot.activity, Activity::Mixed);
    let baseline = follow_up(&mut p, Instant::now()).unwrap();
    assert_eq!(baseline["operation"], "observe");
    let mut partial = packet(baseline["request_id"].as_u64().unwrap(), "accepted", "completed");
    partial["observation"] = json!({"observation_unavailable":true,"activity":"attention"});
    p.response(partial).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert!(p.snapshot.observation.is_none() && !p.snapshot.observation_current);
    event["subscription_id"] = json!(id);
    event["sequence"] = json!(1);
    event["payload"]["observation"] = observation();
    event["payload"]["observation"]["activity"] = json!("suspended");
    p.notification(event.clone()).unwrap();
    assert!(p.snapshot.observation_current && !p.snapshot.delivery_incomplete);
    assert_eq!(p.snapshot.activity, Activity::Suspended);
    event["event_type"] = json!("events.incomplete");
    event["sequence"] = json!(2);
    assert!(p.notification(event).unwrap().is_none());
    assert!(p.snapshot.delivery_incomplete && p.snapshot.coverage.is_empty());
    assert_eq!(p.snapshot.activity, Activity::Suspended);
    let retry = next_retry(&mut p);
    assert_eq!(retry["operation"], "events.subscribe");
    p.response(subscription_accepted(&retry)).unwrap();
    let fresh = follow_up(&mut p, Instant::now()).unwrap();
    p.response(observed(fresh["request_id"].as_u64().unwrap(), "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.observation_current && !p.snapshot.delivery_incomplete);
}

#[test]
fn subscription_retries_recover_and_ignore_expired_attempt_replies() {
    let mut p = event_control();
    let failed = follow_up(&mut p, Instant::now()).unwrap();
    let failure_time = Instant::now();
    p.response(packet(failed["request_id"].as_u64().unwrap(), "failure", "completed")).unwrap();
    assert!(p.snapshot.delivery_incomplete);
    assert!(follow_up(&mut p, failure_time + Duration::from_millis(100)).is_none());
    let mut timed_out = next_retry(&mut p);
    for _ in 0..35 {
        assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
        expire_read(&mut p, timed_out["request_id"].as_u64().unwrap());
        timed_out = next_retry(&mut p);
    }
    expire_read(&mut p, timed_out["request_id"].as_u64().unwrap());
    let newer = next_retry(&mut p);
    p.response(subscription_accepted(&timed_out)).unwrap();
    assert!(p.snapshot.subscription.is_none());
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    p.response(subscription_accepted(&newer)).unwrap();
    assert_eq!(p.snapshot.subscription, newer["request_id"].as_u64());
    assert!(p.snapshot.delivery_incomplete);
    assert_eq!(p.snapshot.activity, Activity::Idle);
    let fresh = follow_up(&mut p, Instant::now()).unwrap();
    p.response(observed(fresh["request_id"].as_u64().unwrap(), "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(!p.snapshot.delivery_incomplete);
}
#[test]
fn baseline_failure_and_timeout_retry_without_accepting_a_late_sample() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    expire_read(&mut p, subscribe["request_id"].as_u64().unwrap());
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    assert!(p.snapshot.delivery_incomplete);
    let first = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    let failed_at = Instant::now();
    p.response(packet(first, "failure", "completed")).unwrap();
    assert!(follow_up(&mut p, failed_at + Duration::from_millis(100)).is_none());
    let second = next_retry(&mut p)["request_id"].as_u64().unwrap();
    expire_read(&mut p, second);
    assert_eq!(p.snapshot.observation_failure.as_ref().unwrap().request_id, second);
    let third = next_retry(&mut p)["request_id"].as_u64().unwrap();
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    p.response(observed(second, "idle")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Idle);
    assert!(p.snapshot.delivery_incomplete && !p.snapshot.observation_current);
    p.response(observed(third, "attention")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert!(!p.snapshot.delivery_incomplete && p.snapshot.observation_current);
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
}

#[test]
fn partial_ordered_event_can_supersede_a_baseline_without_stalling_recovery() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    expire_read(&mut p, subscribe["request_id"].as_u64().unwrap());
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["sequence"] = json!(1);
    event["payload"]["observation"] = observation();
    p.notification(event.clone()).unwrap();
    assert!(p.snapshot.delivery_incomplete);
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.written_bytes = p.queued_bytes;
    event["sequence"] = json!(2);
    event["payload"]["observation"] = json!({"observation_unavailable":true,"activity":"attention"});
    p.notification(event).unwrap();
    p.response(observed(baseline, "idle")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert!(p.snapshot.delivery_incomplete && !p.snapshot.observation_current);
    let retry = next_retry(&mut p)["request_id"].as_u64().unwrap();
    p.response(observed(retry, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.observation_current && !p.snapshot.delivery_incomplete);
}

#[test]
fn observation_events_publish_each_new_snapshot_and_keep_explicit_observe() {
    let mut p = Protocol::new(42, "expected".into());
    p.hello(&hello()).unwrap();
    p.request(None, "private-key").unwrap();
    let mut initial = packet(1, "accepted", "completed");
    initial["observation"] = observation();
    initial["observation"]["activity"] = json!("mixed");
    initial["observation"]["issue_run_activity_groups"] = json!({"active":1,"suspended":2});
    let offer = json!({"issue_run_id":"ir-9","state_revision":4,"groups":[
        {"work_group_id":"WG3","generation":3,"target":"opaque.A","state":"available"}]});
    initial["observation"]["issue_run_group_resume"] = offer.clone();
    initial["capabilities"]["event_delivery"] = json!({"version":1,
        "event_types":{"runner.observation.changed":{"kind":"runner","owner":"observation"}}});
    p.response(initial).unwrap();
    let initial = serde_json::to_value(&p.snapshot).unwrap();
    assert_eq!(initial["activity"], "mixed");
    assert_eq!(initial["observation"]["issue_run_activity_groups"], json!({"active":1,"suspended":2}));
    assert_eq!(initial["observation"]["issue_run_group_resume"], offer);
    follow_up(&mut p, Instant::now()).unwrap();
    let mut subscribed = packet(2, "accepted", "completed");
    subscribed["api_version"] = json!(1);
    subscribed["subscription_id"] = json!(2);
    subscribed["event_types"] = json!(["runner.observation.changed"]);
    p.response(subscribed).unwrap();
    follow_up(&mut p, Instant::now()).unwrap();
    p.written_bytes = p.queued_bytes;
    let mut event = hello();
    event.as_object_mut().unwrap().extend(json!({"subscription_id":2,"sequence":1,
        "source":{"kind":"runner","owner":"observation"},"event_type":"runner.observation.changed",
        "payload":{"observation":observation()}})
        .as_object().unwrap().clone());
    event["payload"]["observation"]["issue_run_group_resume"] = offer;
    event["payload"]["observation"]["issue_run_group_resume"]["groups"][0]["state"] = json!("waiting_capacity");
    event["payload"]["observation"]["issue_run_group_resume"]["group_results"] =
        json!([{"work_group_id":"WG3","resume_target":"old","status":"FAILURE","actual_result":"token=fixture"}]);
    event["payload"]["observation"]["activity"] = json!("running");
    p.notification(event.clone()).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    let serial = p.snapshot.observation_serial;
    let changed = &serde_json::to_value(&p.snapshot).unwrap()["observation"]["issue_run_group_resume"];
    assert_eq!(changed["state_revision"], 4);
    assert_eq!(changed["groups"][0]["state"], "waiting_capacity");
    assert_eq!(changed["group_results"][0]["resume_target"], "old");
    assert_eq!(changed["group_results"][0]["actual_result"], "token=[redacted]");
    let mut full = packet(3, "accepted", "completed");
    full["observation"] = observation();
    full["observation"]["activity"] = json!("idle");
    p.response(full).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.observation_current);
    assert!(follow_up(&mut p, Instant::now()).is_none());
    for (sequence, state, groups) in [
        (2, "suspended", Value::Null),
        (3, "running", Value::Null),
        (4, "mixed", json!({"active":2,"suspended":1})),
        (5, "idle", Value::Null),
    ] {
        event["sequence"] = json!(sequence);
        event["payload"]["observation"] = observation();
        event["payload"]["observation"]["activity"] = json!(state);
        if !groups.is_null() {
            event["payload"]["observation"]["issue_run_activity_groups"] = groups.clone();
        }
        p.notification(event.clone()).unwrap();
        let published = serde_json::to_value(&p.snapshot).unwrap();
        assert_eq!(published["activity"], state);
        assert_eq!(published["observation"]["issue_run_activity_groups"], groups);
    }
    event["sequence"] = json!(6);
    event["payload"]["observation"] = json!({"observation_unavailable":true,"activity":"attention"});
    p.notification(event).unwrap();
    assert_eq!(p.snapshot.observation_serial, serial + 5);
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert!(!p.snapshot.observation_current && p.snapshot.observation.is_none() && p.observed_at.is_none());
    assert!(follow_up(&mut p, Instant::now()).is_none());
    p.request(None, "private-key").unwrap();
    let mut explicit = packet(4, "accepted", "completed");
    explicit["observation"] = observation();
    explicit["observation"]["activity"] = json!("suspended");
    p.response(explicit).unwrap();
    assert_eq!(p.snapshot.observation_serial, serial + 6);
    assert_eq!(p.snapshot.activity, Activity::Suspended);
    assert!(p.snapshot.observation_current && p.observed_at.is_some());
}
#[test]
fn issue_reports_command_retains_receipt_without_resuming_work() {
    let mut p = ready();
    p.request(Some("/report".into()), "private-key").unwrap();
    let request = p.next;
    p.written_bytes = p.queued_bytes;
    p.response(packet(request, "accepted", "queued")).unwrap();
    let mut result = packet(request, "accepted", "completed");
    result["owner_status"] = json!("SUCCESS");
    result["issue_run_id"] = json!("ir-199");
    result["report_id"] = json!("interim-id");
    result["observation"] = observation();
    p.response(result).unwrap();
    let receipt = p.snapshot.results.last().unwrap();
    assert_eq!(receipt.issue_run_id.as_deref(), Some("ir-199"));
    assert_eq!(receipt.report_id.as_deref(), Some("interim-id"));
    assert_eq!(receipt.execution_completed, None);
}

#[test]
fn queued_resume_waits_for_activity_and_late_receipt_cannot_restore_suspension() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap();
    p.response(ordered(baseline["request_id"].as_u64().unwrap(), 2, 0, "suspended")).unwrap();
    p.request(Some("/resume".into()), "private-key").unwrap();
    let resume = p.next;
    p.written_bytes = p.queued_bytes;
    p.response(packet(resume, "accepted", "queued")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Suspended);

    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["sequence"] = json!(1);
    event["payload"]["observation"] = observed(1, "running")["observation"].clone();
    p.notification(event).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    let serial = p.snapshot.observation_serial;
    p.response(observed(resume, "suspended")).unwrap();
    assert_eq!(p.snapshot.results[0].state, "accepted");
    assert_eq!(p.snapshot.observation_serial, serial);
    assert_eq!(p.snapshot.activity, Activity::Running);
}

#[test]
fn queued_activity_after_priority_reply_requires_current_observation() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap();
    p.response(observed(baseline["request_id"].as_u64().unwrap(), "running")).unwrap();
    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["payload"]["observation"] = observation();
    event["payload"]["observation"]["activity"] = json!("suspended");
    for (seq, current) in [(1, "running"), (2, "suspended")] {
        event["sequence"] = json!(seq);
        p.notification(event.clone()).unwrap();
        assert_eq!(p.snapshot.activity, Activity::Running);
        assert!(!p.snapshot.observation_current);
        let read = follow_up(&mut p, Instant::now()).unwrap();
        assert!(follow_up(&mut p, Instant::now()).is_none());
        p.response(observed(read["request_id"].as_u64().unwrap(), current)).unwrap();
        assert!(p.snapshot.observation_current);
    }
    assert_eq!(p.snapshot.activity, Activity::Suspended);
}

#[test]
fn foreground_push_is_visible_before_the_blocked_observe_can_finish() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap();
    p.response(ordered(baseline["request_id"].as_u64().unwrap(), 2, 0, "suspended")).unwrap();
    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["payload"]["observation"] = observation();
    event["payload"]["observation"]["activity"] = json!("attention");
    event["sequence"] = json!(1);
    p.notification(event.clone()).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    p.request(None, "private").unwrap();
    let read = p.next;
    p.written_bytes = p.queued_bytes;
    event["payload"]["observation"]["activity"] = json!("running");
    event["sequence"] = json!(2);
    p.notification(event).unwrap();
    p.response(observed(read, "suspended")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
}

#[test]
fn fatal_event_read_failures_stop_recovery() {
    for code in ["AUTHENTICATION_FAILED", "SESSION_IDENTITY_MISMATCH", "UNSUPPORTED_VERSION", "REQUEST_ID_NOT_INCREASING"] {
        let mut p = event_control();
        let subscribe = follow_up(&mut p, Instant::now()).unwrap();
        let mut rejected = packet(subscribe["request_id"].as_u64().unwrap(), "rejected", "completed");
        rejected["code"] = json!(code);
        let error = p.response(rejected).unwrap_err();
        p.disconnect(error);
        assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    }
    let mut p = event_control();
    let request = follow_up(&mut p, Instant::now()).unwrap();
    let mut invalid = subscription_accepted(&request);
    invalid["subscription_id"] = json!(99);
    assert!(p.response(invalid).is_err());

    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    let mut rejected = packet(baseline, "rejected", "completed");
    rejected["code"] = json!("INVALID_REQUEST");
    p.response(rejected).unwrap();
    assert!(p.snapshot.delivery_incomplete || !p.snapshot.observation_current);
    assert_eq!(next_retry(&mut p)["operation"], "observe");
}

#[test]
fn session_closure_cancels_scheduled_subscription_recovery() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    expire_read(&mut p, subscribe["request_id"].as_u64().unwrap());
    p.disconnect("Runner control closed");
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
}

#[test]
fn malformed_optional_mixed_groups_keep_the_full_observation() {
    let mut value = observation();
    value["activity"] = json!("mixed");
    for groups in [Value::Null, json!({"active":1}), json!({"active":"1","suspended":1}),
        json!({"active":-1,"suspended":1}), json!({"active":1,"suspended":1.5})] {
        value["issue_run_activity_groups"] = groups;
        let mut p = ready();
        Protocol::apply_observation(&mut p.snapshot, &mut p.observed_at, &value, false).unwrap();
        assert_eq!(p.snapshot.activity, Activity::Mixed);
        assert!(p.snapshot.observation.unwrap().issue_run_activity_groups.is_none());
    }
}

#[test]
fn subagent_workload_observation_preserves_connected_identity_and_legacy_attention() {
    let mut value = observation();
    let exact = json!({
        "session_state": "interrupted_ready", "subagent_run_id": "run", "invocation_id": "turn",
        "role_id": "reviewer", "workload_name": "Reviewer_3", "runner_session_id": "successor",
        "selection": {"profile":"first", "model":"m0", "reasoning_effort":"high",
            "service_tier":"default", "target":null, "source":"pinned"}
    });
    value["subagent_run"] = exact.clone();
    let mut protocol = ready();
    Protocol::apply_observation(&mut protocol.snapshot, &mut protocol.observed_at, &value, false).unwrap();
    let public = serde_json::to_value(protocol.public_snapshot()).unwrap();
    assert_eq!(public["observation"]["subagent_run"], exact);

    value["subagent_run"]["selection"]["target"] = json!({"owner":"Project","project":"Exact"});
    Protocol::apply_observation(&mut protocol.snapshot, &mut protocol.observed_at, &value, false).unwrap();
    let bound = serde_json::to_value(protocol.public_snapshot()).unwrap();
    assert_eq!(bound["observation"]["subagent_run"], value["subagent_run"]);

    for role in ["registered", ""] {
        let idle = json!({"session_state": if role.is_empty() { "role_required" } else { "awaiting_input" },
            "role_id":role, "subagent_run_id":"", "invocation_id":"", "input_ready":!role.is_empty(), "active":false});
        value["subagent_run"] = idle.clone();
        Protocol::apply_observation(&mut protocol.snapshot, &mut protocol.observed_at, &value, false).unwrap();
        let public = serde_json::to_value(protocol.public_snapshot()).unwrap();
        assert_eq!(public["observation"]["subagent_run"], idle);
    }

    let mut legacy = json!({
        "session_state": "output_correction_required", "subagent_run_id": "run", "invocation_id": "turn"
    });
    value["subagent_run"] = legacy.clone();
    Protocol::apply_observation(&mut protocol.snapshot, &mut protocol.observed_at, &value, false).unwrap();
    let public = serde_json::to_value(protocol.public_snapshot()).unwrap();
    assert_eq!(public["observation"]["subagent_run"], legacy);

    legacy["session_state"] = json!("awaiting_input");
    value["subagent_run"] = legacy;
    Protocol::apply_observation(&mut protocol.snapshot, &mut protocol.observed_at, &value, false).unwrap();
    assert!(protocol.snapshot.observation.unwrap().subagent_run.is_none());
}

#[test]
fn authenticated_observation_updates_providers_independently() {
    let mut protocol = ready();
    for (id, (input, expected)) in (2..).zip([(Some(json!("codex")), json!("codex")),
        (Some(json!("claude")), json!("claude")), (Some(json!("none")), json!("none")),
        (None, Value::Null), (Some(Value::Null), Value::Null),
        (Some(json!("other")), Value::Null), (Some(json!({"id":"claude"})), Value::Null)]) {
        protocol.request(None, "private-key").unwrap();
        let mut observed = packet(id, "accepted", "completed");
        observed["observation"] = observation();
        observed["observation"]["selection"]["agent_id"] = json!("codex");
        if let Some(value) = input { observed["observation"]["configured_startup_agent_id"] = value; }
        protocol.response(observed).unwrap();
        let snapshot = serde_json::to_value(protocol.public_snapshot()).unwrap();
        assert_eq!(snapshot["state"], "ready");
        assert_eq!(snapshot["observation"]["selection"]["agent_id"], "codex");
        assert_eq!(snapshot["observation"]["configured_startup_agent_id"], expected);
    }
}
#[test]
fn same_connection_replaces_provider_commands_and_capabilities() {
    let mut protocol = ready();
    for (id, (provider, model_enabled)) in (2..).zip([
        ("codex", true), ("claude", true), ("none", false), ("codex", true),
    ]) {
        protocol.request(None, "private-key").unwrap();
        let mut reply = packet(id, "accepted", "completed");
        reply["observation"] = observation();
        reply["observation"]["selection"]["agent_id"] = json!(provider);
        reply["observation"]["configured_startup_agent_id"] = json!("codex");
        reply["observation"]["commands"] = json!([{"id":"model","text":"/model","aliases":[],
            "enabled":model_enabled,"visible":model_enabled,"disabled_reason":"","description":"","children":[]}]);
        if model_enabled {
            reply["capabilities"]["session_config"] = json!({"version":1,"operations":["session_config.inspect"],
                "options_page_size":2,"options_revision":true,"interaction_owner":"runner_terminal","automatic_retry":false});
        }
        protocol.response(reply).unwrap();
        let snapshot = protocol.public_snapshot();
        let view = snapshot.observation.unwrap();
        assert_eq!(view.selection.agent_id.as_deref(), Some(provider));
        assert_eq!(view.configured_startup_agent_id, Some(StartupProvider::Codex));
        assert_eq!(view.commands[0].enabled, model_enabled);
        assert_eq!(snapshot.features.session_config.is_some(), model_enabled);
    }
}
#[test]
fn direct_user_action_event_survives_late_baseline() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.written_bytes = p.queued_bytes;
    let mut event = hello();
    event["subscription_id"] = subscribe["request_id"].clone();
    event["sequence"] = json!(1);
    event["source"] = json!({"kind":"runner","owner":"observation"});
    event["event_type"] = json!("runner.observation.changed");
    event["payload"]["observation"] = observed(1, "attention")["observation"].clone();
    event["payload"]["observation"]["run_mode"] = json!("direct-run");
    event["payload"]["observation"]["direct_user_action"] = json!({
        "kind":"browser_authentication","request_id":"A","waiting_since":"origin","state":"waiting"});
    p.notification(event).unwrap();
    p.response(observed(baseline, "idle")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Attention);
    assert_eq!(p.snapshot.observation.unwrap().direct_user_action.unwrap().request_id, "A");
}
#[test]
fn direct_user_action_excludes_browser_details() {
    for state in ["waiting", "responded", "cancelled", "invalid"] {
        let mut full = observation();
        full["direct_user_action"] = json!({"kind":"browser_authentication","request_id":"key",
            "waiting_since":"origin","state":state,"response":"private"});
        let decoded: Observation = serde_json::from_value(full).unwrap();
        let encoded = serde_json::to_value(decoded).unwrap();
        assert!(!encoded.to_string().contains("private"));
        if state == "invalid" {
            assert!(encoded.get("direct_user_action").is_none());
        } else {
            assert_eq!(encoded["direct_user_action"]["state"], state);
            assert_eq!(encoded["direct_user_action"]["request_id"], "key");
            assert_eq!(encoded["direct_user_action"]["waiting_since"], "origin");
        }
    }
}
#[test]
fn optional_user_action_preserves_old_observations_and_opaque_fields() {
    let old: Observation = serde_json::from_value(observation()).unwrap();
    assert!(old.issue_run_user_action.is_none());
    let mut full = observation();
    full["issue_run_user_action"] = json!({"schema_version":"issue-run-user-action-v1",
        "status":"required", "issue_run_id":"ir", "state_revision":7,
        "requirements":[{"kind":"human_request","request_key":"key","request_version":"v1",
            "work_group_id":"group","waiting_since":"origin","question":"private"}]});
    let decoded: Observation = serde_json::from_value(full.clone()).unwrap();
    assert_eq!(decoded.issue_run_user_action.as_ref().unwrap().state_revision, Some(7));
    let requirement = &decoded.issue_run_user_action.as_ref().unwrap().requirements[0];
    assert_eq!(requirement.work_group_id, "group");
    assert_eq!(requirement.waiting_since, "origin");
    assert!(!serde_json::to_string(&decoded).unwrap().contains("private"));
    full["issue_run_user_action"] = json!({"status":"required"});
    let decoded: Observation = serde_json::from_value(full).unwrap();
    assert_eq!(decoded.issue_run_user_action.unwrap().status, "unknown");
}
#[test]
fn issue_execution_projection_is_optional_and_excludes_private_fields() {
    let mut payload = observation();
    assert!(serde_json::from_value::<Observation>(payload.clone()).unwrap().issue_run_execution.is_none());
    payload["issue_run_execution"] = json!({
        "schema_version":"issue-run-execution-v1", "status":"running", "issue_run_id":"ir-1", "state_revision":5,
        "interpreter":{"invocation_id":"main", "launch_generation":2, "thread_id":"thread", "turn_id":"turn",
            "instance_id":"instance", "opaque":"private"}
    });
    let view = serde_json::from_value::<Observation>(payload.clone()).unwrap();
    assert_eq!(view.issue_run_execution.as_ref().unwrap().interpreter.as_ref().unwrap().launch_generation, 2);
    assert!(!serde_json::to_string(&view).unwrap().contains("private"));
    payload["issue_run_execution"]["interpreter"]["launch_generation"] = json!("bad");
    let malformed = serde_json::from_value::<Observation>(payload).unwrap().issue_run_execution.unwrap();
    assert_eq!(malformed.status, "unknown");
    assert!(malformed.schema_version.is_empty());
}
#[test]
fn issue_execution_ownership_replaced_with_each_authenticated_sample() {
    let mut protocol = ready();
    let ownership = |status: &str, revision: Value| json!({
        "schema_version":"issue-run-execution-ownership-v1", "issue_run_id":"ir",
        "state_revision":revision, "status":status
    });
    for (index, sample) in [
        ownership("absent", json!(5)), ownership("present", json!(5)),
        ownership("absent", json!(5)), ownership("unknown", Value::Null),
        ownership("absent", json!(5)), ownership("absent", json!("bad")),
        ownership("absent", json!(5)), Value::Null,
    ].into_iter().enumerate() {
        protocol.request(None, "private").unwrap();
        let mut reply = packet(index as u64 + 2, "accepted", "completed");
        let mut value = observation();
        value["run_mode"] = json!("issue-run");
        if !sample.is_null() { value["issue_run_execution_ownership"] = sample.clone(); }
        reply["observation"] = value;
        protocol.response(reply).unwrap();
        let projected = json!(protocol.public_snapshot().observation.unwrap());
        let expected = if sample["state_revision"].is_string() { Value::Null } else { sample };
        assert_eq!(projected["issue_run_execution_ownership"], expected);
    }
}
#[test]
fn issue_observation_binds_live_interpreter_and_handles_incomplete_native_fields() {
    let mut protocol = ready();
    assert!(protocol.public_snapshot().observation.unwrap().issue_run_execution.is_none());
    protocol.request(None, "private").unwrap();
    let mut live = packet(2, "accepted", "completed");
    live["observation"] = observation();
    live["observation"]["run_mode"] = json!("issue-run");
    live["observation"]["issue_run_execution"] = json!({
        "schema_version":"issue-run-execution-v1", "status":"running", "issue_run_id":"ir",
        "state_revision":5, "interpreter":{"invocation_id":"invocation","instance_id":"instance",
            "launch_generation":2,"thread_id":"thread","turn_id":"turn"}
    });
    let mut crossed = live.clone();
    crossed["session_id"] = json!("different");
    assert!(protocol.response(crossed).is_err());
    assert!(protocol.public_snapshot().observation.unwrap().issue_run_execution.is_none());
    protocol.response(live).unwrap();
    let signal = protocol.public_snapshot().observation.unwrap().issue_run_execution.unwrap();
    assert_eq!((signal.status.as_str(), signal.state_revision), ("running", Some(5)));

    let mut unbound = observation();
    unbound["issue_run_user_action"] = json!({"schema_version":"issue-run-user-action-v1",
        "status":"not_required", "issue_run_id":"", "requirements":[]});
    unbound["issue_run_execution"] = json!({"schema_version":"issue-run-execution-v1",
        "status":"idle", "issue_run_id":"", "state_revision":null});
    let partial: Observation = serde_json::from_value(unbound.clone()).unwrap();
    assert_eq!(partial.issue_run_user_action.unwrap().status, "unknown");
    assert_eq!(partial.issue_run_execution.unwrap().status, "unknown");
    unbound["issue_run_user_action"]["state_revision"] = Value::Null;
    unbound["issue_run_execution"]["interpreter"] = Value::Null;
    let complete: Observation = serde_json::from_value(unbound).unwrap();
    assert_eq!(complete.issue_run_user_action.unwrap().status, "not_required");
    assert_eq!(complete.issue_run_execution.unwrap().status, "idle");
}
#[test]
fn hello_binds_the_actual_created_process_and_expected_session() {
    for field in ["process_id", "session_id", "version", "connection_id"] {
        let mut changed = hello(); changed[field] = json!("stale");
        assert!(Protocol::new(42, "expected".into()).hello(&changed).is_err());
    }
    assert_eq!(ready().snapshot.state, "ready");
}

#[test]
fn partial_observation_retires_full_view_without_disconnect_and_can_recover() {
    let mut protocol = ready();
    protocol.request(None, "private").unwrap();
    let mut partial = packet(2, "accepted", "completed");
    partial["observation"] = json!({"observation_unavailable":true,"activity":"attention",
        "issue_run_user_action":{"schema_version":"issue-run-user-action-v1","status":"unknown"}});
    protocol.response(partial).unwrap();
    assert!(protocol.connection.is_some());
    assert_eq!(protocol.snapshot.state, "ready");
    assert_eq!(protocol.public_snapshot().activity, Activity::Attention);
    assert!(protocol.public_snapshot().observation.is_none());
    assert!(protocol.public_snapshot().observation_age_ms.is_none());
    assert!(protocol.request(Some("/status".into()), "private").is_ok());
    assert!(protocol.feature_request(features::Request::Work(work::Request::Submit { scoped_destination: None,
        api_version: 1, checkpoint: None, reference_ids: None, instruction: "must not submit".into(),
    }), "private").is_err());
    assert!(protocol.feature_request(features::Request::Recovery(recovery::Request::Reference {
        api_version: 1, observation_id: "terminal:1".into(),
    }), "private").is_err());
    protocol.request(None, "private").unwrap();
    let mut full = packet(4, "accepted", "completed");
    full["observation"] = observation();
    protocol.response(full).unwrap();
    assert!(protocol.public_snapshot().observation.is_some());
    assert!(protocol.public_snapshot().observation_age_ms.is_some());
}
#[test]
fn subject_discovery_projects_registration_from_completed_command() {
    let mut p = ready();
    p.request(Some("/subject --list".into()), "private").unwrap();
    let mut reply = packet(2, "accepted", "completed");
    reply["observation"] = observation();
    reply["owner_status"] = json!("SUCCESS");
    reply["subjects"] = json!([{"id":"one","registered":true},{"id":"two","registered":false}]);
    reply["concepts"] = json!({"one":{"main":{"purposes":["shop"]}},"two":{}});
    p.response(reply.clone()).unwrap();
    let public = serde_json::to_value(p.snapshot).unwrap();
    assert_eq!(public["results"][0]["subjects"], reply["subjects"]);
    assert_eq!(public["results"][0]["concepts"], reply["concepts"]);
}
#[test]
fn subject_discovery_keeps_compound_choices_and_identifies_malformed_rows() {
    let mut p = ready();
    p.request(Some("/subject --list".into()), "private").unwrap();
    let mut reply = packet(2, "accepted", "completed");
    reply["observation"] = observation();
    reply["owner_status"] = json!("SUCCESS");
    reply["stage"] = json!("domain");
    reply["subjects"] = json!([{"id":"web-app-ui","registered":true}, {"id":3},
        {"id":"web-app-ui minigame","registered":true,"label":"Play"}]);
    p.response(reply).unwrap();
    let public = serde_json::to_value(p.snapshot).unwrap();
    let result = &public["results"][0];
    assert_eq!(result["subjects"].as_array().unwrap().len(), 2);
    assert_eq!(result["subjects"][1]["id"], "web-app-ui minigame");
    assert!(result["diagnostics"][0].as_str().unwrap().contains("/subject"));
}

#[test]
fn unavailable_command_observation_preserves_acknowledgement_and_retires_freshness() {
    let mut p = ready();
    p.request(Some("/status".into()), "private").unwrap();
    let mut completed = packet(2, "accepted", "completed");
    completed["observation"] = json!({"observation_unavailable":true,"activity":"running"});
    p.response(completed).unwrap();
    assert_eq!(p.snapshot.results.last().unwrap().state, "accepted");
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.observation.is_none());
    assert!(p.observed_at.is_none());
    assert!(p.connection.is_some());
    assert!(p.request(None, "private").is_ok());
}
#[test]
fn command_observations_normalize_activity_without_affecting_control() {
    let mut p = ready();
    for (id, (value, expected)) in (2..).zip([
        (Some(json!("idle")), Activity::Idle),
        (Some(json!("unknown")), Activity::Unknown),
        (Some(json!("future")), Activity::Unknown),
        (Some(json!({"state":"running"})), Activity::Unknown),
        (None, Activity::Unknown),
    ]) {
        p.request(Some("/status".into()), "private").unwrap();
        let mut completed = packet(id, "accepted", "completed");
        completed["observation"] = observation();
        if let Some(value) = value { completed["observation"]["activity"] = value; }
        p.response(completed).unwrap();
        assert_eq!(p.snapshot.activity, expected);
        assert!(p.snapshot.observation.is_some());
        assert_eq!(p.snapshot.results.last().unwrap().state, "accepted");
    }
}
#[test]
fn rejected_observations_retain_only_authenticated_sanitized_failure_evidence() {
    for (status, phase, code) in [("rejected", Some("completed"), "SESSION_NOT_READY"),
        ("failure", Some("completed"), "DISPATCH_FAILED"), ("failure", Some("completed"), "SESSION_CLOSED"),
        ("rejected", None, "CONTROL_QUEUE_FULL")] {
        let mut p = ready();
        let mut previous = observation();
        previous["activity"] = json!("mixed");
        previous["issue_run_activity_groups"] = json!({"active":1,"suspended":2});
        Protocol::apply_observation(&mut p.snapshot, &mut p.observed_at, &previous, false).unwrap();
        let generation = p.snapshot.features.generation;
        p.request(None, "private").unwrap();
        let mut reply = packet(2, status, "completed");
        if phase.is_none() { reply.as_object_mut().unwrap().remove("phase"); }
        reply["code"] = json!(code);
        reply["message"] = json!("private diagnostic must not escape");
        reply["observation"] = observation();
        p.response(reply).unwrap();
        let snapshot = p.public_snapshot();
        let failure = snapshot.observation_failure.as_ref().unwrap();
        assert_eq!((failure.request_id, failure.status.as_str(), failure.phase.as_deref(), failure.code.as_deref()),
            (2, status, phase, Some(code)));
        assert_eq!(snapshot.state, "ready");
        assert_eq!(snapshot.activity, Activity::Mixed);
        let groups = snapshot.observation.as_ref().unwrap().issue_run_activity_groups.as_ref().unwrap();
        assert_eq!((groups.active, groups.suspended), (1, 2));
        assert!(!snapshot.observation_current);
        assert_eq!(snapshot.observation_serial, 1);
        assert_eq!(snapshot.features.generation, generation);
        assert!(snapshot.detail.is_none());
        assert!(!serde_json::to_string(&snapshot).unwrap().contains("private"));
        assert!(p.pending.is_empty());
        assert!(p.request(Some("/status".into()), "private").is_ok());
        p.request(None, "private").unwrap();
        let mut full = packet(4, "accepted", "completed");
        full["observation"] = observation();
        p.response(full).unwrap();
        assert!(p.snapshot.observation_current && p.snapshot.observation_failure.is_none());
    }
}
#[test]
fn observation_freshness_advances_only_on_authenticated_completed_observations() {
    let mut protocol = ready();
    let first = protocol.public_snapshot();
    assert_eq!(first.observation_serial, 1);
    assert!(first.observation_age_ms.is_some());
    protocol.observed_at = Some(Instant::now() - Duration::from_secs(5));
    assert!(protocol.public_snapshot().observation_age_ms.unwrap() >= 5000);
    protocol.request(None, "private").unwrap();
    protocol.response(packet(2, "accepted", "queued")).unwrap();
    assert_eq!(protocol.public_snapshot().observation_serial, 1);
    let mut completed = packet(2, "accepted", "completed");
    completed["observation"] = observation();
    protocol.response(completed).unwrap();
    assert_eq!(protocol.public_snapshot().observation_serial, 2);
    assert!(protocol.public_snapshot().observation_age_ms.unwrap() < 1000);
}
#[test]
fn observation_failure_codes_never_publish_raw_text_or_unverified_identity() {
    for code in ["AUTHENTICATION_FAILED", "SESSION_IDENTITY_MISMATCH", "UNSUPPORTED_VERSION", "REQUEST_ID_NOT_INCREASING"] {
        let mut p = ready(); p.request(None, "private").unwrap();
        let mut reply = packet(2, "rejected", "completed"); reply["code"] = json!(code);
        assert!(p.response(reply).is_err());
        assert!(p.snapshot.observation_failure.is_none());
    }
    for code in [json!("private message"), json!("A".repeat(101)), Value::Null] {
        let mut p = ready(); p.request(None, "private").unwrap();
        let mut reply = packet(2, "failure", "completed"); reply["failure_code"] = code;
        p.response(reply).unwrap();
        assert!(p.snapshot.observation_failure.as_ref().unwrap().code.is_none());
        assert!(p.snapshot.detail.is_none());
    }
    for field in ["version", "process_id", "session_id", "connection_id", "request_id", "phase"] {
        let mut p = ready(); p.request(None, "private").unwrap();
        let mut reply = packet(2, "failure", "completed"); reply[field] = json!("other");
        reply["code"] = json!("UNTRUSTED_CODE");
        let error = p.response(reply).unwrap_err(); p.disconnect(error);
        assert!(p.snapshot.observation_failure.is_none());
        assert!(!p.snapshot.detail.as_ref().unwrap().contains("UNTRUSTED_CODE"));
    }
}
#[test]
fn queued_and_interaction_are_not_committed_settings() {
    let mut protocol = ready();
    let wire = protocol.request(Some("/model".into()), "private-key").unwrap();
    assert!(String::from_utf8(wire).unwrap().contains("private-key"));
    let mut queued = packet(2, "accepted", "queued");
    queued["changed"] = json!(true);
    queued["owner_status"] = json!("SETTINGS_CHANGED");
    queued["observation"] = observation();
    queued["observation"]["selection"]["model"] = json!("not-committed");
    protocol.response(queued).unwrap();
    assert_eq!(protocol.snapshot.results[0].state, "queued");
    assert!(protocol.snapshot.results[0].changed.is_none());
    assert!(protocol.snapshot.results[0].owner_status.is_none());
    assert_eq!(protocol.snapshot.observation.as_ref().unwrap().selection.model, "m");
    protocol.response(packet(2, "pending-interaction", "awaiting_interaction")).unwrap();
    assert_eq!(protocol.snapshot.results[0].state, "pending-interaction");
    let mut completed = packet(2, "accepted", "completed");
    completed["owner_status"] = json!("SETTINGS_CHANGED");
    completed["changed"] = json!(true);
    completed["settings_change_count"] = json!(1);
    completed["observation"] = observation();
    completed["observation"]["selection"]["model"] = json!("owner-confirmed");
    protocol.response(completed).unwrap();
    assert_eq!(protocol.snapshot.results[0].state, "accepted");
    assert_eq!(protocol.snapshot.results[0].changed, Some(json!(true)));
    assert_eq!(protocol.snapshot.results[0].settings_change_count, Some(json!(1)));
    assert_eq!(protocol.snapshot.observation.as_ref().unwrap().selection.model, "owner-confirmed");
    let public = serde_json::to_string(&protocol.snapshot).unwrap();
    for private in ["private-key", "process_id", "session_id", "connection_id"] { assert!(!public.contains(private)); }
}
#[test]
fn unknown_observation_outcome_does_not_commit_an_attached_idle_view() {
    let mut p = ready();
    p.request(Some("/model".into()), "private").unwrap();
    p.request(None, "private").unwrap();
    let mut reply = packet(3, "accepted", "completed");
    reply["outcome_unknown"] = json!(true);
    reply["observation"] = observation();
    p.response(reply).unwrap();
    assert_eq!(p.snapshot.observation_serial, 1);
    assert_eq!(p.snapshot.results[0].state, "sending");
    let failure = p.snapshot.observation_failure.as_ref().unwrap();
    assert_eq!(failure.status, "accepted");
    assert!(failure.code.is_none());
}
#[test]
fn rejection_failure_and_uncertainty_remain_distinct_without_replay() {
    for status in ["rejected", "failure"] {
        let mut protocol = ready();
        protocol.request(Some("/unavailable".into()), "private").unwrap();
        protocol.response(packet(2, status, "completed")).unwrap();
        assert_eq!(protocol.snapshot.results[0].state, status);
    }
    let mut protocol = ready();
    protocol.request(Some("/model".into()), "private").unwrap();
    protocol.response(packet(2, "accepted", "queued")).unwrap();
    protocol.disconnect("fixture exit");
    assert_eq!(protocol.snapshot.state, "disconnected");
    assert_eq!(protocol.snapshot.results[0].state, "outcome-unknown");
    assert!(protocol.pending.is_empty());
    assert_eq!(protocol.next, 2);
}
#[test]
fn submitted_command_limit_includes_the_wire_terminator() {
    let empty = ready().request(Some(String::new()), "private").unwrap();
    let text = "x".repeat(FRAME_BYTES - empty.len());
    assert_eq!(ready().request(Some(text.clone()), "private").unwrap().len(), FRAME_BYTES);

    let mut protocol = ready();
    let next = protocol.next;
    assert_eq!(protocol.request(Some(text + "x"), "private"),
        Err("Runner control request exceeded v1 limit"));
    assert_eq!(protocol.next, next);
    assert!(protocol.snapshot.results.is_empty());
}
#[test]
fn slash_arguments_retain_exact_wire_text_and_original_request() {
    for command in ["/brief  a brief with   spaces  ", "\t/brief\t  body  ", "/recover --issue-run-id ir-42"] {
        let mut protocol = ready();
        let wire = protocol.request(Some(command.into()), "private").unwrap();
        let packet_value: Value = serde_json::from_slice(&wire).unwrap();
        assert_eq!(packet_value["command"], command);
        let request_id = packet_value["request_id"].as_u64().unwrap();
        protocol.response(packet(request_id, "accepted", "queued")).unwrap();
        assert_eq!(protocol.snapshot.results[0].state, "queued");
        protocol.disconnect("fixture disconnect");
        let result = &protocol.snapshot.results[0];
        assert_eq!(result.id, request_id);
        assert_eq!(result.command, command);
        assert_eq!(result.state, "outcome-unknown");
        assert_eq!(protocol.next, request_id);
    }
}
#[test]
fn malformed_or_cross_session_responses_do_not_change_canonical_state() {
    for mutation in ["session_id", "process_id", "connection_id", "phase"] {
        let mut protocol = ready();
        protocol.request(Some("/status".into()), "private").unwrap();
        let mut response = packet(2, "accepted", "completed"); response[mutation] = json!("other");
        assert!(protocol.response(response).is_err());
        assert_eq!(protocol.snapshot.results[0].state, "sending");
        assert_eq!(protocol.snapshot.observation.as_ref().unwrap().selection.model, "m");
    }
    let mut protocol = ready(); protocol.request(None, "private").unwrap();
    let mut malformed = packet(2, "accepted", "completed"); malformed["observation"] = json!({"model":"invented"});
    protocol.response(malformed).unwrap();
    let failure = protocol.snapshot.observation_failure.unwrap();
    assert_eq!(failure.code.as_deref(), Some("OBSERVATION_RECEIPT_UNVERIFIED"));
    assert!(failure.decode_error.unwrap().contains("missing field"));
    assert_eq!(protocol.snapshot.observation.unwrap().selection.model, "m");
    assert!(protocol.pending.is_empty());
}

#[test]
fn foreground_observations_wait_for_terminal_answers_without_timing_out() {
    let mut protocol = ready();
    protocol.request(None, "private").unwrap();
    protocol.response(packet(2, "pending-interaction", "awaiting_interaction")).unwrap();
    protocol.pending.get_mut(&2).unwrap().started = Instant::now() - Duration::from_secs(120);
    assert!(!protocol.expired());
}

#[test]
fn task_operation_observations_and_final_command_receipts() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let mut event = hello();
    let op = json!({"kind":"finalize","operation_id":"one","outcome":"pending"});
    event["subscription_id"] = subscribe["request_id"].clone();
    event["source"] = json!({"kind":"runner","owner":"work"});
    event["event_type"] = json!("work.operation.changed");
    event["sequence"] = json!(1);
    event["payload"] = json!({"operation":op});
    assert!(p.notification(event).unwrap().is_some());
    let mut p = ready();
    p.request(Some("/finalize".into()), "private").unwrap();
    let mut reply = packet(2, "accepted", "completed");
    reply["observation"] = observation();
    reply["observation"]["task_operations"] = json!([op]);
    reply["task_operation"] = op;
    reply["task_operation"]["outcome"] = json!("succeeded");
    p.response(reply).unwrap();
    let public = serde_json::to_value(p.snapshot).unwrap();
    assert_eq!(public["results"][0]["task_operation"]["outcome"], "succeeded");
    assert_eq!(public["observation"]["task_operations"][0]["operation_id"], "one");
}

#[test]
fn issue_control_acknowledgement_preserves_phase_separately_from_execution() {
    let mut p = ready();
    #[cfg(windows)]
    {
        let ticket = "00000000-0000-4000-8000-000000000001";
        let wire = p.command_request("/interrupt".into(), Some(ticket.into()), "private").unwrap();
        assert!(serde_json::from_slice::<Value>(&wire).unwrap().get("ticket").is_none());
        assert_eq!(p.snapshot.results[0].ticket.as_deref(), Some(ticket));
    }
    #[cfg(not(windows))]
    p.request(Some("/interrupt".into()), "private").unwrap();
    let mut pause = packet(2, "accepted", "completed");
    pause["owner_status"] = json!("WAITING_USER_COMMAND");
    pause["user_pause_status"] = json!("pending");
    pause["observation"] = observation();
    pause["observation"]["issue_run_pause_status"] = json!("pending");
    p.response(pause).unwrap();
    let snapshot = serde_json::to_value(&p.snapshot).unwrap();
    assert_eq!(snapshot["results"][0]["userPauseStatus"], "pending");
    assert_eq!(snapshot["results"][0]["phase"], "completed");
    assert_eq!(snapshot["observation"]["issue_run_pause_status"], "pending");
    p.request(Some("/resume".into()), "private").unwrap();
    let mut resume = packet(3, "accepted", "completed");
    resume["owner_status"] = json!("SUCCESS");
    resume["execution_outcome"] = json!("accepted");
    resume["execution_completed"] = json!(false);
    resume["accepted_work_group_ids"] = json!(["WG3"]);
    resume["group_results"] = json!([{"work_group_id":"WG3","resume_target":"opaque.A",
        "actual_result":"stopped","recommended_next_action":"check","live_resume_outcome":"cancelled",
        "failure_code":"CANCELLED","status":"FAILURE","extra":"ignored"}]);
    p.response(resume).unwrap();
    let snapshot = serde_json::to_value(&p.snapshot).unwrap();
    assert_eq!(snapshot["results"][0]["executionCompleted"], false);
    let result = &snapshot["results"][0];
    assert_eq!(result["executionOutcome"], "accepted");
    assert_eq!(result["acceptedWorkGroupIds"], json!(["WG3"]));
    assert_eq!(result["groupResults"][0]["recommended_next_action"], "check");
    assert!(result["groupResults"][0].get("extra").is_none());
    assert_eq!(snapshot["results"][0]["phase"], "completed");
}

#[test]
fn completion_timeout_preserves_fifo_correlation_and_does_not_replay() {
    let mut p = ready();
    p.request(Some("/resume".into()), "private").unwrap();
    p.response(packet(2, "accepted", "queued")).unwrap();
    p.request(None, "private").unwrap();
    for request in p.pending.values_mut() {
        request.started = Instant::now() - Duration::from_secs(61);
    }
    assert!(p.expire_completion());
    assert!(!p.expire_completion(), "queued follower gets its own wait");
    assert_eq!(p.snapshot.state, "ready");
    assert_eq!(p.snapshot.results[0].state, "outcome-unknown");
    assert_eq!(p.snapshot.results[0].phase.as_deref(), Some("queued"));
    assert_eq!(p.snapshot.results[0].code.as_deref(), Some("CONTROL_COMPLETION_TIMEOUT"));
    p.response(packet(2, "pending-interaction", "awaiting_interaction")).unwrap();
    assert_eq!(p.snapshot.results[0].state, "outcome-unknown");
    let mut read = packet(3, "accepted", "completed");
    read["observation"] = observation();
    p.response(read).unwrap();
    assert_eq!(p.snapshot.observation_serial, 2);
    p.request(Some("/interrupt".into()), "private").unwrap();
    p.response(packet(4, "accepted", "queued")).unwrap();
    p.response(packet(4, "accepted", "completed")).unwrap();
    assert_eq!(p.snapshot.results[1].command, "/interrupt");
    assert_eq!(p.snapshot.results[1].state, "accepted");
    assert_eq!(p.snapshot.results[1].phase.as_deref(), Some("completed"));
    assert_eq!(p.snapshot.results[0].state, "outcome-unknown");
    assert!(p.pending.contains_key(&2));
    p.response(packet(2, "accepted", "completed")).unwrap();
    assert_eq!(p.snapshot.results[0].state, "accepted");
    assert_eq!(p.snapshot.results[0].phase.as_deref(), Some("completed"));
    assert_eq!(p.snapshot.results[0].code, None);
    assert_eq!(p.snapshot.results[1].state, "accepted");
    assert!(p.pending.is_empty());
    assert_eq!(p.next, 4);
    assert!(p.response(packet(2, "accepted", "completed")).is_err());
}

#[test]
fn initial_observation_accepts_authenticated_readiness_after_a_long_startup() {
    let mut protocol = Protocol::new(42, "expected".into());
    protocol.hello(&hello()).unwrap();
    protocol.request(None, "private").unwrap();
    protocol.pending.get_mut(&1).unwrap().started = Instant::now() - Duration::from_secs(120);
    assert!(!protocol.expire_completion());
    assert_eq!(protocol.snapshot.state, "connecting");
    let mut reply = packet(1, "accepted", "completed");
    reply["observation"] = observation();
    protocol.response(reply).unwrap();
    assert_eq!(protocol.snapshot.state, "ready");
    assert!(protocol.snapshot.observation.is_some());
}

#[test]
fn expired_observation_cannot_replace_a_newer_authoritative_view() {
    let mut p = ready();
    p.request(None, "private").unwrap();
    p.pending.get_mut(&2).unwrap().started = Instant::now() - Duration::from_secs(61);
    assert!(p.expire_completion());
    assert_eq!(p.snapshot.observation_failure.as_ref().unwrap().request_id, 2);
    assert!(!p.snapshot.observation_current);
    p.request(None, "private").unwrap();
    let mut newer = packet(3, "accepted", "completed");
    newer["observation"] = observation();
    newer["observation"]["selection"]["model"] = json!("current");
    p.response(newer).unwrap();
    let mut older = packet(2, "accepted", "completed");
    older["observation"] = observation();
    p.response(older).unwrap();
    assert_eq!(p.snapshot.observation_serial, 2);
    assert!(p.snapshot.observation_failure.is_none());
    assert_eq!(p.snapshot.observation.as_ref().unwrap().selection.model, "current");
    assert!(p.pending.is_empty());
}

#[test]
fn oversized_reply_keeps_the_connection_and_operation_status() {
    let undelivered = |id: u64, operation: &str, original: &str| {
        let mut reply = packet(id, "failure", "completed");
        reply["code"] = json!("RESPONSE_FRAME_TOO_LARGE");
        reply["operation"] = json!(operation);
        reply["operation_status"] = json!(original);
        reply["frame_bytes"] = json!(70_250);
        reply["max_message_bytes"] = json!(FRAME_BYTES);
        reply
    };
    let mut p = ready();
    p.request(Some("/subject --list".into()), "private").unwrap();
    let mut reply = undelivered(p.next, "command", "accepted");
    reply["owner_status"] = json!("SUCCESS");
    reply["execution_completed"] = json!(true);
    p.response(reply).unwrap();
    let result = p.snapshot.results.last().unwrap();
    assert_eq!((result.state.as_str(), result.code.as_deref()), ("accepted", Some("RESPONSE_FRAME_TOO_LARGE")));
    assert_eq!((result.owner_status.as_deref(), result.execution_completed), (Some("SUCCESS"), Some(true)));
    assert!(result.subjects.is_none());
    p.request(Some("/run".into()), "private").unwrap();
    p.response(undelivered(p.next, "command", "rejected")).unwrap();
    assert_eq!(p.snapshot.results.last().unwrap().state, "rejected");

    p.snapshot.features.work = work::Capability::read(&json!({"version":1,"operations":["work.submit","work.list"],
        "run_modes":["design-run"],"origins":["api","terminal"],"max_page_size":100,
        "observation_lifetime":"process_session","automatic_retry":false}));
    for (request, state) in [
        (json!({"operation":"work.submit","api_version":1,"instruction":"한국어"}), "outcome-unknown"),
        (json!({"operation":"work.list","api_version":1,"after_event_id":0,"limit":100}), "failure"),
    ] {
        let operation = request["operation"].as_str().unwrap().to_owned();
        p.feature_request(serde_json::from_value(json!({"feature":"work","request":request})).unwrap(), "private").unwrap();
        p.response(undelivered(p.next, &operation, "accepted")).unwrap();
        let result = p.snapshot.features.results.last().unwrap();
        assert_eq!((result.state.as_str(), result.code.as_deref()), (state, Some("RESPONSE_FRAME_TOO_LARGE")), "{operation}");
    }

    p.request(None, "private").unwrap();
    p.response(undelivered(p.next, "observe", "accepted")).unwrap();
    assert_eq!(p.snapshot.observation_failure.as_ref().unwrap().code.as_deref(), Some("RESPONSE_FRAME_TOO_LARGE"));
    assert_eq!(p.snapshot.state, "ready");
    p.request(None, "private").unwrap();
    p.response(observed(p.next, "idle")).unwrap();
    assert!(p.snapshot.observation_failure.is_none());
    assert_eq!((p.snapshot.state.as_str(), p.snapshot.activity), ("ready", Activity::Idle));
}
