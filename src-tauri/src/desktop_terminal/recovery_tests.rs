use super::*;

#[test]
fn product_recovery_adopts_exact_checkpoint_without_replay() {
    for mode in ["design-run", "art-run"] {
        let mut request = json!({"operation":"recovery.adopt","api_version":1,
            "reference":{"version":1,"family":mode,"run_id":"1".repeat(32),"digest":"a".repeat(64)}});
        let parse = |v: &serde_json::Value| serde_json::from_value::<recovery::Request>(v.clone()).unwrap();
        assert!(parse(&request).validate().is_ok());
        request["replay_history"] = json!(false);
        assert!(parse(&request).validate().is_err());
        request.as_object_mut().unwrap().remove("replay_history");
        request["reference"]["digest"] = json!("abc");
        assert!(parse(&request).validate().is_err());
    }
}

#[test]
fn unavailable_full_observation_preserves_recovery_transport() {
    let mut p = capable();
    let request = features::Request::Recovery(recovery::Request::Recover {
        api_version: 1, reference: reference(), replay_history: None, direct_turn_id: None, connection_generation: None,
    });
    assert!(p.snapshot.features.supports(&request));
    p.snapshot.observation = None; p.observed_at = None;
    assert!(p.feature_request(request, "private").is_ok());
}

