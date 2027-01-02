use super::*;

#[test]
fn local_reference_work_history_v2_projects_cursor_and_metadata_without_reordering() {
    let mut capability = cap();
    capability["operations"] = json!(["work.history"]);
    capability["history_version"] = json!(2);
    capability["reference_context_version"] = json!(1);
    let projected = json!(work::Capability::read(&capability).unwrap());
    assert_eq!(projected["history_version"], 2);
    assert_eq!(projected["reference_context_version"], 1);
    let request: work::Request = serde_json::from_value(json!({"operation":"work.history", "api_version":1,
        "page":{"run_mode":"issue-run", "issue_run_id":"exact"}, "cursor":"first", "reference_context_version":1})).unwrap();
    assert!(request.validate().is_ok());
    let mut reply = packet(3, "accepted", "completed");
    reply["coverage"] = json!("observed");
    reply["next_cursor"] = json!("second");
    reply["reference_contexts"] = json!([{"kind":"published","sequences":[8],"base":"D:/work",
        "directory_id":["42949672960","18446744073709551619","0"]}]);
    reply["items"] = json!([
        {"sequence":8,"kind":"markdown","style":"","text":"🚀 **source**",
            "final_fragment":true,"terminate_line":false,"content_id":"message","execution_id":"successor"},
        {"sequence":8,"kind":"attachment","style":"","text":"",
            "final_fragment":true,"terminate_line":false,"image_id":"image","execution_id":"successor",
            "start_offset":2,"end_offset":9},
        {"sequence":7,"kind":"attachment","style":"","text":"",
            "final_fragment":true,"terminate_line":false,"reference_id":"issue-reference"}
    ]);
    let result = json!(request.response(&reply, 3).unwrap());
    assert_eq!(result["items"], reply["items"]);
    assert_eq!(result["next_cursor"], reply["next_cursor"]);
    assert_eq!(result["reference_contexts"], reply["reference_contexts"]);
}

#[test]
fn product_observations_retain_binding_and_nullable_checkpoint() {
    let target = json!({"project":"Example","generation":"g","product":"Client","product_id":"p",
        "root":"Client","checkout":"D:/sample","settings_generation":4});
    for (mode, key, operation) in [("design-run", "design_run", "modify"), ("art-run", "art_run", "inspect")] {
        let mut view = observation();
        view["run_mode"] = json!(mode);
        view[key] = json!({"target":target,"domain":"shop","operation":operation,"registered":true,
            "concept":"shop.json","revision":"rev","reference_integrity":[],"discussion_run_id":"c".repeat(32)});
        let project = |view: &Value| json!(serde_json::from_value::<Observation>(view.clone()).unwrap());
        let observed = project(&view);
        assert_eq!(observed[key]["target"], target);
        assert_eq!(observed[key]["discussion_run_id"], "c".repeat(32));
        for invalid in [Value::Null, json!("invalid")] {
            view[key]["discussion_run_id"] = invalid;
            assert_eq!(project(&view)[key]["discussion_run_id"], Value::Null);
        }
    }
}

#[test]
fn product_work_preserves_final_discussion_and_independent_capabilities() {
    let mut capability = cap();
    for flag in ["product_discussion", "discussion_run_id"] {
        capability[flag] = json!(true);
        let projected = json!(work::Capability::read(&capability).unwrap());
        assert_eq!(projected[flag], true);
        capability[flag] = json!(false);
    }
    let mut item = evidence(9, "dispatching", 1, 0);
    item["run_mode"] = json!("design-run");
    item["discussion"] = json!({"state":"incorporated","code":"","discussion_run_id":"a".repeat(32),
        "target":{"project":"P","product":"A","product_id":"1","generation":"g","root":"sub"},
        "domain":"shop","concept_id":"main","operation":"new"});
    let read = |item: &Value| serde_json::from_value::<work::Observation>(item.clone()).unwrap();
    assert!(read(&item).valid_envelope());
    assert_eq!(json!(read(&item))["discussion"], item["discussion"]);
    item["discussion"]["discussion_run_id"] = Value::Null;
    assert!(!read(&item).valid_envelope());
}

