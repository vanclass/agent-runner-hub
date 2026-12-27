
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RunnerInstallation } from './runnerInstallation';
import type { HubLanguage } from './preferences';

export const managementWindow = 'project-management';
export const managementAppearanceEvent = 'project-management-appearance';
export const managementDestinationEvent = 'project-management-destination';
export type ProjectScreen = 'management' | RegistrationKind;
export type ManagementDestination = { page: ProjectScreen | 'godot' } |
  { page: 'operations'; operationId?: string; completedAt?: string } | { page: 'diagnostic'; requestNoticeId: string };
export const projectManagementAvailable = () => isTauri() && navigator.userAgent.includes('Windows') &&
  typeof (window as Window & { __TAURI_INTERNALS__?: { transformCallback?: unknown } })
    .__TAURI_INTERNALS__?.transformCallback === 'function';

export type Appearance = { language: HubLanguage; theme: 'light' | 'black' };
export type ProjectIdentity = { owner: 'Workspace' } |
  { owner: 'Project'; project: string; registration_id?: string | null };
export const projectKey = (item: ProjectIdentity) => item.owner === 'Workspace'
  ? 'Workspace' : JSON.stringify([item.owner, item.project, item.registration_id ?? null]);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Diagnostic = { failure_code?: string; failure_reason?: string; guidance?: string; operation?: string;
  actual_result?: Json; recommended_next_action?: Json; details?: Json };
export type ManagementResponse<T> = { type: 'response'; id: string; outcome: string; result?: T; diagnostic?: Diagnostic };
export type ProjectAdmission<T> = ManagementResponse<T> & {
  workerId: number; jobId: string; methods?: string[]; settled?: Promise<ProjectCompletion<T>>;
};
export type ManagementFailure = { kind: 'startup' | 'transport' | 'process_exit' | 'shutdown' | 'request' | 'cancelled';
  detail: string; request_id?: string; unsent?: boolean };
export type ManagementEvent = {
  protocol: 'runner.management.v1'; domain: 'project'; type: 'event'; event: string;
  draft_id?: string | null; operation_id?: string | null; interaction_id?: string | null; activity_id?: string;
  outcome?: string; label?: string; message?: string; diagnostic?: Diagnostic;
  next_action?: string; requirement?: { kind: string; [key: string]: Json }; operation?: Operation;
  stage?: string; labels?: string[]; elapsed_seconds?: number; observation?: Json;
  action?: string; project?: string | null;
  boundary?: string; evidence?: Json;
};
export type ProjectUpdateSettlement = Pick<ManagementEvent, 'protocol' | 'domain' | 'type' | 'diagnostic'> & {
  event: 'project_update_settled'; operation_id: string; project: string; operation: 'project_update';
  state: string; outcome: string; completed_at: string;
};
export type ManagementNotice<T> =
  { kind: 'event'; workerId: number; record: T } |
  { kind: 'failure'; workerId: number; failure: ManagementFailure } | { kind: 'drained' } |
  { kind: 'update_watch_failure'; workerId: number; detail: string };
export function subscribeProjectManagement<T = ManagementEvent>(receive: (notice: ManagementNotice<T>) => void) {
  return listen<ManagementNotice<T>>('project-management-event', event => receive(event.payload));
}
export function showProjectManagement(installation: RunnerInstallation, appearance: Appearance,
  destination?: ManagementDestination, activate = false) {
  return invoke<void>('project_management_open', { root: installation.root, appearance, destination, activate });
}
export const readManagementDestination = () => invoke<ManagementDestination | undefined>('project_management_destination');
export const setManagementTitle = (title: string, language: HubLanguage) =>
  invoke<void>('project_management_set_title', { title, language });
export function syncProjectManagementAppearance(appearance: Appearance) {
  return invoke('project_management_appearance', { appearance });
}
export const readManagementAppearance = () => invoke<Appearance>('project_management_appearance');