#[test]
fn explicit_workload_recovery_checks_native_connection_at_dispatch() {
    let mut p = capable();
    let reference = json!({"version":1,"family":"task-run","task_number":"7",
        "task_workload_id":"retained","repository_namespace":"project-exact"});
    let generation = p.snapshot.presentation_generation;
    let request = |connection_generation| serde_json::from_value::<features::Request>(json!({
        "feature":"recovery","request":{"operation":"recovery.recover","api_version":1,
            "reference":reference,"connection_generation":connection_generation}
    })).unwrap();
    assert!(matches!(p.feature_request(request(generation + 1), "private"), Err("RECOVERY_CONNECTION_CHANGED")));
    let wire: Value = serde_json::from_slice(&p.feature_request(request(generation), "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "recovery.recover");
    assert_eq!(wire["reference"], reference);
    assert_eq!(wire["connection_id"], hello()["connection_id"]);
    assert!(wire.get("connection_generation").is_none());

    let id = wire["request_id"].as_u64().unwrap();
    let mut result = packet(id, "accepted", "completed");
    result["recovery_status"] = json!("recovered");
    result["reference"] = reference;
    result["run_mode"] = json!("task-run");
    result["outcome_unknown"] = json!(false);
    p.snapshot.observation_current = true;
    p.response(result).unwrap();
    assert!(!p.snapshot.observation_current, "pre-recovery settings must be refreshed");
    p.snapshot.features.begin(id + 1, &features::Request::Recovery(recovery::Request::Current { api_version: 1 }));
    assert!(p.snapshot.features.results.iter().any(|r| r.id == id && r.state == "accepted"));
}
fn lifecycle(reference: recovery::Reference) -> Value {
    let mut result = packet(1, "accepted", "completed");
    result["reference"] = serde_json::to_value(reference).unwrap();
    result["lifecycle_version"] = json!(1); result["disposition"] = json!("completed");
    result["terminal"] = json!(true); result["authoritative"] = json!(true);
    result["ownership"] = json!("available"); result["code"] = json!("");
    result["evidence"] = json!({"owner":"direct_generation", "revision":1,"session_revision":2,
        "sealed":false,"state":"completed","phase":"exited", "digests":{
            "0":"a".repeat(64),"1":"b".repeat(64),"2":"c".repeat(64)}});
    result
}
#[test]
fn recovery_observation_validates_exact_reference_flags_and_nonsecret_evidence() {
    let request = recovery::Request::Observe { api_version: 1, reference: reference() };
    let valid = lifecycle(reference());
    assert!(request.validate().is_ok()); assert!(request.response(&valid).is_ok());
    for (field, value) in [("lifecycle_version", json!(2)), ("terminal", json!(false)),
        ("authoritative", json!(false)), ("ownership", json!("in_use")), ("disposition", json!("unknown")),
        ("evidence", json!({"private_path":"secret"})), ("code", json!("/private/path"))] {
        let mut crossed = valid.clone(); crossed[field] = value;
        assert!(request.response(&crossed).is_err(), "{field}");
    }
    let mut crossed = valid; crossed["reference"]["generation_id"] = json!("other");
    assert!(request.response(&crossed).is_err());
    let mut crossed = lifecycle(reference()); crossed["evidence"]["state"] = json!("running");
    assert!(request.response(&crossed).is_err());
    let mut incomplete = lifecycle(reference());
    incomplete["disposition"] = json!("incomplete"); incomplete["terminal"] = json!(false);
    incomplete["evidence"]["state"] = json!(""); incomplete["evidence"]["phase"] = json!("");
    assert!(request.response(&incomplete).is_ok());
}
fn reference() -> recovery::Reference {
    serde_json::from_value(json!({"version":1,"family":"direct-run","session_id":"retained",
        "generation_id":"generation-1","thread_id":"thread-1","resume_id":"","source_exec_run_id":"exec-1"})).unwrap()
}

#[test]
fn recovery_discovery_preserves_only_safe_optional_evidence_codes() {
    let request = recovery::Request::Recover { api_version: 1, reference: reference(), replay_history: None, direct_turn_id: None, connection_generation: None };
    let mut reply = packet(1, "rejected", "completed");
    reply["reference"] = serde_json::to_value(reference()).unwrap();
    reply["recovery_status"] = json!("unverified");
    reply["outcome_unknown"] = json!(true);
    reply["code"] = json!("RECOVERY_DISCOVERY_INCOMPLETE");
    let projected = |reply: &Value| serde_json::to_value(request.response(reply).unwrap()).unwrap();
    assert!(projected(&reply).get("evidence_code").is_none());
    reply["evidence_code"] = json!("RECOVERY_TARGET_READ_FAILED");
    let public = projected(&reply);
    assert_eq!(public["recovery_status"], "unverified");
    assert_eq!(public["code"], "RECOVERY_DISCOVERY_INCOMPLETE");
    assert_eq!(public["evidence_code"], "RECOVERY_TARGET_READ_FAILED");
    for unsafe_value in [json!("path/to/file"), json!({"detail":"nested"}), json!("A".repeat(101))] {
        reply["evidence_code"] = unsafe_value;
        assert!(projected(&reply).get("evidence_code").is_none());
    }
}
#[test]
fn recovery_observation_uses_authenticated_result_correlation_and_legacy_capability() {
    let mut p = capable();
    let observe = features::Request::Recovery(recovery::Request::Observe { api_version: 1, reference: reference() });
    assert!(p.feature_request(observe.clone(), "private").is_err());
    let cap = p.snapshot.features.recovery.as_mut().unwrap();
    cap.lifecycle_version = Some(1); cap.operations.push("recovery.observe".into());
    p.feature_request(observe, "private").unwrap();
    let mut valid = lifecycle(reference()); valid["request_id"] = json!(p.next);
    for (key, value) in [("request_id", json!(99)), ("session_id", json!("other")),
        ("connection_id", json!("wrong")), ("process_id", json!(43))] {
        let mut crossed = valid.clone(); crossed[key] = value;
        assert!(p.response(crossed).is_err(), "{key}");
    }
    p.response(valid.clone()).unwrap();
    assert!(p.response(valid).is_err());
    assert_eq!(p.snapshot.features.results.last().unwrap().operation, "recovery.observe");
}
fn capable() -> Protocol {
    let mut p = ready();
    p.snapshot.features.recovery = Some(recovery::Capability { version: 1,
        lifecycle_version: None, replay_history: false, direct_turn_id: false,
        connected_version: None, eligibility_version: None, connected_run_modes: None,
        families: vec!["direct-run".into(), "task-run".into(), "issue-run".into()],
        operations: vec!["recovery.reference".into(), "recovery.recover".into()] });
    p
}
#[test]
fn lifecycle_capability_is_additive_to_legacy_recovery() {
    let mut value = json!({"version":1,"operations":["recovery.reference","recovery.recover"],
        "reference_version":1,"automatic_retry":false,"instruction_replay":false,
        "families":["direct-run","task-run","issue-run"],
        "outcomes":["recovered","absent","blocked","identity_conflict","interaction_required","unverified","partial"]});
    assert_eq!(recovery::Capability::read(&value).unwrap().lifecycle_version, None);
    value["operations"] = json!(["recovery.reference","recovery.recover","recovery.observe"]);
    value["lifecycle_version"] = json!(1);
    value["lifecycle_dispositions"] = json!(["completed","discarded","suspended","incomplete","in_use","identity_conflict","absent","unverified"]);
    assert_eq!(recovery::Capability::read(&value).unwrap().lifecycle_version, Some(1));
    value["lifecycle_version"] = json!(2);
    let legacy = recovery::Capability::read(&value).unwrap();
    assert_eq!(legacy.operations, vec!["recovery.reference", "recovery.recover"]);
    value["operations"] = json!(["recovery.recover"]);
    let recover_only = recovery::Capability::read(&value).unwrap();
    assert!(recover_only.supports(&recovery::Request::Recover {
        api_version: 1, reference: reference(), replay_history: None, direct_turn_id: None, connection_generation: None,
    }));
    assert!(!recover_only.supports(&recovery::Request::Current { api_version: 1 }));
}
#[test]
fn connected_capability_and_completed_direct_evidence_are_additive() {
    let cap = json!({"version":1,"operations":["recovery.reference","recovery.recover","recovery.current"],
        "reference_version":1,"automatic_retry":false,"instruction_replay":false,
        "families":["subagent-run","direct-run","future"],
        "connected_version":1,"eligibility_version":1,"connected_run_modes":["direct-run","pure-direct-run"],
        "outcomes":["recovered","absent","blocked","identity_conflict","interaction_required","unverified","partial"]});
    let request = recovery::Request::Current { api_version: 1 };
    assert!(recovery::Capability::read(&cap).unwrap().supports(&request));
    let mut evidence = lifecycle(reference());
    evidence["eligibility"] = json!("eligible");
    evidence["run_mode"] = json!("pure-direct-run");
    evidence["evidence"]["run_mode"] = json!("pure-direct-run");
    evidence["evidence"]["connected_direct"] = json!(true);
    let mut reply = packet(1, "accepted", "completed");
    reply["connected_version"] = json!(1);
    reply["run_mode"] = json!("pure-direct-run");
    reply["reference_status"] = json!("present");
    reply["reference"] = evidence["reference"].clone();
    reply["lifecycle"] = evidence;
    assert!(request.response(&reply).is_ok());
    let event = |reply: &Value| json!({"status": reply["status"], "connected_version": reply["connected_version"],
        "run_mode": reply["run_mode"], "reference_status": reply["reference_status"],
        "reference": reply["reference"], "lifecycle": reply["lifecycle"], "code": ""});
    assert!(recovery::Response::connected_event(&event(&reply)).is_some());
    reply["run_mode"] = json!("direct-run");
    assert!(request.response(&reply).is_err());
    assert!(recovery::Response::connected_event(&event(&reply)).is_none());
    for status in ["unverified", "identity_conflict"] {
        let event = json!({"status":"accepted","connected_version":1,"run_mode":null,
            "reference_status":status,"reference":null,"lifecycle":null,"code":"RECOVERY_EVIDENCE_CHANGED"});
        assert!(recovery::Response::connected_event(&event).is_some());
    }
}
fn request() -> features::Request {
    features::Request::Recovery(recovery::Request::Recover {
        api_version: 1, reference: reference(), replay_history: None, direct_turn_id: None, connection_generation: None,
    })
}
#[test]
fn lifecycle_accepts_family_owned_terminal_and_uncertain_results() {
    for (reference, owner, extra) in [
        (json!({"version":1,"family":"task-run","repository_namespace":"project","task_number":"1","task_workload_id":"exact"}), "task_workload", json!({"1":"b".repeat(64)})),
        (json!({"version":1,"family":"issue-run","issue_run_id":"issue","created_by_runner_session_id":"origin","creation_provenance_digest":"digest"}), "issue_lifecycle", json!({}))] {
        let reference: recovery::Reference = serde_json::from_value(reference).unwrap();
        let request = recovery::Request::Observe { api_version: 1, reference: reference.clone() };
        for disposition in ["completed", "discarded", "suspended", "incomplete", "in_use", "identity_conflict", "absent", "unverified"] {
            let mut result = lifecycle(reference.clone());
            let verified = !matches!(disposition, "identity_conflict" | "absent" | "unverified");
            result["disposition"] = json!(disposition); result["terminal"] = json!(matches!(disposition, "completed" | "discarded"));
            result["authoritative"] = json!(verified);
            result["ownership"] = json!(if disposition == "in_use" { "in_use" } else if verified { "available" } else { "unavailable" });
            let mut digests = json!({"0":"a".repeat(64)});
            digests.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            result["evidence"] = if verified { json!({"owner":owner,"revision":1,"state":"fixture","phase":"fixture","digests":digests}) } else { Value::Null };
            if matches!(disposition, "completed" | "discarded") {
                result["evidence"]["state"] = json!(if disposition == "discarded" { "aborted" }
                    else if owner == "issue_lifecycle" { "finalized" } else { "completed" });
            }
            if verified && owner == "issue_lifecycle" { result["evidence"]["ownership_revision"] = json!(2); }
            assert!(request.response(&result).is_ok(), "{disposition}");
        }
    }
}
#[test]
fn exact_direct_successor_requires_owned_process_reference_and_original_final_result() {
    direct_successor(request(), false);
}
#[test]
fn selected_direct_adoption_keeps_the_original_request_across_confirmation_and_successor() {
    direct_successor(features::Request::Recovery(recovery::Request::Adopt {
        api_version: 1, reference: reference(), replay_history: None, direct_turn_id: None, project: None, connection_generation: None,
    }), true);
}
fn direct_successor(request: features::Request, selected: bool) {
    let mut p = capable();
    p.snapshot.features.recovery.as_mut().unwrap().operations.push("recovery.adopt".into());
    p.snapshot.features.interaction = interaction::Capability::read(&json!({"version":1,
        "operations":["interaction.observe","interaction.respond"], "dispatch_boundary":"foreground_input",
        "automatic_replay":false, "lifetime":"current_owner"}));
    let original_generation = p.snapshot.features.generation;
    let original_presentation = p.snapshot.presentation_generation;
    p.feature_request(request, "private").unwrap();
    let original = p.next;
    p.response(packet(original, "accepted", "queued")).unwrap();
    if selected {
        let observe = features::Request::Interaction(interaction::Request::Observe { api_version: 1 });
        p.feature_request(observe, "private").unwrap();
        let mut observed = packet(p.next, "accepted", "completed");
        observed["interaction"] = json!({"state":"none"});
        p.response(observed).unwrap();
    }
    let mut successor = hello();
    successor["session_id"] = json!("retained");
    successor["connection_id"] = json!("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    let mut crossed = successor.clone(); crossed["process_id"] = json!(43);
    assert!(p.successor_hello(&crossed).is_err());
    let mut crossed = successor.clone(); crossed["session_id"] = json!("other");
    assert!(p.successor_hello(&crossed).is_err());
    p.successor_hello(&successor).unwrap();
    assert_eq!(p.snapshot.features.generation, original_generation, "Recovery owns its existing completion generation");
    assert_ne!(p.snapshot.presentation_generation, original_presentation, "Successor stream needs a fresh cursor domain");
    let latest = p.next;
    assert_eq!(p.snapshot.features.results.iter().find(|r| r.id == original).unwrap().state, "queued");
    assert_eq!(p.snapshot.state, "connecting");
    let mut final_result = packet(original, "accepted", "completed");
    final_result["session_id"] = successor["session_id"].clone();
    final_result["connection_id"] = successor["connection_id"].clone();
    final_result["reference"] = serde_json::to_value(reference()).unwrap();
    final_result["recovery_status"] = json!("recovered");
    final_result["outcome_unknown"] = json!(false);
    p.response(final_result).unwrap();
    assert_eq!(p.snapshot.features.results.iter().find(|r| r.id == original).unwrap().state, "accepted");
    let bytes = p.request(None, "private").unwrap();
    let next: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(next["session_id"], "retained");
    assert_eq!(next["request_id"], latest + 1);
    assert!(p.successor_hello(&successor).is_err());
}
#[test]
fn recovery_rejects_crossed_or_uncertain_success_and_does_not_promote_eof() {
    let mut p = capable(); p.feature_request(request(), "private").unwrap();
    let mut result = packet(p.next, "accepted", "completed");
    result["reference"] = serde_json::to_value(reference()).unwrap();
    result["recovery_status"] = json!("recovered"); result["outcome_unknown"] = json!(true);
    p.response(result).unwrap();
    assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
    let mut p = capable(); p.feature_request(request(), "private").unwrap();
    p.written_bytes = p.queued_bytes;
    p.disconnect("EOF");
    assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
}
#[test]
fn negotiated_replay_keeps_semantic_turn_separate_from_execution() {
    for op in ["recovery.recover", "recovery.adopt"] {
        let mut request = json!({"operation":op, "api_version":1, "reference":reference(),
            "replay_history":true, "direct_turn_id":"turn-7"});
        let decode = |v: &Value| serde_json::from_value::<recovery::Request>(v.clone()).unwrap();
        let mut p = capable();
        let cap = p.snapshot.features.recovery.as_mut().unwrap();
        cap.operations.push(op.to_owned());
        assert!(!cap.supports(&decode(&request)));
        cap.replay_history = true;
        assert!(!cap.supports(&decode(&request)));
        cap.direct_turn_id = true;
        assert!(cap.supports(&decode(&request)));
        assert_eq!(serde_json::to_value(decode(&request)).unwrap(), request);
        request["replay_history"] = json!(false);
        assert!(decode(&request).validate().is_err());
        request.as_object_mut().unwrap().remove("direct_turn_id");
        assert_eq!(serde_json::to_value(decode(&request)).unwrap(), request);
        assert!(decode(&request).validate().is_ok());
    }
}

#[test]
fn recovery_validates_selectors_and_preserves_all_owner_outcomes() {
    for outcome in ["absent", "blocked", "identity_conflict", "interaction_required", "unverified", "partial"] {
        let mut result = packet(1, "rejected", "completed");
        result["reference"] = serde_json::to_value(reference()).unwrap();
        result["recovery_status"] = json!(outcome);
        result["outcome_unknown"] = json!(matches!(outcome, "unverified" | "partial"));
        let features::Request::Recovery(r) = request() else { unreachable!() };
        assert_eq!(r.response(&result).unwrap().recovery_status.as_deref(), Some(outcome));
        result["reference"]["thread_id"] = json!("crossed");
        assert!(r.response(&result).is_err());
    }
    let mut value = serde_json::to_value(reference()).unwrap();
    value["instructions"] = json!("forbidden");
    assert!(serde_json::from_value::<recovery::Reference>(value).is_err());
    let mut p = ready();
    assert!(p.successor_hello(&hello()).is_err());
    assert!(p.feature_request(request(), "private").is_err());
}

#[test]
fn workload_finalize_approval_contract() {
    let selection = json!({"session_id":"s","task_number":"7","task_workload_id":"w","evidence":"opaque"});
    let read = |approved| serde_json::from_value::<workload_actions::Request>(json!({
        "operation":"workload.finalize","api_version":1,"connection_generation":5,"approved":approved,
        "selection":selection})).unwrap();
    assert!(read(false).validate().is_err());
    let request = read(true);
    assert!(request.validate().is_ok());
    assert!(request.matches_connection(5, "s"));
    assert!(!request.matches_connection(4, "s"));
    assert!(!request.matches_connection(5, "other"));
    assert_eq!(serde_json::to_value(&request).unwrap(), json!({"operation":"workload.finalize",
        "api_version":1,"approved":true,"selection":selection}));
    let mut result = json!({"phase":"completed","owner_status":"SUCCESS","task_operation":{
        "kind":"finalize","operation_id":"id","outcome":"succeeded","published_revision":"exact"}});
    assert_eq!(request.response(&result).unwrap()["task_operation"]["published_revision"], "exact");
    result["task_operation"]["task_workload_id"] = json!("other");
    assert!(request.response(&result).is_err());
}

#[test]
fn selected_workload_receipts_require_the_exact_selection() {
    for (operation, key) in [("workload.reissue", "issue_run_id"), ("workload.settle", "candidate_id")] {
        let mut body = json!({"operation": operation, "api_version":1, "selection":{"evidence":"a".repeat(64)}});
        body["selection"][key] = json!("ir-15");
        if operation == "workload.settle" {
            body["project"] = json!({"owner":"Project","project":"another-project"});
        }
        let request: workload_actions::Request = serde_json::from_value(body.clone()).unwrap();
        assert!(request.validate().is_ok());
        let mut p = ready();
        let feature = features::Request::WorkloadActions(request);
        assert!(p.feature_request(feature.clone(), "private").is_err());
        p.snapshot.features.discover(&json!({"workload_actions":{"version":1,"operations":[operation]}}));
        let bytes = p.feature_request(feature, "private").unwrap();
        let wire: Value = serde_json::from_slice(&bytes).unwrap();
        for (key, value) in body.as_object().unwrap() { assert_eq!(wire[key], *value); }
        let original = p.next;
        let mut result = packet(original, "accepted", "completed");
        result["owner_status"] = json!("SUCCESS");
        result["outcome_unknown"] = json!(false);
        result["selection"] = body["selection"].clone();
        let mut wrong_connection = result.clone();
        wrong_connection["connection_id"] = json!("other");
        assert!(p.response(wrong_connection).is_err());
        let mut wrong_selection = result.clone();
        wrong_selection["selection"]["evidence"] = json!("b".repeat(64));
        p.response(wrong_selection).unwrap();
        assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
        let second: workload_actions::Request = serde_json::from_value(body).unwrap();
        p.feature_request(features::Request::WorkloadActions(second), "private").unwrap();
        result["request_id"] = json!(p.next);
        p.response(result).unwrap();
        assert_eq!(p.snapshot.features.results.last().unwrap().state, "accepted");
    }
}

#[test]
fn expired_settlement_wait_applies_only_the_original_late_receipt() {
    let body = json!({"operation":"workload.settle","api_version":1,
        "selection":{"candidate_id":"task-1","evidence":"a".repeat(64)},
        "project":{"owner":"Project","project":"settlement"}});
    let request = |body: &Value| features::Request::WorkloadActions(serde_json::from_value(body.clone()).unwrap());
    let mut p = ready();
    p.snapshot.features.discover(&json!({"workload_actions":{"version":1,"operations":["workload.settle"]}}));
    p.feature_request(request(&body), "private").unwrap();
    let original = p.next;
    p.response(packet(original, "accepted", "queued")).unwrap();
    p.pending.get_mut(&original).unwrap().started = Instant::now() - COMPLETION_TIMEOUT - Duration::from_secs(1);
    assert!(p.expire_completion());
    let expired = p.snapshot.features.results.iter().find(|r| r.id == original).unwrap();
    assert_eq!((expired.state.as_str(), expired.phase.as_deref(), expired.code.as_deref()),
        ("outcome-unknown", Some("queued"), Some("CONTROL_COMPLETION_TIMEOUT")));
    assert!(p.pending.contains_key(&original), "Runner still owns the admitted request");

    // Another target receives its own request and wait while the first remains unresolved.
    let mut other = body.clone();
    other["selection"]["candidate_id"] = json!("task-2");
    p.feature_request(request(&other), "private").unwrap();
    let second = p.next;
    p.response(packet(second, "accepted", "queued")).unwrap();
    assert!(!p.expire_completion());

    let mut late = packet(original, "accepted", "completed");
    late["owner_status"] = json!("SUCCESS");
    late["outcome_unknown"] = json!(false);
    late["outcome"] = json!("success");
    late["worktree_absent"] = json!(true);
    late["task_number"] = json!("1");
    late["task_operation"] = json!({"kind":"settle","operation_id":"one","outcome":"succeeded","published_revision":"exact"});
    late["selection"] = body["selection"].clone();
    // The first target's receipt addressed to the second request is a crossed selection.
    let mut crossed = late.clone();
    crossed["request_id"] = json!(second);
    p.response(late.clone()).unwrap();
    let results = &p.snapshot.features.results;
    let settled = results.iter().find(|r| r.id == original).unwrap();
    assert_eq!(serde_json::to_value(&settled.reply).unwrap()["task_operation"]["published_revision"], "exact");
    assert_eq!((settled.state.as_str(), settled.phase.as_deref(), settled.code.as_deref()),
        ("accepted", Some("completed"), None));
    assert!(matches!(&settled.reply, Some(features::Response::WorkloadAction(reply))
        if reply["task_number"] == "1" && reply["worktree_absent"] == true));
    let waiting = results.iter().find(|r| r.id == second).unwrap();
    assert_eq!((waiting.state.as_str(), waiting.reply.is_none()), ("queued", true));
    assert!(!p.pending.contains_key(&original) && p.pending.contains_key(&second));
    assert!(p.response(late).is_err(), "a settled request cannot accept a replayed receipt");

    // The second request keeps its exact selection correlation after the first settled.
    p.response(crossed).unwrap();
    let crossed = p.snapshot.features.results.iter().find(|r| r.id == second).unwrap();
    assert_eq!(crossed.state, "outcome-unknown");
}

fn specialist(family: &str, disposition: &str) -> (Value, Value) {
    let reference = if family == "subagent-run" {
        json!({"version":1,"family":family,"role_id":"language_advisor","workload_name":"language_advisor_1",
            "subagent_run_id":"advisor","original_session_id":"origin"})
    } else { json!({"version":1,"family":family,"run_id":"1".repeat(32),"digest":"a".repeat(64)}) };
    let occupied = disposition == "in_use";
    let evidence = if family == "subagent-run" {
        json!({"owner":"subagent_session","digests":{"session":"b".repeat(64)},"state":"active",
            "role_id":"language_advisor","eligible":true,"original_session_id":"origin",
            "runner_session_id":"expected","invocation_id":"invocation"})
    } else {
        json!({"owner":family,"digests":{"checkpoint":"a".repeat(64)},"project":"local","product":"side",
            "domain":"system","operation":null})
    };
    let lifecycle = json!({"status":"accepted","reference":reference,"lifecycle_version":1,"disposition":disposition,
        "terminal":disposition == "completed","authoritative":true,"evidence":evidence,"code":"","run_mode":family,
        "ownership":if occupied { "in_use" } else { "available" },"eligibility":"eligible"});
    (reference, lifecycle)
}

fn connected_specialist(mode: &str, family: &str) -> Value {
    let (reference, lifecycle) = specialist(family, "in_use");
    json!({"status":"accepted","connected_version":1,"run_mode":mode,"reference_status":"present",
        "reference":reference,"lifecycle":lifecycle,"code":""})
}

#[test]
fn specialist_recovery_events_keep_delivery_and_activity_current() {
    let mut p = event_control();
    let modes = [("design-run", "design-run"), ("art-run", "art-run"),
        ("subagent-run", "subagent-run"), ("language-run", "subagent-run")];
    p.discover_events(&json!({"event_delivery":{"version":1,"event_types":{
        "runner.observation.changed":{"kind":"runner","owner":"observation"},
        "recovery.changed":{"kind":"runner","owner":"recovery"}}}}));
    let subscribe = next_retry(&mut p);
    p.response(subscription_accepted(&subscribe)).unwrap();
    let id = subscribe["request_id"].as_u64().unwrap();
    next_retry(&mut p);
    p.response(ordered(p.next, id, 0, "idle")).unwrap();
    for (index, (mode, family)) in modes.into_iter().enumerate() {
        for (offset, payload) in [connected_specialist(mode, family), json!({"status":"accepted","connected_version":1,
            "run_mode":mode,"reference_status":"absent","reference":null,"lifecycle":null,"code":""})].into_iter().enumerate() {
            let mut event = hello();
            event["subscription_id"] = json!(id);
            event["sequence"] = json!(index * 2 + offset + 1);
            event["source"] = json!({"kind":"runner","owner":"recovery"});
            event["event_type"] = json!("recovery.changed");
            event["payload"] = payload;
            assert!(p.notification(event).unwrap().is_some(), "{mode}");
            assert!(p.snapshot.activity_current && !p.snapshot.delivery_incomplete, "{mode}");
        }
    }
    assert_eq!(p.snapshot.activity, Activity::Idle);
}

#[test]
fn specialist_recovery_evidence_requires_the_exact_reference() {
    let current = recovery::Request::Current { api_version: 1 };
    let read = |payload: &Value| {
        let mut reply = packet(1, "accepted", "completed");
        reply.as_object_mut().unwrap().extend(payload.as_object().unwrap().clone());
        current.response(&reply).is_ok()
    };
    let language = connected_specialist("language-run", "subagent-run");
    assert!(read(&language));
    let mut other_role = language.clone();
    for owner in ["/reference", "/lifecycle/reference", "/lifecycle/evidence"] {
        other_role.pointer_mut(owner).unwrap()["role_id"] = json!("planner");
    }
    assert!(!read(&other_role), "Only the Language Advisor belongs to a Language plan");
    other_role["run_mode"] = json!("subagent-run");
    assert!(read(&other_role));
    for (mode, family, field, value) in [
        ("subagent-run", "subagent-run", "/lifecycle/evidence/original_session_id", json!("other")),
        ("design-run", "design-run", "/lifecycle/evidence/digests/checkpoint", json!("c".repeat(64))),
        ("art-run", "art-run", "/lifecycle/evidence/owner", json!("design-run")),
        ("art-run", "art-run", "/run_mode", json!("design-run")),
        ("design-run", "design-run", "/run_mode", json!("language-run")),
    ] {
        let mut crossed = connected_specialist(mode, family);
        assert!(read(&crossed), "{mode}");
        *crossed.pointer_mut(field).unwrap() = value;
        assert!(!read(&crossed), "{mode} {field}");
    }
    for (family, disposition) in [("subagent-run", "completed"), ("design-run", "incomplete"), ("art-run", "in_use")] {
        let (reference, lifecycle) = specialist(family, disposition);
        let observe = recovery::Request::Observe { api_version: 1, reference: serde_json::from_value(reference).unwrap() };
        let mut reply = packet(1, "accepted", "completed");
        reply.as_object_mut().unwrap().extend(lifecycle.as_object().unwrap().clone());
        assert!(observe.response(&reply).is_ok(), "{family}");
    }
}
