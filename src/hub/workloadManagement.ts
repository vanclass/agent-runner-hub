import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, emitTo } from '@tauri-apps/api/event';
import type { Appearance, Diagnostic, Json, ManagementResponse } from './projectManagement';
import type { RunnerInstallation } from './runnerInstallation';
import { errorText, type MessageKey } from './i18n';
import { record, same, type InteractionAction, type StructuredInteraction } from './runnerConfigContract';
import type { AuthenticatedRunnerConnection } from './runnerControlTransport';
import { isRecoveryReference, type DetachedRecovery, type ProductReference } from './RunnerRecovery';

export const workloadWindow = 'workload-management';
export const workloadResultEvent = 'workload-management-result';
export const kinds = ['direct-run', 'task-run', 'issue_runs', 'subagent-run', 'design-run', 'art-run', 'runner-session'] as const;
export type Kind = typeof kinds[number];
export type Action = 'recover' | 'reissue' | 'settle';
export const actionOperations = { recover: 'recovery.adopt', reissue: 'workload.reissue', settle: 'workload.settle' } as const;
export type WorkloadOperation = typeof actionOperations[Action];
export type WorkloadDelivery = { operation: WorkloadOperation; fields: Record<string, Json> };
export type SettlementSource = { tab: string; connection: AuthenticatedRunnerConnection; detached: DetachedRecovery };
export type WorkloadActionStart = { id: string; candidate: Candidate; action: Action; background?: boolean;
  settlementSource?: SettlementSource; destination?: RecoveryDestination };
export type RecoveryDestination = { tab: string; connection: AuthenticatedRunnerConnection };
export type RecoveryTab = import('./RunnerTabAppearance').RunnerTabAppearance & {
  tab: string; account?: string; mode?: string; connection?: AuthenticatedRunnerConnection; reason?: MessageKey;
};
export type RecoveryWatch = { id: string; candidate?: Candidate };
export type RecoveryList = { id: string; tabs: RecoveryTab[] };
export const recoveryWatch = 'workload-recovery-watch';
export const recoveryList = 'workload-recovery-list';
export type WorkloadActionInput = { id: string; interactionId: string; input: InteractionAction };
export type WorkloadActionUpdate = { id: string; stage: 'allocating' | 'running' | 'confirmation' | 'finished';
  runner?: string; requestId?: number; interaction?: StructuredInteraction; outcome?: string;
  diagnostic?: Diagnostic; result?: Json; awaitingReceipt?: boolean; destinationUnavailable?: boolean };
export const workloadActionStart = 'workload-action-start';
export const workloadActionInput = 'workload-action-input';
export const workloadActionUpdate = 'workload-action-update';
export const mainWindow = { kind: 'WebviewWindow', label: 'main' } as const;
export const workloadActionWindow = { kind: 'WebviewWindow', label: workloadWindow } as const;
export type Page = 'manage' | 'export' | 'cleanup' | Action;
export type DiscoveryFilter = 'history' | Action | 'cleanup';
export type ExportSelection = { selector: Selector & { workload: Identity } }
  | { scope: { kind: 'design-run' | 'art-run' }; executionId: string }
  | { scope: { kind: 'design-run' | 'art-run' }; discussionId: string }
  | { scope: { kind: 'task-run'; project: Target }; taskNumber: string; repositoryNamespace: string; workloadId: string };
export function exportSelectionLabel(selection: ExportSelection) {
  if ('taskNumber' in selection) return `${selection.scope.project.project} #${selection.taskNumber}`;
  if ('executionId' in selection) return selection.scope.kind + ' · ' + selection.executionId;
  if ('discussionId' in selection) return selection.scope.kind + ' · ' + selection.discussionId;
  const { workload, scope } = selection.selector;
  return scope.kind === 'subagent-run' ? `${scope.role_id} / ${workload.identity}` : workload.identity;
}
export type ExportRequest = { id: string; selection: ExportSelection; sourceTabName: string };
export type Destination = { page?: Page; settlementSource?: SettlementSource };
export type Target = { owner: 'Workspace' | 'Project'; project: string | null };
export type Scope = { kind: Kind; project?: Target; role_id?: string };
export type Identity = { kind: Kind; identity: string; [field: string]: Json };
export type Selector = { scope: Scope; workload?: Identity };
export type Catalog = { kinds: { kind: Kind; cleanup: boolean; bulk_cleanup?: boolean }[]; roles: { role_id: string; name: string }[];
  export_folder: string };
