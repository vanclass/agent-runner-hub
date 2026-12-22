use super::*;
#[test]
fn extended_run_modes_admit_only_advertised_operations() {
    let mut p = ready(); let mut cap = capability();
    cap["run_modes"] = json!(["issue-run", "subagent-run", "future-run"]);
    cap["operations"] = json!(["run.invoke"]);
    p.snapshot.features.discover(&json!({"run":cap}));
    assert!(p.feature_request(invoke(), "key").is_ok());
    assert!(p.feature_request(status(2), "key").is_err());
    cap["operations"] = json!(["run.status"]);
    p.snapshot.features.discover(&json!({"run":cap}));
    assert!(p.feature_request(status(2), "key").is_ok());
    assert!(p.feature_request(invoke(), "key").is_err());
}
fn capability() -> Value {
    json!({"version":1,"operations":["run.invoke","run.status"],"run_modes":["issue-run"],
        "observation_lifetime":"process_session","automatic_retry":false,"receipt":"request_accepted"})
}
fn invoke() -> features::Request { features::Request::Run(run::Request::Invoke { api_version:1, text: None }) }
fn status(original: u64) -> features::Request {
    features::Request::Run(run::Request::Status { api_version:1, invocation_request_id:original })
}
fn response(id: u64, original: u64, started: bool) -> Value {
    let mut reply = packet(id, "accepted", "completed");
    reply["receipt"] = json!("request_accepted");
    reply["run"] = json!({"invocation_request_id":original,"request_status":"accepted",
        "initiation_status":if started {"started"} else {"pending"},"dispatch_status":"dispatching",
        "issue_run_id":if started {"issue-1"} else {""},"authority_digest":if started {"a".repeat(64)} else {String::new()},
        "state_revision":if started {1} else {0},"lifecycle_status":if started {"running"} else {""},
        "lifecycle_terminal":false,"terminal_reason":"","outcome":"","owner_status":"","outcome_unknown":false});
    reply
}
#[test]
fn art_status_retains_interrupted_and_no_change_results() {
    let mut reply = response(7, 2, false);
    let request = run::Request::Status { api_version: 1, invocation_request_id: 2 };
    for (owner, outcome) in [("REJECTED", ""), ("SUCCESS", "compliant"), ("SUCCESS", "partial")] {
        let run = &mut reply["run"];
        run["initiation_status"] = json!("started");
        run["dispatch_status"] = json!("returned");
        run["owner_status"] = json!(owner);
        run["outcome"] = json!(outcome);
        run["art"] = json!({"target":{"project":"App","generation":"g"},"domain":"web-app-ui",
            "concepts":["main","minigame"],"related_concepts":["shop"],
            "reference_integrity":[{"concept_id":"main","path":"a.png","status":"missing"}],
            "operation":"inspect-with-correction","workload_id":"w","pending":null,"completed":["body"],
            "inspection":"inspected","correction":outcome,"publication_revision":null,"result_path":"result"});
        let public = serde_json::to_value(request.response(&reply, 7).unwrap()).unwrap();
        assert_eq!(public["run"], reply["run"]);
    }
}

#[test]
fn design_registration_has_publication_without_issue_authority() {
    let mut reply = response(7, 2, false);
    let run = &mut reply["run"];
    run["initiation_status"] = json!("started");
    run["dispatch_status"] = json!("returned");
    run["owner_status"] = json!("SUCCESS");
    run["revision"] = json!(3);
    run["publication_revision"] = json!("project-rev");
    run["outcome"] = json!("published");
    run["design"] = json!({"target":{"project":"App","generation":"g","product":"Client","product_id":"g"},
        "operation":"modify","domain":"web-app-ui","discussion_run_id":null,
        "concept_id":"minigame","inheritance_source":"main","applicability":{"purposes":["play"]},
        "proposal":{"scope_only":true,"changes":{"main":{"purposes":["shop"]}}},
        "registered":true,"concept":"design-concepts/web-app-ui.json","revision":"project-rev",
        "reference_integrity":[]});
    let request = run::Request::Status { api_version: 1, invocation_request_id: 2 };
    let public = serde_json::to_value(request.response(&reply, 7).unwrap()).unwrap();
    assert_eq!(public["run"], reply["run"]);
    reply["run"]["publication_revision"] = Value::Null;
    assert!(request.response(&reply, 7).is_err());
    reply["run"]["owner_status"] = json!("REJECTED");
    reply["run"]["outcome"] = json!("");
    reply["run"]["repository_execution"] = json!({"requested":true, "execution_id":"a".repeat(32),
        "mutation":"unchanged", "publication_token":null});
    let partial = serde_json::to_value(request.response(&reply, 7).unwrap()).unwrap();
    assert_eq!(partial["run"]["repository_execution"], reply["run"]["repository_execution"]);
    assert!(partial["run"]["publication_revision"].is_null());
}

