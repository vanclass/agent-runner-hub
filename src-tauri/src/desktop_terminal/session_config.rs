//! Session configuration v1, mirrored from the installed Runner contract.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Account { pub agent_id: String, pub profile_name: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ObservedConfig {
    pub current_account: Account,
    pub reserved_account: Option<Account>,
    pub reserved_provider: Option<String>,
    #[serde(default)] pub provider_reservation_available: bool,
    pub availability: BTreeMap<String, bool>,
    pub account_reservation_available: bool,
    #[serde(flatten)] pub configuration: SettingApplication,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct SettingApplication {
    #[serde(skip_serializing_if = "Option::is_none")] pub setting_application: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub next_execution: Option<NextExecution>,
    #[serde(skip_serializing_if = "Option::is_none")] pub pending_settings: Option<Desired>,
    #[serde(skip_serializing_if = "Option::is_none")] pub post_run_actions: Option<Vec<PostRunAction>>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct NextExecution {
    pub model: Model, pub service_tier: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automatic_art_director: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automatic_language_director: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PostRunAction {
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    pub run_id: String, pub action_id: String, pub kind: String, pub run_phase: String,
    pub phase: String, pub terminal: bool, pub settlement: Option<Settlement>,
    #[serde(skip_serializing_if = "Option::is_none")] pub settings: Option<Desired>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Settlement { pub outcome: String, pub evidence: String }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Model { pub id: String, pub reasoning_effort: String }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct ModelEdit {
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub id: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub restore: Option<bool>,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Desired {
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub target: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub account: Option<Option<Account>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub model: Option<Option<ModelEdit>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub service_tier: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub run_mode: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub root: Option<Option<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub automatic_art_director: Option<bool>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub automatic_language_director: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "session_config.inspect")]
    Inspect { api_version: u32, #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] account: Option<Account>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] offset: Option<u32>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] options_revision: Option<String>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] execution_context: Option<String>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] agent_id: Option<String> },
    #[serde(rename = "session_config.plan")]
    Plan { api_version: u32, desired: Desired },
    #[serde(rename = "session_config.catalog")]
    Catalog { api_version: u32,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] catalog: Option<String>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] locale: Option<String>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] agent_id: Option<String>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] account: Option<Account>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] offset: Option<u32>,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")] options_revision: Option<String> },
    #[serde(rename = "session_config.apply")]
    Apply { api_version: u32, desired: Desired, revision: String, plan_id: String },
    #[serde(rename = "session_config.confirm_reservation")]
    ConfirmReservation { api_version: u32, desired: Desired, revision: String, plan_id: String,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        reservation_consent: Option<String> },
    #[serde(rename = "session_config.providers")]
    Providers { api_version: u32 },
    #[serde(rename = "session_config.select_provider")]
    SelectProvider { api_version: u32, expected_agent_id: String, agent_id: String },
    #[serde(rename = "session_config.reserve_provider")]
    ReserveProvider { api_version: u32, expected_agent_id: String, agent_id: String,
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        reservation_consent: Option<String> },
}
fn text(value: &str) -> bool { !value.is_empty() && value == value.trim() && !value.contains('\0') }
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}
fn account(value: &Account) -> bool { text(&value.agent_id) && text(&value.profile_name) }
pub fn digest(value: &str) -> bool { value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
impl Desired {
    fn valid(&self) -> bool {
        // A restore must identify the saved Provider, alias and effort. Runner plans all edits.
        self.model.as_ref().and_then(Option::as_ref).is_none_or(|model|
            model.restore.is_none_or(|restore| restore
                && model.id.as_ref().and_then(Option::as_deref) == Some("Latest")
                && model.agent_id.as_deref().is_some_and(text)
                && model.reasoning_effort.as_ref().and_then(Option::as_deref).is_some_and(text)))
    }
}
impl Request {
    pub fn operation(&self) -> &'static str { match self {
        Self::Inspect { .. } => "session_config.inspect", Self::Plan { .. } => "session_config.plan",
        Self::Apply { .. } => "session_config.apply",
        Self::ConfirmReservation { .. } => "session_config.confirm_reservation",
        Self::Providers { .. } => "session_config.providers",
        Self::Catalog { .. } => "session_config.catalog",
        Self::SelectProvider { .. } => "session_config.select_provider",
        Self::ReserveProvider { .. } => "session_config.reserve_provider",
    } }
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid = match self {
            Self::Inspect { api_version, account: selected, offset, options_revision, execution_context, agent_id } => *api_version == 1
                && selected.as_ref().is_none_or(account) && options_revision.as_deref().is_none_or(digest)
                && match execution_context.as_deref() {
                    None => agent_id.is_none(),
                    Some("test") => matches!(agent_id.as_deref(), Some("codex" | "claude"))
                        && selected.is_none() && offset.is_none() && options_revision.is_none(),
                    _ => false,
                },
            Self::Plan { api_version, desired } => *api_version == 1 && desired.valid(),
            Self::Catalog { api_version, agent_id, account: selected, offset, options_revision, catalog, locale } => *api_version == 1
                && match (catalog.as_deref(), locale.as_deref()) {
                    (Some("subagent_roles"), Some("en" | "ko")) => selected.is_none(),
                    (None, None) => agent_id.is_some() != selected.is_some(),
                    _ => false,
                }
                && agent_id.as_deref().is_none_or(text) && selected.as_ref().is_none_or(account)
                && options_revision.as_deref().is_none_or(digest)
                && (offset.unwrap_or_default() == 0 || options_revision.is_some()),
            Self::Apply { api_version, desired, revision, plan_id }
            | Self::ConfirmReservation { api_version, desired, revision, plan_id, .. } =>
                *api_version == 1 && desired.valid() && digest(revision) && digest(plan_id),
            Self::Providers { api_version } => *api_version == 1,
            Self::SelectProvider { api_version, expected_agent_id, agent_id }
            | Self::ReserveProvider { api_version, expected_agent_id, agent_id, .. } =>
                *api_version == 1 && text(expected_agent_id) && text(agent_id),
        };
        if valid { Ok(()) } else { Err("INVALID_SESSION_CONFIG_REQUEST") }
    }
    pub fn wait_limit(&self) -> std::time::Duration {
        // model/list owns up to 32 RPC pages at 10 seconds each; plan adds
        // policy checks and apply repeats validation around canonical commits.
        std::time::Duration::from_secs(match self {
            Self::Inspect { .. } | Self::Catalog { .. } => 420, Self::Plan { .. } => 600,
            Self::Apply { .. } | Self::ConfirmReservation { .. } => 1800,
            Self::Providers { .. } => 420, Self::SelectProvider { .. } | Self::ReserveProvider { .. } => 1800,
        })
    }
    pub fn mutates(&self) -> bool {
        matches!(self, Self::Apply { .. } | Self::ConfirmReservation { .. }
            | Self::SelectProvider { .. } | Self::ReserveProvider { .. })
    }
    pub fn response(&self, packet: &Value) -> Result<Response, String> {
        if packet["status"] == "accepted" && packet["api_version"] != 1 {
            return Err("api_version: expected 1 on accepted completion".into());
        }
        match self {
            Self::Inspect { execution_context: Some(_), agent_id, .. } if packet["status"] == "accepted" => {
                let selection: TestSelection = super::features::decode(packet)?;
                if agent_id.as_deref() != Some(selection.account.agent_id.as_str()) || !selection.valid() {
                    return Err("Invalid test account evidence".into());
                }
                Ok(Response::TestSelection(selection))
            },
            Self::Inspect { .. } if packet["status"] == "accepted" || packet.get("options").is_some() => {
                let inspection: Inspection = super::features::decode(packet)?;
                if !digest(&inspection.options_revision) {
                    return Err("Invalid options revision evidence".into());
                }
                Ok(Response::Inspect(inspection))
            },
            Self::Plan { .. } if packet.get("plan_status").is_some() =>
                super::features::decode(packet).map(Response::Plan),
            Self::Catalog { agent_id, account, offset, options_revision, locale, .. } if packet["status"] == "accepted" => {
                let page: Catalog = super::features::decode(packet)?;
                let provider = agent_id.as_deref().or_else(|| account.as_ref().map(|a| a.agent_id.as_str()));
                if page.api_version != 1 || !text(&page.session_id) || page.agent_id.as_deref() != provider
                    || page.locale != *locale || packet.get("agent_id").is_none()
                    || &page.account != account || page.options_page.offset != offset.unwrap_or_default()
                    || !digest(&page.options_revision)
                    || options_revision.as_ref().is_some_and(|revision| revision != &page.options_revision)
                    || !page.options.valid(provider, account.is_some(), locale.is_some()) {
                    return Err("Invalid destination catalog evidence".into());
                }
                Ok(Response::Catalog(page))
            },
            // A dispatch exception has no plan or per-step receipts.
            Self::Apply { .. } | Self::ConfirmReservation { .. }
                if packet["status"] == "failure" && packet["code"] == "DISPATCH_FAILED"
                    && packet["apply_status"] == "unknown" && packet["outcome_unknown"] == true
                    && packet.get("results").is_none() =>
                super::features::decode(packet).map(Response::Error),
            Self::Apply { .. } | Self::ConfirmReservation { .. } if packet.get("apply_status").is_some() =>
                super::features::decode::<Apply>(packet).map(|mut reply| {
                    for (step, raw) in reply.results.iter_mut().zip(packet["results"].as_array().into_iter().flatten()) {
                        step.diagnostics = super::diagnostics(raw);
                        if step.code.is_none() { step.code = super::result_code(raw); }
                    }
                    Response::Apply(reply)
                }),
            Self::Providers { .. } if packet["status"] == "accepted" =>
                super::features::decode(packet).map(Response::Providers),
            Self::SelectProvider { .. } | Self::ReserveProvider { .. } if packet.get("current_agent_id").is_some() =>
                super::features::decode(packet).map(Response::ProviderSelection),
            _ if packet["status"] == "accepted" =>
                Err("Missing session configuration result".into()),
            _ => super::features::decode(packet).map(Response::Error),
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Settings { pub target: String, pub account: Account, pub model: Model,
    pub service_tier: String, pub run_mode: String, pub root: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automatic_art_director: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automatic_language_director: Option<bool> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TargetOption { pub id: String, pub owner: String, pub project: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ModelOption {
    #[serde(skip_serializing_if = "Option::is_none")] pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub selection_aliases: Option<Vec<String>>,
    pub id: String, pub reasoning_efforts: Vec<String>, pub service_tiers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub effective_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub default_reasoning_effort: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct QualifiedModel { pub agent_id: String, pub id: String, pub reasoning_effort: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Options { pub targets: Vec<TargetOption>, pub accounts: Vec<Account>,
    pub models: Vec<ModelOption>, pub run_modes: Vec<String> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Page { pub offset: u32, pub totals: BTreeMap<String, u32>, pub next_offset: Option<u32> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Catalog { pub api_version: u32, #[serde(skip_serializing)] pub session_id: String,
    pub agent_id: Option<String>, pub account: Option<Account>,
    #[serde(skip_serializing_if = "Option::is_none")] pub locale: Option<String>,
    pub options_revision: String, pub options: CatalogOptions, pub options_page: Page }
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum CatalogOptions { Accounts { accounts: Vec<Account> }, Models { models: Vec<ModelOption> },
    Roles { subagent_roles: Vec<RoleOption> } }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct RoleOption {
    pub id: String, pub label: String, pub description: String,
    pub dialogue: bool, pub specialist: bool, pub handoff: bool,
    #[serde(skip_serializing_if = "Option::is_none")] pub enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub disabled_reason: Option<String>,
}
impl CatalogOptions {
    fn valid(&self, provider: Option<&str>, models: bool, roles: bool) -> bool { match self {
        Self::Accounts { accounts } => !roles && !models && accounts.iter().all(|a| account(a) && Some(a.agent_id.as_str()) == provider),
        Self::Models { models: choices } => models && choices.iter().all(|m| text(&m.id)),
        Self::Roles { subagent_roles } => roles && subagent_roles.iter().all(|r|
            text(&r.id) && text(&r.label) && text(&r.description)
            && r.enabled.is_some() == provider.is_some() && r.disabled_reason.is_some() == provider.is_some()),
    } }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Inspection { pub api_version: u32, pub revision: String, pub options_revision: String,
    pub current: Settings, pub effective: super::Selection, pub runner_kind: String, pub setup_required: bool,
    pub availability: BTreeMap<String, bool>, pub constraints: Vec<String>, pub root_requirements: BTreeMap<String, String>,
    pub reserved_account: Option<Account>, #[serde(default)] pub account_reservation_available: bool,
    pub reserved_provider: Option<String>, #[serde(default)] pub provider_reservation_available: bool,
    pub model_catalog_status: String, pub model_options_account: Option<Account>, pub options: Options,
    pub options_page: Page, #[serde(flatten)] pub configuration: SettingApplication }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Change { pub from: Value, pub to: Value }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Plan { pub api_version: u32, pub revision: String, pub desired: Desired,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    pub changes: BTreeMap<String, Change>, pub steps: Vec<String>, pub atomic: bool, pub errors: Vec<String>,
    pub required_confirmations: Vec<String>, pub impact: BTreeMap<String, String>, pub plan_status: String,
    pub plan_id: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub effective_model: Option<Option<QualifiedModel>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub recommended_next_action: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub resolved: Option<Desired>,
    #[serde(skip_serializing_if = "Option::is_none")] pub reservations: Option<BTreeMap<String, Desired>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub continuation: Option<Continuation> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Continuation { pub operation: String, pub interaction_owner: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome { Success, Rejected, Cancelled, Failed, Unknown, NotAttempted }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Receipt { pub setting: String, pub outcome: Outcome, pub owner_status: Option<String>,
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")] pub diagnostics: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reserved_account: Option<Option<Account>>,
    pub reservation_changed: Option<bool>,
    pub committed: Option<Desired>, pub code: Option<String>, pub codes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub action_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub reserved: Option<Desired>,
    #[serde(skip_serializing_if = "Option::is_none")] pub reservation_outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub status: Option<String> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Apply { pub api_version: u32, pub apply_status: String, pub atomic: bool, pub results: Vec<Receipt>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    pub outcome_unknown: bool, pub inspection_unavailable: Option<bool>, pub current: Option<Settings>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reserved_account: Option<Option<Account>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reserved_provider: Option<Option<String>>,
    #[serde(flatten)] pub configuration: SettingApplication,
    pub revision: Option<String>, pub code: Option<String>, pub plan: Option<Plan> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Failure { pub api_version: Option<u32>, pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub actual_result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub recommended_next_action: Option<String> }
#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum Response { Inspect(Inspection), Catalog(Catalog), TestSelection(TestSelection), Plan(Plan), Apply(Apply),
    Providers(Providers), ProviderSelection(ProviderSelection), Error(Failure) }

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ProviderOption { pub agent_id: String, pub label: String, pub selected: bool,
    pub available: bool, pub disabled_reason: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub reservation_consent: Option<String> }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ProviderAvailability {
    pub provider_immediate_available: Option<bool>,
    pub provider_reservation_available: Option<bool>,
    pub reserved_provider: Option<String>,
    pub reserved_account: Option<Account>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Providers { pub api_version: u32, pub current_agent_id: String, pub providers: Vec<ProviderOption>,
    #[serde(flatten)] pub availability: ProviderAvailability }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ProviderSelection { pub api_version: u32, pub current_agent_id: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub presentation_disposition: Option<Value>,
    #[serde(flatten)] pub availability: ProviderAvailability,
    #[serde(skip_serializing_if = "Option::is_none")] pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub action_id: Option<String>,
    pub selection_outcome: Option<String>, pub reservation_outcome: Option<String>, pub reservation_changed: Option<bool>,
    pub changed: Option<bool>, pub code: Option<String>, pub required_confirmations: Option<Vec<String>>,
    pub interaction_owner: Option<String>, pub outcome_unknown: Option<bool>, pub reason: Option<String> }

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TestSelection { pub api_version: u32, pub execution_context: String,
    pub account: Account,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub codex_home: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub claude_config_dir: Option<String>,
    pub runner_root: String, pub authentication: String }
impl TestSelection {
    pub fn home(&self) -> Option<&str> {
        match (self.account.agent_id.as_str(), self.codex_home.as_deref(), self.claude_config_dir.as_deref()) {
            ("codex", Some(home), None) | ("claude", None, Some(home)) => Some(home),
            _ => None,
        }
    }
    fn valid(&self) -> bool {
        self.api_version == 1 && self.execution_context == "test"
            && text(&self.account.profile_name) && self.account.profile_name != "." && self.account.profile_name != ".."
            && !self.account.profile_name.contains(['/', '\\', ':'])
            && self.authentication == "available" && self.home().is_some_and(canonical_path) && canonical_path(&self.runner_root)
    }
}
fn canonical_path(value: &str) -> bool {
    text(value) && !value.contains('\\') && std::path::Path::new(value).is_absolute()
        && value.split('/').all(|part| part != "." && part != "..")
}
#[cfg(test)]
pub fn verify_test_installation(packet: &Value, opened_root: &str) -> Result<(), String> {
    verify_selection(&super::features::decode(packet)?, opened_root).map_err(String::from)
}

pub fn verify_selection(selection: &TestSelection, opened_root: &str) -> Result<(), &'static str> {
    if !selection.valid() { return Err("Unverified test account evidence"); }
    let canonical = |value: &str| std::path::Path::new(value).canonicalize().map_err(|_| "Test account path unavailable");
    let root = canonical(&selection.runner_root)?;
    let reported_home = selection.home().ok_or("Unverified test account path")?;
    let home = canonical(reported_home)?;
    let registered_home = root.join("local/profiles").join(&selection.account.agent_id)
        .join("accounts").join(&selection.account.profile_name);
    let registered = canonical(&registered_home.to_string_lossy())?;
    let spelling = |path: &std::path::Path| {
        let value = path.to_string_lossy().replace('\\', "/");
        let value = value.strip_prefix("//?/UNC/").map(|v| format!("//{v}"))
            .unwrap_or_else(|| value.strip_prefix("//?/").unwrap_or(&value).to_owned());
        if cfg!(windows) { value.to_lowercase() } else { value }
    };
    if root != canonical(opened_root)? || !root.is_dir() || !home.is_dir() || home != registered
        || spelling(&registered) != spelling(&registered_home)
        || spelling(&home) != spelling(std::path::Path::new(reported_home))
        || spelling(&root) != spelling(std::path::Path::new(&selection.runner_root)) {
        return Err("Test account installation mismatch");
    }
    Ok(())
}
