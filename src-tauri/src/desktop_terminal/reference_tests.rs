use super::*;
use super::super::references::ReferenceRequest;

fn capable() -> Protocol {
    let mut protocol = ready();
    protocol.request(None, "private").unwrap();
    let mut response = packet(2, "accepted", "completed");
    response["observation"] = observation();
    response["capabilities"]["references"] = json!({"version":1,
        "operations":["references.register","references.list"],"batch":false,"inventory_page_size":16,
        "image_details":["auto","low","high","original"],"interaction_owner":"runner_terminal","private_key":"must-not-project"});
    response["capabilities"]["reference_removal"] = json!({"version":1,"operations":["references.remove"],
        "batch":false,"reference_id_format":"32_lowercase_hex","interaction_owner":"runner_terminal"});
    protocol.response(response).unwrap(); protocol
}
#[test]
fn scoped_reference_frames_preserve_outer_identity() {
    let destination = json!({"session_id":"edit","generation_id":"g","exec_run_id":"run"});
    let path = std::env::current_dir().unwrap().join("한 글.png");
    for mut fields in [
        json!({"operation":"references.list","offset":0}),
        json!({"operation":"references.register","path":path}),
        json!({"operation":"references.remove","reference_id":"b".repeat(32)}),
    ] {
        fields["scoped_destination"] = destination.clone();
        let mut protocol = capable();
        let request = serde_json::from_value(fields.clone()).unwrap();
        let bytes = protocol.reference_request(request, "private").unwrap();
        let frame: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(frame["session_id"], protocol.session);
        for (key, value) in fields.as_object().unwrap() {
            assert_eq!(&frame[key], value);
        }
    }
}
#[test]
fn authenticated_observation_preserves_active_input_and_conflict_scope() {
    let mut protocol = ready();
    protocol.request(None, "private").unwrap();
    let mut reply = packet(2, "accepted", "completed");
    let scope = json!({"scoped_destination":{"session_id":"editor","generation_id":"generation","exec_run_id":"execution"},
        "allowed_commands":["/interrupt","/files"],"active_text_input":true,"active_reference_input":true});
    reply["observation"] = observation();
    reply["observation"]["scoped_direct"] = scope.clone();
    reply["observation"]["execution"]["active_text_input"] = json!(true);
    reply["observation"]["execution"]["active_reference_input"] = json!(false);
    protocol.response(reply).unwrap();
    let value = serde_json::to_value(protocol.public_snapshot().observation.unwrap()).unwrap();
    assert_eq!(value["scoped_direct"], scope);
    assert_eq!(value["execution"]["active_text_input"], true);
    assert_eq!(value["execution"]["active_reference_input"], false);
}

fn register(protocol: &mut Protocol) -> u64 {
    let path = std::env::current_dir().unwrap().join("Unicode reference.txt").to_string_lossy().into_owned();
    protocol.reference_request(ReferenceRequest::Register { scoped_destination: None, path, media_selection: None }, "private-key").unwrap(); protocol.next
}
fn metadata(index: u64, id: &str) -> Value {
    json!({"reference_id":id,"display_index":index,"display_name":"reference.txt","kind":"file",
        "image_detail":null,"media_kind":null,"source":"private source path"})
}
fn committed(id: u64, stable: &str) -> Value {
    let mut response = packet(id, "accepted", "completed");
    response["registration_status"] = json!("registered");
    response["reference"] = metadata(1, stable);
    response["inventory"] = json!({"total_count":1,"offset":0,"next_offset":null,"references":[metadata(1, stable)]});
    response
}

