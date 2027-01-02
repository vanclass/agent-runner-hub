//! Native-only Runner v1 protocol. Public snapshots omit transport identity and secrets.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, time::{Duration, Instant}};

// Local-control v1 frame ceiling and Hub-owned transport deadlines.
const FRAME_BYTES: usize = 65536;
const COMPLETION_TIMEOUT: Duration = Duration::from_secs(60);
#[cfg(windows)]
const DELIVERY_GRACE: Duration = Duration::from_secs(5);

#[path = "references.rs"]
pub mod references;
use references::{ReferenceRequest, References};
#[path = "session_config.rs"]
pub mod session_config;
#[path = "startup_defaults.rs"]
pub mod startup_defaults;
#[path = "features.rs"]
pub mod features;
#[path = "work.rs"]
pub mod work;
#[path = "recovery.rs"]
pub mod recovery;
pub mod workload_actions;
pub mod workload_detach;
pub mod issue_reports;
#[path = "brief.rs"]
pub mod brief;
#[path = "run.rs"]
pub mod run;
#[path = "interaction.rs"]
pub mod interaction;
#[path = "language.rs"]
pub mod language;
#[path = "presentation.rs"]
pub mod presentation;
#[path = "geometry.rs"]
pub mod geometry;
#[path = "events.rs"]
pub mod events;
#[path = "account_usage.rs"]
mod account_usage;
#[cfg(windows)]
#[path = "generated_images.rs"]
pub mod generated_images;
#[cfg(windows)]
type ImageCompletion = std::sync::mpsc::Sender<Result<generated_images::Reply, generated_images::Failure>>;