export type Residual = {
  resource_kind: string; path: string; operation: string; failure_code: string;
  observation_failure?: Json; diagnostics?: Json; errno?: number; winerror?: number;
  repository?: string; branch?: string; workspace?: string; native_detail?: string;
};
export type DeletionState = {
  deletion_state?: string | null; remaining_count?: number; retry_available?: boolean;
  last_deletion_attempt?: string; unresolved?: Residual[];
};
export const discarded = (row?: DeletionState) => row?.deletion_state === 'deletion_incomplete';
export const retryable = (row?: InventoryRow) => discarded(row) && row?.retry_available === true
  && !row.reservation && row.actions.includes('cleanup.start');

export type InventoryRow = DeletionState & { title_kr?: string; workload: Identity; title: string; origin?: Target | null; folder: string;
  last_used?: string | null; display?: Json; classification: string | null; classification_evidence?: Json;
  reservation?: string | null; actions: string[]; tag?: string | null };
export type Candidate = { workload: Identity | null; title: string; origin?: Target | null; eligible: boolean;
  reference?: Json; selection?: Json; display?: Json; last_used?: string | null; delivery?: WorkloadDelivery | null;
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
export type Effect = DeletionState & { outcome?: string; status: string; workload?: Identity | null; archive?: string; failure_code?: string; recommended_action?: string;
  primary_removed?: boolean; secondary_outcomes?: SourceCleanupOutcome[];
  included_count?: number; skipped_count?: number; [field: string]: Json | undefined };
export type Operation = { operation_id: string; kind: string; state: string; can_cancel?: boolean; position?: number;
  total?: number; completed?: number; result?: Effect; results?: Effect[]; discovery_complete?: boolean; workload?: Identity };
export type WorkloadResultNotice = { method: string; outcome: string; code?: string; archive?: string;
  operationId?: string; requestId?: string; sourceTabName?: string; deliveryId?: string;
  workerId?: number; workload?: Identity; removed?: Identity[] };
export type WorkloadCatalog = { methods: string[]; catalog: Catalog };
type WorkloadResponse<T> = ManagementResponse<T> & { protocol: 'runner.management.v1'; domain: 'workload' };
type WorkerFailure = { kind?: string; detail?: string; unsent?: boolean };
type ReservationResponse = WorkloadResponse<{ reservations: Reservation[] }>;
export type WorkloadUpdate =
  | { kind: 'queued' }
  | { kind: 'assigned'; workerId: number }
  | { kind: 'accepted'; workerId: number; response: WorkloadResponse<{ operation_id: string }> }
  | { kind: 'progress'; workerId: number; response: WorkloadResponse<Operation>; related?: ReservationResponse }
  | { kind: 'event'; record: Json };
type Completion<T> = { workerId: number; response: WorkloadResponse<T>; operation?: Operation;
  followFailure?: WorkerFailure; methods?: string[] };
export type Cancellation = { queued: number; failures: WorkerFailure[];
  replies: { workerId: number; response: WorkloadResponse<{ cancelled?: boolean; cancellation_requested?: boolean }> }[] };
export type WorkloadChange =
  | { kind: 'reconcile'; scope: Scope }
  | { kind: 'discarded'; identities: ReadonlySet<string>; result: Effect }
  | { kind: 'removed'; identities: ReadonlySet<string> }
  | { kind: 'tag'; identity: string; tag: string }
  | { kind: 'candidate'; action: Action; key: string };

export const actionLabels: Record<Action, MessageKey> = {
  recover: 'workloads.recover', reissue: 'workloads.reissue', settle: 'workloads.settle',
};
export const kindLabels: Record<Kind, MessageKey> = {
  'direct-run': 'workloads.direct', 'task-run': 'workloads.task', 'issue_runs': 'workloads.issue',
  'subagent-run': 'workloads.subagent', 'runner-session': 'workloads.sessions',
  'design-run': 'workloads.design', 'art-run': 'workloads.art',
};
export const statusLabels: Record<string, MessageKey> = {
  'In Use': 'workloads.inUse', Completed: 'workloads.completed', Aborted: 'workloads.aborted',
  Inactive: 'workloads.inactive', Recoverable: 'workloads.recoverable', Unknown: 'workloads.unknown',
  eligible: 'workloads.eligible', unavailable: 'workloads.unavailable', queued: 'workloads.queued',
  running: 'workloads.running', pending: 'workloads.queued', success: 'workloads.success',
  rejected: 'workloads.rejected', failure: 'workloads.failed', failed: 'workloads.failed',
  deletion_incomplete: 'workloads.deletionIncomplete',
  partial: 'workloads.partial', cancelled: 'workloads.cancelled', skipped: 'workloads.skipped',
  not_evaluated: 'workloads.notEvaluated', outcome_unknown: 'workloads.outcomeUnknown',
  accepted: 'workloads.accepted', settled: 'workloads.settled', not_sent: 'workloads.notSent',
  removed: 'workloads.removed', already_absent: 'workloads.alreadyAbsent', in_use: 'workloads.inUse',
  decision_required: 'workloads.decisionRequired', resolving: 'workloads.resolving', dismissed: 'workloads.dismissed',
  recovered: 'workloads.recovered', allocated: 'workloads.allocated', blocked: 'workloads.blocked',
  incomplete: 'workloads.incompleteStatus', unverified: 'workloads.unverified', retained: 'workloads.retained',
};
export const methodLabels: Record<string, MessageKey> = {
  'export.start': 'workloads.export', 'export.prepare': 'workloads.export',
  'export.cancel': 'workloads.cancelExport', 'cleanup.start': 'workloads.cleanSelected',
  'cleanup.bulk': 'workloads.cleanScope', 'cleanup.cancel': 'workloads.cancelWaiting',
  'queue.cancel': 'workloads.cancel',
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
export function matchesDetachedSettlement(candidate: Candidate, { reference, project }: DetachedRecovery) {
  const fields = actionDelivery('settle', candidate)?.fields;
  const selection = fields?.selection;
  // Runner binds the selection to the workspace path followed by @ and the workload ID.
  return reference.family === 'task-run' && candidate.workload?.kind === 'task-run'
    && candidate.workload.identity === reference.task_number
    && (!project || same(candidate.origin, project) && same(fields?.project, project))
    && record(selection) && typeof selection.candidate_id === 'string'
    && selection.candidate_id.endsWith('@' + reference.task_workload_id);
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
  root: installation.root, appearance, destination: destination ?? {}, ...(destination && { activate: true }),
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
export type ExternalWorkBinding = { operationId: string; groupId?: string };

export function workloadRequest<T>(method: string, params: object = {}, root?: string,
  jobId: string = crypto.randomUUID(), onUpdate?: (update: WorkloadUpdate) => void,
  presentation?: ExternalWorkBinding) {
  return invoke<Completion<T>>('workload_management_submit', {
    jobId, root, method: 'workload.' + method, params, presentation, updates: new Channel<WorkloadUpdate>(onUpdate),
  });
}
export const cancelWorkload = (selection: { jobId: string } | { selector: Selector }) =>
  invoke<Cancellation>('workload_management_cancel', selection);

function resultOf<T>(response: WorkloadResponse<T>) {
  if (response.outcome !== 'success' || response.result == null) {
    throw new WorkloadRequestError(response.outcome, response.diagnostic ?? { actual_result: response.outcome });
  }
  return response.result;
}

export async function workloadResult<T>(method: string, params: object = {}, root?: string, presentation?: ExternalWorkBinding) {
  return resultOf((await workloadRequest<T>(method, params, root, undefined, undefined, presentation)).response);
}
const pendingSettlements = new Map<string, Promise<Candidates>>();

export function discoverWorkloadActions(scope: Scope, action: Action) {
  return workloadResult<Candidates>('actions.discover', { scope, action });
}

export async function projectNamespace(project: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(project));
  const hash = Array.from(new Uint8Array(bytes, 0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
  return `project-${hash}`;
}

// Runner's Task folder differs from the repository namespace for portable Project names.
function taskFolder(owner: Target['owner'], name: string) {
  if (owner === 'Workspace') return 'workspace-' + name;
  if (/^[a-z0-9_.-]{1,255}$/i.test(name) && !name.endsWith('.')
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)
    && !/^(_allocations|workspace-(codex_workspace|agent-workspace)|project-[0-9a-f]{24})$/i.test(name)) return name;
  return projectNamespace(name);
}

export async function selectsWorkload(selection: ExportSelection, workload: Identity) {
  if ('selector' in selection) return identityKey(selection.selector.workload) === identityKey(workload);
  const { kind } = selection.scope;
  if (workload.kind !== kind) return false;
  if ('taskNumber' in selection) {
    const { owner, project } = selection.scope.project;
    return workload.identity === selection.taskNumber && !!project && workload.target_folder === await taskFolder(owner, project);
  }
  if ('discussionId' in selection) return workload.identity === 'discussion-' + selection.discussionId;
  return workload.run_id === selection.executionId && !workload.identity.startsWith('discussion-');
}

function resolveSettlement(project: Target, identity: string, root: string, connection: AuthenticatedRunnerConnection) {
  const key = JSON.stringify([root, project.owner, project.project, identity, connection]);
  const pending = pendingSettlements.get(key);
  if (pending) return pending;
  const load = async () => {
    const kind = 'task-run';
    const workload = { kind, identity, target_folder: await taskFolder(project.owner, project.project!), role_id: '', run_id: '' };
    return workloadResult<Candidates>('actions.resolve', { scope: { kind, project }, action: 'settle', workload }, root);
  };
  const request = load().finally(() => pendingSettlements.delete(key));
  pendingSettlements.set(key, request);
  return request;
}

// A selection belongs to this detached record, never just a Task number or Target.
// Runner revalidates the complete evidence on every submission.
const selections = new WeakMap<DetachedRecovery, {
  root: string; connection: AuthenticatedRunnerConnection; candidate: Candidate;
}>();

export async function settlementCandidate(detached: DetachedRecovery, connection: AuthenticatedRunnerConnection, root: string) {
  const { project, reference } = detached;
  if (!project?.project || reference.family !== 'task-run') return;
  const saved = selections.get(detached);
  if (saved?.root === root && same(saved.connection, connection)
    && matchesDetachedSettlement(saved.candidate, detached)) return saved.candidate;

  const resolution = await resolveSettlement(project, reference.task_number, root, connection).catch(() => undefined);
  const matches = resolution?.rows.filter(row => matchesDetachedSettlement(row, detached));
  if (!resolution?.complete || matches?.length !== 1) return;
  const candidate = matches[0];
  selections.set(detached, { root, connection, candidate });
  return candidate;
}

export function forgetSettlement(detached: DetachedRecovery) {
  selections.delete(detached);
}

// Inventory locates the exact Product run. Its current recovery evidence comes only from actions.resolve.
export async function currentProductReference(reference: ProductReference, root?: string) {
  const { family, run_id } = reference;
  const scope = { kind: family };
  const { rows } = await workloadResult<Inventory>('inventory', { scope }, root);
  const located = rows.filter(({ workload }) => workload.kind === family && workload.run_id === run_id);
  if (located.length !== 1) return;
  const { workload } = located[0];
  const resolution = await workloadResult<Candidates>('actions.resolve', { scope, action: 'recover', workload }, root);
  const current = resolution.rows.filter(row => row.eligible).map(row => row.reference);
  if (current.length === 1 && isRecoveryReference(current[0]) && current[0].family === family
    && current[0].run_id === run_id) return current[0];
}

let opening: Promise<WorkloadCatalog> | undefined;
export function connectWorkloads() {
  opening ??= workloadRequest<Catalog>('scopes').then(({ response, methods }) => ({
    catalog: resultOf(response),
    methods: (methods ?? []).filter(method => method.startsWith('workload.')).map(method => method.slice('workload.'.length)),
  })).catch(error => { opening = undefined; throw error; });
  return opening;
}
export const listenWorkload = <T>(suffix: string, receive: (data: T) => void) =>
  listen<T>(workloadWindow + '-' + suffix, event => receive(event.payload));
