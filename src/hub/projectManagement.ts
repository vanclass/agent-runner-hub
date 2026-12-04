
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RunnerInstallation } from './runnerInstallation';
import type { HubLanguage } from './preferences';

export const managementWindow = 'project-management';
export const managementAppearanceEvent = 'project-management-appearance';
export const managementDestinationEvent = 'project-management-destination';
export type ProjectScreen = 'management' | 'new' | 'link' | 'reconnect' | 'unlink';
export type ManagementDestination = { page: ProjectScreen } |
  { page: 'operations'; operationId?: string } | { page: 'diagnostic'; requestNoticeId: string };
export const projectManagementAvailable = () => isTauri() && navigator.userAgent.includes('Windows') &&
  typeof (window as Window & { __TAURI_INTERNALS__?: { transformCallback?: unknown } })
    .__TAURI_INTERNALS__?.transformCallback === 'function';

export type Appearance = { language: HubLanguage; theme: 'light' | 'black' };
export type ProjectIdentity = { owner: 'Workspace' } |
  { owner: 'Project'; project: string; registration_id?: string | null };
export const projectKey = (item: ProjectIdentity) => item.owner === 'Workspace'
  ? 'Workspace' : JSON.stringify([item.owner, item.project, item.registration_id ?? null]);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Diagnostic = { failure_code?: string; actual_result?: Json; recommended_next_action?: Json; details?: Json };
export type ManagementResponse<T> = { type: 'response'; id: string; outcome: string; result?: T; diagnostic?: Diagnostic };
export type ManagementFailure = { kind: 'startup' | 'transport' | 'process_exit' | 'shutdown' | 'request';
  detail: string; request_id?: string; unsent?: boolean };
export type ManagementEvent = {
  protocol: 'runner.project-management.v1'; type: 'event'; event: string;
  draft_id?: string | null; operation_id?: string | null; interaction_id?: string | null; activity_id?: string;
  outcome?: string; label?: string; message?: string; diagnostic?: Diagnostic;
  next_action?: string; requirement?: { kind: string; [key: string]: Json }; operation?: Operation;
  stage?: string; labels?: string[]; elapsed_seconds?: number; observation?: Json;
  action?: string; project?: string | null;
  boundary?: string; evidence?: Json;
};
export type ManagementNotice =
  { kind: 'event'; record: ManagementEvent } | { kind: 'failure'; failure: ManagementFailure } | { kind: 'drained' };
export function subscribeProjectManagement(receive: (notice: ManagementNotice) => void) {
  return listen<ManagementNotice>('project-management-event', event => receive(event.payload));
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
export const connectProjectManagement = () => invoke<string[]>('project_management_connect');
// Additional Runner management methods share the same ready/method and response envelope.
export const managementRequest = <T>(method: string, params: Record<string, unknown> = {}) =>
  invoke<ManagementResponse<T>>('project_management_request', { method, params });

export type Field = {
  id: string; type: string; value?: Json; choices?: Json[]; protected?: boolean; editable: boolean;
  dependencies?: { parent_setting: string; requires: string[]; conflicts: string[];
    exclusive: boolean; creation_only: boolean } | null;
};
export type SettingsEntry = {
  id: string; parent_id: string | null; kind: string; label: string; description?: string;
  state_text?: string; enabled: boolean; selected?: boolean | null; choice?: Json; field?: Field;
};
export type UserAction =
  | { kind: 'input'; continuation: string; types: string[]; setting_id: string; prompt: string; protected: boolean;
      required: boolean; empty_allowed: boolean; blank_behavior?: string; consumer_precondition?: string;
      accepted_value?: Json }
  | { kind: 'confirmation'; continuation: string; action: string; target: Json; consequences: Json[]; choices: string[] }
  | { kind: 'open_url'; url: string }
  | { kind: 'ssh_readiness'; continuation: string; choices: string[]; evidence: Json; public_key?: string };
export type SettingsView = {
  draft_id: string; screen: string; path: string[]; interaction_id?: string | null; review_id?: string;
  operation_id?: string; review?: Json; busy: boolean; closed: boolean; entries: SettingsEntry[];
  guidance?: string; diagnostic?: Diagnostic; user_action?: UserAction;
};
export type Operation = {
  request_id: string; project?: string; registration_id?: string | null; operation: string; state: string; outcome?: string;
  sequence?: number; accepted_at?: string | null; started_at?: string | null; completed_at?: string | null;
  terminal: boolean; cancellable?: boolean; diagnostic?: Diagnostic;
  operation_id?: string; draft_id?: string; action?: string; elapsed_seconds?: number;
  stage?: string; last_progress?: ManagementEvent; last_checkpoint?: ManagementEvent;
  result?: Json; recovery?: Json; evidence?: { boundary: string; payload: Json }[];
  remaining?: Json; completed_effect_ids?: string[]; remaining_effect_ids?: string[];
};

export type RegistrationKind = 'new' | 'link' | 'unlink';
export type RegistrationView = {
  kind: RegistrationKind; draft_id: string; interaction_id: string; operation_id?: string;
  inputIdentity?: string; unavailable?: boolean;
  screen: string; phase?: string; project_id?: string; directory?: string;
  busy: boolean; closed: boolean; entries: SettingsEntry[]; guidance?: string;
  back_available?: boolean; selection_executes?: boolean; consequences?: Json[];
  review_id?: string; review?: Json; recovery?: Json; result?: Json;
  diagnostic?: Diagnostic; user_action?: UserAction;
};
export type RegistrationAccepted = Pick<RegistrationView, 'draft_id' | 'interaction_id'> & { operation_id: string };
