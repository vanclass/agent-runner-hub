use super::*;
use std::sync::mpsc;
#[test]
fn conditional_activity_capability() {
    let cap = json!({"version":1,"operation":"presentation.activity_ack","field":"presentation_ready",
        "scope":"retained_activity_v1","readiness_seconds":15});
    assert_eq!(presentation::activity::presentation_seconds(&cap), Some(15));
    for key in ["version","operation","field","scope","readiness_seconds"] {
        let mut bad = cap.clone();
        bad[key] = json!(0);
        assert_eq!(presentation::activity::presentation_seconds(&bad), None);
    }
}
#[test]
fn structured_negotiation_and_authenticated_wake() {
    let mut p = ready();
    p.snapshot.presentation_supported = true;
    let generation = p.snapshot.presentation_generation;
    let request = presentation::Request::Subscribe { api_version: 1,
        types: vec!["log".into(), "work".into()], structured_activity_version: Some(1) };
    let (tx, _) = mpsc::channel();
    assert!(p.presentation_request(request.clone(), generation, tx.clone(), "private").is_err());
    let mut cap = json!({"version":2,"max_nodes":512,"readiness_seconds":15});
    assert!(presentation::activity::capability(&cap).is_none());
    cap["version"] = json!(1);
    p.snapshot.structured_activity = presentation::activity::capability(&cap);
    let wire = p.presentation_request(request, generation, tx, "private").unwrap();
    assert_eq!(serde_json::from_slice::<Value>(&wire).unwrap()["structured_activity_version"], 1);
    let mut event = hello();
    event["event"] = json!("presentation.activity_changed");
    event["stream_id"] = json!("b".repeat(32));
    event["subscription_id"] = json!("c".repeat(32));
    event["activity_sequence"] = json!(17);
    assert!(matches!(p.activity_changed(&event), Some(Update::ActivityChanged { sequence: 17, .. })));
    event["connection_id"] = json!("stale");
    assert!(p.activity_changed(&event).is_none());
}
#[test]
fn ordinal_negotiation_requires_explicit_integer_support() {
    let mut p = ready();
    p.snapshot.presentation_supported = true;
    let generation = p.snapshot.presentation_generation;
    let request = presentation::Request::Subscribe { api_version: 1,
        types: vec!["log".into(), "work".into()], structured_activity_version: Some(2) };
    let (tx, _) = mpsc::channel();
    for versions in [json!(null), json!(2), json!([1,"2",2.0,true]), json!([2,1])] {
        p.snapshot.structured_activity = presentation::activity::capability(
            &json!({"version":1,"max_nodes":512,"readiness_seconds":15,"supported_versions":versions}));
        let result = p.presentation_request(request.clone(), generation, tx.clone(), "private");
        if versions == json!([2,1]) {
            let wire: Value = serde_json::from_slice(&result.unwrap()).unwrap();
            assert_eq!(wire["structured_activity_version"], 2);
            assert_eq!(wire["api_version"], 1);
            assert_eq!(serde_json::to_value(p.public_snapshot()).unwrap()
                ["structuredActivity"]["supported_versions"], json!([1,2]));
        } else {
            assert!(result.is_err());
        }
    }
}
#[test]
fn structured_page_and_ack_use_bound_projection() {
    let mut packet = json!({"status":"accepted","stream_id":"b".repeat(32),"subscription_id":"c".repeat(32),
        "key":"private","structured_activity":{"sync_id":"d".repeat(32),"version":1,"snapshot_sequence":4,
        "offset":0,"next_offset":null,"total_records":1,"coverage":"complete","reasons":[],
        "records":[{"activity_id":"issue","parent_id":null,"parentage":"root","kind":"issue","name":"Issue",
        "detail":"","status":"waiting_for_input","order":0,"associations":{"run_id":"ir-1"},
        "elapsed":{"active_seconds":7,"running":false}}]}});
    let mut args = json!({"operation":"presentation.activity_page","api_version":1,"offset":0,
        "stream_id":"b".repeat(32),"subscription_id":"c".repeat(32),"sync_id":"d".repeat(32)});
    let page: presentation::Request = serde_json::from_value(args.clone()).unwrap();
    assert!(page.validate().is_ok());
    let reply = page.response(&packet, 1).unwrap();
    assert_eq!(reply["structured_activity"], packet["structured_activity"]);
    assert!(reply.get("key").is_none());
    for schema in [1, 2] {
        let mut waiting = packet.clone();
        let snapshot = &mut waiting["structured_activity"];
        snapshot["version"] = json!(schema);
        snapshot["records"][0]["status"] = json!("waiting_for_delegated_results");
        let projected = page.response(&waiting, schema).unwrap();
        assert_eq!(projected["structured_activity"], waiting["structured_activity"]);
    }
    let mut v2 = packet.clone();
    let row = &mut v2["structured_activity"]["records"][0];
    row["invocation_ordinal"] = json!(2);
    row["kind"] = json!("issue_role");
    assert!(page.response(&v2, 1).is_err());
    v2["structured_activity"]["version"] = json!(2);
    assert!(page.response(&v2, 1).is_err());
    assert!(page.response(&v2, 2).is_ok());
    for invalid in [json!(0), json!(-1), json!("2"), json!(1.5), json!(null), json!(1u64 << 53)] {
        v2["structured_activity"]["records"][0]["invocation_ordinal"] = invalid;
        assert!(page.response(&v2, 2).is_err());
    }
    v2["structured_activity"]["records"][0]["invocation_ordinal"] = json!(1);
    v2["structured_activity"]["records"][0]["kind"] = json!("work_group");
    assert!(page.response(&v2, 2).is_err());
    v2["structured_activity"]["records"][0]["kind"] = json!("issue_role");
    v2["structured_activity"]["records"][0]["associations"]["invocation_ordinal"] = json!(2);
    assert!(page.response(&v2, 2).is_err());
    packet["structured_activity"]["records"][0]["associations"]["private"] = json!(1);
    assert!(page.response(&packet, 1).is_err());
    args["operation"] = json!("presentation.activity_ack");
    args["through_sequence"] = json!(4);
    args["synchronized"] = json!(true);
    assert!(serde_json::from_value::<presentation::Request>(args.clone()).is_err());
    args.as_object_mut().unwrap().remove("offset");
    packet["ready"] = json!(true);
    let ack: presentation::Request = serde_json::from_value(args.clone()).unwrap();
    assert_eq!(ack.response(&packet, 1).unwrap(), json!({"ready":true,"stream_id":"b".repeat(32),"subscription_id":"c".repeat(32)}));
    assert!(serde_json::to_value(&ack).unwrap().get("presentation_ready").is_none());
    for invalid in [json!(null), json!(1), json!("true")] {
        args["presentation_ready"] = invalid;
        assert!(serde_json::from_value::<presentation::Request>(args.clone()).is_err());
    }
    for flag in [true, false] {
        args["presentation_ready"] = json!(flag);
        let ack: presentation::Request = serde_json::from_value(args.clone()).unwrap();
        packet["presenting"] = json!(1);
        assert!(ack.response(&packet, 1).is_err());
        packet["presenting"] = json!(flag);
        assert_eq!(ack.response(&packet, 1).unwrap()["presenting"], flag);
        let mut p = ready();
        p.snapshot.presentation_supported = true;
        p.snapshot.structured_activity = presentation::activity::capability(
            &json!({"version":1,"max_nodes":512,"readiness_seconds":15}));
        let generation = p.snapshot.presentation_generation;
        let (tx, _) = mpsc::channel();
        assert!(p.presentation_request(ack.clone(), generation, tx.clone(), "private").is_err());
        p.snapshot.activity_presentation_seconds = Some(15);
        let wire = p.presentation_request(ack, generation, tx, "private").unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&wire).unwrap()["presentation_ready"], flag);
    }
}
#[test]
fn local_reference_structured_read_preserves_v1_on_malformed_delta() {
    let sub = "c".repeat(32);
    let request = presentation::Request::Read { api_version: 1, subscription_id: sub.clone(), after_sequence: 0, reference_context_version: Some(1) };
    let mut packet = json!({"api_version":1,"status":"accepted","stream_id":"b".repeat(32),
        "subscription_id":sub,"next_sequence":5,"through_sequence":5,"caught_up":true,
        "coverage":"complete","structured_activity":{"sync_id":"d".repeat(32),
            "coverage":"complete","ready":false,"resync_required":false,"missing_through":null},
        "events":[{"type":"log","sequence":1},{"type":"structured_activity","sequence":2,
          "commit_sequence":3,"action":"retire","activity_id":"old"},
          {"type":"structured_activity","sequence":3,"commit_sequence":3,"action":"coverage",
           "coverage":"complete","reasons":[]}]});
    packet["reference_contexts"] = json!([{"kind":"direct","sequences":[1],"base":"D:/work"}]);
    let good = request.response(&packet, 1).unwrap();
    assert_eq!(good["reference_contexts"], packet["reference_contexts"]);
    assert_eq!(good["events"], packet["events"]);
    assert_eq!(good["structured_activity"], packet["structured_activity"]);
    let mut v2 = packet.clone();
    v2["events"][1] = json!({"type":"structured_activity","sequence":2,"commit_sequence":3,
        "action":"upsert","record":{"activity_id":"worker","parent_id":"g","parentage":"known",
        "kind":"issue_role","name":"worker","detail":"","status":"retained","order":0,
        "associations":{},"elapsed":null,"invocation_ordinal":3}});
    assert_eq!(request.response(&v2, 2).unwrap()["events"], v2["events"]);
    let legacy = request.response(&v2, 1).unwrap();
    assert_eq!(legacy["events"][0], packet["events"][0]);
    assert!(legacy.get("structured_activity").is_none());
    packet["events"][1]["key"] = json!("private");
    let isolated = request.response(&packet, 1).unwrap();
    assert_eq!(isolated["events"][0], packet["events"][0]);
    assert_eq!(isolated["events"].as_array().unwrap().len(), 2);
    assert!(isolated.get("structured_activity").is_none());
}
fn capability() -> Value {
    json!({"version":1,"delivery":"pull","read_only":true,"lifetime":"process_session",
        "operations":["presentation.subscribe","presentation.read","presentation.unsubscribe"]})
}
#[test]
fn work_subscription_preserves_log_dependency_and_exact_types() {
    let validate = |types: Vec<&str>| presentation::Request::Subscribe {
        structured_activity_version: None,
        api_version: 1, types: types.into_iter().map(String::from).collect(),
    }.validate();
    assert!(validate(vec!["log", "work"]).is_ok());
    assert!(validate(vec!["log", "activity", "work"]).is_ok());
    assert!(validate(vec!["log", "work", "content"]).is_ok());
    assert!(validate(vec!["log", "content"]).is_err());
    assert!(validate(vec!["log", "work", "content", "content"]).is_err());
    assert!(validate(vec!["work"]).is_err());
    assert!(validate(vec!["log", "work", "work"]).is_err());
    assert!(validate(vec!["log", "work", "other"]).is_err());
}