export type Field = {
  id: string; type: string; value?: Json; effective_value?: Json; choices?: Json[] | null;
  protected?: boolean; editable?: boolean; optional?: boolean;
  continuation?: string;
  dependencies?: { parent_setting: string; requires: string[]; conflicts: string[];
    exclusive: boolean; creation_only: boolean } | null;
};
export type Validation = {
  state: 'unperformed' | 'success' | 'empty' | 'required_action' | 'failed' | 'unverified' | 'cancelled';
  reason?: string | null;
  acquisition_available?: boolean;
};
export type SettingsEntry = {
  id: string; parent_id: string | null; kind: string; label: string; description?: string;
  interaction: 'disclosure' | 'acquire' | 'navigate' | 'action' | 'information';
  acquire_action_id?: string; validation?: Validation;
  semantic_label?: string; state_text?: string; expanded?: boolean | null; boolean_value?: boolean | null;
  enabled: boolean; selected?: boolean | null; choice?: Json; field?: Field;
  selection?: PathSelection; registration_id?: string | null;
  recovery_draft_id?: string | null; recovery_attempt_id?: string | null;
  structure?: 'single' | 'multi'; repository_id?: string; settings_generation?: string;
};
export type PathSelection = {
  kind: 'directory' | 'file'; continuation: string; invoke_actions: string[];
  initial_directory?: string | null; root_directory?: string | null; format?: string; field_id?: string;
  runner_create_directory?: boolean; protected_contents?: boolean;
};
export type UserAction =
  | { kind: 'input'; continuation: string; types: string[]; setting_id: string; prompt: string; protected: boolean;
      required: boolean; empty_allowed: boolean; blank_behavior?: string; consumer_precondition?: string;
      accepted_value?: Json; required_fields?: string[]; path_lists?: string[] }
  | { kind: 'confirmation'; continuation: string; action: string; target: Json; consequences: Json[]; choices: string[] }
  | { kind: 'open_url'; url: string }
  | { kind: 'ssh_readiness'; continuation: string; choices: string[]; evidence: Json; public_key?: string };
export type SettingsView = {
  workerId: number;
  draft_id: string; screen: string; path: string[]; interaction_id?: string | null; review_id?: string;
  operation_id?: string; review?: Json; busy: boolean; closed: boolean; entries: SettingsEntry[];
  language?: HubLanguage; breadcrumb_labels?: string[]; review_labels?: Record<string, string>;
  guidance?: string; validation?: Validation; diagnostic?: Diagnostic;
  presentation_diagnostics?: Diagnostic[];
  component_currency?: { state: 'unavailable'; diagnostic: Diagnostic };
  unchanged?: boolean;
  user_action?: UserAction;
  execution?: { continuation: string; review_id: string; account_required: boolean;
    accounts_method: string; conflict_role?: string };
  recovery?: { draft_revision?: Json; request_id?: string; state?: string; owner_presence?: string;
    cancellation_requested?: boolean };
  cancellation?: { kind: string; continuation: 'settings.cancel_action'; interaction_id: string } | null;
};

export function settingsCancellation(view: SettingsView, interactionId: string | null | undefined) {
  const action = view.cancellation;
  return !view.closed && !view.operation_id && interactionId && view.interaction_id === interactionId &&
    action?.interaction_id === interactionId && action.continuation === 'settings.cancel_action' ? action : undefined;
}
export type RegistrationCompletion = {
  operation_id: string; operation: Exclude<RegistrationKind, 'unlink'>; project_id: string; phase_id: string;
};
export function isSettingsApply(operation: string) {
  return operation === 'settings_apply' || operation === 'workspace_components';
}

export type Operation = {
  owner?: ProjectIdentity['owner'];
  request_id: string; project?: string; registration_id?: string | null; operation: string; state: string; outcome?: string;
  sequence?: number; accepted_at?: string | null; started_at?: string | null; completed_at?: string | null;
  owner_presence?: string; cancellation_requested?: boolean;
  terminal: boolean; cancellable?: boolean; diagnostic?: Diagnostic;
  presentation_diagnostic?: Diagnostic;
  presentation_diagnostics?: Diagnostic[];
  operation_id?: string; draft_id?: string; action?: string; elapsed_seconds?: number;
  stage?: string; last_progress?: ManagementEvent; last_checkpoint?: ManagementEvent;
  completion?: RegistrationCompletion;
  result?: Json; recovery?: Json; evidence?: { boundary: string; payload: Json }[];
  remaining?: Json; completed_effect_ids?: string[]; remaining_effect_ids?: string[];
};

