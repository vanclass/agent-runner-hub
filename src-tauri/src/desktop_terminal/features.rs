//! Implemented native feature contracts share the v1 transport and identity.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use super::{account_usage, session_config, work, brief, run, interaction, recovery, workload_actions};
use super::{language, workload_detach};
use super::startup_defaults;

// Serde can quote the rejected payload. Keep the field, type and expectation only.
pub(super) fn decode<T: serde::de::DeserializeOwned>(packet: &Value) -> Result<T, String> {
    serde_path_to_error::deserialize(packet).map_err(|error| {
        let reason = error.inner().to_string();
        let detail = if let Some((actual, expected)) = reason.rsplit_once(", expected ") {
            let kind = actual.strip_prefix("invalid type: ").or_else(|| actual.strip_prefix("invalid value: "))
                .unwrap_or("invalid").split_whitespace().next().unwrap_or("invalid");
            format!("expected {expected}, received {kind}")
        } else if reason.starts_with("missing field") || reason.starts_with("data did not match") {
            reason
        } else {
            "unexpected field or variant".into()
        };
        format!("{}: {detail}", error.path())
    })
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "feature", content = "request", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request { IssueReports(super::issue_reports::Request), Language(language::Request), StartupDefaults(startup_defaults::Request), AccountUsage(account_usage::Request), Recovery(recovery::Request), SessionConfig(session_config::Request), Work(work::Request), Brief(brief::Request), Run(run::Request), Interaction(interaction::Request), WorkloadActions(workload_actions::Request), WorkloadDetach(workload_detach::Request) }
impl Request {
    pub fn recovery_mutation(&self) -> Option<&recovery::Reference> {
        match self { Self::Recovery(request) => request.mutation_reference(), _ => None }
    }
    pub fn name(&self) -> &'static str { match self { Self::IssueReports(_) => "issue_reports", Self::Language(_) => "language", Self::StartupDefaults(_) => "startup_defaults", Self::AccountUsage(_) => "account_usage", Self::Recovery(_) => "recovery", Self::Interaction(_) => "interaction", Self::SessionConfig(_) => "session_config", Self::Work(_) => "work", Self::Brief(_) => "brief", Self::Run(_) => "run", Self::WorkloadActions(_) => "workload_actions", Self::WorkloadDetach(_) => "workload_detach" } }
    pub fn operation(&self) -> &'static str { match self {
        Self::Language(r) => r.operation(),
        Self::AccountUsage(r) => r.operation(),
        Self::StartupDefaults(r) => r.operation(),
        Self::Recovery(r) => r.operation(),
        Self::WorkloadActions(r) => r.operation(),
        Self::WorkloadDetach(r) => r.operation(),
        Self::IssueReports(r) => r.operation(),
        Self::Interaction(r) => r.operation(), Self::SessionConfig(r) => r.operation(), Self::Work(r) => r.operation(), Self::Brief(_) => "brief.stage", Self::Run(r) => r.operation() } }
    pub fn validate(&self) -> Result<(), &'static str> { match self {
        Self::Language(r) => r.validate(),
        Self::AccountUsage(r) => r.validate(),
        Self::StartupDefaults(r) => r.validate(),
        Self::Recovery(r) => r.validate(),
        Self::WorkloadActions(r) => r.validate(),
        Self::WorkloadDetach(r) => r.validate(),
        Self::IssueReports(r) => r.validate(),
        Self::Interaction(r) => r.validate(), Self::SessionConfig(r) => r.validate(), Self::Work(r) => r.validate(), Self::Brief(r) => r.validate(), Self::Run(r) => r.validate() } }
    pub fn fields(&self) -> Value { match self {
        Self::Language(r) => serde_json::to_value(r).unwrap(),
        Self::AccountUsage(r) => serde_json::to_value(r).unwrap(),
        Self::StartupDefaults(r) => serde_json::to_value(r).unwrap(),
        Self::Recovery(r) => serde_json::to_value(r).unwrap(),
        Self::WorkloadActions(r) => serde_json::to_value(r).unwrap(),
        Self::WorkloadDetach(r) => serde_json::to_value(r).unwrap(),
        Self::IssueReports(r) => serde_json::to_value(r).unwrap(),
        Self::Interaction(r) => serde_json::to_value(r).unwrap(), Self::SessionConfig(r) => serde_json::to_value(r).unwrap(), Self::Work(r) => serde_json::to_value(r).unwrap(),
        Self::Brief(r) => serde_json::to_value(r).unwrap(), Self::Run(r) => serde_json::to_value(r).unwrap() } }
    pub fn wait_limit(&self) -> std::time::Duration { match self {
        Self::StartupDefaults(_) | Self::AccountUsage(_) | Self::Recovery(_) | Self::WorkloadActions(_) => super::COMPLETION_TIMEOUT,
        // Approval, withdrawal and reconciliation can include Git transport and readback.
        Self::Language(r) if matches!(r.operation(), "language.run" | "language.resume") =>
            std::time::Duration::from_secs(240),
        Self::IssueReports(_) | Self::Language(_) | Self::WorkloadDetach(_) => super::COMPLETION_TIMEOUT,
        Self::Interaction(_) => super::COMPLETION_TIMEOUT, Self::SessionConfig(r) => r.wait_limit(), Self::Work(r) => r.wait_limit(), Self::Brief(_) | Self::Run(_) => super::COMPLETION_TIMEOUT } }
    pub fn response(&self, packet: &Value, id: u64) -> Result<Response, String> {
        if let Self::Recovery(r) = self { return r.response(packet).map(Response::Recovery); }
        if let Self::WorkloadActions(r) = self { return r.response(packet).map(Response::WorkloadAction).map_err(String::from); }
        match self { Self::Interaction(r) => r.response(packet).map(Response::Interaction).map_err(String::from), Self::SessionConfig(r) => r.response(packet).map(Response::SessionConfig),
            Self::Work(r) => r.response(packet, id).map(Response::Work), Self::Brief(r) => r.response(packet).map(Response::Brief),
            Self::Language(r) => r.response(packet).map(Response::Language).map_err(String::from),
            Self::Run(r) => r.response(packet, id).map(Response::Run),
            Self::AccountUsage(r) => r.response(packet).map(Response::AccountUsage).map_err(String::from),
            Self::StartupDefaults(r) => r.response(packet).map(Response::StartupDefaults),
            Self::WorkloadDetach(r) => r.response(packet).map(Response::WorkloadDetach).map_err(String::from),
            Self::IssueReports(r) => r.response(packet).map(Response::IssueReports),
            Self::Recovery(_) | Self::WorkloadActions(_) => unreachable!() }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability { pub version: u32, pub operations: Vec<String>, pub options_page_size: u32,
    pub options_revision: bool,
    #[serde(default)] pub test_account_selection: bool,
    #[serde(default)] pub destination_catalogs: Vec<String>,
    #[serde(default)] pub provider_selection_scope: Option<String>,
    #[serde(default)] pub provider_reservation: bool,
    #[serde(default)] pub reservation_consent: bool,
    #[serde(default)] pub dependent_account_reservation: bool,
    #[serde(default)] pub independent_quick_settings: bool,
    #[serde(default)] pub latest_model_selection: bool,
    #[serde(default)] pub latest_preference_restore: bool,
    #[serde(default)] pub test_account_providers: Vec<String> }
impl Capability {
    fn read(value: &Value) -> Option<Self> {
        let mut cap: Self = serde_json::from_value(value.clone()).ok()?;
        cap.operations.retain(|operation| matches!(operation.as_str(),
            "session_config.inspect" | "session_config.plan" | "session_config.apply"
            | "session_config.providers" | "session_config.select_provider" | "session_config.reserve_provider"
            | "session_config.catalog" | "session_config.confirm_reservation"));
        if cap.provider_selection_scope.as_deref() != Some("session") {
            cap.operations.retain(|op| op != "session_config.select_provider" && op != "session_config.reserve_provider");
        }
        if !cap.provider_reservation {
            cap.operations.retain(|op| op != "session_config.reserve_provider");
        }
        (cap.version == 1 && cap.options_revision && cap.options_page_size > 0 && cap.options_page_size <= 32
            && cap.operations.iter().any(|op| op == "session_config.inspect")
            && value["interaction_owner"] == "runner_terminal" && value["automatic_retry"] == false)
            .then_some(cap)
    }
    pub fn supports(&self, request: &Request) -> bool {
        self.operations.iter().any(|op| op == request.operation())
            && match request {
                Request::SessionConfig(session_config::Request::Inspect { execution_context: Some(_), agent_id, .. }) =>
                    self.test_account_selection && agent_id.as_ref().is_some_and(|id| self.test_account_providers.contains(id)),
                Request::SessionConfig(session_config::Request::ConfirmReservation { reservation_consent: Some(_), .. }
                    | session_config::Request::ReserveProvider { reservation_consent: Some(_), .. })
                    if !self.reservation_consent => false,
                Request::SessionConfig(session_config::Request::Plan { desired, .. }
                    | session_config::Request::Apply { desired, .. }
                    | session_config::Request::ConfirmReservation { desired, .. }) =>
                    desired.model.as_ref().and_then(Option::as_ref).is_none_or(|model|
                        (self.latest_model_selection || model.id.as_ref().and_then(Option::as_deref) != Some("Latest"))
                        && (model.restore.is_none() || self.latest_preference_restore)),
                Request::SessionConfig(session_config::Request::Catalog { account, catalog, .. }) =>
                    self.destination_catalogs.iter().any(|kind| kind == catalog.as_deref()
                        .unwrap_or(if account.is_some() { "models" } else { "accounts" })),
                _ => true,
            }
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum Response { IssueReports(Value), Language(Value), StartupDefaults(startup_defaults::Response), AccountUsage(account_usage::Response), Recovery(recovery::Response), SessionConfig(session_config::Response), Work(work::Response), Brief(brief::Response), Run(run::Response), Interaction(interaction::Response), WorkloadAction(Value), WorkloadDetach(Value) }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultView {
    pub id: u64, pub feature: String, pub operation: String, pub state: String,
    pub admission: String, pub phase: Option<String>, pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decode_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_before_decode: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<String>,
    pub reply: Option<Response>,
    #[serde(rename = "presentation_disposition", skip_serializing_if = "Option::is_none")]
    pub presentation_disposition: Option<Value>,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub language_run: Option<language::Capability>,
    pub account_usage: Option<account_usage::Capability>,
    pub startup_defaults: Option<startup_defaults::Capability>,
    pub recovery: Option<recovery::Capability>,
    pub workload_actions: Option<workload_actions::Capability>,
    pub issue_reports: Option<super::issue_reports::Capability>,
    pub workload_detach: Option<workload_detach::Capability>,
    pub runner_root: Option<String>,
    pub interaction: Option<interaction::Capability>,
    pub brief: Option<brief::Capability>,
    pub run: Option<run::Capability>,
    pub generation: u64, pub session_config: Option<Capability>, pub work: Option<work::Capability>, pub results: Vec<ResultView>,
}
impl Features {
    pub fn discover(&mut self, packet: &Value) {
        self.account_usage = account_usage::Capability::read(&packet["account_usage"]);
        self.startup_defaults = startup_defaults::Capability::read(&packet["startup_defaults"]);
        self.recovery = recovery::Capability::read(&packet["recovery"]);
        self.workload_actions = workload_actions::Capability::read(&packet["workload_actions"]);
        self.issue_reports = super::issue_reports::Capability::read(&packet["issue_reports"]);
        self.workload_detach = workload_detach::Capability::read(&packet["workload_detach"]);
        self.language_run = language::Capability::read(&packet["language_run"]);
        self.interaction = interaction::Capability::read(&packet["interaction"]);
        self.brief = brief::Capability::read(&packet["brief"]);
        self.run = run::Capability::read(&packet["run"]);
        self.session_config = Capability::read(&packet["session_config"]);
        self.work = work::Capability::read(&packet["work"]);
    }
    fn language_ready(&self) -> bool {
        self.language_run.as_ref().is_some_and(|cap| cap.domains.iter().any(|v| v == "system"))
            && self.interaction.is_some() && self.work.as_ref().is_some_and(|work|
                work.product_discussion && work.discussion_run_id
                && work.run_modes.iter().any(|m| m == "language-run")
                && ["work.submit", "work.status"].iter().all(|op| work.operations.iter().any(|v| v == op)))
    }
    pub fn supports(&self, request: &Request) -> bool { match request {
        Request::AccountUsage(r) => self.account_usage.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::Recovery(r) => self.recovery.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::WorkloadActions(r) => self.workload_actions.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())),
        Request::IssueReports(r) => self.issue_reports.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())),
        Request::WorkloadDetach(r) => self.workload_detach.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::Language(r) => self.language_ready() && self.language_run.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::Work(work::Request::Submit { checkpoint: Some(value), .. }) =>
            self.language_ready() && !value.trim().is_empty(),
        Request::Interaction(r) => self.interaction.is_some() && match r {
            interaction::Request::Observe { .. } => true,
            _ => self.results.iter().rev().find(|result| result.feature == "interaction")
                .filter(|result| result.operation == "interaction.observe" && result.state == "accepted")
                .and_then(|result| match result.reply.as_ref() {
                    Some(Response::Interaction(reply)) => reply.interaction.as_ref(), _ => None,
                }).is_some_and(|view| r.permitted(view)),
        },
        Request::SessionConfig(_) => self.session_config.as_ref().is_some_and(|cap| cap.supports(request)),
        Request::StartupDefaults(r) => self.startup_defaults.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::Work(r) => self.work.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())
            && (!matches!(r, work::Request::History { reference_context_version: Some(1), .. })
                || cap.reference_context_version.as_ref().and_then(Value::as_u64) == Some(1))),
        Request::Brief(_) => self.brief.is_some(),
        Request::Run(r) => self.run.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())) && match r {
            run::Request::Invoke { .. } => true,
            run::Request::Status { invocation_request_id, .. } => self.results.iter().any(|result|
                result.id == *invocation_request_id && result.operation == "run.invoke"),
        },
    } }
    pub fn begin(&mut self, id: u64, request: &Request) {
        // Completed reads/plans can retire; apply receipts and uncertain results survive.
        self.results.retain(|r| r.feature != request.name()
            || (r.feature == "issue_reports" && r.operation != request.operation())
            || matches!(r.operation.as_str(), "session_config.apply" | "session_config.select_provider"
                | "session_config.reserve_provider" | "session_config.confirm_reservation"
                | "work.submit" | "brief.stage" | "run.invoke")
            || matches!(r.operation.as_str(), "recovery.adopt" | "recovery.recover")
            || (r.operation == "workload.detach" && request.operation() == "workload.detach.inspect")
            || !matches!(r.state.as_str(), "accepted" | "rejected" | "failure"));
        self.results.push(ResultView { id, feature: request.name().into(), operation: request.operation().into(),
            state: "sending".into(), admission: "unconfirmed".into(), phase: None, code: None, reply: None,
            presentation_disposition: None, diagnostics: Vec::new(), decode_error: None, state_before_decode: None });
    }
    pub fn response(&mut self, id: u64, request: &Request, state: &str, finished: bool, packet: &Value) -> Result<(), &'static str> {
        let result = self.results.iter_mut().find(|r| r.id == id).ok_or("Missing feature request")?;
        result.state = state.into();
        result.phase = packet["phase"].as_str().map(str::to_owned);
        if state == "queued" || state == "pending-interaction" || result.phase.as_deref() == Some("completed") {
            result.admission = "queued".into();
        } else if finished { result.admission = "rejected".into(); }
        result.code = super::result_code(packet);
        if finished {
            result.presentation_disposition = packet.get("presentation_disposition").cloned();
            result.diagnostics = super::diagnostics(packet);
            // Admission rejection has no feature completion contract.
            if result.admission == "rejected" { return Ok(()); }
            let reply = request.response(packet, id).and_then(|reply| {
                if let Response::SessionConfig(session_config::Response::TestSelection(selection)) = &reply {
                    let root = self.runner_root.as_deref().ok_or("Unbound Runner installation")?;
                    session_config::verify_selection(selection, root)?;
                }
                Ok(reply)
            });
            match reply {
                Ok(reply) => {
                    // Inspection is complete. The uncertainty belongs to the previous release.
                    if request.operation() == "workload.detach.inspect" && packet["status"] == "accepted" {
                        result.state = "accepted".into();
                    }
                    if request.operation() == "workload.detach"
                        && matches!(&reply, Response::WorkloadDetach(body) if body["detach_status"] == "unknown") {
                        result.state = "outcome-unknown".into();
                    }
                    result.reply = Some(reply);
                }
                Err(reason) => {
                    let (mutation, code) = match request {
                        Request::SessionConfig(r) => (r.mutates(), "CONFIG_RECEIPT_UNVERIFIED"),
                        Request::Recovery(_) => (request.recovery_mutation().is_some(), "RECOVERY_RECEIPT_UNVERIFIED"),
                        Request::WorkloadActions(_) => (true, "WORKLOAD_RECEIPT_UNVERIFIED"),
                        Request::IssueReports(_) => (false, "REPORT_RESPONSE_INVALID"),
                        Request::WorkloadDetach(_) => (request.operation() == "workload.detach", "DETACH_RECEIPT_UNVERIFIED"),
                        Request::StartupDefaults(_) => (request.operation() == "startup_defaults.set", "STARTUP_DEFAULT_UNCONFIRMED"),
                        Request::AccountUsage(r) => (matches!(r, account_usage::Request::Consume { .. }), "ACCOUNT_USAGE_RECEIPT_UNVERIFIED"),
                        Request::Work(r) => (matches!(r, work::Request::Submit { .. }), "WORK_RECEIPT_UNVERIFIED"),
                        Request::Language(_) => (true, "LANGUAGE_RECEIPT_UNVERIFIED"),
                        Request::Brief(_) => (true, "BRIEF_RECEIPT_UNVERIFIED"),
                        Request::Run(r) => (matches!(r, run::Request::Invoke { .. }), "RUN_RECEIPT_UNVERIFIED"),
                        Request::Interaction(r) => (matches!(r, interaction::Request::Respond { .. }), "INTERACTION_RECEIPT_UNVERIFIED"),
                    };
                    result.decode_error = Some(format!("Hub {} response decoding: {reason}", request.operation()));
                    if matches!(request, Request::SessionConfig(_)) {
                        result.state_before_decode = Some(state.into());
                        for step in packet["results"].as_array().into_iter().flatten() {
                            result.diagnostics.extend(step["setting"].as_str().filter(|s|
                                s.len() <= 64 && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')).map(str::to_owned));
                            result.diagnostics.extend(super::result_code(step));
                            result.diagnostics.extend(super::diagnostics(step));
                        }
                    }
                    result.state = if state == "rejected" { "rejected" }
                        else if mutation && result.admission != "rejected" { "outcome-unknown" }
                        else { "failure" }.into();
                    if state != "rejected" {
                        result.code.get_or_insert_with(|| code.into());
                    }
                }
            }
        }
        Ok(())
    }
    pub fn disconnect(&mut self, pending: impl Iterator<Item = (u64, bool)>) {
        self.account_usage = None;
        self.startup_defaults = None;
        self.recovery = None;
        self.workload_actions = None;
        self.issue_reports = None;
        self.workload_detach = None;
        self.language_run = None;
        self.interaction = None;
        self.brief = None;
        self.run = None;
        self.session_config = None;
        self.work = None;
        for (id, untouched) in pending {
            if let Some(result) = self.results.iter_mut().find(|r| r.id == id) {
                let not_sent = untouched && result.admission == "unconfirmed";
                result.state = if not_sent { "not-sent" } else { "outcome-unknown" }.into();
                if not_sent { result.admission = "not-sent".into(); }
            }
        }
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum Admission { Submitted { id: u64, generation: u64 }, NotSent { detail: String }, OutcomeUnknown { detail: String } }
