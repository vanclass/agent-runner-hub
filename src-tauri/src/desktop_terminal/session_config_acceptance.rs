//! Real public Runner acceptance. No provider/catalog evidence is synthesized here.
use super::*;
use control::{features, session_config as config};
use std::time::Instant;

fn call(harness: &mut Harness, session: &Arc<Session>, request: config::Request) -> features::ResultView {
    let generation = session.control_snapshot().unwrap().features.generation;
    let admission = session.control_feature(features::Request::SessionConfig(request)).unwrap();
    let id = match admission { features::Admission::Submitted { id, .. } => id,
        other => panic!("Request not submitted: {other:?}") };
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let snapshot = session.control_snapshot().unwrap();
        assert_eq!(snapshot.features.generation, generation, "Stale native configuration session");
        if let Some(result) = snapshot.features.results.iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
            return result.clone();
        }
        assert!(snapshot.state == "ready" && Instant::now() < deadline, "Missing native receipt: {snapshot:?}");
        harness.pump_for(Duration::from_millis(20));
    }
}
fn check_art_selection(harness: &mut Harness, session: &Arc<Session>) {
    let domains = art_command(harness, session, "/subject --list");
    println!("Art subjects {:?} {:?} {:?}", domains.code, domains.availability, domains.subjects);
    if std::env::var_os("HUB_ART_EMPTY").is_some() {
        assert_eq!(domains.state, "rejected");
        assert!(domains.subjects.is_none_or(|rows| rows.is_empty()));
        return;
    }
    assert_eq!(domains.stage.as_deref(), Some("domain"));
    assert!(domains.subjects.unwrap().iter().any(|s| s.id == "web-app-ui" && s.registered));
    assert_eq!(art_command(harness, session, "/subject web-app-ui").state, "accepted");
    let operations = art_command(harness, session, "/subject --list");
    assert_eq!(operations.stage.as_deref(), Some("operation"));
    let rows = operations.subjects.unwrap();
    for operation in ["inspect", "inspect-with-correction"] {
        assert!(rows.iter().any(|s| s.id == operation && s.label.is_some()));
        let result = art_command(harness, session, &format!("/subject {operation}"));
        let art = result.art.unwrap();
        assert_eq!(art["operation"], operation);
        assert!(art.get("workload_id").is_none());
        let current = session.control_snapshot().unwrap().observation.and_then(|view| view.art_run);
        if !current.is_some_and(|value| value["operation"] == operation) {
            session.refresh_observation().unwrap();
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let snapshot = session.control_snapshot().unwrap();
            if let Some(observed) = snapshot.observation.and_then(|view| view.art_run) {
                if observed["operation"] == operation {
                    assert_eq!(observed["domain"], "web-app-ui");
                    assert!(observed.get("workload_id").is_none());
                    break;
                }
            }
            assert!(Instant::now() < deadline, "Art observation missing for {operation}, failure {:?}, serial {}",
                snapshot.observation_failure, snapshot.observation_serial);
            harness.pump_for(Duration::from_millis(50));
        }
    }
}

fn art_command(harness: &mut Harness, session: &Arc<Session>, command: &str) -> control::CommandResult {
    let admission = session.control_command(command.into(), None, None).unwrap();
    let features::Admission::Submitted { id, .. } = admission else { panic!("No command admission") };
    let deadline = Instant::now() + Duration::from_secs(45);
    loop {
        let snapshot = session.control_snapshot().unwrap();
        if let Some(result) = snapshot.results.into_iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
            return result;
        }
        assert!(snapshot.state == "ready" && Instant::now() < deadline, "{command}");
        harness.pump_for(Duration::from_millis(50));
    }
}