#[test]
fn unavailable_full_observation_preserves_work_transport() {
    let mut p = ready();
    p.snapshot.features.discover(&json!({"work":cap()}));
    assert!(p.snapshot.features.supports(&submit()));
    p.snapshot.observation = None; p.observed_at = None;
    assert!(p.feature_request(submit(), "key").is_ok());
    assert!(p.feature_request(status(9), "key").is_ok());
}

#[test]
fn extended_modes_and_partial_operations_preserve_work_admission() {
    let mut p = ready(); let mut capability = cap();
    capability["run_modes"] = json!(["task-run", "subagent-run", "future-run"]);
    capability["operations"] = json!(["work.status", "work.list"]);
    p.snapshot.observation.as_mut().unwrap().run_mode = "task-run".into();
    p.snapshot.features.discover(&json!({"work": capability}));
    assert!(p.feature_request(submit(), "key").is_err());
    assert!(p.feature_request(status(9), "key").is_ok());
    p.snapshot.observation.as_mut().unwrap().run_mode = "future-run".into();
    assert!(p.feature_request(status(9), "key").is_ok());
}

#[test]
fn mixed_page_preserves_subagent_result_but_rejects_unknown_identity_conflicts() {
    let mut known = terminal_evidence(1);
    known["run_mode"] = json!("subagent-run");
    known["work_id"] = json!({"kind":"subagent_turn","id":"subagent-1","role_id":"researcher"});
    known["result"] = json!({"answer":"accepted canonical result"});
    let mut unknown = terminal_evidence(2); unknown["observation_id"] = json!("terminal:2");
    unknown["run_mode"] = json!("future-run"); unknown["work_id"] = json!({"kind":"future","id":"opaque"});
    let mut page = packet(2, "accepted", "completed");
    page["works"] = json!([known, unknown]); page["has_more"] = json!(false);
    page["latest_event_id"] = json!(2); page["next_after_event_id"] = json!(2);
    let result = list(0, 2).response(&page, 2).unwrap();
    assert!(serde_json::to_string(&result).unwrap().contains("accepted canonical result"));
    page["works"][1]["observation_id"] = json!("api:9");
    assert!(list(0, 2).response(&page, 2).is_err());
}

fn cap() -> Value {
    json!({"version":1,"operations":["work.submit","work.status","work.list","work.observe"],"run_modes":work::RUN_MODES,
        "origins":["api","terminal"],"max_page_size":100,
        "observation_lifetime":"process_session","automatic_retry":false})
}
#[test]
fn language_requests_keep_checkpoint_and_reject_envelope_overrides() {
    let mut p = ready();
    let mut work = cap();
    work["product_discussion"] = json!(true);
    work["discussion_run_id"] = json!(true);
    let mut caps = json!({"language_run":{"version":1,"operations":["language.subject"],
        "domains":["system"],"run_mode":"language-run","automatic_retry":false,
        "subjects":["new"],"details":[],"decisions":[]}, "work":work});
    let mut fields = json!({"operation":"language.subject","api_version":1,"checkpoint":"C",
        "action":"new","domain":"system","name":"한글 | 🚀"});
    let request = |v:&Value| features::Request::Language(serde_json::from_value(v.clone()).unwrap());
    p.snapshot.features.discover(&caps);
    assert!(!p.snapshot.features.supports(&request(&fields)));
    caps["interaction"] = json!({"version":1,"operations":["interaction.observe","interaction.respond"],
        "dispatch_boundary":"foreground_input","automatic_replay":false,"lifetime":"current_owner"});
    p.snapshot.features.discover(&caps);
    let wire:Value = serde_json::from_slice(&p.feature_request(request(&fields),"private").unwrap()).unwrap();
    assert_eq!(wire["name"], fields["name"]);
    assert_eq!(wire["checkpoint"], "C");
    fields["session_id"] = json!("different");
    assert!(p.feature_request(request(&fields),"private").is_err());
    assert!(submit().fields().get("checkpoint").is_none());
    let consultation = features::Request::Work(work::Request::Submit { scoped_destination: None,
        api_version: 1, reference_ids: None, checkpoint: Some("C".into()), instruction: "안녕 | 🚀".into()
    });
    assert!(p.snapshot.features.supports(&consultation));
    assert_eq!(consultation.fields()["checkpoint"], "C");
    p.snapshot.features.discover(&json!({"work":cap()}));
    assert!(!p.snapshot.features.supports(&consultation));
}