#[test]
fn accepted_reference_unknown_coalesces_with_command_and_preserves_registration() {
    let mut p = event_control();
    let subscribe = follow_up(&mut p, Instant::now()).unwrap();
    p.response(subscription_accepted(&subscribe)).unwrap();
    let baseline = follow_up(&mut p, Instant::now()).unwrap()["request_id"].as_u64().unwrap();
    p.response(observed(baseline, "running")).unwrap();
    p.snapshot.references.capability = capable().snapshot.references.capability;
    let registered = register(&mut p);
    let mut reply = committed(registered, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    reply["observation"] = json!({"observation_unavailable":true,"activity":"unknown"});
    p.response(reply).unwrap();
    assert_eq!(p.snapshot.references.results[0].state, "registered");
    assert!(!p.snapshot.observation_current);
    p.request(Some("/status".into()), "private").unwrap();
    p.response(observed(p.next, "unknown")).unwrap();
    let refresh = next_retry(&mut p)["request_id"].as_u64().unwrap();
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
    p.response(observed(refresh, "running")).unwrap();
    assert_eq!(p.snapshot.activity, Activity::Running);
    assert!(p.snapshot.observation_current);
    assert!(follow_up(&mut p, Instant::now() + Duration::from_secs(9)).is_none());
}
#[test]
fn reference_capability_requires_completed_authenticated_observation() {
    let mut legacy = ready();
    let next = legacy.next;
    assert!(legacy.reference_request(ReferenceRequest::List { scoped_destination: None, offset: 0 }, "private").is_err());
    assert_eq!(legacy.next, next);
    let mut protocol = Protocol::new(42, "expected".into());
    let mut advertised = hello(); advertised["capabilities"] = json!({"references":{"version":1}});
    protocol.hello(&advertised).unwrap();
    assert!(protocol.snapshot.references.capability.is_none());
    let supported = capable();
    assert_eq!(supported.snapshot.references.capability.unwrap().inventory_page_size, 16);
}
#[test]
fn media_registration_uses_advertised_modes_without_affecting_ordinary_requests() {
    use super::super::references::{MediaCapability, MediaSelection};
    let mut protocol = capable();
    let path = std::env::current_dir().unwrap().join("video.ts").to_string_lossy().into_owned();
    let request = |media_selection| ReferenceRequest::Register { scoped_destination: None, path: path.clone(), media_selection };
    assert!(protocol.reference_request(request(Some(MediaSelection::Interactive)), "key").is_err());
    protocol.snapshot.references.media_capability = MediaCapability::read(&json!({
        "version": 2, "operations": ["references.register", "future"], "media_selections": ["interactive"]
    }));
    assert!(protocol.reference_request(request(Some(MediaSelection::Full)), "key").is_err());
    for (selection, expected) in [(None, None), (Some(MediaSelection::Interactive), Some("interactive"))] {
        let bytes = protocol.reference_request(request(selection), "key").unwrap();
        let packet: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(packet.get("media_selection").and_then(Value::as_str), expected);
        assert_eq!(packet.get("media_selection").is_some(), expected.is_some());
    }
}

#[test]
fn registration_correlation_never_promotes_admission_or_foreground_interaction() {
    let mut protocol = capable(); let id = register(&mut protocol);
    let mut queued = committed(id, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    queued["phase"] = json!("queued");
    protocol.response(queued).unwrap();
    assert_eq!(protocol.snapshot.references.results[0].state, "queued");
    assert!(protocol.snapshot.references.results[0].reference.is_none());
    protocol.response(packet(id, "pending-interaction", "awaiting_interaction")).unwrap();
    assert_eq!(protocol.snapshot.references.results[0].state, "pending-interaction");
    protocol.response(committed(id, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).unwrap();
    assert_eq!(protocol.snapshot.references.results[0].state, "registered");
    let second = register(&mut protocol); assert!(second > id);
    protocol.response(committed(second, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")).unwrap();
    let results = &protocol.snapshot.references.results;
    assert_eq!(results.len(), 2); assert_ne!(results[0].reference.as_ref().unwrap().reference_id, results[1].reference.as_ref().unwrap().reference_id);
    let public = serde_json::to_string(&protocol.public_snapshot()).unwrap();
    for private in ["private-key", "private source path", "must-not-project", "session_id", "connection_id", "process_id", "Unicode reference.txt"] {
        assert!(!public.contains(private), "{private}");
    }
}
#[test]
fn missing_invalid_or_crossed_registration_receipts_remain_unknown_on_disconnect() {
    for mutation in ["reference_id", "session_id", "registration_status"] {
        let mut protocol = capable(); let id = register(&mut protocol);
        let mut response = committed(id, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        if mutation == "reference_id" { response["reference"][mutation] = json!("filename.txt"); }
        else { response[mutation] = json!("invalid"); }
        if mutation == "session_id" {
            assert!(protocol.response(response).is_err()); protocol.disconnect("invalid identity");
        } else {
            protocol.response(response).unwrap();
            assert_eq!(protocol.snapshot.state, "ready");
        }
        assert_eq!(protocol.snapshot.references.results[0].state, "outcome-unknown");
        assert!(protocol.snapshot.references.results[0].reference.is_none());
        assert_eq!(protocol.next, id);
    }
}
#[test]
fn registration_failure_retains_action_and_presentation() {
    let mut p = capable();
    let id = register(&mut p);
    let mut result = packet(id, "rejected", "completed");
    result["code"] = json!("FILE_UNAVAILABLE");
    result["path"] = json!("C:/missing/sample.txt");
    result["operation"] = json!("references.register");
    result["actual_result"] = json!("Access denied");
    result["recommended_next_action"] = json!("Check file permissions");
    result["presentation_disposition"] = json!("client_required");
    p.response(result).unwrap();
    let receipt = &p.snapshot.references.results[0];
    assert_eq!(receipt.code.as_deref(), Some("FILE_UNAVAILABLE"));
    assert_eq!(receipt.presentation_disposition, Some(json!("client_required")));
    for detail in ["C:/missing/sample.txt", "Access denied", "Check file permissions", "references.register"] {
        assert!(receipt.diagnostics.iter().any(|line| line == detail));
    }
}
#[test]
fn unknown_rejection_and_failure_do_not_register_or_replay() {
    for state in ["rejected", "failure", "outcome-unknown"] {
        let mut protocol = capable(); let id = register(&mut protocol);
        let mut response = packet(id, if state == "outcome-unknown" { "accepted" } else { state }, "completed");
        response["registration_status"] = json!(if state == "outcome-unknown" { "unknown" } else { "not_registered" });
        response["code"] = json!("REFERENCE_TEST_RESULT"); protocol.response(response).unwrap();
        let result = &protocol.snapshot.references.results[0];
        assert_eq!(result.state, state); assert!(result.reference.is_none()); assert_eq!(protocol.next, id);
        assert_eq!(result.code.as_deref(), Some("REFERENCE_TEST_RESULT"));
    }
    let mut protocol = capable(); let first = register(&mut protocol);
    protocol.response(committed(first, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).unwrap();
    let second = register(&mut protocol); protocol.disconnect("EOF");
    assert_eq!(protocol.snapshot.references.results[0].state, "registered");
    assert_eq!(protocol.snapshot.references.results[1].state, "outcome-unknown"); assert_eq!(protocol.next, second);
}
#[test]
fn paginated_inventory_retains_per_page_order_and_stable_ids() {
    let mut protocol = capable();
    for (offset, count) in [(0, 17), (16, 18)] {
        let wire = protocol.reference_request(ReferenceRequest::List { scoped_destination: None, offset }, "private").unwrap();
        let request: Value = serde_json::from_slice(&wire).unwrap();
        assert_eq!(request["offset"], offset); assert_eq!(request["operation"], "references.list");
        let mut response = packet(protocol.next, "accepted", "completed");
        let end = (offset + 16).min(count);
        response["inventory"] = json!({"offset":offset,"total_count":count,"next_offset":if end < count { Some(end) } else { None },
            "references":(offset..end).map(|n| metadata(n+1, &format!("{n:032x}"))).collect::<Vec<_>>()});
        protocol.response(response).unwrap();
    }
    let pages = &protocol.snapshot.references.results;
    assert_eq!(pages[0].inventory.as_ref().unwrap().next_offset, Some(16));
    assert_eq!(pages[1].inventory.as_ref().unwrap().total_count, 18);
    assert_eq!(pages[1].inventory.as_ref().unwrap().references[0].display_index, 17);
    assert_eq!(pages[1].inventory.as_ref().unwrap().references[0].reference_id, format!("{:032x}", 16));
}

#[test]
fn crossed_missing_or_ambiguous_removal_never_claims_success_or_replays() {
    for mode in ["crossed", "missing", "unknown", "rejected"] {
        let mut protocol = capable();
        protocol.reference_request(ReferenceRequest::Remove { scoped_destination: None, reference_id: "a".repeat(32) }, "private").unwrap();
        let id = protocol.next;
        let mut receipt = packet(id, if mode == "rejected" { "rejected" } else { "accepted" }, "completed");
        receipt["reference_id"] = json!(if mode == "crossed" { "b".repeat(32) } else { "a".repeat(32) });
        if mode != "missing" { receipt["removal_status"] = json!(if mode == "unknown" { "unknown" }
            else if mode == "rejected" { "not_removed" } else { "removed" }); }
        protocol.response(receipt).unwrap();
        assert_eq!(protocol.snapshot.state, "ready");
        assert_eq!(protocol.next, id);
        assert_eq!(protocol.snapshot.references.results[0].state, if mode == "rejected" { "rejected" } else { "outcome-unknown" });
    }
}
#[test]
fn explicit_unknown_flag_overrides_even_a_failure_without_a_phase() {
    let mut protocol = capable(); let id = register(&mut protocol);
    let mut response = packet(id, "failure", "completed");
    response.as_object_mut().unwrap().remove("phase");
    response["outcome_unknown"] = json!(true);
    protocol.response(response).unwrap();
    let result = &protocol.snapshot.references.results[0];
    assert_eq!(result.state, "outcome-unknown");
    assert!(result.reference.is_none()); assert_eq!(protocol.next, id);
}

#[test]
fn removal_is_optional_and_requires_exact_lowercase_identity() {
    let mut protocol = capable();
    protocol.snapshot.references.removal_capability = None;
    let next = protocol.next;
    assert!(protocol.reference_request(ReferenceRequest::Remove { scoped_destination: None, reference_id: "a".repeat(32) }, "private").is_err());
    assert_eq!(protocol.next, next);
    for id in ["name.png".into(), "A".repeat(32), String::new()] {
        assert!(ReferenceRequest::Remove { scoped_destination: None, reference_id: id }.validate().is_err());
    }
}

#[test]
fn removal_commits_only_the_exact_completed_owner_receipt() {
    let mut protocol = capable();
    let registered = register(&mut protocol);
    let stable = "a".repeat(32);
    protocol.response(committed(registered, &stable)).unwrap();
    let wire = protocol.reference_request(ReferenceRequest::Remove { scoped_destination: None, reference_id: stable.clone() }, "private").unwrap();
    let request: Value = serde_json::from_slice(&wire).unwrap();
    assert_eq!(request["operation"], "references.remove"); assert_eq!(request["reference_id"], stable);
    assert!(request.get("path").is_none());
    let id = protocol.next;
    protocol.response(packet(id, "accepted", "queued")).unwrap();
    assert_eq!(protocol.snapshot.references.results[1].state, "queued");
    let mut receipt = packet(id, "accepted", "completed");
    receipt["reference_id"] = json!(stable); receipt["removal_status"] = json!("removed");
    receipt["inventory"] = json!({"total_count":0,"offset":0,"next_offset":null,"references":[]});
    protocol.response(receipt).unwrap();
    let result = &protocol.snapshot.references.results[1];
    assert_eq!(result.state, "removed"); assert_eq!(result.reference_id.as_deref(), Some(stable.as_str()));
    assert_eq!(result.removal_status.as_deref(), Some("removed"));
    assert_eq!(protocol.snapshot.references.results[0].state, "registered", "registration receipt is preserved");
}