fn inspect(harness: &mut Harness, session: &Arc<Session>) -> config::Inspection {
    let result = call(harness, session, config::Request::Inspect { api_version:1, account:None, offset:Some(0), options_revision:None, execution_context:None, agent_id:None });
    match result.reply.unwrap() { features::Response::SessionConfig(config::Response::Inspect(value)) => value, value => panic!("inspect: {value:?}") }
}
fn plan(harness: &mut Harness, session: &Arc<Session>, desired: config::Desired) -> config::Plan {
    let result = call(harness, session, config::Request::Plan { api_version:1, desired:desired.clone() });
    assert_eq!(result.state, "accepted", "{result:?}");
    match result.reply.unwrap() { features::Response::SessionConfig(config::Response::Plan(value)) => {
        assert_eq!(value.plan_status, "ready", "{value:?}"); assert_eq!(value.api_version, 1);
        assert_eq!(value.desired, desired); assert!(!value.atomic);
        assert!(value.errors.is_empty() && value.required_confirmations.is_empty());
        assert!(config::digest(&value.revision) && value.plan_id.as_deref().is_some_and(config::digest)); value },
        value => panic!("plan: {value:?}") }
}
fn apply_request(plan: &config::Plan) -> config::Request {
    config::Request::Apply { api_version:1, desired:plan.desired.clone(), revision:plan.revision.clone(), plan_id:plan.plan_id.clone().unwrap() }
}
fn test_selection(harness: &mut Harness, session: &Arc<Session>, provider: &str) -> config::TestSelection {
    let result = call(harness, session, config::Request::Inspect { api_version:1, account:None,
        offset:None, options_revision:None, execution_context:Some("test".into()), agent_id:Some(provider.into()) });
    assert_eq!(result.state, "accepted", "{provider}: {result:?}. Configure Settings > Test settings.");
    match result.reply.unwrap() {
        features::Response::SessionConfig(config::Response::TestSelection(value)) => {
            assert_eq!(value.account.agent_id, provider);
            value
        },
        other => panic!("Unverified test selection: {other:?}. Configure Settings > Test settings."),
    }
}
pub(super) fn configure_test_session(harness: &mut Harness, session: &Arc<Session>) -> config::TestSelection {
    let before = inspect(harness, session);
    let provider = before.effective.agent_id.as_deref().expect("Missing effective Provider");
    let selection = test_selection(harness, session, provider);
    let mut models = Vec::new(); let mut offset = Some(0); let mut guard = None;
    while let Some(next) = offset {
        let result = call(harness, session, config::Request::Inspect { api_version:1, account:Some(selection.account.clone()),
            offset:Some(next), options_revision:guard.clone(), execution_context:None, agent_id:None });
        let Some(features::Response::SessionConfig(config::Response::Inspect(page))) = result.reply else { panic!("Missing test model catalog") };
        assert_eq!(result.state, "accepted"); assert_eq!(page.model_catalog_status, "available");
        assert_eq!(page.model_options_account.as_ref(), Some(&selection.account)); assert_eq!(page.revision, before.revision);
        assert_eq!(page.options_page.offset, next);
        if let Some(expected) = &guard { assert_eq!(&page.options_revision, expected); }
        guard = Some(page.options_revision); models.extend(page.options.models);
        offset = page.options_page.next_offset;
        assert!(offset.is_none_or(|n| n > next) && (offset.is_none() || guard.is_some()));
    }
    let model = models.iter().find(|m| m.id == before.current.model.id).or_else(|| models.first()).expect("No test-account model");
    let effort = model.reasoning_efforts.iter().find(|e| **e == before.current.model.reasoning_effort)
        .or_else(|| model.reasoning_efforts.first()).expect("No reasoning effort");
    let tier = model.service_tiers.iter().find(|t| t.as_str() == "default").expect("No default service tier");
    let desired = config::Desired { account:Some(Some(selection.account.clone())),
        model:Some(Some(config::ModelEdit { agent_id:model.agent_id.clone(), id:Some(Some(model.id.clone())),
            reasoning_effort:Some(Some(effort.clone())), restore:None })),
        service_tier:Some(Some(tier.clone())),
        run_mode:Some(Some("direct-run".into())), root:Some(Some(selection.runner_root.clone())),
        target:Some(Some("workspace".into())), ..Default::default() };
    let planned = plan(harness, session, desired);
    let result = call(harness, session, apply_request(&planned));
    assert_eq!(result.state, "accepted", "{result:?}");
    let Some(features::Response::SessionConfig(config::Response::Apply(receipt))) = result.reply else { panic!("No setting receipts") };
    assert_eq!(receipt.apply_status, "applied"); assert!(!receipt.outcome_unknown);
    assert!(!receipt.inspection_unavailable.unwrap_or(false)); assert_eq!(receipt.results.len(), planned.steps.len());
    for (step, receipt) in planned.steps.iter().zip(&receipt.results) {
        assert_eq!(&receipt.setting, step); assert!(matches!(receipt.outcome, config::Outcome::Success));
        assert!(matches!(receipt.owner_status.as_deref(), Some("SUCCESS" | "UNCHANGED")));
        let actual = serde_json::to_value(receipt.committed.as_ref().expect("Missing committed settings")).unwrap();
        let expected = serde_json::to_value(planned.resolved.as_ref().unwrap_or(&planned.desired)).unwrap();
        for key in if step == "run_mode" { vec!["run_mode", "root"] } else { vec![step.as_str()] } {
            assert_eq!(actual.get(key), expected.get(key));
        }
    }
    let after = inspect(harness, session);
    assert_eq!(after.current.account, selection.account); assert_eq!(after.effective.account, selection.account.profile_name);
    assert_eq!(after.current.model.id, model.id); assert_eq!(after.current.model.reasoning_effort, *effort);
    assert_eq!(after.current.service_tier, *tier); assert_eq!(after.current.run_mode, "direct-run");
    assert_eq!(after.current.target, "workspace"); assert_eq!(after.current.root.replace('\\', "/"), selection.runner_root);
    if model.id == "Latest" {
        let next = after.configuration.next_execution.as_ref().expect("Missing next execution");
        assert_eq!(after.effective.model, next.model.id);
        assert_eq!(after.effective.reasoning_effort, next.model.reasoning_effort);
        assert_ne!(after.effective.model, "Latest");
    } else {
        assert_eq!(after.effective.model, model.id); assert_eq!(after.effective.reasoning_effort, *effort);
    }
    assert_eq!(after.effective.service_tier, *tier);
    assert_eq!(after.effective.agent_id.as_deref(), Some(provider));
    assert!(!after.setup_required); assert_eq!(serde_json::to_value(test_selection(harness, session, provider)).unwrap(), serde_json::to_value(&selection).unwrap());
    println!("TEST_RUNNER_CONFIG provider={provider}, settings receipts verified");
    selection
}