#[test]
fn language_disconnect_never_settles_an_unfinished_effect_or_replays_consent() {
    let mut work = cap();
    work["product_discussion"] = json!(true);
    work["discussion_run_id"] = json!(true);
    let caps = json!({"language_run":{"version":1,"operations":["language.run","language.resume"],
        "domains":["system"],"run_mode":"language-run","automatic_retry":false,
        "subjects":[],"details":[],"decisions":["approve"]}, "work":work, "interaction":{
        "version":1,"operations":["interaction.observe","interaction.respond"],
        "dispatch_boundary":"foreground_input","automatic_replay":false,"lifetime":"current_owner"}});
    for (request, waiting) in [
        (json!({"operation":"work.submit","instruction":"한글","checkpoint":"C","api_version":1}), false),
        (json!({"operation":"language.run","action":"approve","checkpoint":"C","api_version":1}), true),
        (json!({"operation":"language.resume","checkpoint":"C","api_version":1}), false)] {
        let mut p = ready();
        p.snapshot.features.discover(&caps);
        let feature = if request["operation"] == "work.submit" { "work" } else { "language" };
        let input: features::Request = serde_json::from_value(json!({"feature":feature,"request":request})).unwrap();
        p.feature_request(input.clone(), "key").unwrap();
        p.response(packet(2,"accepted","queued")).unwrap();
        if waiting { p.response(packet(2,"pending-interaction","awaiting_interaction")).unwrap(); }
        p.disconnect("fixture EOF");
        assert_eq!(p.snapshot.features.results.last().unwrap().state,"outcome-unknown");
        assert!(p.feature_request(input,"key").is_err());
    }
}

#[test]
fn language_projection_keeps_nullable_evidence_and_exact_pages_separate() {
    let mut observed = observation();
    let target = json!({"project":"P","product":"A","product_id":"id"});
    observed["run_mode"] = json!("language-run");
    let view = json!({"mode":"language-run","target":target,"checkpoint":"C","domain":"system",
        "state":"ready_for_review","approval_eligible":null,"proposal_id":"P"});
    observed["language_run"] = view.clone();
    assert_eq!(json!(serde_json::from_value::<Observation>(observed).unwrap())["language_run"], view);
    let request: language::Request = serde_json::from_value(json!({"operation":"language.detail",
        "action":"review","api_version":1,"checkpoint":"C","offset":0})).unwrap();
    let mut response = packet(9, "accepted", "completed");
    assert!(request.response(&response).is_err());
    response["language_run"] = view;
    response["document"] = json!({"content":"한🚀 | ","offset":0,"next_offset":5,"sha256":"a".repeat(64)});
    let projected = request.response(&response).unwrap();
    assert_eq!(projected["document"], response["document"]);
    assert_eq!(projected["language_run"], response["language_run"]);
    assert!(projected.get("session_id").is_none());
}

#[test]
fn issue_reports_v1_requires_advertised_operation_and_exact_selection() {
    let mut p = ready();
    let page = json!({"run_mode":"issue-run","issue_run_id":"ir-199"});
    let request: features::Request = serde_json::from_value(json!({"feature":"issue_reports","request":{
        "operation":"issue_reports.read","api_version":1,"page":page,"offset":0,
        "purpose":"final","report_id":"exact","sha256":""}})).unwrap();
    p.snapshot.features.discover(&json!({"issue_reports":{"version":1,"operations":["issue_reports.list"]}}));
    assert!(p.feature_request(request.clone(), "private-key").is_err());
    p.snapshot.features.discover(&json!({"issue_reports":{"version":1,"operations":["issue_reports.read"]}}));
    let bytes = p.feature_request(request.clone(), "private-key").unwrap();
    let wire: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(wire["page"], page);
    assert_eq!(wire["operation"], "issue_reports.read");
    let mut result = json!({"status":"accepted","offset":0,"report":{"page":page,"purpose":"final",
        "report_id":"exact","creation_order":"9007199254740993"},"data_base64":"e30=",
        "next_offset":null,"total_bytes":2,"sha256":"a".repeat(64)});
    assert!(request.response(&result, 2).is_ok());
    result["report"]["report_id"] = json!("other");
    assert!(request.response(&result, 2).is_err());
}