export type RegistrationKind = 'new' | 'link' | 'unlink';
export type RegistrationPhase = {
  id: string; label: string; current: boolean; visited: boolean; complete: boolean; available: boolean;
};
export type RegistrationCapabilities = {
  kinds: RegistrationKind[]; refreshable_kinds: RegistrationKind[];
  recovery?: { method: string; kinds: RegistrationKind[]; screen: string; refresh_method: string };
  navigation?: { method: string; kinds: RegistrationKind[] };
  field_edit?: { method: string; kinds: RegistrationKind[] };
};
type RegistrationRecoveryRecord = {
  name?: string | null; identity?: string; diagnostic?: Diagnostic;
};
export type RegistrationView = {
  workerId: number;
  kind: RegistrationKind; intent: RegistrationKind; operation: RegistrationKind;
  draft_id: string; interaction_id: string; operation_id?: string;
  inputIdentity?: string; unavailable?: boolean;
  screen: string; title?: string; phase?: string; project_id?: string; project_folder?: string | null; directory?: string | null;
  recovery_inventory?: {
    drafts?: RegistrationRecoveryRecord[]; attempts?: RegistrationRecoveryRecord[];
    diagnostics: { diagnostic?: Diagnostic }[];
  };
  recovery_projection_unavailable?: boolean; presentation_diagnostic?: Diagnostic;
  restoredEntry?: Pick<SettingsEntry, 'label' | 'description'>;
  busy: boolean; closed: boolean; entries: SettingsEntry[]; guidance?: string; validation?: Validation;
  navigation?: { method: string; phases: RegistrationPhase[] };
  back_available?: boolean; selection_executes?: boolean; refresh_available?: boolean; consequences?: Json[];
  review_id?: string; review?: Json; recovery?: Json; result?: Json;
  language?: HubLanguage; review_labels?: Record<string, string>;
  diagnostic?: Diagnostic; user_action?: UserAction;
};
export type RegistrationAccepted = Pick<RegistrationView, 'draft_id' | 'interaction_id'> & { operation_id: string };

export type ProjectCompletion<T> = {
  workerId: number; response: ManagementResponse<T>; operation?: Operation; draft?: SettingsView | RegistrationView;
  interaction?: ManagementEvent; methods?: string[]; followFailure?: ManagementFailure;
};
export type ProjectJobUpdate<T = unknown> = { kind: 'queued' } | { kind: 'assigned'; workerId: number } |
  { kind: 'accepted' | 'progress'; workerId: number; response: ManagementResponse<T> };
export const draftKey = (worker: number, draft: string) => JSON.stringify([worker, draft]);
export const registrationKey = (worker: number, operation: string) => JSON.stringify([worker, operation]);
export const projectJobId = () => crypto.randomUUID();
export const projectOperationId = (jobId: string) => 'project-management:' + jobId;
export const cancelQueuedProject = (jobId: string) => invoke<boolean>('project_management_cancel', { jobId });
export const releaseProjectOrder = (workerId: number, orderId: string) =>
  invoke<void>('project_management_release_order', { workerId, orderId });
export const continueProject = (jobId: string, workerId: number, method: string, params: Record<string, unknown>) =>
  invoke<ManagementResponse<SettingsView> | null>('project_management_continue', { jobId, workerId, method, params });

const requests = new Set<Promise<unknown>>();
export const projectRequestsSettled = () => Promise.allSettled(requests);

export async function managementRequest<T>(method: string, params: Record<string, unknown> = {},
  workerId?: number, jobId: string = projectJobId(), observe?: (update: ProjectJobUpdate<T>) => void,
  presentation?: { operationId: string }): Promise<ProjectAdmission<T>> {
  const updates = new Channel<ProjectJobUpdate<T>>();
  let admit!: (reply: ProjectAdmission<T>) => void;
  const admission = new Promise<ProjectAdmission<T>>(resolve => { admit = resolve; });
  let settled: Promise<ProjectCompletion<T>>;
  let finished = false;
  updates.onmessage = update => {
    if (finished) return;
    if (update.kind === 'accepted') admit({ ...update.response, jobId, workerId: update.workerId, settled });
    observe?.(update);
  };
  settled = invoke<ProjectCompletion<T>>('project_management_submit', { method, params, workerId, jobId, presentation, updates });
  requests.add(settled);
  const complete = settled.then(value => ({
    ...value.response, jobId, workerId: value.workerId, methods: value.methods,
    // Tauri delivers channel updates and command replies independently.
    settled: value.response.outcome === 'accepted' || value.draft || value.interaction || value.followFailure
      ? settled : undefined,
  })).finally(() => { finished = true; requests.delete(settled); });
  return Promise.race([admission, complete]);
}