fn read_destination(harness: &mut Harness, session: &Arc<Session>, cap: &features::Capability, provider: &str) {
    let mut account = None;
    for (kind, locale, qualified) in [("accounts", None, true), ("models", None, true),
        ("subagent_roles", Some("en"), true), ("subagent_roles", Some("ko"), true),
        ("subagent_roles", Some("en"), false), ("subagent_roles", Some("ko"), false)] {
        if locale.is_some() { account = None; }
        assert!(cap.destination_catalogs.iter().any(|value| value == kind));
        let mut offset = Some(0);
        let mut revision = None;
        let mut total = None;
        let mut first_account = None;
        while let Some(index) = offset {
            let result = call(harness, session, config::Request::Catalog { api_version: 1,
                catalog: locale.map(|_| kind.to_string()), locale: locale.map(str::to_string),
                agent_id: (qualified && account.is_none()).then(|| provider.to_string()), account: account.clone(),
                offset: Some(index), options_revision: revision.clone() });
            let Some(features::Response::SessionConfig(config::Response::Catalog(page))) = result.reply else {
                panic!("{provider} {kind}: {}", result.code.as_deref().unwrap_or("missing catalog receipt"));
            };
            let count = page.options_page.totals[kind];
            assert_eq!(*total.get_or_insert(count), count);
            let length = match page.options {
                config::CatalogOptions::Accounts { accounts } => {
                    if index == 0 { first_account = accounts.first().cloned(); }
                    accounts.len()
                },
                config::CatalogOptions::Models { models } => models.len(),
                config::CatalogOptions::Roles { subagent_roles } => {
                    assert_eq!(page.locale.as_deref(), locale);
                    assert_eq!(page.agent_id.as_deref(), qualified.then_some(provider));
                    assert!(count > 0);
                    subagent_roles.len()
                },
            };
            assert_eq!(length, cap.options_page_size.min(count - index) as usize);
            offset = page.options_page.next_offset;
            let next = index + cap.options_page_size;
            assert_eq!(offset, (next < count).then_some(next));
            revision.get_or_insert(page.options_revision);
        }
        println!("DESTINATION_CATALOG {provider} {kind} rows={}", total.unwrap_or_default());
        if kind == "accounts" { account = Some(first_account.expect("A registered destination account")); }
    }
}

