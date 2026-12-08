import { invoke } from '@tauri-apps/api/core';
import { listen, emitTo } from '@tauri-apps/api/event';
import type { Appearance, Diagnostic, Json, ManagementResponse } from './projectManagement';
import type { RunnerInstallation } from './runnerInstallation';
import { errorText, type MessageKey } from './i18n';
import { record, type InteractionAction, type StructuredInteraction } from './runnerConfigContract';

export const workloadWindow = 'workload-management';
export const workloadResultEvent = 'workload-management-result';
export const kinds = ['direct-run', 'task-run', 'issue_runs', 'subagent-run', 'runner-session'] as const;
export type Kind = typeof kinds[number];
export type Action = 'recover' | 'reissue' | 'settle';
export const actionOperations = { recover: 'recovery.adopt', reissue: 'workload.reissue', settle: 'workload.settle' } as const;
export type WorkloadOperation = typeof actionOperations[Action];
export type WorkloadDelivery = { operation: WorkloadOperation; fields: Record<string, Json> };
export type WorkloadActionStart = { id: string; candidate: Candidate; action: Action };
export type WorkloadActionInput = { id: string; interactionId: string; input: InteractionAction };
export type WorkloadActionUpdate = { id: string; stage: 'allocating' | 'running' | 'confirmation' | 'finished';
  runner?: string; requestId?: number; interaction?: StructuredInteraction; outcome?: string;
  diagnostic?: Diagnostic; result?: Json };
export const workloadActionStart = 'workload-action-start';
export const workloadActionInput = 'workload-action-input';
export const workloadActionUpdate = 'workload-action-update';
export const mainWindow = { kind: 'WebviewWindow', label: 'main' } as const;
export const workloadActionWindow = { kind: 'WebviewWindow', label: workloadWindow } as const;
export type Page = 'manage' | 'export' | 'cleanup' | Action;
export type DiscoveryFilter = 'history' | Action | 'cleanup';
export type ExportSelection = { selector: Selector & { workload: Identity } }
  | { scope: { kind: 'task-run'; project: Target }; taskNumber: string; repositoryNamespace: string; workloadId: string };
export function exportSelectionLabel(selection: ExportSelection) {
  if ('taskNumber' in selection) return `${selection.scope.project.project} #${selection.taskNumber}`;
  const { workload, scope } = selection.selector;
  return scope.kind === 'subagent-run' ? `${scope.role_id} / ${workload.identity}` : workload.identity;
}
export type ExportRequest = { id: string; selection: ExportSelection; sourceTabName: string };
export type Destination = { page: Page };
export type Target = { owner: 'Workspace' | 'Project'; project: string | null };
export type Scope = { kind: Kind; project?: Target; role_id?: string };
export type Identity = { kind: Kind; identity: string; [field: string]: Json };
export type Selector = { scope: Scope; workload?: Identity };
export type Catalog = { kinds: { kind: Kind; cleanup: boolean; bulk_cleanup?: boolean }[]; roles: { role_id: string; name: string }[];
  export_folder: string };
export type InventoryRow = { workload: Identity; title: string; origin?: Target | null; folder: string;
  last_used?: string | null; classification: string | null; classification_evidence?: Json;
  reservation?: string | null; actions: string[]; tag?: string | null };
export type Candidate = { workload: Identity | null; title: string; origin?: Target | null; eligible: boolean;
  reference?: Json; selection?: Json; display?: Json; delivery?: WorkloadDelivery | null;
  unavailable?: { code?: string; reason?: string; status?: string } | null };
export type Inventory = { rows: InventoryRow[]; complete: boolean; failures: Json; omitted_failures: number;
  bulk_cleanup: string[]; cancel_project_waiting: boolean };
export type Candidates = { rows: Candidate[]; complete: boolean; diagnostics: Json; code?: string };
export type Reservation = { workload: Identity; state: string; position?: number; can_cancel: boolean };
export type ExportPlan = { base_archive: string; export_folder: string; collision: boolean; strategies: string[] };
export type SourceCleanupOutcome = {
  resource: 'discussion' | 'git_source';
  status: 'removed' | 'already_absent' | 'retained' | 'not_evaluated' | 'failure';
  code: string;
  details: [string, string][];
  recommended_action?: string;
};
export type Effect = { status: string; workload?: Identity | null; archive?: string; failure_code?: string; recommended_action?: string;
  primary_removed?: boolean; secondary_outcomes?: SourceCleanupOutcome[];
  included_count?: number; skipped_count?: number; [field: string]: Json | undefined };
export type Operation = { operation_id: string; kind: string; state: string; can_cancel?: boolean; position?: number;
  total?: number; completed?: number; result?: Effect; results?: Effect[]; discovery_complete?: boolean };
export type WorkloadResultNotice = { method: string; outcome: string; code?: string; archive?: string;
  operationId?: string; requestId?: string; sourceTabName?: string; deliveryId?: string };
export type WorkloadLink = { id: number; methods: string[] };
export type Connection = WorkloadLink & { catalog: Catalog };
export type WorkloadChange =
  | { kind: 'removed'; identities: ReadonlySet<string> }
  | { kind: 'tag'; identity: string; tag: string }
  | { kind: 'candidate'; action: Action; key: string };