fn configured() -> Protocol {
    let mut p = ready();
    p.snapshot.features.discover(&json!({"work":cap()}));
    p
}
fn submit() -> features::Request {
    features::Request::Work(work::Request::Submit { scoped_destination: None, api_version:1, checkpoint: None, reference_ids: None, instruction:"exact instruction\n한글".into() })
}
fn status(original: u64) -> features::Request {
    features::Request::Work(work::Request::Status { api_version:1, submission_request_id:original })
}
fn evidence(original: u64, state: &str, event: u64, started: u64) -> Value {
    json!({"observation_id":format!("api:{original}"),"origin":"api",
        "submission_request_id":original,"run_mode":"task-run","state":state,"admission":if started>0 {"admitted"} else {"pending"},
        "work_id":if started>0 {json!({"kind":"task","id":"opaque-work"})} else {Value::Null},
        "execution_id":"","event_id":event,"started_event_id":started,"terminal":false,"outcome":"pending",
        "code":"","owner":"input_consumer","owner_revision":0})
}
#[test]
fn work_frames_exact_text_and_checks_only_capability_and_request_shape() {
    let mut p = ready(); assert!(p.feature_request(submit(), "key").is_err());
    for field in ["version","operations","run_modes","observation_lifetime","automatic_retry"] {
        let mut bad=cap(); bad[field]=json!(99);
        p.snapshot.features.discover(&json!({"work":bad}));
        assert!(p.feature_request(submit(), "key").is_err());
    }
    for value in [json!({"operation":"work.submit","api_version":true,"instruction":"x"}),
        json!({"operation":"work.status","api_version":1,"submission_request_id":0}),
        json!({"operation":"work.status","api_version":1,"submission_request_id":2,"extra":true})] {
        let parsed=serde_json::from_value::<work::Request>(value);
        assert!(parsed.is_err() || parsed.unwrap().validate().is_err());
    }
    let mut p = configured();
    for instruction in [" \n\t ", "\0", "/status"] {
        let request = features::Request::Work(work::Request::Submit { scoped_destination: None, api_version:1, checkpoint: None, reference_ids: Some(vec![]), instruction:instruction.into() });
        let wire: Value = serde_json::from_slice(&p.feature_request(request, "key").unwrap()).unwrap();
        assert_eq!(wire["instruction"], instruction);
        assert_eq!(wire["reference_ids"], json!([]));
    }
    assert!(p.request(Some("/status".into()),"key").is_ok());
}
#[test]
fn explicit_selection_survives_renderer_and_authenticated_frame() {
    let mut p = configured();
    let ids = json!(["b".repeat(32), "a".repeat(32)]);
    let request = serde_json::from_value(json!({"feature":"work","request":{
        "operation":"work.submit","api_version":1,"instruction":"  line\nnext ","reference_ids":ids,
        "scoped_destination":{"session_id":"edit","generation_id":"g","exec_run_id":"run"}
    }})).unwrap();
    let wire: Value = serde_json::from_slice(&p.feature_request(request, "key").unwrap()).unwrap();
    assert_eq!(wire["reference_ids"], ids);
    assert_eq!(wire["scoped_destination"], json!({"session_id":"edit","generation_id":"g","exec_run_id":"run"}));
    assert_eq!(wire["instruction"], "  line\nnext ");
    assert!(wire.get("checkpoint").is_none());
}
#[test]
fn runner_work_shape_refusal_preserves_the_original_receipt() {
    let mut p = configured();
    p.feature_request(submit(), "private").unwrap();
    let mut refusal = packet(2, "rejected", "completed");
    refusal.as_object_mut().unwrap().remove("phase");
    refusal["code"] = json!("INVALID_WORK_REQUEST");
    p.response(refusal).unwrap();
    let result = &p.snapshot.features.results[0];
    assert_eq!(result.id, 2);
    assert_eq!(result.state, "rejected");
    assert_eq!(result.admission, "rejected");
    assert_eq!(result.code.as_deref(), Some("INVALID_WORK_REQUEST"));
    assert!(p.pending.is_empty());
    assert_eq!(p.next, 2);
}
#[test]
fn work_uses_original_identity_sequence_and_retains_submission_separately_from_start() {
    let mut p=configured();
    let wire:Value=serde_json::from_slice(&p.feature_request(submit(),"private").unwrap()).unwrap();
    assert_eq!(wire["process_id"],42); assert_eq!(wire["session_id"],"expected");
    assert_eq!(wire["request_id"],2); assert_eq!(wire["instruction"],"exact instruction\n한글");
    p.response(packet(2,"accepted","queued")).unwrap();
    assert_eq!(p.snapshot.features.results[0].state,"queued");
    assert!(p.snapshot.features.results[0].reply.is_none());
    let mut receipt=packet(2,"accepted","completed");
    receipt["receipt"]=json!("dispatch_received"); receipt["work"]=evidence(2,"dispatching",1,0);
    p.response(receipt).unwrap();
    let status_wire:Value=serde_json::from_slice(&p.feature_request(status(2),"private").unwrap()).unwrap();
    assert_eq!(status_wire["request_id"],3); assert_eq!(status_wire["submission_request_id"],2);
    let mut reply=packet(3,"accepted","completed"); reply["work"]=evidence(2,"active",4,3);
    reply["work"]["interruption_event_id"] = json!(0);
    reply["work"]["operation_id"] = json!("");
    reply["work"]["termination_action"] = json!("");
    p.response(reply).unwrap();
    assert_eq!(p.snapshot.features.results.len(),2);
    assert_eq!(p.snapshot.observation_serial,1);
    match p.snapshot.features.results[1].reply.as_ref().unwrap() {
        features::Response::Work(r) => {let w=r.work.as_ref().unwrap(); assert_eq!(w.started_event_id,3); assert!(!w.terminal);
            assert_eq!(w.interruption_event_id, Some(0));
            assert_eq!(w.operation_id.as_deref(), Some(""));
            assert_eq!(w.termination_action.as_deref(), Some(""));},
        _ => panic!("wrong feature"),
    }
    let public=serde_json::to_string(&p.public_snapshot()).unwrap();
    assert!(!public.contains("exact instruction")); assert!(!public.contains("private"));
    assert!(!public.contains("connection_id")); assert!(!public.contains("session_id"));
}
#[test]
fn completed_rejection_keeps_the_request_and_code_without_work() {
    let mut p = configured();
    p.feature_request(submit(), "key").unwrap();
    p.response(packet(2, "accepted", "queued")).unwrap();
    let mut rejection = packet(2, "rejected", "completed");
    rejection["code"] = json!("TARGET_REQUIRED");
    p.response(rejection).unwrap();
    let result = &p.snapshot.features.results[0];
    assert_eq!(result.id, 2);
    assert_eq!(result.state, "rejected");
    assert_eq!(result.admission, "queued");
    assert_eq!(result.code.as_deref(), Some("TARGET_REQUIRED"));
    assert!(matches!(&result.reply, Some(features::Response::Work(reply)) if reply.work.is_none()));
}