#[test]
#[ignore = "Read-only catalog discovery at explicitly selected HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_destination_catalog_discovery() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let mut harness = Harness::new();
    let id = harness.open_runner(&root);
    let session = harness.sessions.owned(&id, "main").unwrap();
    let deadline = Instant::now() + Duration::from_secs(45);
    while session.control_snapshot().unwrap().state == "connecting" {
        assert!(Instant::now() < deadline, "Installed Runner authentication deadline");
        harness.pump_for(Duration::from_millis(50));
    }
    let snapshot = session.control_snapshot().unwrap();
    assert_eq!(snapshot.state, "ready");
    let cap = snapshot.features.session_config.expect("Authenticated configuration capability");
    if cap.operations.iter().any(|op| op == "session_config.catalog") {
        let before = snapshot.observation.unwrap();
        for provider in ["codex", "claude"] { read_destination(&mut harness, &session, &cap, provider); }
        let after = session.control_snapshot().unwrap().observation.unwrap();
        assert_eq!(before.selection.agent_id, after.selection.agent_id);
        assert_eq!(before.session_config.unwrap().current_account, after.session_config.unwrap().current_account);
        assert_eq!(before.run_mode, after.run_mode);
    } else {
        assert!(cap.destination_catalogs.is_empty());
        println!("DESTINATION_CATALOG_UNAVAILABLE: installed Runner did not advertise session_config.catalog");
    }
    session.close().unwrap(); harness.exited(&id);
}

#[test]
#[ignore = "Authenticated Art selection in a dedicated Runner session"]
fn installed_art_selection() {
    installed_product_selection("art-run");
}

#[test]
#[ignore = "Authenticated Design catalog in a dedicated Runner session"]
fn installed_design_catalog() {
    installed_product_selection("design-run");
}

