use super::*;
fn capability() -> Value {
    json!({"version":1,"operations":["session_config.inspect","session_config.plan","session_config.apply"],
        "options_page_size":32,"options_revision":true,"interaction_owner":"runner_terminal","automatic_retry":false,
        "test_account_providers":["codex","claude"]})
}
fn configured() -> Protocol {
    let mut protocol = ready();
    protocol.snapshot.features.discover(&json!({"session_config":capability()}));
    protocol
}
#[test]
fn startup_defaults_scoped_transport() {
    let mut protocol = configured();
    let req: features::Request = serde_json::from_value(json!({"feature":"startup_defaults",
        "request":{"operation":"startup_defaults.set","api_version":1,"setting":"model",
            "agent_id":"codex","revision":"opaque","value":"Latest"}})).unwrap();
    assert!(!protocol.snapshot.features.supports(&req));
    protocol.snapshot.features.discover(&json!({"startup_defaults":{"version":1,
        "operations":["startup_defaults.inspect","startup_defaults.set"],
        "global_settings":["provider"],"provider_settings":["model"],"run_modes":[]}}));
    let wire: Value = serde_json::from_slice(&protocol.feature_request(req.clone(), "private").unwrap()).unwrap();
    assert_eq!(wire["revision"], "opaque");
    let mut packet = json!({"phase":"completed","session_id":"session","api_version":1,
        "setting":"model","agent_id":"codex","status":"rejected","code":"REASONING_SELECTION_REQUIRED",
        "reasoning_efforts":["high"]});
    assert!(req.response(&packet, 1).is_ok());
    packet["agent_id"] = json!("claude");
    assert!(req.response(&packet, 1).is_err());
}
#[test]
fn destination_catalog_selectors_capability_and_guarded_receipts() {
    let mut protocol = configured();
    let revision = "a".repeat(64);
    let input = json!({"operation":"session_config.catalog","api_version":1,
        "account":{"agent_id":"claude","profile_name":"Exact"},"offset":32,"options_revision":revision});
    let request: session_config::Request = serde_json::from_value(input.clone()).unwrap();
    assert!(request.validate().is_ok());
    let mut crossed = input.clone(); crossed["agent_id"] = json!("claude");
    assert!(serde_json::from_value::<session_config::Request>(crossed).unwrap().validate().is_err());
    let mut unguarded = input.clone(); unguarded.as_object_mut().unwrap().remove("options_revision");
    assert!(serde_json::from_value::<session_config::Request>(unguarded).unwrap().validate().is_err());
    let wrapper = features::Request::SessionConfig(request.clone());
    assert!(!protocol.snapshot.features.supports(&wrapper));
    let mut cap = capability();
    cap["operations"].as_array_mut().unwrap().push(json!("session_config.catalog"));
    cap["destination_catalogs"] = json!(["accounts"]);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(!protocol.snapshot.features.supports(&wrapper));
    cap["destination_catalogs"] = json!(["models"]);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    let wire: Value = serde_json::from_slice(&protocol.feature_request(wrapper, "private").unwrap()).unwrap();
    assert_eq!(wire["account"], input["account"]);
    assert_eq!(wire["options_revision"], input["options_revision"]);
    let reply = json!({"status":"accepted","api_version":1,"session_id":"expected","agent_id":"claude",
        "account":input["account"],"options_revision":revision,"options":{"models":[]},
        "options_page":{"offset":32,"next_offset":null,"totals":{"models":32}}});
    assert!(matches!(request.response(&reply), Ok(session_config::Response::Catalog(_))));
    for (field, value) in [("agent_id", json!("codex")), ("options_revision", json!("b".repeat(64))),
        ("account", json!({"agent_id":"claude","profile_name":"exact"})), ("options", json!({"accounts":[]}))] {
        let mut crossed = reply.clone(); crossed[field] = value;
        assert!(request.response(&crossed).is_err(), "{field}");
    }
}
#[test]
fn role_catalog_guards_qualification_and_page_identity() {
    let revision = "a".repeat(64);
    let input = json!({"operation":"session_config.catalog","api_version":1,
        "catalog":"subagent_roles","locale":"ko","offset":32,"options_revision":revision});
    let request: session_config::Request = serde_json::from_value(input).unwrap();
    assert!(request.validate().is_ok());
    let reply = json!({"status":"accepted","api_version":1,"session_id":"expected","agent_id":null,
        "account":null,"locale":"ko","options_revision":revision,"options":{"subagent_roles":[]},
        "options_page":{"offset":32,"next_offset":null,"totals":{"subagent_roles":32}}});
    assert!(request.response(&reply).is_ok());
    for (field, value) in [("agent_id", json!("codex")), ("options_revision", json!("b".repeat(64))),
        ("locale", json!("en")), ("options", json!({"accounts":[]}))] {
        let mut crossed = reply.clone(); crossed[field] = value;
        assert!(request.response(&crossed).is_err(), "{field}");
    }
}
#[test]
fn inspected_provider_state_is_left_to_runner() {
    let mut protocol = configured();
    let mut cap = capability();
    cap["operations"].as_array_mut().unwrap().push(json!("session_config.providers"));
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    protocol.snapshot.observation.as_mut().unwrap().selection.agent_id = Some("none".into());
    assert!(protocol.feature_request(inspect(), "private").is_ok());
    let providers = serde_json::from_value(json!({"operation":"session_config.providers","api_version":1})).unwrap();
    assert!(protocol.feature_request(features::Request::SessionConfig(providers), "private").is_ok());
    protocol.snapshot.observation.as_mut().unwrap().selection.agent_id = Some("codex".into());
    assert!(protocol.feature_request(inspect(), "private").is_ok());
}
#[test]
fn provider_selection_uses_the_authenticated_mutation_and_keeps_confirmation_requirements() {
    let mut protocol = configured();
    let mut capability = capability();
    capability["operations"].as_array_mut().unwrap().extend([
        json!("session_config.providers"), json!("session_config.select_provider"),
    ]);
    let request = serde_json::from_value::<features::Request>(json!({"feature":"session_config","request":{
        "operation":"session_config.select_provider","api_version":1,"expected_agent_id":"codex","agent_id":"claude"
    }})).unwrap();
    protocol.snapshot.features.discover(&json!({"session_config":capability}));
    assert!(!protocol.snapshot.features.supports(&request));
    capability["provider_selection_scope"] = json!("session");
    protocol.snapshot.features.discover(&json!({"session_config":capability}));
    let wire: Value = serde_json::from_slice(&protocol.feature_request(request.clone(), "private").unwrap()).unwrap();
    assert_eq!(wire["expected_agent_id"], "codex");
    assert_eq!(wire["agent_id"], "claude");
    let reply = json!({"phase":"completed","status":"rejected","api_version":1,
        "current_agent_id":"codex","code":"CONFIG_CONFIRMATION_REQUIRED","interaction_owner":"runner_terminal",
        "required_confirmations":["release_provider_context_in_runner_terminal"]});
    let response = serde_json::to_value(request.response(&reply, 2).unwrap()).unwrap();
    assert_eq!(response["current_agent_id"], "codex");
    assert_eq!(response["required_confirmations"], reply["required_confirmations"]);
    let committed = json!({"status":"accepted","api_version":1,"current_agent_id":"claude",
        "changed":true,"selection_outcome":"immediate","reserved_provider":null});
    let response = serde_json::to_value(request.response(&committed, 2).unwrap()).unwrap();
    assert_eq!(response["selection_outcome"], "immediate");
    assert_eq!(response["changed"], true);
    assert_eq!(response["current_agent_id"], "claude");
}
#[test]
fn provider_reservation_capability_and_receipt_preserve_pending_none() {
    let mut protocol = configured();
    let mut cap = capability();
    cap["operations"].as_array_mut().unwrap().push(json!("session_config.reserve_provider"));
    cap["provider_selection_scope"] = json!("session");
    let request: features::Request = serde_json::from_value(json!({"feature":"session_config","request":{
        "operation":"session_config.reserve_provider","api_version":1,"expected_agent_id":"codex","agent_id":"none",
        "reservation_consent":"a".repeat(64)
    }})).unwrap();
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(!protocol.snapshot.features.supports(&request));
    cap["provider_reservation"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(!protocol.snapshot.features.supports(&request));
    cap["reservation_consent"] = json!(true);
    cap["dependent_account_reservation"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(protocol.snapshot.features.session_config.as_ref().unwrap().dependent_account_reservation);
    let wire: Value = serde_json::from_slice(&protocol.feature_request(request.clone(), "private").unwrap()).unwrap();
    assert_eq!(wire["operation"], "session_config.reserve_provider");
    assert_eq!(wire["reservation_consent"], "a".repeat(64));
    assert_eq!(wire["expected_agent_id"], "codex");
    assert_eq!(wire["agent_id"], "none");
    for (pending, outcome) in [(json!("none"), "registered"), (Value::Null, "cancelled")] {
        let reply = json!({"status":"accepted","api_version":1,"current_agent_id":"codex","changed":false,
            "provider_immediate_available":false,"provider_reservation_available":true,"reserved_provider":pending,
            "reserved_account":null,"selection_outcome":"reservation","reservation_outcome":outcome,"reservation_changed":true});
        let view = serde_json::to_value(request.response(&reply, 2).unwrap()).unwrap();
        for (field, value) in reply.as_object().unwrap().iter().filter(|(key, _)| *key != "status") {
            assert_eq!(&view[field], value, "{field}");
        }
    }
}
#[test]
fn reservation_observation_and_receipt_preserve_current_account_and_null_cancellation() {
    let account = json!({"agent_id":"codex","profile_name":"current"});
    let reserved = json!({"agent_id":"codex","profile_name":"next"});
    let mut raw = observation();
    raw["session_config"] = json!({"current_account":account,"reserved_account":reserved,
        "reserved_provider":"claude","provider_reservation_available":true,
        "availability":{"account":false,"model":true},"account_reservation_available":true,
        "post_run_actions":[{"run_id":"run","action_id":"account","kind":"account_change","run_phase":"released",
            "phase":"failed","terminal":true,"settlement":{"outcome":"failed","evidence":"ACCOUNT_FAILED"},
            "presentation_disposition":"runner_published"}]});
    let view: Observation = serde_json::from_value(raw.clone()).unwrap();
    assert_eq!(serde_json::to_value(view).unwrap()["session_config"], raw["session_config"]);

    let request = session_config::Request::Apply { api_version:1, desired:Default::default(),
        revision:"a".repeat(64), plan_id:"b".repeat(64) };
    for pending in [reserved, Value::Null] {
        let reply = json!({"status":"accepted","api_version":1,"apply_status":"applied","atomic":false,
            "outcome_unknown":false,"reserved_account":pending,"presentation_disposition":"future_value",
            "results":[{"setting":"account","outcome":"success","owner_status":"SUCCESS",
                "reserved_account":pending,"reservation_changed":true,"presentation_disposition":"runner_published"}]});
        let view = serde_json::to_value(request.response(&reply).unwrap()).unwrap();
        assert_eq!(view["reserved_account"], pending);
        assert!(view["results"][0].as_object().unwrap().contains_key("reserved_account"));
        assert_eq!(view["results"][0]["reserved_account"], pending);
        assert_eq!(view["results"][0]["reservation_changed"], true);
        assert_eq!(view["results"][0]["presentation_disposition"], "runner_published");
        assert_eq!(view["presentation_disposition"], "future_value");
        assert_eq!(view["results"][0]["committed"], Value::Null);
    }
}
#[test]
fn explicit_null_account_is_distinct_from_omission_in_plan_and_apply() {
    for desired in [json!({}), json!({"account":null}), json!({"account":{"agent_id":"claude","profile_name":"next"}})] {
        let plan = json!({"operation":"session_config.plan","api_version":1,"desired":desired});
        let request: session_config::Request = serde_json::from_value(plan.clone()).unwrap();
        let reply = json!({"status":"accepted","api_version":1,"revision":"a".repeat(64),"desired":desired,
            "changes":{},"steps":[],"atomic":false,"errors":[],"required_confirmations":[],"impact":{},
            "plan_status":"ready","plan_id":"b".repeat(64)});
        let evidence = serde_json::to_value(request.response(&reply).unwrap()).unwrap();
        assert_eq!(evidence["desired"], desired);
        assert_eq!(serde_json::to_value(&request).unwrap(), plan);
        let apply = json!({"operation":"session_config.apply","api_version":1,"desired":evidence["desired"],
            "revision":evidence["revision"],"plan_id":evidence["plan_id"]});
        let request: session_config::Request = serde_json::from_value(apply.clone()).unwrap();
        assert!(request.validate().is_ok());
        assert_eq!(serde_json::to_value(&request).unwrap(), apply);
    }
}
fn inspect() -> features::Request {
    features::Request::SessionConfig(session_config::Request::Inspect { api_version:1, account:None,
        offset:Some(0), options_revision:None, execution_context:None, agent_id:None })
}
fn test_inspect() -> features::Request {
    serde_json::from_value(json!({"feature":"session_config","request":{
        "operation":"session_config.inspect","api_version":1,"execution_context":"test","agent_id":"codex"}})).unwrap()
}
fn fixture_path(path: &std::path::Path) -> String {
    let spelling = path.to_string_lossy().replace('\\', "/");
    if let Some(unc) = spelling.strip_prefix("//?/UNC/") {
        format!("//{unc}")
    } else {
        spelling.strip_prefix("//?/").unwrap_or(&spelling).to_owned()
    }
}

fn selected(id: u64, fixture: &TestInstallation) -> Value {
    let mut value = packet(id, "accepted", "completed");
    value.as_object_mut().unwrap().extend(json!({"api_version":1,"execution_context":"test",
        "account":{"agent_id":"codex","profile_name":"test"},"codex_home":fixture_path(&fixture.home("test")),
        "runner_root":fixture_path(&fixture.0),"authentication":"available"}).as_object().unwrap().clone());
    value
}
#[test]
fn test_selection_is_exclusive_and_capability_gated() {
    let request = test_inspect(); let mut protocol = configured();
    let mut unsupported = request.fields(); unsupported["execution_context"] = json!("ordinary");
    assert!(serde_json::from_value::<session_config::Request>(unsupported).unwrap().validate().is_err());
    assert!(protocol.feature_request(request.clone(), "private").is_err());
    let mut cap = capability(); cap["test_account_selection"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    let wire: Value = serde_json::from_slice(&protocol.feature_request(request, "private").unwrap()).unwrap();
    assert_eq!(wire["execution_context"], "test"); assert_eq!(wire["agent_id"], "codex"); assert!(wire.get("offset").is_none());
    for (key, value) in [("offset", json!(0)), ("account", json!(null)), ("options_revision", json!("a".repeat(64)))] {
        let mut raw = test_inspect().fields(); raw[key] = value;
        let parsed = serde_json::from_value::<session_config::Request>(raw);
        assert!(parsed.is_err() || parsed.unwrap().validate().is_err(), "{key}");
    }
}
#[test]
fn test_selection_completion_rejects_incomplete_or_unverified_success_and_keeps_failures() {
    let request = test_inspect();
    let fixture = TestInstallation::new();
    let reply = selected(2, &fixture);
    assert!(matches!(request.response(&reply, 2).unwrap(), features::Response::SessionConfig(session_config::Response::TestSelection(_))));
    for key in ["account", "codex_home", "runner_root", "authentication", "execution_context", "api_version"] {
        let mut bad = reply.clone(); bad.as_object_mut().unwrap().remove(key);
        assert!(request.response(&bad, 2).is_err(), "missing {key}");
    }
    for (key, value) in [("authentication", json!("authentication_required")), ("codex_home", json!("relative")),
        ("execution_context", json!("ordinary")), ("api_version", json!(2))] {
        let mut bad = reply.clone(); bad[key] = value; assert!(request.response(&bad, 2).is_err());
    }
    let mut rejected = packet(2, "rejected", "completed"); rejected["code"] = json!("TEST_ACCOUNT_PREREQUISITE");
    rejected["actual_result"] = json!("Test profile missing");
    rejected["recommended_next_action"] = json!("Configure Settings > Test settings");
    let features::Response::SessionConfig(session_config::Response::Error(error)) = request.response(&rejected, 2).unwrap() else { panic!() };
    assert_eq!(error.code.as_deref(), Some("TEST_ACCOUNT_PREREQUISITE"));
    assert_eq!(error.actual_result.as_deref(), Some("Test profile missing"));
    assert!(error.recommended_next_action.unwrap().contains("Test settings"));
    let mut protocol = configured();
    let mut cap = capability(); cap["test_account_selection"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    protocol.feature_request(request, "private").unwrap();
    let mut foreign = reply; foreign["session_id"] = json!("foreign"); assert!(protocol.response(foreign).is_err());
    protocol.response(rejected).unwrap(); assert_eq!(protocol.snapshot.state, "ready");
}
#[test]
fn claude_selection_binds_provider_profile_path_and_installation() {
    let fixture = TestInstallation::new();
    let root = &fixture.0;
    let home = root.join("local/profiles/claude/accounts/test");
    std::fs::create_dir_all(&home).unwrap();
    let mut reply = selected(2, &fixture);
    reply["account"]["agent_id"] = json!("claude");
    reply["claude_config_dir"] = json!(fixture_path(&home));
    assert!(test_inspect().response(&reply, 2).is_err());
    reply.as_object_mut().unwrap().remove("codex_home");
    assert!(test_inspect().response(&reply, 2).is_err());

    let mut fields = test_inspect().fields();
    fields["agent_id"] = json!("claude");
    let request: session_config::Request = serde_json::from_value(fields).unwrap();
    assert!(request.validate().is_ok());
    assert!(request.response(&reply).is_ok());
    assert!(session_config::verify_test_installation(&reply, &root.to_string_lossy()).is_ok());
    reply["claude_config_dir"] = json!(fixture_path(&fixture.home("test")));
    assert!(session_config::verify_test_installation(&reply, &root.to_string_lossy()).is_err());
}

struct TestInstallation(std::path::PathBuf);
impl TestInstallation {
    fn new() -> Self {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let temp_root = std::env::temp_dir().canonicalize().unwrap();
        let fixture = Self(temp_root.join(format!("hub-test-selection-{}-{unique}", std::process::id())));
        for profile in ["test", "other"] { std::fs::create_dir_all(fixture.home(profile)).unwrap(); }
        fixture
    }
    fn home(&self, profile: &str) -> std::path::PathBuf {
        self.0.join("local/profiles/codex/accounts").join(profile)
    }
}
impl Drop for TestInstallation {
    fn drop(&mut self) { std::fs::remove_dir_all(&self.0).unwrap(); }
}
#[test]
fn test_selection_binds_canonical_opened_installation_and_unknown_completion() {
    let fixture = TestInstallation::new();
    let root = &fixture.0;
    let mut reply = selected(2, &fixture);
    assert!(session_config::verify_test_installation(&reply, &root.to_string_lossy()).is_ok());
    for path in [root.clone(), fixture.home("other")] {
        let mut bad = reply.clone(); bad["codex_home"] = json!(fixture_path(&path));
        assert!(session_config::verify_test_installation(&bad, &root.to_string_lossy()).is_err());
    }
    for profile in ["", " test", ".", "..", "../test", "other/../test", "other\\test", "C:test", "test/", "missing"] {
        let mut bad = reply.clone(); bad["account"]["profile_name"] = json!(profile);
        assert!(session_config::verify_test_installation(&bad, &root.to_string_lossy()).is_err(), "{profile}");
    }
    let mut bad = reply.clone(); bad["account"]["agent_id"] = json!("foreign");
    assert!(session_config::verify_test_installation(&bad, &root.to_string_lossy()).is_err());
    let other = TestInstallation::new();
    assert!(session_config::verify_test_installation(&reply, &other.0.to_string_lossy()).is_err());
    let wrong_root = selected(2, &other);
    assert!(session_config::verify_test_installation(&wrong_root, &root.to_string_lossy()).is_err());
    reply["codex_home"] = json!(fixture_path(&root.join("missing-test-home")));
    assert!(session_config::verify_test_installation(&reply, &root.to_string_lossy()).is_err());
    let mut protocol = configured(); let mut cap = capability(); cap["test_account_selection"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    protocol.feature_request(test_inspect(), "private").unwrap();
    protocol.response(packet(2, "accepted", "queued")).unwrap(); protocol.disconnect("Unknown completion");
    assert_eq!(protocol.snapshot.features.results.len(), 1);
    assert_eq!(protocol.snapshot.features.results[0].state, "outcome-unknown");
    assert!(protocol.pending.is_empty());
}
#[test]
fn test_selection_rejects_home_alias_and_registered_profile_escape() {
    let fixture = TestInstallation::new(); let outside = TestInstallation::new();
    let alias = fixture.home("alias"); let target = outside.home("test");
    #[cfg(windows)]
    {
        let result = std::process::Command::new("cmd.exe").args(["/d", "/c", "mklink", "/J"])
            .arg(fixture_path(&alias).replace('/', "\\")).arg(fixture_path(&target).replace('/', "\\"))
            .output().unwrap();
        assert!(result.status.success(), "{} {}", String::from_utf8_lossy(&result.stdout), String::from_utf8_lossy(&result.stderr));
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &alias).unwrap();
    let mut reply = selected(2, &fixture);
    reply["account"]["profile_name"] = json!("alias");
    for path in [&alias, &target] {
        reply["codex_home"] = json!(fixture_path(path));
        assert!(session_config::verify_test_installation(&reply, &fixture.0.to_string_lossy()).is_err());
    }
    #[cfg(windows)]
    std::fs::remove_dir(&alias).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(&alias).unwrap();
}
fn plan() -> features::Request {
    features::Request::SessionConfig(session_config::Request::Plan { api_version:1,
        desired:session_config::Desired { target:Some(Some("workspace".into())), ..Default::default() } })
}
#[test]
fn inspection_requires_a_valid_options_revision_even_on_a_single_page() {
    let mut reply = json!({"status":"accepted","api_version":1,"revision":"a".repeat(64),
        "options_revision":"b".repeat(64),"current":{"target":"workspace","account":{"agent_id":"codex","profile_name":"first"},
        "model":{"id":"m","reasoning_effort":"medium"},"service_tier":"default","run_mode":"task-run","root":""},
        "effective":packet(1,"accepted","completed")["selection"],"runner_kind":"existing","setup_required":false,
        "availability":{},"constraints":[],"root_requirements":{},"model_catalog_status":"available",
        "model_options_account":{"agent_id":"codex","profile_name":"first"},
        "options":{"targets":[],"accounts":[],"models":[],"run_modes":[]},
        "options_page":{"offset":0,"totals":{},"next_offset":null}});
    reply["effective"] = json!({"account":"first","model":"m","reasoning_effort":"medium","service_tier":"default",
        "source":"session","next_model":"m","next_reasoning_effort":"medium","next_service_tier":"default"});
    reply["current"]["run_mode"] = json!("future-mode");
    assert!(matches!(inspect().response(&reply, 2).unwrap(),
        features::Response::SessionConfig(session_config::Response::Inspect(i)) if i.current.run_mode == "future-mode"));
    let mut protocol = configured();
    protocol.feature_request(inspect(), "private").unwrap();
    let mut malformed = packet(2, "accepted", "completed");
    malformed.as_object_mut().unwrap().extend(reply.as_object().unwrap().clone());
    malformed["current"]["model"]["id"] = json!({});
    malformed["presentation_disposition"] = json!("runner_published");
    let error = inspect().response(&malformed, 2).unwrap_err();
    assert!(error.contains("current.model.id") && error.contains("string"), "{error}");
    protocol.response(malformed).unwrap();
    let failed = &protocol.snapshot.features.results[0];
    assert_eq!(failed.state, "failure");
    assert_eq!(failed.presentation_disposition, Some(json!("runner_published")));
    assert!(failed.decode_error.as_ref().unwrap().contains("session_config.inspect"));
    assert!(protocol.pending.is_empty());
    protocol.feature_request(plan(), "private").unwrap();
    protocol.response(planned(3)).unwrap();
    assert_eq!(protocol.snapshot.features.results[0].state, "accepted");
    for invalid in [Value::Null, json!(""), json!("A".repeat(64)), json!(false)] {
        reply["options_revision"] = invalid;
        assert!(inspect().response(&reply, 2).is_err());
    }
    reply.as_object_mut().unwrap().remove("options_revision");
    assert!(inspect().response(&reply, 2).is_err());
}
#[test]
fn additive_session_projection_does_not_change_apply_intent() {
    let mut response = planned(2);
    response["resolved"] = json!({"automatic_art_director":false, "automatic_language_director":true,
        "future_setting":{"enabled":true}, "account":{"agent_id":"codex","profile_name":"next","extra":42},
        "model":{"id":"Latest","reasoning_effort":"high","extra":true}});
    response["effective_model"] = Value::Null;
    let decoded = serde_json::to_value(plan().response(&response, 2).unwrap()).unwrap();
    assert_eq!(decoded["desired"], response["desired"]);
    assert_eq!(decoded["resolved"]["automatic_language_director"], true);
    assert_eq!(decoded["resolved"]["account"]["profile_name"], "next");
    assert!(decoded.get("effective_model").unwrap().is_null());
    response["resolved"]["automatic_language_director"] = json!("private-payload");
    let error = plan().response(&response, 2).unwrap_err();
    assert!(error.contains("automatic_language_director") && !error.contains("private-payload"), "{error}");
}

fn planned(id: u64) -> Value {
    let mut response = packet(id, "accepted", "completed");
    response.as_object_mut().unwrap().extend(json!({"api_version":1,"revision":"a".repeat(64),
        "desired":{"target":"workspace"},"changes":{"target":{"from":"","to":"workspace"}},
        "steps":["target"],"atomic":false,"errors":[],"required_confirmations":[],"impact":{},
        "plan_status":"ready","plan_id":"b".repeat(64)}).as_object().unwrap().clone());
    response
}
#[test]
fn capabilities_require_implemented_version_operations_and_options_guard() {
    let mut protocol = ready();
    assert!(protocol.feature_request(inspect(), "private").is_err());
    for field in ["version", "options_page_size", "interaction_owner", "automatic_retry"] {
        let mut bad = capability(); bad[field] = json!(99);
        protocol.snapshot.features.discover(&json!({"session_config":bad}));
        assert!(protocol.feature_request(inspect(), "private").is_err());
    }
    let mut cap = capability(); cap["operations"] = json!(["session_config.inspect"]); cap["options_revision"] = json!(false);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(protocol.feature_request(plan(), "private").is_err());
    let guarded = features::Request::SessionConfig(session_config::Request::Inspect { api_version:1, account:None,
        offset:Some(32), options_revision:Some("a".repeat(64)), execution_context:None, agent_id:None });
    assert!(protocol.feature_request(guarded, "private").is_err());
    assert!(protocol.feature_request(inspect(), "private").is_err());
    for value in [Value::Null, json!("true")] {
        let mut cap = capability(); cap["options_revision"] = value;
        protocol.snapshot.features.discover(&json!({"session_config":cap}));
        assert!(protocol.feature_request(inspect(), "private").is_err());
    }
}
#[test]
fn typed_requests_reject_extra_fields_bad_evidence_and_boolean_versions() {
    for value in [json!({"operation":"session_config.inspect","api_version":true}),
        json!({"operation":"session_config.plan","api_version":1,"desired":{},"options_revision":"a".repeat(64)}),
        json!({"operation":"session_config.apply","api_version":1,"desired":{},"revision":"bad","plan_id":"b".repeat(64)})] {
        let parsed = serde_json::from_value::<session_config::Request>(value);
        assert!(parsed.is_err() || parsed.unwrap().validate().is_err());
    }
}
#[test]
fn latest_model_intent_and_concrete_preview_round_trip() {
    let mut protocol = configured();
    let model = json!({"agent_id":"codex","id":"Latest","reasoning_effort":"max","restore":true});
    let input = json!({"operation":"session_config.plan","api_version":1,"desired":{"model":model}});
    let request: session_config::Request = serde_json::from_value(input.clone()).unwrap();
    request.validate().unwrap();
    assert_eq!(serde_json::to_value(&request).unwrap(), input);
    let feature = features::Request::SessionConfig(request.clone());
    assert!(!protocol.snapshot.features.supports(&feature));
    let mut cap = capability();
    cap["latest_model_selection"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(!protocol.snapshot.features.supports(&feature));
    cap["latest_preference_restore"] = json!(true);
    protocol.snapshot.features.discover(&json!({"session_config":cap}));
    assert!(protocol.snapshot.features.supports(&feature));
    let reply = json!({"api_version":1,"revision":"r","desired":input["desired"],"changes":{},
        "steps":["model"],"atomic":false,"errors":[],"required_confirmations":[],"impact":{},
        "plan_status":"ready","plan_id":"p","resolved":{"model":{"id":"Latest","reasoning_effort":"max"}},
        "effective_model":{"agent_id":"codex","id":"m","reasoning_effort":"low"}});
    assert_eq!(serde_json::to_value(request.response(&reply).unwrap()).unwrap(), reply);
    let apply = json!({"operation":"session_config.apply","api_version":1,"desired":reply["desired"],
        "revision":"a".repeat(64),"plan_id":"b".repeat(64)});
    let parsed: session_config::Request = serde_json::from_value(apply.clone()).unwrap();
    parsed.validate().unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), apply);
    let mut failed = reply.clone();
    failed["plan_status"] = json!("invalid");
    failed["plan_id"] = json!(null);
    failed["errors"] = json!(["CONFIG_LATEST_UNAVAILABLE"]);
    failed["recommended_next_action"] = json!("Check the destination Account.");
    failed["effective_model"] = json!(null);
    assert_eq!(serde_json::to_value(request.response(&failed).unwrap()).unwrap(), failed);
    for bad in [json!({"id":"Latest","restore":true}), json!({"id":"fixed","restore":true}),
        json!({"id":"Latest","agent_id":"codex","reasoning_effort":"max","restore":false})] {
        let invalid: session_config::Request = serde_json::from_value(json!({
            "operation":"session_config.plan","api_version":1,"desired":{"model":bad}})).unwrap();
        assert!(invalid.validate().is_err());
    }
    let option = json!({"id":"Latest","agent_id":"codex","effective_id":"m","default_reasoning_effort":"low",
        "display_name":"Current model","selection_aliases":["saved"],
        "reasoning_efforts":["low"],"service_tiers":["default"]});
    let parsed: session_config::ModelOption = serde_json::from_value(option.clone()).unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), option);
}
#[test]
fn independent_settings_preserve_partial_edits_and_confirmed_reservation_evidence() {
    let confirm = json!({"operation":"session_config.confirm_reservation","api_version":1,
        "revision":"a".repeat(64),"plan_id":"b".repeat(64),"reservation_consent":"b".repeat(64),
        "desired":{"account":{"agent_id":"codex","profile_name":"next"}}});
    let request: session_config::Request = serde_json::from_value(confirm.clone()).unwrap();
    assert_eq!(serde_json::to_value(&request).unwrap(), confirm);
    let reply = json!({"api_version":1,"apply_status":"failed","atomic":false,"outcome_unknown":false,
        "results":[{"setting":"account","outcome":"failed","failure_code":"FAIL","operation":"switch",
            "step":"release","actual_result":"held","recommended_next_action":"check",
            "secondary_diagnostics":[{"code":"SECOND","message":"detail"}]}]});
    let parsed = serde_json::to_value(request.response(&reply).unwrap()).unwrap();
    assert_eq!(parsed["results"][0]["code"], "FAIL");
    assert_eq!(parsed["results"][0]["diagnostics"], json!(["held","check","switch","release","SECOND","detail"]));
    let desired = json!({"target":null,"model":{"reasoning_effort":null},"root":"C:/fixture"});
    let input = json!({"operation":"session_config.confirm_reservation","api_version":1,
        "revision":"a".repeat(64),"plan_id":"b".repeat(64),"desired":desired});
    let request: session_config::Request = serde_json::from_value(input.clone()).unwrap();
    request.validate().unwrap();
    assert_eq!(serde_json::to_value(&request).unwrap(), input);
    for desired in [json!({"model":null}), json!({"model":{"id":"m2"}}), json!({"service_tier":null}),
        json!({"root":""}), json!({"root":null}), json!({"run_mode":"direct-run"}), json!({})] {
        let input = json!({"operation":"session_config.plan","api_version":1,"desired":desired});
        let plan: session_config::Request = serde_json::from_value(input.clone()).unwrap();
        plan.validate().unwrap();
        assert_eq!(serde_json::to_value(plan).unwrap(), input);
    }
    let result = json!({"status":"SUCCESS","setting":"model","outcome":"success","reserved":{"model":{"id":"m2"}},
        "run_id":"run","action_id":"action","reservation_outcome":"registered"});
    let reply = json!({"api_version":1,"apply_status":"applied","atomic":false,"outcome_unknown":false,
        "pending_settings":{"model":{"id":"m2"}},"results":[result],"reserved_account":null});
    let parsed = serde_json::to_value(request.response(&reply).unwrap()).unwrap();
    assert_eq!(parsed["results"][0]["reserved"], result["reserved"]);
    assert!(parsed["results"][0].get("reserved_account").is_none());
    assert_eq!(parsed["results"][0]["reservation_outcome"], "registered");
    assert_eq!(parsed["pending_settings"], reply["pending_settings"]);
    assert_eq!(parsed.get("reserved_account"), Some(&Value::Null));
}
#[test]
fn feature_completion_is_not_an_observation_and_keeps_exact_correlation() {
    let mut protocol = configured();
    let first: Value = serde_json::from_slice(&protocol.feature_request(plan(), "private").unwrap()).unwrap();
    let second: Value = serde_json::from_slice(&protocol.feature_request(plan(), "private").unwrap()).unwrap();
    assert_eq!(first["request_id"], 2); assert_eq!(second["request_id"], 3);
    assert_eq!(first["process_id"], 42); assert_eq!(first["session_id"], "expected");
    assert_eq!(first["operation"], "session_config.plan"); assert_eq!(first["api_version"], 1);
    protocol.response(packet(2, "accepted", "queued")).unwrap();
    assert!(protocol.snapshot.features.results[0].reply.is_none());
    protocol.response(packet(2, "pending-interaction", "awaiting_interaction")).unwrap();
    assert_eq!(protocol.snapshot.features.results[0].state, "pending-interaction");
    protocol.response(planned(2)).unwrap();
    assert_eq!(protocol.snapshot.state, "ready"); assert_eq!(protocol.snapshot.observation_serial, 1);
    assert_eq!(protocol.snapshot.features.results[0].state, "accepted");
    assert_eq!(protocol.snapshot.features.results[1].state, "sending");
    protocol.response(planned(3)).unwrap();
    assert!(protocol.pending.is_empty());
    let public = serde_json::to_value(protocol.public_snapshot()).unwrap().to_string();
    assert!(!public.contains("private")); assert!(!public.contains("connection_id")); assert!(!public.contains("session_id"));
}
#[test]
fn configuration_dispatch_failure_has_no_step_receipts() {
    for operation in ["apply", "confirm_reservation"] {
        let request: session_config::Request = serde_json::from_value(json!({
            "operation":format!("session_config.{operation}"), "api_version":1, "desired":{"target":"workspace"},
            "revision":"a".repeat(64), "plan_id":"b".repeat(64)})).unwrap();
        let mut packet = json!({"status":"failure","code":"DISPATCH_FAILED",
            "apply_status":"unknown","outcome_unknown":true});
        assert!(matches!(request.response(&packet), Ok(session_config::Response::Error(_))));
        packet["status"] = json!("accepted");
        packet["api_version"] = json!(1);
        assert!(request.response(&packet).is_err());
        packet = json!({"status":"accepted","api_version":1,"apply_status":"applied","atomic":false,
            "outcome_unknown":false,"inspection_unavailable":true,"results":[{"setting":"target",
            "owner_status":"SUCCESS","outcome":"success","committed":{"target":"project:alpha","extra":1}}]});
        let response = serde_json::to_value(request.response(&packet).unwrap()).unwrap();
        assert_eq!(response["results"][0]["committed"], json!({"target":"project:alpha"}));
        packet["results"][0]["committed"]["target"] = json!(false);
        let error = request.response(&packet).unwrap_err();
        assert!(error.contains("results[0].committed.target") && error.contains("string"), "{error}");
    }
}

#[test]
fn malformed_config_results_settle_only_the_correlated_operation() {
    for operation in ["apply", "confirm_reservation"] {
        let mut protocol = configured();
        let mut cap = capability();
        cap["operations"].as_array_mut().unwrap().push(json!("session_config.confirm_reservation"));
        protocol.snapshot.features.discover(&json!({"session_config":cap}));
        let mutation: features::Request = serde_json::from_value(json!({"feature":"session_config",
            "request":{"operation":format!("session_config.{operation}"),"api_version":1,
            "desired":{"target":"workspace"},"revision":"a".repeat(64),"plan_id":"b".repeat(64)}})).unwrap();
        protocol.feature_request(plan(), "private").unwrap();
        protocol.feature_request(mutation.clone(), "private").unwrap();
        let mut bad = planned(2);
        bad["desired"]["target"] = json!([]);
        protocol.response(bad).unwrap();
        assert_eq!(protocol.snapshot.features.results[0].state, "failure");
        assert!(protocol.pending.contains_key(&3));
        protocol.response(packet(3, "accepted", "queued")).unwrap();
        let mut malformed = packet(3, "accepted", "completed");
        malformed.as_object_mut().unwrap().extend(json!({"api_version":1,"apply_status":"applied",
            "atomic":false,"outcome_unknown":false,"results":[{"setting":"target","outcome":"success",
            "committed":{"target":false}}]}).as_object().unwrap().clone());
        malformed["results"][0]["actual_result"] = json!("original result");
        malformed["results"][0]["recommended_next_action"] = json!("inspect");
        malformed["results"][0]["secondary_diagnostics"] = json!([{"code":"SECONDARY"}]);
        protocol.response(malformed.clone()).unwrap();
        let result = &protocol.snapshot.features.results[1];
        assert_eq!(result.state_before_decode.as_deref(), Some("accepted"));
        assert_eq!(result.diagnostics, ["target", "original result", "inspect", "SECONDARY"]);
        assert_eq!(result.state, "outcome-unknown");
        assert_eq!(result.code.as_deref(), Some("CONFIG_RECEIPT_UNVERIFIED"));
        assert!(result.reply.is_none());
        assert!(protocol.pending.is_empty());
        protocol.feature_request(mutation, "private").unwrap();
        malformed["request_id"] = json!(4);
        malformed["status"] = json!("rejected");
        protocol.response(malformed).unwrap();
        assert_eq!(protocol.snapshot.features.results.last().unwrap().state, "rejected");
        protocol.feature_request(plan(), "private").unwrap();
        for field in ["session_id", "process_id", "connection_id", "request_id", "phase"] {
            let mut wrong = planned(5);
            wrong[field] = json!(999);
            assert!(protocol.response(wrong).is_err());
        }
        for code in ["AUTHENTICATION_FAILED", "SESSION_IDENTITY_MISMATCH", "REQUEST_ID_NOT_INCREASING"] {
            let mut rejected = packet(5, "rejected", "completed");
            rejected["code"] = json!(code);
            assert!(protocol.response(rejected).is_err());
        }
        protocol.response(planned(5)).unwrap();
        assert!(protocol.pending.is_empty());
        assert_eq!(protocol.snapshot.features.results.last().unwrap().state, "accepted");
        assert_eq!(protocol.snapshot.state, "ready");
    }
}
#[test]
fn diagnostic_credentials_preserve_individual_causes() {
    let mut protocol = configured();
    protocol.feature_request(inspect(), "private").unwrap();
    let mut response = packet(2, "rejected", "completed");
    response.as_object_mut().unwrap().extend(json!({
        "api_version": 1, "code": "PRIMARY", "error_code": "ORIGINAL",
        "actual_result": "refresh_token='hidden part' denied",
        "recommended_next_action": "check channel",
        "messages": ["before password=\"one two\" after", "Cookie: a=one; b=\"two three\"; retry later",
            "password=demo'part denied", "Cookie: id=demo'part; next=sample",
            "token=demo\"part expired", "Cookie: id=demo\"part; next=sample; retry now",
            "password=\"one\\\" two\" invalid"],
        "secondary_diagnostics": [{"code": "SECONDARY", "message": "Authorization: Basic abc== denied"},
            {"messages": ["api-key='one two' token=three", "Bearer abc sk-1234567890123456", "last"]}]
    }).as_object().unwrap().clone());
    protocol.response(response).unwrap();
    let result = &protocol.snapshot.features.results[0];
    assert_eq!(result.code.as_deref(), Some("PRIMARY"));
    let reply = serde_json::to_value(&result.reply).unwrap();
    assert_eq!(reply["actual_result"], "refresh_token=[redacted] denied");
    assert_eq!(result.diagnostics, ["ORIGINAL", "before password=[redacted] after",
        "Cookie: [redacted]; retry later", "password=[redacted] denied", "Cookie: [redacted]",
        "token=[redacted] expired", "Cookie: [redacted]; retry now", "password=[redacted] invalid",
        "refresh_token=[redacted] denied", "check channel",
        "SECONDARY", "Authorization: Basic [redacted] denied",
        "api-key=[redacted] token=[redacted]", "Bearer [redacted] [redacted]", "last"]);
}

#[test]
fn rejected_feature_request_does_not_close_a_healthy_control_channel() {
    let mut protocol = configured(); protocol.feature_request(inspect(), "private").unwrap();
    let mut rejected = packet(2, "rejected", "completed");
    rejected.as_object_mut().unwrap().remove("phase"); rejected["code"] = json!("INVALID_SESSION_CONFIG_REQUEST");
    rejected["messages"] = json!(["first","token access_token=private","last"]);
    rejected["error_code"] = json!("SECONDARY");
    protocol.response(rejected).unwrap();
    let result = &protocol.snapshot.features.results[0];
    assert_eq!(result.admission, "rejected");
    assert_eq!(result.code.as_deref(), Some("INVALID_SESSION_CONFIG_REQUEST"));
    assert_eq!(result.diagnostics, ["SECONDARY", "first", "token access_token=[redacted]", "last"]);
    assert!(result.decode_error.is_none());
    assert_eq!(protocol.snapshot.state, "ready");
    protocol.request(None, "private").unwrap();
    let mut observed = packet(3, "accepted", "completed"); observed["observation"] = observation();
    protocol.response(observed).unwrap(); assert_eq!(protocol.snapshot.observation_serial, 2);
}
#[test]
fn disconnect_distinguishes_no_bytes_from_partial_transmission_and_admission() {
    for mode in 0..3 {
        let mut protocol = configured(); protocol.feature_request(inspect(), "private").unwrap();
        protocol.written_bytes = protocol.pending[&2].wire_start + if mode == 1 { 1 } else { 0 };
        if mode == 2 { protocol.response(packet(2, "accepted", "queued")).unwrap(); }
        protocol.disconnect("EOF");
        assert_eq!(protocol.snapshot.features.results[0].state, if mode == 0 { "not-sent" } else { "outcome-unknown" });
        assert!(protocol.pending.is_empty());
    }
}
#[test]
fn bounded_feature_waits_do_not_expire_legacy_followers_or_other_sessions() {
    let mut first = configured(); let mut second = configured();
    first.feature_request(inspect(), "private").unwrap(); first.request(Some("/status".into()), "private").unwrap();
    first.pending.get_mut(&2).unwrap().started = Instant::now() - Duration::from_secs(419);
    first.pending.get_mut(&3).unwrap().started = Instant::now() - Duration::from_secs(419);
    assert!(!first.expired());
    second.request(Some("/status".into()), "private").unwrap();
    assert!(!second.expired());
    first.pending.get_mut(&2).unwrap().started = Instant::now() - Duration::from_secs(421);
    assert!(first.expired());
    first.response(packet(2, "pending-interaction", "awaiting_interaction")).unwrap();
    assert!(!first.expired());
    let mut rejected = packet(2, "rejected", "completed"); rejected["api_version"] = json!(1);
    first.response(rejected).unwrap(); assert!(!first.expired());
}
#[test]
fn apply_retains_successful_receipts_after_a_later_unknown_owner_and_disconnect() {
    let mut protocol = configured();
    let request = features::Request::SessionConfig(session_config::Request::Apply { api_version:1,
        desired:session_config::Desired::default(), revision:"a".repeat(64), plan_id:"b".repeat(64) });
    protocol.feature_request(request, "private").unwrap();
    let mut completed = packet(2, "failure", "completed");
    completed.as_object_mut().unwrap().extend(json!({"api_version":1,"apply_status":"unknown","atomic":false,
        "outcome_unknown":true,"inspection_unavailable":true,"results":[
            {"setting":"account","outcome":"success","owner_status":"SUCCESS","committed":{"account":{"agent_id":"codex","profile_name":"second"}}},
            {"setting":"model","outcome":"unknown","code":"CONFIG_OWNER_FAILED"},
            {"setting":"target","outcome":"not_attempted"}]}).as_object().unwrap().clone());
    protocol.response(completed).unwrap(); protocol.disconnect("EOF");
    assert_eq!(protocol.snapshot.features.results[0].state, "outcome-unknown");
    let receipt = serde_json::to_value(&protocol.snapshot.features.results[0]).unwrap();
    assert_eq!(receipt["reply"]["results"][0]["outcome"], "success");
    assert_eq!(receipt["reply"]["results"][1]["outcome"], "unknown");
    assert_eq!(receipt["reply"]["results"][2]["outcome"], "not_attempted");
}
