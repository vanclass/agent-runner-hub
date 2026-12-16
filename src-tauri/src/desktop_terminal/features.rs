//! Implemented native feature contracts share the v1 transport and identity.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use super::{account_usage, session_config, work, brief, run, interaction, recovery, workload_actions};
use super::workload_detach;
use super::startup_defaults;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "feature", content = "request", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request { StartupDefaults(startup_defaults::Request), AccountUsage(account_usage::Request), Recovery(recovery::Request), SessionConfig(session_config::Request), Work(work::Request), Brief(brief::Request), Run(run::Request), Interaction(interaction::Request), WorkloadActions(workload_actions::Request), WorkloadDetach(workload_detach::Request) }
impl Request {
    pub fn recovery_mutation(&self) -> Option<&recovery::Reference> {
        match self { Self::Recovery(request) => request.mutation_reference(), _ => None }
    }
    pub fn name(&self) -> &'static str { match self { Self::StartupDefaults(_) => "startup_defaults", Self::AccountUsage(_) => "account_usage", Self::Recovery(_) => "recovery", Self::Interaction(_) => "interaction", Self::SessionConfig(_) => "session_config", Self::Work(_) => "work", Self::Brief(_) => "brief", Self::Run(_) => "run", Self::WorkloadActions(_) => "workload_actions", Self::WorkloadDetach(_) => "workload_detach" } }
    pub fn operation(&self) -> &'static str { match self {
        Self::AccountUsage(r) => r.operation(),
        Self::StartupDefaults(r) => r.operation(),
        Self::Recovery(r) => r.operation(),
        Self::WorkloadActions(r) => r.operation(),
        Self::WorkloadDetach(r) => r.operation(),
        Self::Interaction(r) => r.operation(), Self::SessionConfig(r) => r.operation(), Self::Work(r) => r.operation(), Self::Brief(_) => "brief.stage", Self::Run(r) => r.operation() } }
    pub fn validate(&self) -> Result<(), &'static str> { match self {
        Self::AccountUsage(r) => r.validate(),
        Self::StartupDefaults(r) => r.validate(),
        Self::Recovery(r) => r.validate(),
        Self::WorkloadActions(r) => r.validate(),
        Self::WorkloadDetach(r) => r.validate(),
        Self::Interaction(r) => r.validate(), Self::SessionConfig(r) => r.validate(), Self::Work(r) => r.validate(), Self::Brief(r) => r.validate(), Self::Run(r) => r.validate() } }
    pub fn fields(&self) -> Value { match self {
        Self::AccountUsage(r) => serde_json::to_value(r).unwrap(),
        Self::StartupDefaults(r) => serde_json::to_value(r).unwrap(),
        Self::Recovery(r) => serde_json::to_value(r).unwrap(),
        Self::WorkloadActions(r) => serde_json::to_value(r).unwrap(),
        Self::WorkloadDetach(r) => serde_json::to_value(r).unwrap(),
        Self::Interaction(r) => serde_json::to_value(r).unwrap(), Self::SessionConfig(r) => serde_json::to_value(r).unwrap(), Self::Work(r) => serde_json::to_value(r).unwrap(),
        Self::Brief(r) => serde_json::to_value(r).unwrap(), Self::Run(r) => serde_json::to_value(r).unwrap() } }
    pub fn wait_limit(&self) -> std::time::Duration { match self {
        Self::StartupDefaults(_) | Self::AccountUsage(_) | Self::Recovery(_) | Self::WorkloadActions(_) => super::COMPLETION_TIMEOUT,
        Self::WorkloadDetach(_) => super::COMPLETION_TIMEOUT,
        Self::Interaction(_) => super::COMPLETION_TIMEOUT, Self::SessionConfig(r) => r.wait_limit(), Self::Work(r) => r.wait_limit(), Self::Brief(_) | Self::Run(_) => super::COMPLETION_TIMEOUT } }
    pub fn response(&self, packet: &Value, id: u64) -> Result<Response, &'static str> {
        if let Self::Recovery(r) = self { return r.response(packet).map(Response::Recovery); }
        if let Self::WorkloadActions(r) = self { return r.response(packet).map(Response::WorkloadAction); }
        match self { Self::Interaction(r) => r.response(packet).map(Response::Interaction), Self::SessionConfig(r) => r.response(packet).map(Response::SessionConfig),
            Self::Work(r) => r.response(packet, id).map(Response::Work), Self::Brief(r) => r.response(packet).map(Response::Brief),
            Self::Run(r) => r.response(packet, id).map(Response::Run),
            Self::AccountUsage(r) => r.response(packet).map(Response::AccountUsage),
            Self::StartupDefaults(r) => r.response(packet).map(Response::StartupDefaults),
            Self::WorkloadDetach(r) => r.response(packet).map(Response::WorkloadDetach),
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
pub enum Response { StartupDefaults(startup_defaults::Response), AccountUsage(account_usage::Response), Recovery(recovery::Response), SessionConfig(session_config::Response), Work(work::Response), Brief(brief::Response), Run(run::Response), Interaction(interaction::Response), WorkloadAction(Value), WorkloadDetach(Value) }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultView {
    pub id: u64, pub feature: String, pub operation: String, pub state: String,
    pub admission: String, pub phase: Option<String>, pub code: Option<String>,
    pub reply: Option<Response>,
    #[serde(rename = "presentation_disposition", skip_serializing_if = "Option::is_none")]
    pub presentation_disposition: Option<Value>,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub account_usage: Option<account_usage::Capability>,
    pub startup_defaults: Option<startup_defaults::Capability>,
    pub recovery: Option<recovery::Capability>,
    pub workload_actions: Option<workload_actions::Capability>,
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
        self.workload_detach = workload_detach::Capability::read(&packet["workload_detach"]);
        self.interaction = interaction::Capability::read(&packet["interaction"]);
        self.brief = brief::Capability::read(&packet["brief"]);
        self.run = run::Capability::read(&packet["run"]);
        self.session_config = Capability::read(&packet["session_config"]);
        self.work = work::Capability::read(&packet["work"]);
    }
    pub fn supports(&self, request: &Request) -> bool { match request {
        Request::AccountUsage(r) => self.account_usage.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::Recovery(r) => self.recovery.as_ref().is_some_and(|cap| cap.supports(r)),
        Request::WorkloadActions(r) => self.workload_actions.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())),
        Request::WorkloadDetach(r) => self.workload_detach.as_ref().is_some_and(|cap| cap.supports(r)),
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
        Request::Work(r) => self.work.as_ref().is_some_and(|cap| cap.operations.iter().any(|op| op == r.operation())),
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
            || matches!(r.operation.as_str(), "session_config.apply" | "session_config.select_provider"
                | "session_config.reserve_provider" | "session_config.confirm_reservation"
                | "work.submit" | "brief.stage" | "run.invoke")
            || r.operation == "recovery.adopt"
            || (r.operation == "workload.detach" && request.operation() == "workload.detach.inspect")
            || !matches!(r.state.as_str(), "accepted" | "rejected" | "failure"));
        self.results.push(ResultView { id, feature: request.name().into(), operation: request.operation().into(),
            state: "sending".into(), admission: "unconfirmed".into(), phase: None, code: None, reply: None,
            presentation_disposition: None });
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
            let reply = request.response(packet, id).and_then(|reply| {
                if matches!(&reply, Response::SessionConfig(session_config::Response::TestSelection(_))) {
                    let root = self.runner_root.as_deref().ok_or("Unbound Runner installation")?;
                    session_config::verify_test_installation(packet, root)?;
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
                Err(_) if matches!(request, Request::SessionConfig(_)) => {
                    let mutation = matches!(request, Request::SessionConfig(r) if r.mutates());
                    result.state = if state == "rejected" {
                        "rejected"
                    } else if mutation && result.admission != "rejected" {
                        "outcome-unknown"
                    } else {
                        "failure"
                    }.into();
                    if result.code.is_none() {
                        result.code = Some("CONFIG_RECEIPT_UNVERIFIED".into());
                    }
                }
                Err(_) if matches!(request, Request::Recovery(_)) => {
                    result.state = if request.recovery_mutation().is_some() && (result.admission != "rejected" || matches!(request, Request::Recovery(recovery::Request::Recover { .. })))
                        { "outcome-unknown" } else { "failure" }.into();
                    if result.code.is_none() { result.code = Some("RECOVERY_RECEIPT_UNVERIFIED".into()); }
                }
                Err(_) if matches!(request, Request::WorkloadActions(_)) => {
                    result.state = "outcome-unknown".into();
                    if result.code.is_none() { result.code = Some("WORKLOAD_RECEIPT_UNVERIFIED".into()); }
                }
                Err(_) if matches!(request, Request::WorkloadDetach(_)) => {
                    result.state = if request.operation() == "workload.detach" && result.admission != "rejected"
                        { "outcome-unknown" } else { "failure" }.into();
                    if result.code.is_none() { result.code = Some("DETACH_RECEIPT_UNVERIFIED".into()); }
                }
                Err(_) if matches!(request, Request::StartupDefaults(_)) => {
                    result.state = if request.operation() == "startup_defaults.set" && result.admission != "rejected" {
                        "outcome-unknown"
                    } else { "failure" }.into();
                    if result.code.is_none() { result.code = Some("STARTUP_DEFAULT_UNCONFIRMED".into()); }
                }
                Err(_) if matches!(request, Request::AccountUsage(_)) => {
                    result.state = if matches!(request, Request::AccountUsage(account_usage::Request::Consume { .. })) {
                        "outcome-unknown"
                    } else { "failure" }.into();
                    if result.code.is_none() { result.code = Some("ACCOUNT_USAGE_RECEIPT_UNVERIFIED".into()); }
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }
    pub fn disconnect(&mut self, pending: impl Iterator<Item = (u64, bool)>) {
        self.account_usage = None;
        self.startup_defaults = None;
        self.recovery = None;
        self.workload_actions = None;
        self.workload_detach = None;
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