fn installed_product_selection(mode: &str) {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let project = std::env::var("HUB_ART_PROJECT").unwrap();
    let mut harness = Harness::new();
    let id = harness.open_runner(&root);
    let session = harness.sessions.owned(&id, "main").unwrap();
    let deadline = Instant::now() + Duration::from_secs(45);
    while session.control_snapshot().unwrap().state == "connecting" {
        assert!(Instant::now() < deadline);
        harness.pump_for(Duration::from_millis(50));
    }
    let before = inspect(&mut harness, &session);
    assert!(before.options.run_modes.iter().any(|candidate| candidate == mode));
    let target = before.options.targets.iter().find(|t| t.owner == "Project" && t.project == project).unwrap();
    let planned = plan(&mut harness, &session, config::Desired {
        run_mode: Some(Some(mode.into())), target: Some(Some(target.id.clone())), ..Default::default()
    });
    assert_eq!(call(&mut harness, &session, apply_request(&planned)).state, "accepted");
    let after = inspect(&mut harness, &session);
    assert_eq!(after.current.run_mode, mode);
    assert_eq!(after.current.target, target.id);
    let product = std::env::var("HUB_ART_PRODUCT").unwrap_or_else(|_| project.clone());
    let selected = art_command(&mut harness, &session, &format!("/subject product {product}"));
    assert_eq!(selected.state, "accepted");
    assert_eq!(selected.owner_status.as_deref(), Some("SUCCESS"));
    session.refresh_observation().unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let snapshot = session.control_snapshot().unwrap();
        if let Some(view) = snapshot.observation {
            let subject = if mode == "design-run" {
                view.design_run.map(|value| serde_json::to_value(value).unwrap())
            } else { view.art_run };
            if let Some(art) = subject.filter(|art| art["target"].is_object()) {
                assert_eq!(view.run_mode, mode);
                assert_eq!(view.target.binding_state, "bound");
                assert_eq!(view.target.project, project);
                assert_eq!(art["target"]["project"], project);
                assert_eq!(art["target"]["product"], product);
                assert!(art["target"]["product_id"].as_str().is_some_and(|id| !id.is_empty()));
                break;
            }
        }
        assert!(snapshot.state == "ready" && Instant::now() < deadline, "Missing Product binding");
        harness.pump_for(Duration::from_millis(50));
    }
    if mode == "design-run" {
        let list = art_command(&mut harness, &session, "/subject --list");
        println!("Design catalog {:?} {:?} {:?}", list.code, list.subjects,
            list.concepts.as_ref().and_then(|v| v.as_object()).map(|domains| domains.iter()
                .map(|(domain, entries)| (domain, entries.as_object().map(|m| m.keys().collect::<Vec<_>>())))
                .collect::<Vec<_>>()));
        assert_eq!(list.state, "accepted");
        assert!(list.concepts.is_some() && list.subjects.is_some());
        if let Some(row) = list.subjects.unwrap().iter().find(|row| !row.registered) {
            let choice = art_command(&mut harness, &session, &format!("/subject {}", row.id));
            assert_eq!(choice.owner_status.as_deref(), Some("SUCCESS"), "{:?}", choice.code);
            session.refresh_observation().unwrap();
            let deadline = Instant::now() + Duration::from_secs(15);
            loop {
                let snapshot = session.control_snapshot().unwrap();
                let design = serde_json::to_value(snapshot.observation.and_then(|view| view.design_run)).unwrap();
                if design["domain"] == row.id {
                    assert_eq!(design["target"]["product"], product);
                    assert_eq!(design["concept_id"], "main");
                    assert_eq!(design["operation"], "new");
                    assert_eq!(design["registered"], false);
                    println!("Selected {} main (new)", row.id);
                    break;
                }
                assert!(snapshot.state == "ready" && Instant::now() < deadline, "Missing Design selection");
                harness.pump_for(Duration::from_millis(50));
            }
        }
        session.close().unwrap();
        harness.exited(&id);
        return;
    }
    check_art_selection(&mut harness, &session);
    if std::env::var_os("HUB_ART_EMPTY").is_some() {
        harness.pump_for(Duration::from_secs(1));
        let output = String::from_utf8_lossy(&harness.output[&id]);
        assert!(output.contains("No registered concepts") || output.contains("등록된 콘셉트가 없습니다"),
            "Runner did not present its empty registration reason");
    }
    session.close().unwrap();
    harness.exited(&id);
}

#[test]
#[ignore = "Read-only capability discovery at explicitly selected HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_session_config_read_only_discovery() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let mut harness = Harness::new();
    let id = harness.open_runner(&root);
    let session = harness.sessions.owned(&id, "main").unwrap();
    let deadline = Instant::now() + Duration::from_secs(45);
    while session.control_snapshot().unwrap().state == "connecting" {
        assert!(Instant::now() < deadline, "Installed Runner authentication deadline");
        harness.pump_for(Duration::from_millis(50));
    }
    let snapshot = session.control_snapshot().unwrap();
    assert_eq!(snapshot.state, "ready", "{snapshot:?}");
    assert!(snapshot.features.work.is_some(), "Installed Runner must advertise the current Work contract");
    let capability = snapshot.features.session_config.unwrap();
    assert_eq!(capability.version, 1); assert!(capability.options_revision);
    let actual = inspect(&mut harness, &session);
    assert!(config::digest(&actual.revision));
    assert!(capability.test_account_selection, "Runner must support Settings > Test settings.");
    let observation = snapshot.observation.expect("Authenticated observation");
    assert_eq!(observation.selection.agent_id, actual.effective.agent_id);
    let configuration = observation.session_config.expect("Runner session configuration observation");
    assert_eq!(configuration.current_account, actual.current.account);
    assert_eq!(configuration.reserved_account, actual.reserved_account);
    assert_eq!(configuration.account_reservation_available, actual.account_reservation_available);
    assert_eq!(configuration.availability, actual.availability);
    println!("CONFIGURED_STARTUP_PROVIDER {:?}", observation.configured_startup_agent_id);
    println!("INSTALLED_PROVIDER {:?}, account candidates={}, model candidates={}, catalog={}",
        actual.effective.agent_id, actual.options_page.totals["accounts"], actual.options_page.totals["models"], actual.model_catalog_status);
    if let Some(provider @ ("codex" | "claude")) = actual.effective.agent_id.as_deref() {
        assert_eq!(actual.current.account.agent_id, provider);
        assert_eq!(actual.model_options_account.as_ref(), Some(&actual.current.account));
        assert!(actual.options.accounts.iter().any(|account| account == &actual.current.account));
        assert_eq!(actual.model_catalog_status, "available");
        assert!(!actual.options.models.is_empty());
        println!("INSTALLED_CATALOG {provider} current account and its model candidates verified");
    }
    for provider in ["codex", "claude"] {
        assert!(capability.test_account_providers.iter().any(|id| id == provider));
        let selected = test_selection(&mut harness, &session, provider);
        assert!(selected.home().is_some());
        println!("READ_ONLY_TEST_SELECTION {provider} verified");
    }
    let unchanged = inspect(&mut harness, &session);
    assert_eq!(actual.revision, unchanged.revision);
    assert_eq!(actual.current.account, unchanged.current.account);

    session.close().unwrap(); harness.exited(&id);
    assert!(harness.sessions.sessions.lock().unwrap().is_empty());
    println!("Installed Runner authenticated current Session Config/Work discovery and read-only inspect verified; owned session closed.");
}