#[test]
fn every_status_completion_must_correlate_the_original_submission() {
    for field in ["submission_request_id","event_id","started_event_id","run_mode","state"] {
        let mut p=configured(); p.feature_request(status(2),"key").unwrap();
        let mut reply=packet(2,"accepted","completed"); reply["work"]=evidence(2,"active",4,3);
        reply["work"][field]=json!(if field == "event_id" { 0 } else { 999 });
        p.response(reply).unwrap();
        assert_eq!(p.snapshot.features.results[0].state, "failure", "{field}");
    }
    let mut p=configured(); p.feature_request(status(2),"key").unwrap();
    let mut absent=packet(2,"rejected","completed");
    absent["code"]=json!("SUBMISSION_NOT_OBSERVED"); absent["outcome_unknown"]=json!(true);
    p.response(absent).unwrap();
    assert_eq!(p.snapshot.features.results[0].state,"outcome-unknown");
}
#[test]
fn followup_delivery_receipts_keep_their_message_identity_without_a_work_start() {
    for (mode, kind) in [("direct-run", "direct_input"), ("pure-direct-run", "direct_input"),
        ("task-run", "task_input"), ("subagent-run", "dialogue_input"),
        ("design-run", "dialogue_input"), ("art-run", "dialogue_input"), ("language-run", "dialogue_input")] {
        for (state, outcome, terminal) in [("accepted", "pending", false),
            ("pending", "pending", false), ("delivered", "pending", false), ("uncertain", "unknown", false),
            ("delivered", "succeeded", true), ("rejected", "rejected", true)] {
            let mut reply = packet(3, "accepted", "completed");
            let mut input = evidence(2, state, 5, 0);
            input["run_mode"] = json!(mode);
            input["work_id"] = json!({"kind":kind,"id":"message"});
            input["admission"] = json!("admitted");
            input["owner"] = json!("input_delivery");
            input["outcome"] = json!(outcome);
            input["terminal"] = json!(terminal);
            input["result"] = json!({"message_id":"message","delivery_state":state});
            reply["work"] = input;
            assert!(status(2).response(&reply, 3).is_ok(), "{mode} {state}");
            assert!(status(4).response(&reply, 3).is_err());
            reply["work"]["started_event_id"] = json!(4);
            assert!(status(2).response(&reply, 3).is_err());
        }
    }
}

