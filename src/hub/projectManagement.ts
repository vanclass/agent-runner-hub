
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RunnerInstallation } from './runnerInstallation';
import type { HubLanguage } from './preferences';

export const managementWindow = 'project-management';
export const managementAppearanceEvent = 'project-management-appearance';
export const projectManagementAvailable = () => isTauri() && navigator.userAgent.includes('Windows');

export type Appearance = { language: HubLanguage; theme: 'light' | 'black' };
export type ProjectIdentity = { owner: 'Workspace' } |
  { owner: 'Project'; project: string; registration_id?: string | null };
export const projectKey = (item: ProjectIdentity) => item.owner === 'Workspace'
  ? 'Workspace' : JSON.stringify([item.owner, item.project, item.registration_id ?? null]);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Diagnostic = { failure_code?: string; actual_result?: Json; recommended_next_action?: Json; details?: Json };
export type ManagementResponse<T> = { type: 'response'; id: string; outcome: string; result?: T; diagnostic?: Diagnostic };
export type ManagementFailure = { kind: 'startup' | 'transport' | 'process_exit' | 'shutdown' | 'request';
  detail: string; request_id?: string };
export type ManagementEvent = {
  protocol: 'runner.project-management.v1'; type: 'event'; event: string;
  draft_id?: string | null; operation_id?: string | null; interaction_id?: string | null; activity_id?: string;
  outcome?: string; label?: string; message?: string; diagnostic?: Diagnostic;
  next_action?: string; requirement?: { kind: string; [key: string]: Json }; operation?: Operation;
};
export type ManagementNotice =
  { kind: 'event'; record: ManagementEvent } | { kind: 'failure'; failure: ManagementFailure };
export function subscribeProjectManagement(receive: (notice: ManagementNotice) => void) {
  return listen<ManagementNotice>('project-management-event', event => receive(event.payload));
}
export function showProjectManagement(installation: RunnerInstallation, appearance: Appearance) {
  return invoke<void>('project_management_open', { root: installation.root, appearance });
}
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
};
export type SettingsEntry = {
  id: string; parent_id: string | null; kind: string; label: string; description?: string;
  state_text?: string; enabled: boolean; selected?: boolean | null; choice?: Json; field?: Field;
};
export type UserAction =
  | { kind: 'input'; continuation: string; types: string[]; setting_id: string; prompt: string; protected: boolean;
      required: boolean; empty_allowed: boolean; blank_behavior?: string; consumer_precondition?: string }
  | { kind: 'confirmation'; continuation: string; action: string; target: Json; consequences: Json[]; choices: string[] }
  | { kind: 'open_url'; url: string };
export type SettingsView = {
  draft_id: string; screen: string; path: string[]; interaction_id?: string | null; review_id?: string;
  operation_id?: string; review?: Json; busy: boolean; closed: boolean; entries: SettingsEntry[];
  guidance?: string; diagnostic?: Diagnostic; user_action?: UserAction;
};
export type Operation = {
  request_id: string; project?: string; operation: string; state: string; outcome?: string;
  terminal: boolean; cancellable?: boolean; diagnostic?: Diagnostic;
};