#[cfg(windows)]
#[path = "control_windows.rs"]
mod windows;
#[cfg(windows)]
pub use windows::{Client, Launch};
#[cfg(windows)]
pub(super) use windows::random_hex;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct CommandView {
    pub id: String,
    pub text: String,
    pub aliases: Vec<String>,
    pub parent_id: Option<String>,
    pub visible: bool,
    pub enabled: bool,
    pub disabled_reason: String,
    pub description: String,
    pub children: Vec<CommandView>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Target { pub binding_state: String, pub owner: String, pub project: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ContextLocation {
    DirectRoot { path: String },
    Target { binding_state: String, owner: String, project: String, label: String },
    Unbound,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Selection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_selection: Option<session_config::QualifiedModel>,
    pub account: String, pub model: String, pub reasoning_effort: String,
    pub service_tier: String, pub source: String, pub next_model: String,
    pub next_reasoning_effort: String, pub next_service_tier: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Execution {
    #[serde(default)] pub active_text_input: bool,
    #[serde(default)] pub active_reference_input: bool,
    pub lifecycle_state: String, pub owned_execution_alive: bool, pub workflow_kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_phase_active: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovery_supervision_active: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_authority_retained: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fresh_work_eligible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_disposition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_blocker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_blocking_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_next_command: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Attention {
    pub foreground_interaction_active: bool, pub restart_confirmation_required: bool,
    pub termination_confirmation_active: bool, pub account_setup_required: bool,
    pub awaiting_user_command_reason: String, pub suspension_status: String, pub suspension_reason: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DirectUserAction {
    pub kind: String, pub request_id: String, pub waiting_since: String, pub state: String,
}
fn direct_action<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<DirectUserAction>, D::Error> {
    let action = serde_json::from_value::<DirectUserAction>(Value::deserialize(decoder)?).ok();
    Ok(action.filter(|a| a.kind == "browser_authentication" && !a.request_id.is_empty()
        && !a.waiting_since.is_empty() && matches!(a.state.as_str(), "waiting" | "responded" | "cancelled")))
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct UserActionRequirement {
    pub kind: String, pub request_key: String, pub request_version: String,
    pub waiting_since: String, pub work_group_id: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct IssueRunUserAction {
    pub schema_version: String, pub status: String, pub issue_run_id: String,
    pub state_revision: Option<u64>, pub requirements: Vec<UserActionRequirement>,
}
fn user_action<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<IssueRunUserAction>, D::Error> {
    let raw = Value::deserialize(decoder)?;
    let parsed = if raw.get("state_revision").is_some() { serde_json::from_value(raw).ok() } else { None };
    Ok(Some(parsed.unwrap_or_else(|| IssueRunUserAction {
        schema_version: String::new(), status: "unknown".into(), issue_run_id: String::new(),
        state_revision: None, requirements: Vec::new(),
    })))
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct IssueRunInterpreter {
    pub invocation_id: String, pub launch_generation: u64,
    pub thread_id: String, pub turn_id: String, pub instance_id: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct IssueRunExecution {
    pub schema_version: String, pub status: String, pub issue_run_id: String,
    pub state_revision: Option<u64>, pub interpreter: Option<IssueRunInterpreter>,
}
fn issue_execution<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<IssueRunExecution>, D::Error> {
    let raw = Value::deserialize(decoder)?;
    let parsed = if raw.get("state_revision").is_some() && raw.get("interpreter").is_some() {
        serde_json::from_value(raw).ok()
    } else { None };
    Ok(Some(parsed.unwrap_or_else(|| IssueRunExecution {
        schema_version: String::new(), status: "unknown".into(), issue_run_id: String::new(),
        state_revision: None, interpreter: None,
    })))
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct IssueRunExecutionOwnership {
    pub schema_version: String, pub issue_run_id: String,
    pub state_revision: Option<u64>, pub status: String,
}
fn issue_ownership<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<IssueRunExecutionOwnership>, D::Error> {
    let raw = Value::deserialize(decoder)?;
    Ok(serde_json::from_value(raw).ok())
}
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StartupProvider { Codex, Claude, None }

fn startup_provider<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<StartupProvider>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(decoder)?).ok())
}
#[derive(Clone, Debug, Deserialize, Serialize)]
struct SubagentSelection {
    profile: String,
    model: String,
    reasoning_effort: String,
    service_tier: String,
    target: Value,
    source: String,
}
fn subagent_selection<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<SubagentSelection>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(decoder)?).ok())
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SubagentRunObservation {
    #[serde(default, deserialize_with = "subagent_selection", skip_serializing_if = "Option::is_none")]
    selection: Option<SubagentSelection>,
    #[serde(skip_serializing_if = "Option::is_none")] pub input_ready: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub active: Option<bool>,
    pub session_state: String, pub subagent_run_id: String, pub invocation_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workload_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runner_session_id: Option<String>,
}
fn subagent_workload<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<SubagentRunObservation>, D::Error> {
    Ok(serde_json::from_value::<SubagentRunObservation>(Value::deserialize(decoder)?).ok().filter(|item|
        item.input_ready.is_some() && item.role_id.is_some() && !item.session_state.is_empty() ||
        !item.subagent_run_id.is_empty() && !item.invocation_id.is_empty()
            && (item.session_state == "output_correction_required"
                || [&item.role_id, &item.workload_name, &item.runner_session_id].into_iter()
                    .all(|field| field.as_ref().is_some_and(|value| !value.is_empty())))))
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ScopedDestination {
    pub session_id: String,
    pub generation_id: String,
    pub exec_run_id: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ScopedDirect {
    pub scoped_destination: Option<ScopedDestination>,
    pub active_text_input: bool,
    pub active_reference_input: bool,
    pub allowed_commands: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Observation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scoped_direct: Option<ScopedDirect>,
    #[serde(default, deserialize_with = "group_resume", skip_serializing_if = "Option::is_none")]
    pub issue_run_group_resume: Option<GroupResume>,
    #[serde(default, deserialize_with = "operations", skip_serializing_if = "Option::is_none")]
    pub task_operations: Option<Vec<work::TaskOperation>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_exhaustion: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_resume: Option<AutoResume>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_config: Option<session_config::ObservedConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_staging: Option<BriefStaging>,
    #[serde(default, deserialize_with = "startup_provider", skip_serializing_if = "Option::is_none")]
    pub configured_startup_agent_id: Option<StartupProvider>,
    #[serde(default, deserialize_with = "direct_action", skip_serializing_if = "Option::is_none")]
    pub direct_user_action: Option<DirectUserAction>,
    #[serde(default, deserialize_with = "user_action", skip_serializing_if = "Option::is_none")]
    pub issue_run_user_action: Option<IssueRunUserAction>,
    #[serde(default, deserialize_with = "issue_execution", skip_serializing_if = "Option::is_none")]
    pub issue_run_execution: Option<IssueRunExecution>,
    #[serde(default, deserialize_with = "issue_ownership", skip_serializing_if = "Option::is_none")]
    pub issue_run_execution_ownership: Option<IssueRunExecutionOwnership>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue_run_pause_status: Option<String>,
    #[serde(default, deserialize_with = "activity_groups", skip_serializing_if = "Option::is_none")]
    pub issue_run_activity_groups: Option<IssueRunActivityGroups>,
    #[serde(default, deserialize_with = "subagent_workload", skip_serializing_if = "Option::is_none")]
    pub subagent_run: Option<SubagentRunObservation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design_run: Option<run::Design>,
    #[serde(default, deserialize_with = "run::art_view", skip_serializing_if = "Option::is_none")]
    pub art_run: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language_run: Option<Value>,
    pub run_mode: String, pub target: Target, pub selection: Selection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_location: Option<ContextLocation>,
    pub execution: Execution, pub attention: Attention, pub commands: Vec<CommandView>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct IssueRunActivityGroups {
    pub active: u64,
    pub suspended: u64,
}

fn operations<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<Vec<work::TaskOperation>>, D::Error> {
    Ok(Value::deserialize(decoder)?.as_array().map(|items|
        items.iter().filter_map(work::TaskOperation::read).collect()))
}

fn activity_groups<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<IssueRunActivityGroups>, D::Error> {
    // Keep malformed optional counts from invalidating the authenticated observation.
    Ok(serde_json::from_value(Value::deserialize(decoder)?).ok())
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct AutoResume {
    pub enabled: Option<bool>,
    pub phase: Option<String>,
    pub mode: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BriefStaging { pub revision: u64, pub count: u64 }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DesignSubject {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub label: Option<String>,
    pub registered: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_pause_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_completed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accepted_work_group_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_results: Option<Vec<GroupResult>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub stage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub availability: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub art: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub domains: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub concepts: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")] pub subjects: Option<Vec<DesignSubject>>,
    #[serde(skip_serializing_if = "Option::is_none")] pub publication_revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub user_input_required: Option<bool>,
    #[serde(rename = "task_operation", skip_serializing_if = "Option::is_none")]
    pub task_operation: Option<work::TaskOperation>,
    #[serde(rename = "presentation_disposition", skip_serializing_if = "Option::is_none")]
    pub presentation_disposition: Option<Value>,
    pub id: u64, pub command: String, pub state: String, pub code: Option<String>,
    pub owner_status: Option<String>, pub changed: Option<Value>, pub settings_change_count: Option<Value>,
    pub phase: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservationFailure {
    pub request_id: u64, pub status: String, pub phase: Option<String>, pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decode_error: Option<String>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Activity { Idle, Running, Attention, Suspended, Mixed, #[default] Unknown }

impl Activity {
    fn read(observation: &Value) -> Self {
        match observation["activity"].as_str() {
            Some("idle") => Self::Idle,
            Some("running") => Self::Running,
            Some("attention") => Self::Attention,
            Some("suspended") => Self::Suspended,
            Some("mixed") => Self::Mixed,
            _ => Self::Unknown,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub state: String, pub observation: Option<Observation>,
    #[serde(rename = "task_operations", skip_serializing_if = "Option::is_none")]
    pub unavailable_operations: Option<Vec<work::TaskOperation>>,
    pub runner_session_id: Option<String>,
    pub activity: Activity,
    pub activity_current: bool,
    pub delivery_serial: u64,
    pub observation_serial: u64, pub observation_age_ms: Option<u64>,
    pub observation_current: bool, pub coverage: Vec<String>, pub subscription: Option<u64>,
    pub delivery_incomplete: bool, pub control_failure: Option<String>,
    pub results: Vec<CommandResult>, pub detail: Option<String>,
    pub observation_failure: Option<ObservationFailure>,
    pub references: References,
    pub clipboard_staging: bool,
    pub generated_images_supported: bool,
    #[cfg(windows)]
    pub generated_image_inventory: Option<generated_images::InventoryCapability>,
    #[cfg(windows)]
    pub generated_image_files: Option<generated_images::FileCapability>,
    pub features: features::Features,
    pub presentation_supported: bool,
    pub presentation_reference_context_version: Option<u8>,
    pub presentation_content: bool,
    pub structured_activity: Option<presentation::activity::Capability>,
    pub activity_presentation_seconds: Option<u64>,
    pub presentation_generation: u64,
    pub terminal_geometry_supported: bool,
    pub terminal_geometry_recovery_supported: bool,
}
impl Default for Snapshot {
    fn default() -> Self {
        Self { state: "connecting".into(), observation: None, unavailable_operations: None, runner_session_id: None, activity: Activity::Unknown, observation_serial: 0,
            activity_current: false, delivery_serial: 0,
            observation_age_ms: None, results: Vec::new(), detail: None, observation_failure: None,
            observation_current: false, coverage: Vec::new(), subscription: None,
            delivery_incomplete: false, control_failure: None,
            references: References::default(),
            clipboard_staging: false, generated_images_supported: false, features: features::Features::default(),
            #[cfg(windows)] generated_image_files: None,
            #[cfg(windows)] generated_image_inventory: None,
            structured_activity: None,
            activity_presentation_seconds: None,
            presentation_content: false, presentation_supported: false, presentation_reference_context_version: None, presentation_generation: 0, terminal_geometry_supported: false,
            terminal_geometry_recovery_supported: false }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Update {
    ActivityChanged { generation: u64, stream: String, subscription: String, sequence: u64 },
    Snapshot { snapshot: Snapshot },
    Notification { notification: events::Notification },
}

#[derive(Clone, Copy, PartialEq)]
enum RequestKind { Observe, Subscribe, Command, Reference, Image, Feature, Presentation, Geometry }
struct Pending {
    presentation: Option<presentation::Delivery>,
    geometry: Option<presentation::Completion>,
    kind: RequestKind, feature: Option<features::Request>, wire_start: u64,
    command: Option<String>, reference: Option<ReferenceRequest>, started: Instant, awaiting_interaction: bool,
    completion_expired: bool,
    #[cfg(windows)] image: Option<(generated_images::Request, ImageCompletion)>,
}
struct Protocol {
    queued_bytes: u64, written_bytes: u64,
    pid: u32, session: String, connection: Option<String>, next: u64,
    pending: BTreeMap<u64, Pending>, snapshot: Snapshot,
    observed_at: Option<Instant>,
    events: events::Delivery,
    observation_request_cutoff: u64,
    #[cfg(windows)] images: std::sync::Arc<generated_images::Images>,
    #[cfg(windows)] image_capability: Option<generated_images::Capability>,
}
impl Protocol {
    fn new(pid: u32, session: String) -> Self {
        static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let mut snapshot = Snapshot::default();
        snapshot.features.generation = GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        snapshot.presentation_generation = snapshot.features.generation;
        Self { pid, session, connection: None, next: 0, pending: BTreeMap::new(),
            snapshot, observed_at: None, events: events::Delivery::default(),
            observation_request_cutoff: 0, queued_bytes: 0, written_bytes: 0,
            #[cfg(windows)] images: Default::default(),
            #[cfg(windows)] image_capability: None }
    }
    fn identity_matches(&self, packet: &Value) -> bool {
        packet["version"].as_u64() == Some(1)
            && packet["process_id"].as_u64() == Some(self.pid as u64)
            && packet["session_id"].as_str() == Some(self.session.as_str())
    }
    fn hello(&mut self, packet: &Value) -> Result<(), &'static str> {
        let connection = packet["connection_id"].as_str().ok_or("Invalid control hello")?;
        if !self.identity_matches(packet) || packet["event"] != "hello"
            || connection.len() != 32 || !connection.bytes().all(|b| b.is_ascii_hexdigit())
            || packet["interaction_owner"] != "runner_terminal"
            || packet["operations"] != json!(["observe", "command"]) {
            return Err("Runner control identity did not match the created process");
        }
        if self.connection.is_some() { return Err("Unexpected repeated control hello"); }
        self.connection = Some(connection.into());
        self.snapshot.runner_session_id = Some(self.session.clone());
        let geometry = &packet["terminal_geometry"];
        self.snapshot.terminal_geometry_supported = geometry::supported(geometry);
        self.snapshot.terminal_geometry_recovery_supported = geometry::recovery_supported(geometry);
        Ok(())
    }
    fn recovering_direct(&self) -> bool {
        self.pending.values().any(|p| p.feature.as_ref().and_then(features::Request::recovery_mutation)
            .and_then(recovery::Reference::successor).is_some())
    }
    fn adopting_direct(&self) -> bool {
        self.pending.values().any(|p| matches!(&p.feature,
            Some(features::Request::Recovery(recovery::Request::Adopt { reference, .. })) if reference.successor().is_some()))
    }
    fn successor_hello(&mut self, packet: &Value) -> Result<(), &'static str> {
        let expected = self.pending.iter().find_map(|(id, p)| {
            let reference = p.feature.as_ref()?.recovery_mutation()?;
            reference.successor().map(|session| (*id, session.to_owned()))
        }).ok_or("Unrequested successor hello")?;
        if expected.1 == self.session || packet["session_id"] != expected.1
            || packet["process_id"].as_u64() != Some(self.pid as u64)
            || packet["connection_id"].as_str() == self.connection.as_deref() {
            return Err("Recovery successor identity mismatch");
        }
        let mut verified = Protocol::new(self.pid, expected.1.clone());
        verified.hello(packet)?;
        self.session = expected.1;
        self.connection = verified.connection;
        self.snapshot.runner_session_id = verified.snapshot.runner_session_id;
        self.snapshot.presentation_generation = verified.snapshot.presentation_generation;
        self.snapshot.presentation_supported = false;
        self.snapshot.presentation_reference_context_version = None;
        self.snapshot.presentation_content = false;
        self.snapshot.structured_activity = None;
        self.snapshot.activity_presentation_seconds = None;
        #[cfg(windows)] {
            self.image_capability = None;
            self.snapshot.generated_image_files = None;
            self.snapshot.generated_images_supported = false;
            self.snapshot.generated_image_inventory = None;
        }
        self.snapshot.terminal_geometry_supported = verified.snapshot.terminal_geometry_supported;
        self.snapshot.terminal_geometry_recovery_supported = verified.snapshot.terminal_geometry_recovery_supported;
        self.snapshot.state = "connecting".into();
        self.snapshot.observation = None;
        self.snapshot.activity = Activity::Unknown;
        self.snapshot.observation_failure = None;
        self.snapshot.results.clear();
        self.snapshot.unavailable_operations = None;
        self.snapshot.control_failure = None;
        self.observed_at = None;
        self.close_event_delivery();
        #[cfg(windows)]
        self.images.clear();
        Ok(())
    }
    fn request(&mut self, command: Option<String>, key: &str) -> Result<Vec<u8>, &'static str> {
        let observe = command.is_none();
        let bytes = self.request_inner(command, None, key)?;
        if observe { self.start_observation(); }
        Ok(bytes)
    }
    fn reference_request(&mut self, request: ReferenceRequest, key: &str) -> Result<Vec<u8>, &'static str> {
        request.validate()?;
        if self.snapshot.state != "ready" || self.snapshot.references.capability.is_none() {
            return Err("This Runner does not offer authenticated reference operations");
        }
        if matches!(request, ReferenceRequest::Remove { .. }) && self.snapshot.references.removal_capability.is_none() {
            return Err("This Runner requires manual /files removal");
        }
        if let ReferenceRequest::Register { media_selection: Some(mode), .. } = &request {
            if !self.snapshot.references.media_capability.as_ref().is_some_and(|cap| cap.supports(*mode)) {
                return Err("This Runner does not offer the selected attachment media operation");
            }
        }
        self.request_inner(None, Some(request), key)
    }
    fn request_inner(&mut self, command: Option<String>, reference: Option<ReferenceRequest>, key: &str) -> Result<Vec<u8>, &'static str> {
        self.request_fields(command, reference, None, key)
    }
    #[cfg(windows)]
    fn command_request(&mut self, command: String, ticket: Option<String>, key: &str) -> Result<Vec<u8>, &'static str> {
        let bytes = self.request(Some(command), key)?;
        // Correlate renderer admission loss without changing Runner's authenticated wire message.
        if let Some(result) = self.snapshot.results.last_mut() { result.ticket = ticket; }
        Ok(bytes)
    }
    fn request_fields(&mut self, command: Option<String>, reference: Option<ReferenceRequest>, fields: Option<Value>, key: &str) -> Result<Vec<u8>, &'static str> {
        if self.connection.is_none() || self.pending.len() >= 32 { return Err("Control is not ready"); }
        let next = self.next.checked_add(1).ok_or("Control request sequence exhausted")?;
        let mut packet = json!({"version":1, "process_id":self.pid, "session_id":self.session,
            "connection_id":self.connection, "request_id":next, "key":key,
            "operation":if command.is_some() { "command" } else { "observe" }});
        if let Some(request) = &reference {
            packet.as_object_mut().unwrap().extend(serde_json::to_value(request).unwrap().as_object().unwrap().clone());
        }
        if let Some(text) = &command { packet["command"] = json!(text); }
        if let Some(fields) = fields { packet.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone()); }
        let mut bytes = serde_json::to_vec(&packet).map_err(|_| "Control encoding failed")?;
        if bytes.len() >= FRAME_BYTES { return Err("Runner control request exceeded v1 limit"); }
        self.next = next;
        if let Some(text) = &command {
            self.snapshot.results.retain(|r| !matches!(r.state.as_str(), "accepted" | "rejected" | "failure"));
            self.snapshot.results.push(CommandResult { ticket: None, user_pause_status: None, execution_completed: None,
                execution_outcome: None, accepted_work_group_ids: None, group_results: None,
                issue_run_id: None, report_id: None,
                diagnostics: Vec::new(), task_operation: None, id: self.next, command: text.clone(), state: "sending".into(), code: None, phase: None,
                stage: None, availability: None, art: None,
                domains: None, concepts: None, subjects: None, publication_revision: None, outcome: None, user_input_required: None,
                owner_status: None, changed: None, settings_change_count: None, presentation_disposition: None });
        }
        if let Some(request) = &reference { self.snapshot.references.begin(self.next, request); }
        let kind = if command.is_some() { RequestKind::Command } else if reference.is_some() {
            RequestKind::Reference } else { RequestKind::Observe };
        self.pending.insert(self.next, Pending { kind, feature: None, presentation: None, geometry: None, wire_start: self.queued_bytes,
            command, reference, started: Instant::now(), awaiting_interaction: false, completion_expired: false,
            #[cfg(windows)] image: None });
        bytes.push(b'\n');
        self.queued_bytes += bytes.len() as u64;
        Ok(bytes)
    }
    #[cfg(windows)]
    fn image_request(&mut self, mut request: generated_images::Request, completion: ImageCompletion, key: &str) -> Result<Vec<u8>, &'static str> {
        let cap = self.image_capability.as_ref().filter(|_| self.snapshot.state == "ready")
            .ok_or("Generated images are unsupported or disconnected")?;
        if let generated_images::Request::Inventory { page, .. } = &request {
            if !self.snapshot.generated_image_inventory.is_some_and(|cap| match page {
                Some(_) => cap.retained_work_page,
                None => self.snapshot.coverage.iter().any(|name| name == "generated_images.inventory_changed"),
            }) || self.snapshot.delivery_incomplete {
                return Err("Image inventory coverage unavailable");
            }
        }
        if let generated_images::Request::Locate { retained, .. } = &request {
            if !self.snapshot.generated_image_files.is_some_and(|files| retained.is_none() || files.retained_work_page) {
                return Err("Generated-image file lookup is unsupported");
            }
        }
        if let generated_images::Request::Read { length, .. } = &mut request { *length = (*length).min(cap.max_chunk_bytes); }
        let bytes = self.request_fields(None, None, Some(request.fields()), key)?;
        self.pending.get_mut(&self.next).unwrap().kind = RequestKind::Image;
        self.pending.get_mut(&self.next).unwrap().image = Some((request, completion));
        Ok(bytes)
    }
    fn feature_request(&mut self, request: features::Request, key: &str) -> Result<Vec<u8>, &'static str> {
        request.validate()?;
        // The native hello generation rotates even when a recovery handoff retains feature results.
        if matches!(&request, features::Request::WorkloadActions(action)
            if !action.matches_connection(self.snapshot.presentation_generation, &self.session)) {
            return Err("FINALIZE_CONNECTION_CHANGED");
        }
        if matches!(&request, features::Request::WorkloadDetach(detach)
            if detach.connection_generation() != self.snapshot.presentation_generation) {
            return Err("DETACH_CONNECTION_CHANGED");
        }
        if matches!(&request, features::Request::Recovery(recovery::Request::Recover { connection_generation: Some(generation), .. }
            | recovery::Request::Adopt { connection_generation: Some(generation), .. })
            if *generation != self.snapshot.presentation_generation) {
            return Err("RECOVERY_CONNECTION_CHANGED");
        }
        if self.recovering_direct() && !(self.adopting_direct() && matches!(&request, features::Request::Interaction(_))) {
            return Err("Recovery handoff pending");
        }
        if request.recovery_mutation().is_some()
            && self.has_unsettled_requests() { return Err("Control requests must settle before recovery"); }
        if self.snapshot.state != "ready" || !self.snapshot.features.supports(&request) {
            return Err("Unsupported or unavailable native feature");
        }
        let bytes = self.request_fields(None, None, Some(request.fields()), key)?;
        let pending = self.pending.get_mut(&self.next).unwrap();
        pending.kind = RequestKind::Feature;
        pending.feature = Some(request.clone());
        self.snapshot.features.begin(self.next, &request);
        Ok(bytes)
    }
    fn presentation_request(&mut self, request: presentation::Request, generation: u64,
        completion: presentation::Completion, key: &str) -> Result<Vec<u8>, &'static str> {
        request.validate()?;
        if generation != self.snapshot.presentation_generation || self.snapshot.state != "ready"
            || !self.snapshot.presentation_supported || self.recovering_direct()
            || matches!(&request, presentation::Request::Read { reference_context_version: Some(1), .. }
                if self.snapshot.presentation_reference_context_version != Some(1))
            || request.structured() && self.snapshot.structured_activity.is_none()
            || matches!(&request, presentation::Request::Subscribe { structured_activity_version: Some(v), .. }
                if self.snapshot.structured_activity.as_ref().map(|cap| cap.schema()) != Some(*v))
            || request.visual() && self.snapshot.activity_presentation_seconds.is_none()
            || matches!(&request, presentation::Request::Subscribe { types, .. }
                if !self.snapshot.presentation_content && types.iter().any(|kind| kind == "content"))
            || self.pending.values().any(|p| p.presentation.as_ref().is_some_and(|d| d.completion.is_some())) {
            return Err("Presentation is unavailable for this session generation");
        }
        let fields = serde_json::to_value(&request).map_err(|_| "Invalid presentation request")?;
        let bytes = self.request_fields(None, None, Some(fields), key)?;
        let pending = self.pending.get_mut(&self.next).unwrap();
        pending.kind = RequestKind::Presentation;
        pending.presentation = Some(presentation::Delivery { request, completion: Some(completion) });
        Ok(bytes)
    }
    fn geometry_request(&mut self, request: geometry::Request, generation: u64,
        completion: presentation::Completion, key: &str) -> Result<Vec<u8>, &'static str> {
        if generation != self.snapshot.presentation_generation || self.snapshot.state != "ready"
            || !self.snapshot.terminal_geometry_supported || self.recovering_direct()
            || matches!(&request, geometry::Request::Recover { .. }) && !self.snapshot.terminal_geometry_recovery_supported {
            return Err("Terminal geometry is unavailable for this control generation");
        }
        let fields = serde_json::to_value(request).map_err(|_| "Invalid terminal geometry request")?;
        let bytes = self.request_fields(None, None, Some(fields), key)?;
        let pending = self.pending.get_mut(&self.next).unwrap();
        pending.kind = RequestKind::Geometry;
        pending.geometry = Some(completion);
        Ok(bytes)
    }
    fn response(&mut self, mut packet: Value) -> Result<(), &'static str> {
        if !self.identity_matches(&packet) || packet["connection_id"].as_str() != self.connection.as_deref() {
            return Err("Runner control response identity mismatch");
        }
        let id = packet["request_id"].as_u64().ok_or("Malformed control response")?;
        mask_diagnostic_fields(&mut packet);
        if packet["phase"] == "completed" && result_code(&packet).as_deref() == Some("RESPONSE_FRAME_TOO_LARGE")
            && matches!(packet["operation_status"].as_str(), Some("accepted" | "rejected"))
            && self.pending.get(&id).is_some_and(|p| matches!(p.kind,
                RequestKind::Command | RequestKind::Reference | RequestKind::Feature)) {
            // Only the reply was undeliverable. Its operation status keeps an executed request from reading as failed.
            packet["status"] = packet["operation_status"].take();
        }
        let phase = packet["phase"].as_str();
        let finished = phase == Some("completed") || (phase.is_none()
            && matches!(packet["status"].as_str(), Some("failure" | "rejected")));
        if finished && packet["status"] != "accepted" {
            match result_code(&packet).as_deref() {
                Some("AUTHENTICATION_FAILED") => return Err("AUTHENTICATION_FAILED"),
                Some("SESSION_IDENTITY_MISMATCH") => return Err("SESSION_IDENTITY_MISMATCH"),
                Some("REQUEST_ID_NOT_INCREASING") => return Err("REQUEST_ID_NOT_INCREASING"),
                Some("UNSUPPORTED_VERSION") => return Err("UNSUPPORTED_VERSION"),
                _ => {}
            }
        }
        if self.discard_retired_read_reply(id, finished) { return Ok(()); }
        let status = packet["status"].as_str().ok_or("Malformed control result")?;
        let state = match (phase, status) {
            (Some("queued"), "accepted") => "queued",
            (Some("awaiting_interaction"), "pending-interaction") => "pending-interaction",
            (Some("completed"), "accepted" | "rejected" | "failure") => {
                if packet["outcome_unknown"].as_bool() == Some(true) { "outcome-unknown" } else { status }
            }
            (None, "rejected" | "failure") => status,
            _ => return Err("Malformed control result phase"),
        };
        let pending = self.pending.get(&id).ok_or("Unexpected control response")?;
        let pending_expired = pending.completion_expired;
        let observing = pending.kind == RequestKind::Observe;
        if pending_expired && !finished { return Ok(()); }
        if pending.kind == RequestKind::Geometry {
            if finished {
                if let Some(completion) = self.pending.remove(&id).unwrap().geometry {
                    let _ = completion.send(geometry::response(&packet));
                }
            }
            return Ok(());
        }
        if pending.presentation.is_some() {
            if finished {
                let mut delivery = self.pending.remove(&id).unwrap().presentation.unwrap();
                let schema = self.snapshot.structured_activity.as_ref().map_or(1, |cap| cap.schema());
                delivery.settle(delivery.request.response(&packet, schema));
            }
            return Ok(());
        }
        if pending.kind == RequestKind::Subscribe && finished {
            let was_front = self.completion_head().map(|(id, _)| id) == Some(id);
            self.pending.remove(&id);
            if was_front { self.restart_completion_clock(); }
            return self.subscription_reply(id, state, &packet);
        }
        if pending.kind == RequestKind::Subscribe && state == "pending-interaction" {
            return Err("Unexpected Runner event subscription interaction");
        }
        let cursor = self.observation_cursor(&packet);
        let sample = finished && state == "accepted" && (observing || pending.command.is_some()
            || pending.reference.is_some()) && (!packet["observation"].is_null() || packet["observation_unavailable"] == true);
        let ambiguous = sample && !self.awaiting_event_coverage()
            && (self.concurrent_sample(id, cursor)
                || id > self.observation_request_cutoff && self.older_issue_sample(&packet["observation"]));
        let superseded = ambiguous || id <= self.observation_request_cutoff || self.awaiting_event_coverage()
            || self.fenced_by_event(id, cursor);
        let operation_observation = finished && !superseded && state == "accepted"
            && (pending.command.is_some() || pending.reference.is_some())
            && (!packet["observation"].is_null() || packet["observation_unavailable"] == true);
        let mut observed = state == "accepted";
        if (observing && finished && !superseded) || operation_observation {
            let mut decode_error = None;
            if observed {
                if let Err(reason) = Self::apply_observation(&mut self.snapshot, &mut self.observed_at,
                    &packet["observation"], packet["observation_unavailable"] == true) {
                    observed = false;
                    decode_error = Some(format!("Hub request {id} observation decoding: {reason}"));
                }
            }
            if observed {
                if self.snapshot.observation.is_some() { self.snapshot.observation_failure = None; }
                self.snapshot.observation_serial += 1;
                self.observation_request_cutoff = id;
                if self.snapshot.observation.is_none() { self.snapshot.observation_current = false; }
            } else {
                let malformed = state == "accepted";
                self.snapshot.observation_failure = Some(ObservationFailure {
                    decode_error, request_id: id, status: if malformed { "failure" } else { status }.into(),
                    phase: phase.map(str::to_owned),
                    code: if malformed { Some("OBSERVATION_RECEIPT_UNVERIFIED".into()) } else { result_code(&packet) },
                });
                self.snapshot.observation_current = false;
            }
        }
        if observing && finished { self.snapshot.state = "ready".into(); }
        #[cfg(windows)]
        if finished {
            if let Some((request, completion)) = &pending.image {
                let result = self.image_capability.as_ref().ok_or_else(generated_images::Failure::unavailable)
                    .and_then(|cap| match request {
                        generated_images::Request::Locate { .. } =>
                            generated_images::locate_response(request, cap, &packet, state, &self.session),
                        _ => generated_images::response(request, cap, &packet, state),
                    });
                let _ = completion.send(result);
            }
        }
        if let Some(request) = &pending.feature {
            self.snapshot.features.response(id, request, state, finished, &packet)?;
        }
        let action_input_finished = finished && matches!(&pending.feature,
            Some(features::Request::Interaction(interaction::Request::Respond { .. })))
            && self.snapshot.features.results.iter().any(|r| r.id == id && r.state == "accepted")
            && matches!(packet["interaction_status"].as_str(), Some("completed" | "cancelled"));
        if let Err(reason) = self.snapshot.references.response(id, state, finished, &packet) {
            if let Some(result) = self.snapshot.references.results.iter_mut().find(|r| r.id == id) {
                result.state = if state == "rejected" { "rejected" }
                    else if result.operation == "references.list" { "failure" } else { "outcome-unknown" }.into();
                result.diagnostics.push(format!("Hub {} response decoding: {reason}", result.operation));
                result.code = result_code(&packet).or_else(|| Some("REFERENCE_RECEIPT_UNVERIFIED".into()));
            }
        }
        if finished && pending.feature.as_ref().and_then(features::Request::recovery_mutation).is_some() {
            // Successor hello is only identity evidence. Fresh observe reestablishes readiness
            // after the original request has delivered its verified final result.
            let recovered = self.snapshot.features.results.iter().any(|result| result.id == id
                && result.state == "accepted" && matches!(&result.reply,
                    Some(features::Response::Recovery(reply)) if reply.recovery_status.as_deref() == Some("recovered")));
            if self.snapshot.state == "connecting" || recovered {
                // Recovery receipts identify the workload, but do not carry effective session settings.
                self.observation_request_cutoff = self.next;
                self.schedule_observation();
            }
        }
        if let Some(result) = self.snapshot.results.iter_mut().find(|r| r.id == id) {
            result.state = state.into();
            result.phase = phase.map(str::to_owned);
            if finished {
                result.user_pause_status = (packet["user_pause_status"] == "pending").then(|| "pending".into());
                if result.command.trim() == "/report" {
                    result.issue_run_id = packet["issue_run_id"].as_str().map(str::to_owned);
                    result.report_id = packet["report_id"].as_str().map(str::to_owned);
                }
                result.execution_completed = packet["execution_completed"].as_bool();
                result.execution_outcome = packet["execution_outcome"].as_str().map(str::to_owned);
                result.accepted_work_group_ids = serde_json::from_value(packet["accepted_work_group_ids"].clone()).ok();
                result.group_results = serde_json::from_value(packet["group_results"].clone()).ok();
                result.task_operation = work::TaskOperation::read(&packet["task_operation"]);
                result.presentation_disposition = packet.get("presentation_disposition").cloned();
                result.owner_status = packet["owner_status"].as_str().filter(|status|
                    !status.is_empty() && status.len() <= 100 && status.bytes().all(|b|
                        b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')).map(str::to_owned);
                let acknowledgement = |field: &str| packet.get(field).filter(|value|
                    value.is_boolean() || value.as_i64().is_some()).cloned();
                result.stage = packet["stage"].as_str().map(str::to_owned);
                result.availability = packet["availability"].as_array().cloned();
                result.art = packet.get("art").filter(|art| art.is_object()).cloned();
                if state == "accepted" && result.owner_status.as_deref() == Some("SUCCESS") {
                    result.domains = serde_json::from_value(packet["domains"].clone()).ok();
                    result.concepts = packet.get("concepts").filter(|value| value.is_object()).cloned();
                    result.subjects = packet["subjects"].as_array().map(|rows| rows.iter()
                        .filter_map(|row| serde_json::from_value(row.clone()).ok()).collect());
                    result.publication_revision = packet["publication_revision"].as_str().map(str::to_owned);
                    result.outcome = packet["outcome"].as_str().map(str::to_owned);
                    result.user_input_required = packet["user_input_required"].as_bool();
                }
                result.changed = acknowledgement("changed");
                result.settings_change_count = acknowledgement("settings_change_count");
            }
            result.code = result_code(&packet);
            if finished {
                result.diagnostics = diagnostics(&packet);
                if let (Some(rows), Some(valid)) = (packet["subjects"].as_array(), &result.subjects) {
                    if rows.len() != valid.len() {
                        result.diagnostics.push("Invalid /subject row (id, label or registered)".into());
                    }
                }
            }
        }
        if finished {
            let was_front = self.completion_head().map(|(id, _)| id) == Some(id);
            self.pending.remove(&id);
            if was_front { self.restart_completion_clock(); }
        }
        else if state == "pending-interaction" { self.pending.get_mut(&id).unwrap().awaiting_interaction = true; }
        if action_input_finished {
            for request in self.pending.values_mut() {
                if request.feature.as_ref().is_some_and(|feature| matches!(feature,
                    features::Request::Recovery(recovery::Request::Adopt { .. }) | features::Request::WorkloadActions(_)
                    | features::Request::Language(_)
                    | features::Request::SessionConfig(session_config::Request::ConfirmReservation { .. }))) {
                    request.awaiting_interaction = false;
                    request.started = Instant::now();
                }
            }
        }
        if observed && ((observing && finished && !superseded) || operation_observation) {
            self.accepted_reply(cursor);
        }
        if observing && finished {
            self.observation_finished(id, observed, superseded);
            if observed && !superseded && self.snapshot.observation.is_some() {
                self.discover_capabilities(&packet["capabilities"]);
                self.discover_events(&packet["capabilities"]);
            }
        }
        if operation_observation && observed { self.complete_observation(); }
        if ambiguous { self.confirm_observation(); }
        if observing && finished && self.snapshot.observation.is_none() { self.retry_discovery(); }
        self.cancel_unknown_refresh();
        Ok(())
    }
    fn apply_observation(snapshot: &mut Snapshot, observed_at: &mut Option<Instant>, value: &Value,
        unavailable: bool) -> Result<(), String> {
        let observation = if unavailable || value["observation_unavailable"] == true {
            None
        } else {
            Some(features::decode(value)?)
        };
        *observed_at = observation.as_ref().map(|_| Instant::now());
        snapshot.unavailable_operations = if observation.is_none() {
            value["task_operations"].as_array().map(|items| items.iter().filter_map(work::TaskOperation::read).collect())
        } else { None };
        snapshot.observation = observation;
        snapshot.activity = Activity::read(value);
        Ok(())
    }

    fn discover_capabilities(&mut self, capabilities: &Value) {
        self.snapshot.references.capability = references::Capability::read(&capabilities["references"]);
        self.snapshot.references.removal_capability = references::RemovalCapability::read(&capabilities["reference_removal"]);
        self.snapshot.references.media_capability = references::MediaCapability::read(&capabilities["reference_media_selection"]);
        self.snapshot.features.discover(capabilities);
        self.snapshot.structured_activity = presentation::activity::capability(&capabilities["structured_activity"]);
        self.snapshot.activity_presentation_seconds = presentation::activity::presentation_seconds(
            &capabilities["activity_presentation"]);
        self.snapshot.presentation_supported = presentation::supported(&capabilities["presentation"]);
        self.snapshot.presentation_reference_context_version =
            (capabilities["presentation"]["reference_context_version"] == 1).then_some(1);
        self.snapshot.presentation_content = self.snapshot.presentation_supported
            && capabilities["presentation"]["types"].as_array().is_some_and(|types|
                types.contains(&json!("content")));
        #[cfg(windows)] {
            self.image_capability = generated_images::Capability::read(&capabilities["generated_images"]);
            self.snapshot.generated_images_supported = self.image_capability.is_some();
            self.snapshot.generated_image_inventory = self.image_capability.as_ref()
                .and_then(|_| generated_images::InventoryCapability::read(&capabilities["generated_image_inventory"]));
            self.snapshot.generated_image_files = self.image_capability.as_ref()
                .and_then(|_| generated_images::FileCapability::read(&capabilities["generated_image_files"]));
        }
    }
    #[cfg(test)]
    fn public_snapshot(&self) -> Snapshot {
        let mut snapshot = self.snapshot.clone();
        snapshot.observation_age_ms = self.observed_at.map(|time| time.elapsed().as_millis() as u64);
        snapshot
    }
    fn completion_head(&self) -> Option<(u64, &Pending)> {
        self.pending.iter().find(|(_, p)| !matches!(p.kind, RequestKind::Presentation | RequestKind::Geometry)
            && !p.completion_expired)
            .map(|(&id, pending)| (id, pending))
    }
    fn restart_completion_clock(&mut self) {
        if let Some((id, _)) = self.completion_head() {
            self.pending.get_mut(&id).unwrap().started = Instant::now();
        }
    }
    fn expired(&self) -> bool {
        // The queued acknowledgement does not indicate when Runner starts processing.
        self.completion_head().is_some_and(|(id, pending)| !pending.awaiting_interaction
            && !(pending.kind == RequestKind::Observe && self.snapshot.state == "connecting"
                && !self.timed_event_observation(id))
            && pending.started.elapsed() > pending.feature.as_ref().map_or(COMPLETION_TIMEOUT, |r| r.wait_limit()))
    }
    fn expire_completion(&mut self) -> bool {
        if !self.expired() { return false; }
        let (id, pending) = self.completion_head().unwrap();
        const CODE: &str = "CONTROL_COMPLETION_TIMEOUT";
        if pending.kind == RequestKind::Observe && id > self.observation_request_cutoff
            && !self.fenced_by_event(id, None) {
            self.retry_discovery();
            self.snapshot.observation_current = false;
            self.snapshot.observation_failure = Some(ObservationFailure {
                decode_error: None, request_id: id, status: "timeout".into(), phase: None, code: Some(CODE.into()),
            });
        }
        if self.retire_timed_event_read(id) {
            self.pending.remove(&id);
            self.restart_completion_clock();
            return true;
        }
        for (state, code) in self.snapshot.results.iter_mut().filter(|r| r.id == id).map(|r| (&mut r.state, &mut r.code))
            .chain(self.snapshot.references.results.iter_mut().filter(|r| r.id == id).map(|r| (&mut r.state, &mut r.code)))
            .chain(self.snapshot.features.results.iter_mut().filter(|r| r.id == id).map(|r| (&mut r.state, &mut r.code))) {
            *state = "outcome-unknown".into();
            *code = Some(CODE.into());
        }
        // A timeout settles the local wait. Runner still owns the original request.
        let pending = self.pending.get_mut(&id).unwrap();
        pending.completion_expired = true;
        #[cfg(windows)]
        if let Some((_, completion)) = pending.image.take() {
            let _ = completion.send(Err(generated_images::Failure::unavailable()));
        }
        self.restart_completion_clock();
        true
    }
    fn disconnect(&mut self, detail: &str) {
        let unverified = self.connection.is_none();
        self.snapshot.control_failure = Some(match detail {
            "Runner control pipe disconnected" => "CONTROL_PIPE_CLOSED",
            "Runner control read failed" => "CONTROL_READ_FAILED",
            "Runner control write failed" => "CONTROL_WRITE_FAILED",
            "Runner control closed" => "CONTROL_CLOSED",
            "AUTHENTICATION_FAILED" | "SESSION_IDENTITY_MISMATCH" | "REQUEST_ID_NOT_INCREASING"
                | "UNSUPPORTED_VERSION" => detail,
            "Runner control response identity mismatch" | "Recovery successor identity mismatch"
                | "Runner control identity did not match the created process" => "CONTROL_IDENTITY_MISMATCH",
            "Unexpected control response" => "CONTROL_CORRELATION_FAILED",
            "Runner control frame exceeded v1 limit" => "CONTROL_INVALID_FRAME",
            reason if reason.starts_with("Malformed Runner control response") => "CONTROL_INVALID_FRAME",
            _ => "CONTROL_PROTOCOL_FAILED",
        }.into());
        self.close_event_delivery();
        self.snapshot.state = "disconnected".into();
        self.snapshot.detail = Some(if unverified {
            format!("{detail}. The installed Runner launch entry must retain the inherited control pipes in the created process before Hub can connect.")
        } else { detail.into() });
        for result in &mut self.snapshot.results {
            if self.pending.contains_key(&result.id) { result.state = "outcome-unknown".into(); }
        }
        self.snapshot.references.disconnect();
        self.snapshot.features.disconnect(self.pending.iter().filter(|(_, p)| p.kind == RequestKind::Feature)
            .map(|(id, p)| (*id, self.written_bytes <= p.wire_start)));
        self.snapshot.generated_images_supported = false;
        self.snapshot.terminal_geometry_supported = false;
        self.snapshot.terminal_geometry_recovery_supported = false;
        for pending in self.pending.values_mut() {
            if let Some(delivery) = &mut pending.presentation {
                delivery.settle(Err("Presentation transport disconnected; coverage is unverified".into()));
            }
        }
        #[cfg(windows)] {
            self.image_capability = None;
            self.snapshot.generated_image_files = None;
            self.snapshot.generated_image_inventory = None;
            for pending in self.pending.values() {
                if let Some((_, completion)) = &pending.image { let _ = completion.send(Err(generated_images::Failure::unavailable())); }
            }
        }
        self.pending.clear();
    }
}

fn mask_diagnostic(text: &mut String) {
    static SECRET: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        let quoted = r#""(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)"#;
        let value = format!(r#"(?:{quoted}|[^\s,;"'][^\s,;]*)"#);
        let assignment = r#"["']?[ \t]*[:=][ \t]*"#;
        let pair = format!(r#"[^\s=;,"']+[ \t]*=[ \t]*{value}?"#);
        regex::Regex::new(&format!(
            r"(?i)(cookie{assignment})(?:{pair}(?:[ \t]*;[ \t]*{pair})*|{value})|((?:password|token|api[_-]?key|secret|authorization){assignment}(?:(?:bearer|basic)[ \t]+)?|bearer[ \t]+){value}|sk-[a-z0-9_-]{{16,}}"
        )).unwrap()
    });
    if let std::borrow::Cow::Owned(masked) = SECRET.replace_all(text, "$1$2[redacted]") {
        *text = masked;
    }
}

const DIAGNOSTIC_FIELDS: &[&str] = &["messages", "message", "failure_detail", "actual_result",
    "expected_result", "recommended_next_action", "work_blocker", "work_next_command",
    "diagnostics", "diagnostic", "detail", "path", "relevant_path", "exception_type",
    "codes", "operation", "step", "failed_step"];

// Mask before the same fields reach both the ordered causes and typed feature replies.
fn mask_diagnostic_fields(packet: &mut Value) {
    match packet {
        Value::String(text) => mask_diagnostic(text),
        Value::Array(items) => items.iter_mut().for_each(mask_diagnostic_fields),
        Value::Object(fields) => {
            for key in DIAGNOSTIC_FIELDS.iter().copied().chain([
                "results", "secondary_diagnostics", "task_operation", "warning", "plan", "errors", "reason",
                "child_reason", "retained_reason", "first_unproven_effect", "expected_condition",
                "reissue_diagnostics", "group_results",
            ]) {
                if let Some(value) = fields.get_mut(key) {
                    mask_diagnostic_fields(value);
                }
            }
        }
        _ => {}
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct GroupResult {
    work_group_id: String,
    issue_run_id: Option<String>,
    resume_target: Option<String>,
    status: Option<String>,
    live_resume_outcome: Option<String>,
    failure_code: Option<String>,
    actual_result: Option<String>,
    recommended_next_action: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct GroupResume {
    issue_run_id: String,
    state_revision: u64,
    groups: Vec<ResumeOffer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    group_results: Option<Vec<GroupResult>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct ResumeOffer {
    work_group_id: String,
    generation: u64,
    target: String,
    state: String,
}

fn group_resume<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<GroupResume>, D::Error> {
    let mut sample = Value::deserialize(d)?;
    mask_diagnostic_fields(&mut sample);
    Ok(serde_json::from_value(sample).ok())
}

fn diagnostics(packet: &Value) -> Vec<String> {
    let mut lines = Vec::new();
    let primary = result_code(packet);
    for field in ["code", "failure_code", "error_code"].into_iter().chain(DIAGNOSTIC_FIELDS.iter().copied()) {
        let value = &packet[field];
        let items = value.as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(value));
        for text in items.iter().filter_map(Value::as_str).filter(|s| !s.is_empty()) {
            if field.ends_with("code") && (!valid_code(text) || primary.as_deref() == Some(text)) { continue; }
            lines.push(text.to_owned());
        }
    }
    if let Some(items) = packet["secondary_diagnostics"].as_array() {
        for item in items {
            lines.extend(result_code(item));
            lines.extend(diagnostics(item));
        }
    }
    lines
}

fn valid_code(code: &str) -> bool {
    !code.is_empty() && code.len() <= 100 && code.bytes().all(|b|
        b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

fn result_code(packet: &Value) -> Option<String> {
    ["code", "failure_code", "error_code"].iter().filter_map(|key| packet[*key].as_str())
        .find(|code| valid_code(code)).map(str::to_owned)
}

#[cfg(test)]
#[path = "control_tests.rs"]
mod tests;