#[test]
#[ignore = "Observe an externally coordinated startup Provider change on the installed Runner"]
fn installed_retained_session_observes_startup_provider_change() {
    use control::StartupProvider;
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let destination = std::env::var("HUB_EXPECTED_STARTUP_PROVIDER").unwrap();
    let expected: StartupProvider = serde_json::from_value(serde_json::Value::String(destination.clone())).unwrap();
    let mut harness = Harness::new();
    let retained_id = harness.open_runner(&root);
    let retained = harness.sessions.owned(&retained_id, "main").unwrap();
    let initial = wait_for_startup(&mut harness, &retained, |value| value.is_some());
    let original = initial.observation.unwrap();
    assert_ne!(original.configured_startup_agent_id, Some(expected));
    println!("RETAINED_PROVIDER_READY {:?}", original.selection.agent_id);
    let changed = wait_for_startup(&mut harness, &retained, |value| value == Some(expected));
    assert_eq!(changed.features.generation, initial.features.generation);
    let observed = changed.observation.unwrap();
    assert_eq!(observed.selection.agent_id, original.selection.agent_id);
    assert_eq!(observed.selection.account, original.selection.account);
    assert_eq!(observed.selection.model, original.selection.model);
    let fresh_id = harness.open_runner(&root);
    let fresh = harness.sessions.owned(&fresh_id, "main").unwrap();
    let fresh_snapshot = wait_for_startup(&mut harness, &fresh, |value| value == Some(expected));
    assert_eq!(fresh_snapshot.observation.unwrap().selection.agent_id.as_deref(), Some(destination.as_str()));
    assert_ne!(fresh_snapshot.features.generation, initial.features.generation);
    println!("RETAINED_AND_FRESH_PROVIDERS {:?}/{destination} verified", observed.selection.agent_id);
    retained.close().unwrap(); harness.exited(&retained_id);
    assert_eq!(fresh.control_snapshot().unwrap().state, "ready");
    fresh.close().unwrap(); harness.exited(&fresh_id);
}

fn wait_for_startup(harness: &mut Harness, session: &Arc<Session>,
    matches: impl Fn(Option<control::StartupProvider>) -> bool) -> control::Snapshot {
    let deadline = Instant::now() + Duration::from_secs(45);
    loop {
        let snapshot = session.control_snapshot().unwrap();
        if let Some(observation) = &snapshot.observation {
            if snapshot.state == "ready" && matches(observation.configured_startup_agent_id) { return snapshot; }
        }
        assert!(snapshot.state != "disconnected" && Instant::now() < deadline,
            "Expected startup Provider observation was unavailable, control state: {}", snapshot.state);
        harness.pump_for(Duration::from_millis(50));
    }
}