fn run_ready() -> Protocol {
    let mut p = ready(); p.snapshot.features.discover(&json!({"run":capability()})); p
}
#[test]
fn run_optional_text_roundtrips_without_changing_status_or_argument_free_calls() {
    for text in ["", " \t\n ", "  과검증 과설계에 주의해\n    추가 논의 🌍\t \n"] {
        let mut p = run_ready();
        let request: run::Request = serde_json::from_value(json!({"operation":"run.invoke","api_version":1,"text":text})).unwrap();
        request.validate().unwrap();
        let wire: Value = serde_json::from_slice(&p.feature_request(features::Request::Run(request), "key").unwrap()).unwrap();
        assert_eq!(wire["text"], text);
    }
    let mut bare = run_ready();
    let request: run::Request = serde_json::from_value(json!({"operation":"run.invoke","api_version":1})).unwrap();
    request.validate().unwrap();
    let wire: Value = serde_json::from_slice(&bare.feature_request(features::Request::Run(request), "key").unwrap()).unwrap();
    assert!(wire.get("text").is_none());
    for text in [Value::Null, json!(1), json!(1.5), json!(false), json!([]), json!({})] {
        assert!(serde_json::from_value::<run::Request>(json!({"operation":"run.invoke","api_version":1,"text":text})).is_err());
    }
    for text in [json!("no"), json!(""), Value::Null] {
        assert!(serde_json::from_value::<run::Request>(json!({"operation":"run.status","api_version":1,"invocation_request_id":2,"text":text})).is_err());
    }
}
#[test]
fn run_capability_and_request_admission_are_contract_gated() {
    let mut p = ready(); assert!(p.feature_request(invoke(), "key").is_err());
    for field in ["version", "operations", "run_modes", "observation_lifetime", "automatic_retry", "receipt"] {
        let mut cap = capability(); cap[field] = json!(null);
        p.snapshot.features.discover(&json!({"run":cap})); assert!(p.feature_request(invoke(), "key").is_err());
    }
    p = run_ready(); assert!(p.feature_request(status(99), "key").is_err());
    assert!(serde_json::from_value::<run::Request>(json!({"operation":"run.invoke","api_version":1,"body":"forbidden"})).is_err());
    p.feature_request(invoke(), "key").unwrap();
    p.snapshot.features.discover(&json!({"run":{"version":2}}));
    assert!(p.feature_request(status(2), "key").is_err());
}
#[test]
fn run_acceptance_is_not_start_and_status_is_independent_of_execution() {
    let mut p = run_ready();
    let wire: Value = serde_json::from_slice(&p.feature_request(invoke(), "key").unwrap()).unwrap();
    assert_eq!(wire["operation"], "run.invoke"); assert!(wire.get("command").is_none());
    p.response(response(2, 2, false)).unwrap();
    assert!(p.pending.is_empty());
    for started in [false, false, true] {
        let wire: Value = serde_json::from_slice(&p.feature_request(status(2), "key").unwrap()).unwrap();
        assert_eq!(wire["invocation_request_id"], 2); assert_eq!(wire["session_id"], "expected");
        p.response(response(p.next, 2, started)).unwrap();
        assert!(!p.expired()); assert!(p.pending.is_empty());
    }
    assert!(p.snapshot.results.is_empty());
    assert_eq!(p.snapshot.features.results.iter().filter(|r| r.operation == "run.invoke").count(), 1);
}
#[test]
fn unknown_dispatch_survives_status_without_becoming_a_publication() {
    let mut p = run_ready();
    p.feature_request(invoke(), "key").unwrap();
    p.response(response(2, 2, false)).unwrap();
    p.feature_request(status(2), "key").unwrap();
    let mut reply = response(p.next, 2, false);
    reply.as_object_mut().unwrap().remove("receipt");
    let run = &mut reply["run"];
    run["initiation_status"] = json!("unknown");
    run["dispatch_status"] = json!("unknown");
    run["outcome_unknown"] = json!(true);
    run["code"] = json!("RUN_DISPATCH_UNKNOWN");
    run["revision"] = json!(2);
    p.response(reply).unwrap();
    let result = p.snapshot.features.results.iter().find(|r| r.operation == "run.status").unwrap();
    let observed = &serde_json::to_value(&result.reply).unwrap()["run"];
    assert_eq!(observed["code"], "RUN_DISPATCH_UNKNOWN");
    assert_eq!(observed["outcome_unknown"], true);
    assert!(observed.get("publication_revision").is_none_or(Value::is_null));
}