export const actionLabels: Record<Action, MessageKey> = {
  recover: 'workloads.recover', reissue: 'workloads.reissue', settle: 'workloads.settle',
};
export const kindLabels: Record<Kind, MessageKey> = {
  'direct-run': 'workloads.direct', 'task-run': 'workloads.task', 'issue_runs': 'workloads.issue',
  'subagent-run': 'workloads.subagent', 'runner-session': 'workloads.sessions',
};
export const statusLabels: Record<string, MessageKey> = {
  'In Use': 'workloads.inUse', Completed: 'workloads.completed', Aborted: 'workloads.aborted',
  Inactive: 'workloads.inactive', Recoverable: 'workloads.recoverable', Unknown: 'workloads.unknown',
  eligible: 'workloads.eligible', unavailable: 'workloads.unavailable', queued: 'workloads.queued',
  running: 'workloads.running', pending: 'workloads.queued', success: 'workloads.success',
  rejected: 'workloads.rejected', failure: 'workloads.failed', failed: 'workloads.failed',
  partial: 'workloads.partial', cancelled: 'workloads.cancelled', skipped: 'workloads.skipped',
  not_evaluated: 'workloads.notEvaluated', outcome_unknown: 'workloads.outcomeUnknown',
  accepted: 'workloads.accepted', settled: 'workloads.settled', not_sent: 'workloads.notSent',
  removed: 'workloads.removed', already_absent: 'workloads.alreadyAbsent', in_use: 'workloads.inUse',
  decision_required: 'workloads.decisionRequired',
  recovered: 'workloads.recovered', allocated: 'workloads.allocated', blocked: 'workloads.blocked',
  incomplete: 'workloads.incompleteStatus', unverified: 'workloads.unverified', retained: 'workloads.retained',
};
export const methodLabels: Record<string, MessageKey> = {
  'export.start': 'workloads.export', 'export.prepare': 'workloads.export',
  'export.cancel': 'workloads.cancelExport', 'cleanup.start': 'workloads.cleanSelected',
  'cleanup.bulk': 'workloads.cleanScope', 'cleanup.cancel': 'workloads.cancelWaiting',
  'tag.write': 'workloads.saveTag', folder: 'workloads.openFolder',
  inventory: 'workloads.inventory', 'actions.resolve': 'workloads.inspectCandidates',
  'recovery.adopt': 'workloads.recover', 'workload.reissue': 'workloads.reissue', 'workload.settle': 'workloads.settle',
};
export const identityKey = (item: Identity) => JSON.stringify(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
export const candidateKey = (item: Candidate) => JSON.stringify([
  item.workload && identityKey(item.workload), item.delivery, item.reference, item.selection, item.unavailable,
]);
export function actionDelivery(action: Action, candidate: Candidate): WorkloadDelivery | undefined {
  const delivery = candidate.delivery;
  if (candidate.eligible === true && delivery?.operation === actionOperations[action]
    && record(delivery.fields) && delivery.fields.api_version === 1 && !Object.hasOwn(delivery.fields, 'operation')) return delivery;
}
export function candidateStatus(candidate: Candidate) {
  if (candidate.eligible && candidate.delivery) return 'eligible';
  const { status, code } = candidate.unavailable ?? {};
  if (status === 'incomplete' || code === 'RECOVERY_DISCOVERY_INCOMPLETE') return 'incomplete';
  if (status === 'unavailable' || !candidate.unavailable) return 'unavailable';
  return 'blocked';
}
export function supportsScope(page: Page, kind: Kind) {
  if (page === 'reissue') return kind === 'issue_runs';
  if (page === 'settle') return kind === 'task-run';
  return kind !== 'runner-session' || page === 'manage' || page === 'export';
}
export const showWorkloadManagement = (installation: Pick<RunnerInstallation, 'root'>, appearance: Appearance,
  destination?: Destination) => invoke<void>('workload_management_open', {
  root: installation.root, appearance, ...(destination && { destination, activate: true }),
});
export const syncWorkloadAppearance = (appearance: Appearance) => invoke('workload_management_appearance', { appearance });
export const readWorkloadAppearance = () => invoke<Appearance>('workload_management_appearance');
export const readWorkloadDestination = () => invoke<Destination | null>('workload_management_destination');
export const openWorkloadFolder = (path: string) => invoke('workload_management_open_folder', { path });
export const announceWorkloadResult = (notice: WorkloadResultNotice) =>
  emitTo({ kind: 'WebviewWindow', label: 'main' }, workloadResultEvent, notice);

export class WorkloadRequestError extends Error {
  constructor(readonly outcome: string, readonly diagnostic: Diagnostic) {
    super(typeof diagnostic.actual_result === 'string' ? diagnostic.actual_result : outcome);
  }
}
export function workloadDiagnostic(error: unknown): Diagnostic {
  return error instanceof WorkloadRequestError ? error.diagnostic : { actual_result: String(errorText(error)) };
}
export function workloadRequest<T>(connectionId: number, method: string, params: object = {}) {
  return invoke<ManagementResponse<T>>('workload_management_request', { connectionId, method, params });
}
export async function workloadResult<T>(connectionId: number, method: string, params: object = {}) {
  const response = await workloadRequest<T>(connectionId, method, params);
  if (response.outcome !== 'success' || response.result == null) {
    throw new WorkloadRequestError(response.outcome, response.diagnostic ?? { actual_result: response.outcome });
  }
  return response.result;
}

export async function connectWorkloadExport(root: string): Promise<WorkloadLink> {
  const [id, methods] = await invoke<[number, string[]]>('workload_management_connect', { root });
  return { id, methods };
}

let opening: Promise<Connection> | undefined;
export function connectWorkloads() {
  opening ??= invoke<[number, string[]]>('workload_management_connect').then(async ([id, methods]) => ({
    id, methods, catalog: await workloadResult<Catalog>(id, 'scopes'),
  })).finally(() => { opening = undefined; });
  return opening;
}
export const listenWorkload = <T>(suffix: string, receive: (data: T) => void) =>
  listen<T>(workloadWindow + '-' + suffix, event => receive(event.payload));
