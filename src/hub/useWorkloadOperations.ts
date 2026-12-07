import { useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { Diagnostic, Json } from './projectManagement';
import type { InteractionAction } from './runnerConfigContract';
import {
  actionDelivery, announceWorkloadResult, candidateKey, identityKey, mainWindow, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadDiagnostic, workloadRequest, workloadResult, WorkloadRequestError,
  type Action, type Candidate, type WorkloadActionStart, type WorkloadActionUpdate,
  type Effect, type Operation, type Reservation, type Selector, type WorkloadChange, type WorkloadLink,
} from './workloadManagement';

type Request = { method: string; params: object; target?: Selector; identity: string;
  requestId?: string; sourceTabName?: string; displayTarget?: string; presentationMethod?: string };
export type Activity = Request & { id: number; time: number; outcome: string; diagnostic?: Diagnostic;
  data?: Json; origin?: WorkloadLink; operation?: Operation; cancelInteraction?: string };
type SelectedAction = { item: Activity; action: Action; candidate: Candidate;
  update: WorkloadActionUpdate; inputPending?: boolean };

const activeStates = new Set(['accepted', 'pending', 'queued', 'running']);
export const activeActivity = (item: Activity) => activeStates.has(item.outcome);

const observationIntervalMs = 500;
const uncertain = (error: unknown) => !(error instanceof WorkloadRequestError) &&
  !(error && typeof error === 'object' && 'unsent' in error && error.unsent === true);
function settledOutcome(operation: Operation) {
  if (operation.result) return operation.result.status;
  const statuses = new Set(operation.results?.map(result => result.status));
  if (operation.discovery_complete === false) return 'partial';
  if (!statuses.size) return 'settled';
  if ([...statuses].every(status => status === 'removed' || status === 'already_absent')) return 'success';
  if (statuses.size === 1) {
    return [...statuses][0];
  }
  return 'partial';
}

export function useWorkloadOperations(connection?: WorkloadLink, onChange?: (change: WorkloadChange) => void,
  onActivity?: (item: Activity) => void) {
  const management = !!onChange;
  const [log, setLog] = useState<Activity[]>([]);
  const [bulkReservations, setBulkReservations] = useState<{ connectionId: number; rows: Reservation[] }>();
  const active = useRef(new Map<number, Activity>());
  const sequence = useRef(0);
  const notificationScope = useRef<string>();
  const change = useRef(onChange);
  change.current = onChange;
  const [observing, setObserving] = useState(false);
  const [actionReady, setActionReady] = useState(false);
  const [actions, setActions] = useState<SelectedAction[]>([]);
  const pendingActions = useRef(new Map<string, SelectedAction>());

  function publishAction(next: SelectedAction) {
    const { id, stage } = next.update;
    if (stage === 'finished') pendingActions.current.delete(id);
    else pendingActions.current.set(id, next);
    setActions(previous => {
      if (stage === 'finished') return [next, ...previous.filter(item => item.update.id !== id && item.update.stage !== 'finished')];
      if (!previous.some(item => item.update.id === id)) return [...previous, next];
      return previous.map(item => item.update.id === id ? next : item);
    });
  }

  function record(item: Activity, notify = false) {
    onActivity?.(item);
    if (management) {
      setLog(previous => previous.some(entry => entry.id === item.id)
        ? previous.map(entry => entry.id === item.id ? item : entry)
        : [item, ...previous]);
    }
    if (notify) {
      const effect = item.operation?.result ?? item.operation?.results?.find(result => result.failure_code);
      const archive = item.method === 'export.start' && item.operation?.state === 'settled'
        && item.operation.result?.status === 'success' ? item.operation.result.archive : undefined;
      void announceWorkloadResult({ method: item.method, outcome: item.outcome,
        deliveryId: (notificationScope.current ??= crypto.randomUUID()) + ':' + item.id,
        code: item.diagnostic?.failure_code ?? effect?.failure_code, archive,
        operationId: item.operation?.operation_id,
        requestId: item.sourceTabName != null ? item.requestId : undefined, sourceTabName: item.sourceTabName }).catch(() => {});
    }
  }

  useEffect(() => {
    if (!management) return;
    let live = true;
    const subscription = listen<WorkloadActionUpdate>(workloadActionUpdate, ({ payload }) => {
      const current = pendingActions.current.get(payload.id);
      if (!live || !current) return;
      const next = { ...payload, runner: payload.runner ?? current.update.runner,
        requestId: payload.requestId ?? current.update.requestId };
      publishAction({ ...current, update: next, inputPending: false });
      const finished = next.stage === 'finished';
      record({ ...current.item, outcome: finished ? next.outcome ?? 'outcome_unknown'
        : next.stage === 'confirmation' ? 'decision_required' : next.stage === 'running' ? 'running' : 'pending',
        diagnostic: next.diagnostic, data: next.result,
        cancelInteraction: next.interaction?.actions.includes('cancel') ? next.interaction.interaction_id : undefined }, finished);
      if ((current.action === 'settle' && next.outcome === 'settled') ||
          (current.action === 'recover' && next.outcome === 'recovered')) {
        change.current?.({ kind: 'candidate', action: current.action, key: candidateKey(current.candidate) });
      }
    }, { target: workloadActionWindow });
    void subscription.then(() => { if (live) setActionReady(true); }).catch(() => {});
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [management]);

  async function run<T extends object>(link: WorkloadLink, request: Request, mutating = false) {
    const item: Activity = { ...request, origin: link, id: ++sequence.current, time: Date.now(), outcome: 'pending' };
    record(item);
    try {
      const response = await workloadRequest<T & { operation_id?: string }>(link.id, request.method, request.params);
      if (response.outcome === 'accepted' && response.result?.operation_id) {
        const accepted: Activity = { ...item, outcome: 'accepted', operation: {
          operation_id: response.result.operation_id, kind: request.method, state: 'pending',
        } };
        active.current.set(item.id, accepted);
        setObserving(true);
        record(accepted);
      } else if (response.outcome === 'success' || response.outcome === 'decision_required') {
        const cancellation = response.result as { cancelled?: boolean; cancellation_requested?: boolean } | undefined;
        const outcome = response.outcome === 'decision_required' ? response.outcome :
          cancellation?.cancelled === false || cancellation?.cancellation_requested === false ? 'skipped' : 'success';
        record({ ...item, outcome, data: request.method === 'actions.resolve' ? undefined : response.result as Json },
          mutating && response.outcome !== 'decision_required');
        if (request.method === 'tag.write' && request.target?.workload && outcome === 'success') {
          const tag = (response.result as { tag?: unknown } | undefined)?.tag;
          if (typeof tag === 'string') change.current?.({
            kind: 'tag', identity: identityKey(request.target.workload), tag,
          });
        }
      } else if (response.outcome === 'accepted') {
        throw new Error('Runner accepted the operation without returning an operation ID.');
      } else {
        throw new WorkloadRequestError(response.outcome, response.diagnostic ?? { actual_result: response.outcome });
      }
      return response;
    } catch (error) {
      const outcome = error instanceof WorkloadRequestError ? error.outcome :
        mutating && uncertain(error) ? 'outcome_unknown' : 'not_sent';
      record({ ...item, outcome, diagnostic: workloadDiagnostic(error) },
        mutating || (!management && request.method === 'export.prepare'));
      throw error;
    }
  }

  function local(method: string, identity: string, error?: unknown, requestId?: string) {
    record({ id: ++sequence.current, time: Date.now(), method, identity, params: {}, requestId,
      outcome: error ? 'failure' : 'success', diagnostic: error ? workloadDiagnostic(error) : undefined }, !!error);
  }

  function startAction(link: WorkloadLink, action: Action, candidate: Candidate, target: Selector,
    requestId: string = crypto.randomUUID(), displayTarget?: string) {
    const delivery = actionDelivery(action, candidate);
    if (!actionReady || !delivery || !candidate.workload) return;
    const id = requestId;
    const item = { id: ++sequence.current, time: Date.now(), method: delivery.operation, identity: candidate.workload.identity,
      target, params: {}, origin: link, outcome: 'pending', requestId, displayTarget };
    const start: WorkloadActionStart = { id, action, candidate };
    publishAction({ item, action, candidate, update: { id, stage: 'allocating' } });
    record(item);
    void emitTo(mainWindow, workloadActionStart, start).catch(error => {
      const current = pendingActions.current.get(id);
      if (current?.update.stage !== 'allocating') return;
      const diagnostic = workloadDiagnostic(error);
      publishAction({ ...current, update: { id, stage: 'finished', outcome: 'not_sent', diagnostic } });
      record({ ...item, outcome: 'not_sent', diagnostic }, true);
    });
  }

  useEffect(() => {
    if (!observing) return;
    let stopped = false;
    let timer: number;
    async function observe() {
      const items = [...active.current.values()];
      const updates = await Promise.all(items.map(async item => {
        try {
          const operation = await workloadResult<Operation>(item.origin!.id, 'operations.get', {
            operation_id: item.operation!.operation_id,
          });
          if (operation.operation_id !== item.operation!.operation_id) throw new Error('Runner returned a different operation ID.');
          return { ...item, outcome: operation.state === 'settled' ? settledOutcome(operation) : operation.state, operation };
        } catch (error) {
          return { ...item, outcome: 'outcome_unknown', diagnostic: workloadDiagnostic(error) };
        }
      }));
      if (stopped) return;
      for (const item of updates) {
        const terminal = item.operation?.state === 'settled' || item.outcome === 'outcome_unknown';
        if (terminal) active.current.delete(item.id);
        else active.current.set(item.id, item);
        record(item, terminal);
        if (item.operation?.state === 'settled' && item.method.startsWith('cleanup.')) {
          const identities = removedIdentities(item);
          if (identities.size) change.current?.({ kind: 'removed', identities });
        }
      }
      // Individual receipts already carry their reservation. Bulk receipts do not identify waiting members.
      const bulk = [...active.current.values()].find(item => item.method === 'cleanup.bulk')?.origin;
      const reserved = bulk?.methods.includes('cleanup.reservations')
        ? await workloadResult<{ reservations: Reservation[] }>(bulk.id, 'cleanup.reservations').catch(() => undefined)
        : undefined;
      if (stopped) return;
      setBulkReservations(reserved && bulk ? { connectionId: bulk.id, rows: reserved.reservations } : undefined);
      if (active.current.size) timer = window.setTimeout(() => void observe(), observationIntervalMs);
      else setObserving(false);
    }
    void observe();
    return () => { stopped = true; clearTimeout(timer); };
  }, [observing]);

  function respondAction(id: string, input: InteractionAction) {
    const item = pendingActions.current.get(id);
    const interaction = item?.update.interaction;
    if (!item || !interaction || item.inputPending) return;
    publishAction({ ...item, inputPending: true });
    void emitTo(mainWindow, workloadActionInput, { id, interactionId: interaction.interaction_id, input }).catch(() => {
      if (pendingActions.current.get(id)?.update === item.update) publishAction(item);
    });
  }

  function cancelFromPanel(requestId: string, token: string, cancelOperation: (item: Activity) => void) {
    const action = pendingActions.current.get(requestId)?.update.interaction;
    if (action?.interaction_id === token && action.actions.includes('cancel')) {
      respondAction(requestId, { action: 'cancel' });
      return;
    }
    for (const item of active.current.values()) {
      if (item.requestId === requestId && item.operation?.operation_id === token && item.operation.can_cancel
        && (item.method === 'export.start' || item.method === 'cleanup.start' && item.target?.workload)) {
        cancelOperation(item);
        return;
      }
    }
  }

  const reservations = new Map<string, Reservation>();
  if (bulkReservations && bulkReservations.connectionId === connection?.id) {
    for (const row of bulkReservations.rows) reservations.set(identityKey(row.workload), row);
  }
  for (const item of log) {
    const { operation } = item;
    const workload = item.target?.workload;
    if (item.method !== 'cleanup.start' || item.origin?.id !== connection?.id || !operation || !workload) continue;
    if (item.outcome === 'queued' || item.outcome === 'running') {
      reservations.set(identityKey(workload), { workload, state: operation.state, position: operation.position,
        can_cancel: operation.can_cancel === true });
    }
  }
  const dismiss = (id: number) => setLog(previous => previous.filter(item => item.id !== id));
  return { log, reservations, run, local, actions, actionReady, startAction, respondAction, cancelFromPanel, dismiss };
}

export function effectDetails(effect: Effect) {
  const { status, archive, failure_code, recommended_action, ...details } = effect;
  return details as Json;
}

function removedIdentities(item: Activity) {
  const identities = new Set<string>();
  const { result, results } = item.operation!;
  for (const effect of result ? [result] : results ?? []) {
    if (!effect.primary_removed && (effect.category != null && effect.category !== 'workload' ||
        (effect.status !== 'removed' && effect.status !== 'already_absent'))) continue;
    const workload = effect.workload === undefined && item.method === 'cleanup.start' ? item.target?.workload : effect.workload;
    if (workload) identities.add(identityKey(workload));
  }
  return identities;
}