fn subscribe() -> presentation::Request { presentation::Request::Subscribe { api_version: 1, structured_activity_version: None, types: vec!["log".into(), "activity".into()] } }
#[test]
fn discovers_only_supported_pull_contract() {
    assert!(presentation::supported(&capability()));
    for field in ["version", "delivery", "lifetime", "read_only", "operations"] {
        let mut cap = capability(); cap[field] = Value::Null;
        assert!(!presentation::supported(&cap));
    }
}
#[test]
fn authenticated_observation_discovers_presentation_without_command_results() {
    let mut p = ready();
    p.request(None, "private").unwrap();
    let mut reply = packet(p.next, "accepted", "completed");
    reply["capabilities"]["structured_activity"] = json!({"version":1,
        "max_nodes":512, "readiness_seconds":15,"private":true});
    reply["observation"] = observation(); reply["capabilities"]["presentation"] = capability();
    reply["capabilities"]["presentation"]["types"] = json!(["log", "work", "content"]);
    p.response(reply).unwrap();
    assert!(p.public_snapshot().presentation_supported);
    assert!(p.public_snapshot().presentation_content);
    assert_eq!(serde_json::to_value(p.public_snapshot()).unwrap()["structuredActivity"],
        json!({"version":1,"max_nodes":512,"readiness_seconds":15}));
    assert!(p.snapshot.results.is_empty());
}
#[test]
fn content_subscription_requires_advertised_type() {
    let mut p = ready();
    p.snapshot.presentation_supported = true;
    let generation = p.snapshot.presentation_generation;
    let request = || presentation::Request::Subscribe {
        structured_activity_version: None,
        api_version: 1, types: vec!["log".into(), "work".into(), "content".into()],
    };
    let (send, _) = mpsc::channel();
    assert!(p.presentation_request(request(), generation, send.clone(), "private").is_err());
    p.snapshot.presentation_content = true;
    let bytes = p.presentation_request(request(), generation, send, "private").unwrap();
    let wire: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(wire["types"], json!(["log", "work", "content"]));
}
#[test]
fn presentation_requests_are_authenticated_generation_bound_and_independent() {
    let mut p = ready(); p.snapshot.presentation_supported = true;
    let generation = p.snapshot.features.generation;
    let (send, receive) = mpsc::channel();
    assert!(p.presentation_request(subscribe(), generation + 1, send.clone(), "private").is_err());
    let wire: Value = serde_json::from_slice(&p.presentation_request(subscribe(), generation, send, "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "presentation.subscribe");
    assert_eq!(wire["key"], "private"); assert_eq!(wire["session_id"], "expected");
    let id = p.next;
    p.request(Some("/help".into()), "private").unwrap(); let command = p.next;
    let mut reply = packet(id, "accepted", "completed");
    reply["api_version"] = json!(1); reply["stream_id"] = json!("b".repeat(32));
    reply["subscription_id"] = json!("c".repeat(32)); reply["snapshot_sequence"] = json!(9);
    reply["activities"] = json!([]); reply["first_sequence"] = json!(1); reply["closed"] = json!(false);
    let mut stale = reply.clone(); stale["connection_id"] = json!("d".repeat(32));
    assert!(p.response(stale).is_err());
    p.response(reply).unwrap();
    let result = receive.recv().unwrap().unwrap();
    assert!(result.get("connection_id").is_none()); assert!(result.get("key").is_none());
    assert!(p.pending.contains_key(&command)); assert_eq!(p.snapshot.results.len(), 1);
    p.response(packet(command, "accepted", "completed")).unwrap();
    assert_eq!(p.snapshot.results[0].state, "accepted");
}
#[test]
fn presentation_subscription_mismatch_and_disconnect_are_not_success() {
    let request = presentation::Request::Read { api_version: 1, subscription_id: "c".repeat(32), after_sequence: 0, reference_context_version: None };
    assert!(request.response(&json!({"status":"accepted", "api_version":1,"stream_id":"b".repeat(32),"subscription_id":"d".repeat(32)}), 1).is_err());
    let mut p = ready(); p.snapshot.presentation_supported = true;
    let (send, receive) = mpsc::channel(); let generation = p.snapshot.features.generation;
    p.presentation_request(subscribe(), generation, send, "private").unwrap();
    p.disconnect("closed"); assert!(receive.recv().unwrap().is_err());
    assert!(p.snapshot.results.is_empty());
}
#[test]
fn presentation_read_and_release_validate_without_feature_admission() {
    for request in [presentation::Request::Read { api_version: 1, subscription_id: "c".repeat(32), after_sequence: 123, reference_context_version: None },
        presentation::Request::Unsubscribe { api_version: 1, subscription_id: "c".repeat(32) }] {
        assert!(request.validate().is_ok());
    }
    let request = presentation::Request::Unsubscribe { api_version: 1, subscription_id: "c".repeat(32) };
    assert_eq!(request.response(&json!({"status":"accepted","unsubscribed":true}), 1).unwrap(), json!({"unsubscribed":true}));
    assert!(request.response(&json!({"status":"accepted","unsubscribed":true,"outcome_unknown":true}), 1).is_err());
    assert!(serde_json::from_value::<presentation::Request>(json!({"operation":"presentation.subscribe","api_version":1,"types":["log","activity"],"command":"/exit"})).is_err());
}
#[test]
fn presentation_timeout_does_not_disconnect_or_starve_ordinary_control() {
    let mut p = ready(); p.snapshot.presentation_supported = true;
    let (send, receive) = mpsc::channel(); let generation = p.snapshot.features.generation;
    p.presentation_request(subscribe(), generation, send, "private").unwrap();
    let expired = p.next;
    p.pending.get_mut(&expired).unwrap().started = Instant::now() - COMPLETION_TIMEOUT - Duration::from_secs(1);
    p.expire_presentations();
    assert!(receive.recv().unwrap().is_err()); assert!(!p.expired());
    assert!(!p.has_unsettled_requests()); assert_eq!(p.snapshot.state, "ready");
    p.request(Some("/help".into()), "private").unwrap();
    p.response(packet(p.next, "accepted", "completed")).unwrap();
    assert_eq!(p.snapshot.results[0].state, "accepted");
    p.response(packet(expired, "rejected", "completed")).unwrap();
    assert!(p.pending.is_empty());
}