#[test]
fn issue_followup_receipts_preserve_the_parent_and_admitted_revision() {
    for (state, admission, outcome, terminal) in [
        ("pending", "pending", "pending", false),
        ("delivered", "admitted", "succeeded", true),
        ("rejected", "rejected", "rejected", true),
        ("unknown", "unknown", "unknown", false),
    ] {
        let mut reply = packet(3, "accepted", "completed");
        let mut input = evidence(2, state, 5, 0);
        input["run_mode"] = json!("issue-run");
        input["work_id"] = json!({"kind":"issue_input","id":"ir-42"});
        input["admission"] = json!(admission);
        input["outcome"] = json!(outcome);
        input["terminal"] = json!(terminal);
        input["owner_revision"] = json!(17);
        reply["work"] = input;
        let features::Response::Work(response) = status(2).response(&reply, 3).unwrap()
            else { panic!("Expected a Work response"); };
        let work = response.work.unwrap();
        assert_eq!(work.work_id.unwrap().id, "ir-42");
        assert_eq!(work.observation_id, "api:2");
        assert_eq!(work.submission_request_id, Some(2));
        assert_eq!(work.owner_revision, 17);
        assert!(status(4).response(&reply, 3).is_err());
        reply["work"]["started_event_id"] = json!(4);
        assert!(status(2).response(&reply, 3).is_err());
        reply["work"]["started_event_id"] = json!(0);
        reply["work"]["admission"] = json!(if admission == "admitted" { "pending" } else { "admitted" });
        assert!(status(2).response(&reply, 3).is_err());
    }
}