#[test]
#[ignore = "Requires an isolated public Runner installation at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_session_config_two_sessions_and_authoritative_receipts() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").expect("dedicated fixture installation root");
    let mut harness = Harness::new();
    let first_id = harness.open_runner(&root); let second_id = harness.open_runner(&root);
    let first = harness.sessions.owned(&first_id, "main").unwrap();
    let second = harness.sessions.owned(&second_id, "main").unwrap();
    let deadline = Instant::now() + Duration::from_secs(45);
    while [first.control_snapshot().unwrap(), second.control_snapshot().unwrap()].iter().any(|s| s.state == "connecting") {
        assert!(Instant::now() < deadline, "native authentication deadline");
        harness.pump_for(Duration::from_millis(50));
    }
    let connected = first.control_snapshot().unwrap(); assert_eq!(connected.state, "ready", "{connected:?}");
    let capability = connected.features.session_config.unwrap();
    assert_eq!(capability.version, 1); assert!(capability.options_revision);
    for operation in ["session_config.inspect", "session_config.plan", "session_config.apply"] {
        assert!(capability.operations.iter().any(|s| s == operation));
    }
    assert_ne!(connected.features.generation, second.control_snapshot().unwrap().features.generation);
    let original = inspect(&mut harness, &first); let other = inspect(&mut harness, &second);
    assert!(config::digest(&original.options_revision));
    let desired = config::Desired { target:Some(Some("workspace".into())), run_mode:Some(Some("issue-run".into())), ..Default::default() };
    let planned = plan(&mut harness, &first, desired);
    let foreign = call(&mut harness, &second, apply_request(&planned));
    assert_eq!(foreign.code.as_deref(), Some("CONFIG_PLAN_MISMATCH"));
    let result = call(&mut harness, &first, apply_request(&planned));
    assert_eq!(result.state, "accepted");
    match result.reply.as_ref().unwrap() {
        features::Response::SessionConfig(config::Response::Apply(receipt)) => {
            assert_eq!(receipt.apply_status, "applied");
            assert!(!receipt.results.is_empty());
            assert!(receipt.results.iter().all(|r| matches!(r.outcome, config::Outcome::Success) && r.committed.is_some()));
        }, other => panic!("missing authoritative apply result: {other:?}"),
    }
    let after = inspect(&mut harness, &first); assert_eq!(after.current.run_mode, "issue-run"); assert_eq!(after.current.target, "workspace");
    let unchanged = inspect(&mut harness, &second);
    assert_eq!(other.revision, unchanged.revision); assert_eq!(other.current.run_mode, unchanged.current.run_mode);
    let stale = call(&mut harness, &first, apply_request(&planned));
    assert_eq!(stale.code.as_deref(), Some("CONFIG_REVISION_STALE"));
    let stale_options = call(&mut harness, &first, config::Request::Inspect { api_version:1, account:None, offset:Some(0),
        options_revision:Some(original.options_revision.clone()), execution_context:None, agent_id:None });
    assert_eq!(stale_options.code.as_deref(), Some("CONFIG_OPTIONS_REVISION_STALE"));
    for (mode, direct_root) in [("direct-run", Some(root.clone())), ("task-run", None)] {
        let planned = plan(&mut harness, &first, config::Desired {
            run_mode:Some(Some(mode.into())), root:direct_root.map(Some), ..Default::default() });
        assert_eq!(call(&mut harness, &first, apply_request(&planned)).state, "accepted");
        assert_eq!(inspect(&mut harness, &first).current.run_mode, mode);
    }
    first.control_command("/status".into(), None, None).unwrap(); harness.pump_for(Duration::from_secs(2));
    assert_eq!(first.control_snapshot().unwrap().results.last().unwrap().state, "accepted");
    assert!(first.control_snapshot().unwrap().references.capability.is_some());
    assert!(first.images_list().unwrap().images.is_empty());
    first.resize(90, 30).unwrap(); second.resize(95, 30).unwrap();
    first.close().unwrap(); harness.exited(&first_id);
    assert_eq!(first.control_snapshot().unwrap().state, "disconnected");
    assert_eq!(second.control_snapshot().unwrap().state, "ready");
    second.close().unwrap(); harness.exited(&second_id);
    assert!(harness.sessions.sessions.lock().unwrap().is_empty());
    println!("Hub native Client: two public Runner identities, capability/options guard, exact plan/apply receipts, final inspect, stale/foreign rejection, v1/images/PTY and owned cleanup passed. Provider model catalogs were not exercised.");
}