#[test]
fn run_correlation_malformed_authority_and_transport_loss_fail_closed() {
    for field in ["process_id", "session_id", "connection_id", "request_id", "invocation_request_id", "authority_digest", "state_revision"] {
        let mut p = run_ready(); p.feature_request(invoke(), "key").unwrap(); p.response(response(2, 2, false)).unwrap();
        p.feature_request(status(2), "key").unwrap();
        p.written_bytes = p.queued_bytes;
        let mut reply = response(3, 2, true);
        match field { "invocation_request_id" => reply["run"][field] = json!(99),
            "authority_digest" => reply["run"][field] = json!(""), "state_revision" => reply["run"][field] = json!(0),
            _ => reply[field] = json!("crossed") }
        if matches!(field, "invocation_request_id" | "authority_digest" | "state_revision") {
            p.response(reply).unwrap();
            assert_eq!(p.snapshot.features.results.last().unwrap().state, "failure");
            assert!(p.feature_request(status(2), "key").is_ok());
        } else {
            assert!(p.response(reply).is_err(), "{field}"); p.disconnect("invalid response");
            assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
        }
    }
    let mut p = run_ready(); p.feature_request(invoke(), "key").unwrap(); p.written_bytes = p.queued_bytes;
    p.disconnect("lost completion"); assert_eq!(p.snapshot.features.results[0].state, "outcome-unknown");
    assert!(p.feature_request(invoke(), "key").is_err());
}
#[test]
fn run_non_start_owner_return_and_post_start_lifecycle_are_distinct() {
    for (initiation, owner, unknown) in [("not_started", "WAITING_FOR_HUMAN", false), ("not_started", "PAUSED", false),
        ("not_started", "REJECTED", false), ("unknown", "SUCCESS", true), ("started", "FAILED", false)] {
        let mut p = run_ready(); p.feature_request(invoke(), "key").unwrap(); p.response(response(2, 2, false)).unwrap();
        p.feature_request(status(2), "key").unwrap();
        let mut reply = response(3, 2, initiation == "started");
        reply["run"]["initiation_status"] = json!(initiation); reply["run"]["dispatch_status"] = json!("returned");
        reply["run"]["owner_status"] = json!(owner); reply["run"]["outcome_unknown"] = json!(unknown);
        if initiation == "started" { reply["run"]["lifecycle_status"] = json!("aborted"); reply["run"]["lifecycle_terminal"] = json!(true); }
        reply["run"]["presentation_disposition"] = json!("runner_published");
        p.response(reply).unwrap();
        let view = serde_json::to_value(&p.snapshot.features.results[1]).unwrap();
        assert_eq!(view["reply"]["run"]["presentation_disposition"], "runner_published");
    }
    let mut p = run_ready(); p.feature_request(invoke(), "key").unwrap();
    let mut rejected = packet(2, "rejected", "completed"); rejected["outcome_unknown"] = json!(false);
    rejected["code"] = json!("RUN_UNAVAILABLE"); p.response(rejected).unwrap();
    assert_eq!(p.snapshot.features.results[0].state, "rejected");
}