#[test]
fn unfinished_and_terminal_states_survive_without_inferred_task_completion() {
    for (state,terminal,outcome) in [("suspended",false,"interrupted"),("incomplete",false,"incomplete"),
        ("failed",false,"failed"),("unknown",false,"unknown"),("succeeded",true,"succeeded"),
        ("incomplete",true,"incomplete"),("interrupted",true,"interrupted")] {
        let mut p=configured(); p.feature_request(status(2),"key").unwrap();
        let mut reply=packet(2,"accepted","completed"); reply["work"]=evidence(2,state,6,3);
        reply["work"]["terminal"]=json!(terminal); reply["work"]["outcome"]=json!(outcome);
        p.response(reply).unwrap();
        match p.snapshot.features.results[0].reply.as_ref().unwrap() {
            features::Response::Work(r) => {let w=r.work.as_ref().unwrap(); assert_eq!(w.terminal,terminal); assert_eq!(w.outcome,outcome);},
            _ => panic!("wrong feature"),
        }
    }
}
#[test]
fn current_observations_require_explicit_matching_origin_and_identity() {
    for request in [submit(), status(2), features::Request::Work(work::Request::Observe {
        api_version: 1, observation_id: "api:2".into() })] {
        let mut predecessor = packet(2, "accepted", "completed");
        predecessor["receipt"] = json!("dispatch_received"); predecessor["work"] = evidence(2, "active", 4, 3);
        predecessor["work"].as_object_mut().unwrap().remove("origin");
        predecessor["work"].as_object_mut().unwrap().remove("observation_id");
        assert!(request.response(&predecessor, 2).is_err());
        for field in ["origin", "observation_id"] {
            for value in [None, Some(Value::Null), Some(json!("terminal:2")), Some(json!(false))] {
                let mut p = configured(); p.feature_request(request.clone(), "key").unwrap();
                let mut reply = packet(2, "accepted", "completed");
                reply["receipt"] = json!("dispatch_received"); reply["work"] = evidence(2, "active", 4, 3);
                if let Some(value) = value { reply["work"][field] = value; }
                else { reply["work"].as_object_mut().unwrap().remove(field); }
                p.response(reply).unwrap();
                assert_ne!(p.snapshot.features.results[0].state, "accepted", "{field}");
                assert!(p.snapshot.features.results[0].reply.is_none());
            }
        }
    }
}
#[test]
fn submission_exit_distinguishes_provably_unsent_from_ambiguous_without_replay() {
    for (bytes,expected) in [(0,"not-sent"),(1,"outcome-unknown")] {
        let mut p=configured(); p.feature_request(submit(),"key").unwrap();
        p.written_bytes=p.pending[&2].wire_start+bytes;
        p.disconnect("EOF");
        assert_eq!(p.snapshot.features.results[0].state,expected); assert!(p.pending.is_empty());
        assert!(p.feature_request(submit(),"key").is_err());
    }
}
fn terminal_evidence(event: u64) -> Value {
    let mut value = evidence(1, "succeeded", event, 1);
    value["observation_id"] = json!("terminal:1"); value["origin"] = json!("terminal");
    value["submission_request_id"] = Value::Null;
    value["terminal"] = json!(true); value["outcome"] = json!("succeeded");
    value
}
fn list(after: u64, limit: u32) -> features::Request {
    features::Request::Work(work::Request::List { api_version: 1, after_event_id: after, limit })
}
#[test]
fn current_work_requires_discovery_operations_origins_and_page_bound() {
    let mut p = ready();
    for (field, bad) in [("origins", json!(["api"])), ("origins", json!(["api", "api"])), ("max_page_size", json!(101))] {
        let mut cap = cap(); cap[field] = bad;
        p.snapshot.features.discover(&json!({"work": cap}));
        assert!(p.feature_request(list(0, 100), "key").is_err());
        assert!(!p.snapshot.features.supports(&status(2)));
        assert!(p.request(Some("/status".into()), "key").is_ok());
    }
    for operation in ["work.submit", "work.status", "work.list", "work.observe"] {
        let mut bad = cap(); bad["operations"].as_array_mut().unwrap().retain(|op| op != operation);
        p.snapshot.features.discover(&json!({"work":bad}));
        assert_eq!(p.snapshot.features.supports(&submit()), operation != "work.submit");
        assert_eq!(p.snapshot.features.supports(&status(2)), operation != "work.status");
        assert_eq!(p.snapshot.features.supports(&list(0, 2)), operation != "work.list");
    }
    for field in ["origins", "max_page_size"] {
        let mut bad = cap(); bad.as_object_mut().unwrap().remove(field);
        p.snapshot.features.discover(&json!({"work":bad}));
        assert!(!p.snapshot.features.supports(&status(2)));
    }
}
#[test]
fn discovery_requests_reject_unbounded_or_ambiguous_identity_fields() {
    for value in [json!({"operation":"work.list","api_version":1,"after_event_id":0,"limit":0}),
        json!({"operation":"work.list","api_version":1,"after_event_id":0,"limit":101}),
        json!({"operation":"work.list","api_version":1,"after_event_id":-1,"limit":2}),
        json!({"operation":"work.list","api_version":true,"after_event_id":0,"limit":2}),
        json!({"operation":"work.list","api_version":1,"after_event_id":0,"limit":2,"instruction":"x"}),
        json!({"operation":"work.observe","api_version":1,"observation_id":"terminal:01"}),
        json!({"operation":"work.observe","api_version":1,"observation_id":"api:0"}),
        json!({"operation":"work.observe","api_version":1,"observation_id":"terminal:1","submission_request_id":1})] {
        let request = serde_json::from_value::<work::Request>(value);
        assert!(request.is_err() || request.unwrap().validate().is_err());
    }
}
#[test]
fn terminal_null_identity_survives_list_and_individual_observe() {
    let mut p = configured();
    let wire: Value = serde_json::from_slice(&p.feature_request(list(0, 1), "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "work.list"); assert_eq!(wire["after_event_id"], 0);
    assert!(wire.get("instruction").is_none());
    let mut reply = packet(2, "accepted", "completed");
    reply["works"] = json!([terminal_evidence(2)]); reply["has_more"] = json!(true);
    reply["next_after_event_id"] = json!(2); reply["latest_event_id"] = json!(4);
    p.response(reply).unwrap();
    assert!(serde_json::to_value(&p.public_snapshot()).unwrap()["features"]["results"][0]["reply"]["works"][0]["submission_request_id"].is_null());
    let request = features::Request::Work(work::Request::Observe { api_version: 1, observation_id: "terminal:1".into() });
    let wire: Value = serde_json::from_slice(&p.feature_request(request, "private").unwrap()).unwrap();
    assert_eq!(wire["request_id"], 3); assert_eq!(wire["observation_id"], "terminal:1");
    let mut reply = packet(3, "accepted", "completed"); reply["work"] = terminal_evidence(4);
    p.response(reply).unwrap();
    let public = serde_json::to_value(p.public_snapshot()).unwrap();
    assert_eq!(public["features"]["results"][0]["reply"]["work"]["observation_id"], "terminal:1");
    assert_eq!(public["features"]["results"][0]["reply"]["work"]["started_event_id"], 1);
}
#[test]
fn discovery_rejects_incomplete_pages_and_invalid_cursor_evidence() {
    for (field, bad) in [("has_more", Value::Null), ("has_more", json!(true)),
        ("next_after_event_id", json!(1)), ("latest_event_id", json!(1)),
        ("works", json!([terminal_evidence(2), terminal_evidence(2)]))] {
        let mut p = configured();
        p.feature_request(list(0, 2), "key").unwrap();
        let mut reply = packet(2, "accepted", "completed");
        reply["works"] = json!([terminal_evidence(2)]); reply["has_more"] = json!(false);
        reply["next_after_event_id"] = json!(2); reply["latest_event_id"] = json!(2);
        reply[field] = bad; p.response(reply).unwrap();
        assert_eq!(p.snapshot.features.results[0].state, "failure", "{field}");
    }
}
#[test]
fn observations_reject_crossed_identity_and_missing_nullable_submission() {
    for (field, bad) in [("observation_id", json!("terminal:2")), ("origin", json!("api")),
        ("submission_request_id", json!(1)), ("terminal", json!("true")), ("event_id", json!(true))] {
        let mut work = terminal_evidence(2); work[field] = bad;
        let request = work::Request::Observe { api_version: 1, observation_id: "terminal:1".into() };
        let mut reply = packet(2, "accepted", "completed"); reply["work"] = work;
        assert!(request.response(&reply, 2).is_err(), "{field}");
    }
    let mut work = terminal_evidence(2); work.as_object_mut().unwrap().remove("submission_request_id");
    let request = work::Request::Observe { api_version: 1, observation_id: "terminal:1".into() };
    let mut reply = packet(2, "accepted", "completed"); reply["work"] = work;
    assert!(request.response(&reply, 2).is_err());
    let mut p = configured();
    p.feature_request(list(0, 100), "key").unwrap();
    let mut foreign = packet(2, "accepted", "completed"); foreign["session_id"] = json!("neighbor");
    assert!(p.response(foreign).is_err());
}
