import { useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { Diagnostic, Json } from './projectManagement';
import type { InteractionAction } from './runnerConfigContract';
import {
  actionDelivery, discarded, announceWorkloadResult, cancelWorkload, candidateKey, identityKey, mainWindow, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadDiagnostic, workloadRequest, WorkloadRequestError,
  type Action, type Candidate, type WorkloadActionStart, type WorkloadActionUpdate,
  type Effect, type ExternalWorkBinding, type Identity, type Operation, type Reservation, type Selector, type WorkloadChange, type WorkloadUpdate,
} from './workloadManagement';

type Request = { retry?: boolean; method: string; params: object; target?: Selector; identity: string;
  requestId?: string; sourceTabName?: string; displayTarget?: string; presentationMethod?: string; root?: string };
export type Activity = Request & { id: number; time: number; outcome: string; diagnostic?: Diagnostic;
  data?: Json; jobId?: string; workerId?: number; operation?: Operation;
  queueConfirmed?: boolean; reservations?: Reservation[]; cancelInteraction?: string; awaitingReceipt?: boolean };
type SelectedAction = { item: Activity; action: Action; candidate: Candidate;
  update: WorkloadActionUpdate; inputPending?: boolean };

const activeStates = new Set(['accepted', 'pending', 'queued', 'running']);
export const activeActivity = (item: Activity) => activeStates.has(item.outcome);
export function workloadCancelToken(item: Activity) {
  if (!item.jobId || !activeActivity(item)) return;
  if (item.outcome === 'queued' && item.queueConfirmed && item.workerId === undefined) return item.jobId;
  if (item.operation?.can_cancel && (item.method === 'export.start' || item.method === 'cleanup.start')) {
    return item.operation.operation_id;
  }
}

const uncertain = (error: unknown) => !(error instanceof WorkloadRequestError) &&
  !(error && typeof error === 'object' && 'unsent' in error && error.unsent === true);
function settledOutcome(operation: Operation) {
  const outcome = (result: Effect) => result.outcome ?? (result.failure_code === 'reservation_cancelled'
    ? 'cancelled' : result.status);
  if (operation.result) return outcome(operation.result);
  const statuses = new Set(operation.results?.map(outcome));
  if (operation.discovery_complete === false) return 'partial';
  if (!statuses.size) return 'settled';
  if ([...statuses].every(status => status === 'removed' || status === 'already_absent')) return 'success';
  if (statuses.size === 1) {
    return [...statuses][0];
  }
  return 'partial';
}

export function useWorkloadOperations(onChange?: (change: WorkloadChange) => void,
  onActivity?: (item: Activity, terminal: boolean) => void,
  bind?: (requestId: string) => ExternalWorkBinding) {
  const management = !!onChange;
  const [log, setLog] = useState<Activity[]>([]);
  const active = useRef(new Map<number, Activity>());
  const sequence = useRef(0);
  const notificationScope = useRef<string>();
  const change = useRef(onChange);
  change.current = onChange;
  const [actionReady, setActionReady] = useState(false);
  const [actions, setActions] = useState<SelectedAction[]>([]);
  const pendingActions = useRef(new Map<string, SelectedAction>());

  function publishAction(next: SelectedAction) {
    const { id, stage, awaitingReceipt } = next.update;
    // An expired local wait keeps the action addressable for its original final receipt.
    if (stage === 'finished' && !awaitingReceipt) pendingActions.current.delete(id);
    else pendingActions.current.set(id, next);
    setActions(previous => {
      if (stage === 'finished') return [next, ...previous.filter(item => item.update.id !== id && item.update.stage !== 'finished')];
      if (!previous.some(item => item.update.id === id)) return [...previous, next];
      return previous.map(item => item.update.id === id ? next : item);
    });
  }

  function record(item: Activity, notify = false, removed?: Identity[]) {
    onActivity?.(item, notify);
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
        operationId: item.operation?.operation_id, ...(removed?.length && { removed }),
        ...(item.operation?.workload && { workload: item.operation.workload, workerId: item.workerId }),
        requestId: item.sourceTabName != null ? item.requestId : undefined, sourceTabName: item.sourceTabName }).catch(() => {});
    }
  }

  useEffect(() => {
    if (!management) return;
    let live = true;
    const subscription = listen<WorkloadActionUpdate>(workloadActionUpdate, ({ payload }) => {
      const current = pendingActions.current.get(payload.id);
      if (!live || !current) return;
      // After an expired local wait, only the original request's final receipt can follow.
      const late = current.update.stage === 'finished';
      if (late && (payload.stage !== 'finished'
        || (payload.requestId !== undefined && payload.requestId !== current.update.requestId))) return;
      const next = { ...payload, runner: payload.runner ?? current.update.runner,
        requestId: payload.requestId ?? current.update.requestId };
      publishAction({ ...current, update: next, inputPending: false });
      const finished = next.stage === 'finished';
      const outcome = finished ? next.outcome ?? 'outcome_unknown'
        : next.stage === 'confirmation' ? 'decision_required' : next.stage === 'running' ? 'running' : 'pending';
      record({ ...current.item, outcome, diagnostic: next.diagnostic, data: next.result,
        awaitingReceipt: next.awaitingReceipt,
        cancelInteraction: next.interaction?.actions.includes('cancel') ? next.interaction.interaction_id : undefined },
      finished && !(late && outcome === current.update.outcome));
      if ((current.action === 'settle' && next.outcome === 'settled') ||
          (current.action === 'recover' && next.outcome === 'recovered')) {
        change.current?.({ kind: 'candidate', action: current.action, key: candidateKey(current.candidate) });
      }
    }, { target: workloadActionWindow });
    void subscription.then(() => { if (live) setActionReady(true); }).catch(() => {});
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [management]);

  async function run<T extends object>(request: Request, mutating = false, registered?: () => void) {
    const jobId = crypto.randomUUID();
    const item: Activity = { ...request, jobId, id: ++sequence.current, time: Date.now(), outcome: 'queued' };
    let reconcile = request.retry || request.method === 'cleanup.bulk';
    function update(next: Activity) {
      active.current.set(item.id, next);
      record(next);
    }
    function progress(notice: WorkloadUpdate) {
      const current = active.current.get(item.id);
      if (!current || notice.kind === 'event') return;
      if (notice.kind === 'queued') {
        registered?.();
        if (current.workerId === undefined) update({ ...current, queueConfirmed: true });
      } else if (notice.kind === 'assigned') {
        update({ ...current, workerId: notice.workerId, outcome: 'pending' });
      } else if (notice.kind === 'accepted') {
        const id = notice.response.result?.operation_id;
        update({ ...current, workerId: notice.workerId, outcome: 'accepted', operation: id
          ? { operation_id: id, kind: request.method, state: 'pending' } : undefined });
      } else if (notice.response.result) {
        const operation = notice.response.result;
        update({ ...current, workerId: notice.workerId, operation, outcome: operation.state,
          reservations: notice.related?.result?.reservations });
      }
    }
    update(item);
    try {
      const { workerId, response, operation, followFailure } =
        await workloadRequest<T & { operation_id?: string }>(request.method, request.params, request.root, jobId, progress,
          request.requestId ? bind?.(request.requestId) : undefined);
      if (response.outcome === 'accepted') {
        const retained = { ...active.current.get(item.id) ?? item, workerId };
        if (operation) {
          const settled = { ...retained, outcome: settledOutcome(operation), operation };
          const cleanup = item.method.startsWith('cleanup.');
          const removed = cleanup ? removedWorkloads(settled) : [];
          record(settled, true, removed);
          if (cleanup) {
            for (const result of operation.result ? [operation.result] : operation.results ?? []) {
              const workload = result.workload ?? item.target?.workload;
              if (!workload || !discarded(result) && result.outcome !== 'deletion_incomplete') continue;
              reconcile = true;
              change.current?.({ kind: 'discarded', identities: new Set([identityKey(workload)]), result });
            }
            if (removed.length) change.current?.({ kind: 'removed', identities: new Set(removed.map(identityKey)) });
          }
        } else {
          reconcile = true;
          const id = response.result?.operation_id;
          record({ ...retained, outcome: 'outcome_unknown', operation: retained.operation ?? (id
            ? { operation_id: id, state: 'pending', kind: request.method } : undefined),
            diagnostic: workloadDiagnostic(followFailure ?? new Error('Runner returned no final receipt.')) }, true);
        }
      } else if (response.outcome === 'success' || response.outcome === 'decision_required') {
        const outcome = response.outcome;
        record({ ...item, workerId, outcome, data: request.method === 'actions.resolve' ? undefined : response.result as Json },
          mutating && response.outcome !== 'decision_required');
        if (request.method === 'tag.write' && request.target?.workload && outcome === 'success') {
          const tag = (response.result as { tag?: unknown } | undefined)?.tag;
          if (typeof tag === 'string') change.current?.({
            kind: 'tag', identity: identityKey(request.target.workload), tag,
          });
        }
      } else {
        throw new WorkloadRequestError(response.outcome, response.diagnostic ?? { actual_result: response.outcome });
      }
      return response;
    } catch (error) {
      const cancelled = (error as { kind?: string } | undefined)?.kind === 'cancelled';
      const outcome = cancelled ? 'cancelled' : error instanceof WorkloadRequestError ? error.outcome :
        mutating && uncertain(error) ? 'outcome_unknown' : 'not_sent';
      record({ ...active.current.get(item.id) ?? item, outcome,
        diagnostic: cancelled ? undefined : workloadDiagnostic(error) },
        mutating || (!management && request.method === 'export.prepare'));
      reconcile ||= outcome === 'outcome_unknown';
      if (!cancelled) throw error;
    } finally {
      registered?.();
      active.current.delete(item.id);
      if (reconcile && request.target && (request.method === 'cleanup.start' || request.method === 'cleanup.bulk'))
        change.current?.({ kind: 'reconcile', scope: request.target.scope });
    }
  }

  function local(method: string, identity: string, error?: unknown, requestId?: string) {
    record({ id: ++sequence.current, time: Date.now(), method, identity, params: {}, requestId,
      outcome: error ? 'failure' : 'success', diagnostic: error ? workloadDiagnostic(error) : undefined }, !!error);
  }

  function recordResolution({ requestId, method, label, target }: {
    requestId: string; method: string; label: string; target: Selector;
  }, outcome: string, detail?: string) {
    const item: Activity = { id: ++sequence.current, time: Date.now(), method, requestId, target,
      identity: target.workload?.identity ?? label, displayTarget: label, params: {}, outcome,
      diagnostic: detail ? { actual_result: detail } : undefined };
    setLog(previous => [item, ...previous]);
  }

  function startAction(action: Action, candidate: Candidate, target: Selector,
    requestId: string = crypto.randomUUID(), displayTarget?: string, background = false,
    settlementSource?: WorkloadActionStart['settlementSource'], destination?: WorkloadActionStart['destination']) {
    const delivery = actionDelivery(action, candidate);
    if (!actionReady || !delivery || !candidate.workload) return;
    const id = requestId;
    const item = { id: ++sequence.current, time: Date.now(), method: delivery.operation, identity: candidate.workload.identity,
      target, params: {}, outcome: 'pending', requestId, displayTarget };
    const start: WorkloadActionStart = { id, action, candidate, ...(background && { background }),
      ...(settlementSource && { settlementSource }), ...(destination && { destination }) };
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

  async function cancel(request: Request, selection: { jobId: string } | { selector: Selector }) {
    const item: Activity = { ...request, id: ++sequence.current, time: Date.now(), outcome: 'pending' };
    record(item);
    try {
      const result = await cancelWorkload(selection);
      const replies = result.replies.map(({ response }) => response);
      const rejected = replies.find(reply => reply.outcome !== 'success');
      const problem = rejected?.diagnostic ?? (result.failures[0] && workloadDiagnostic(result.failures[0]));
      const confirmed = result.queued > 0 || replies.some(({ result }) => result?.cancelled || result?.cancellation_requested);
      const outcome = rejected || result.failures.length
        ? confirmed ? 'partial' : result.failures.some(uncertain) ? 'outcome_unknown' : rejected?.outcome ?? 'failed'
        : confirmed ? 'success' : 'skipped';
      record({ ...item, outcome, diagnostic: problem, data: result as Json }, true);
    } catch (error) {
      record({ ...item, outcome: uncertain(error) ? 'outcome_unknown' : 'not_sent', diagnostic: workloadDiagnostic(error) }, true);
      throw error;
    }
  }

  function cancelExternal(item: Activity) {
    const current = active.current.get(item.id);
    if (!current?.jobId || !workloadCancelToken(current)) return Promise.resolve();
    const method = current.method.startsWith('export.') ? 'export.cancel'
      : current.method.startsWith('cleanup.') ? 'cleanup.cancel' : 'queue.cancel';
    return cancel({ method, identity: current.identity, target: current.target, params: {}, requestId: current.requestId,
      sourceTabName: current.sourceTabName, presentationMethod: current.method }, { jobId: current.jobId });
  }

  function cancelWaiting(selector: Selector, identity: string, requestId: string = crypto.randomUUID()) {
    return cancel({ method: 'cleanup.cancel', identity, target: selector, params: selector,
      requestId }, { selector });
  }

  function cancelExportDecision(requestId: string) {
    const item = log.find(entry => entry.requestId === requestId && entry.method === 'export.start');
    if (item?.outcome === 'decision_required') record({ ...item, outcome: 'cancelled' }, true);
  }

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
      if (item.requestId === requestId && workloadCancelToken(item) === token) {
        cancelOperation(item);
        return;
      }
    }
  }

  const reservations = new Map<string, Reservation>();
  for (const item of log) {
    if (!activeActivity(item)) continue;
    for (const row of item.reservations ?? []) reservations.set(identityKey(row.workload), row);
    const { operation } = item;
    const workload = item.target?.workload;
    if (item.method === 'cleanup.start' && workload) {
      reservations.set(identityKey(workload), { workload, state: item.outcome, position: operation?.position,
        can_cancel: workloadCancelToken(item) !== undefined });
    }
  }
  const dismiss = (id: number) => setLog(previous => previous.filter(item => item.id !== id));
  return { log, reservations, run, local, actions, actionReady, startAction, respondAction, cancelFromPanel, recordResolution,
    cancelExternal, cancelWaiting, cancelExportDecision, dismiss };
}

export async function submitWorkloadBatch<T>(items: readonly T[], submit: (item: T, registered: () => void) => Promise<unknown>) {
  const results: Promise<unknown>[] = [];
  for (const item of items) {
    // Tauri commands can reach the native manager on different threads. Wait for
    // the queue receipt to preserve registration order, then let the manager run.
    await new Promise<void>(registered => {
      results.push(submit(item, registered).catch(() => {}).finally(registered));
    });
  }
  await Promise.all(results);
}

export function effectDetails(effect: Effect) {
  const { status, archive, failure_code, recommended_action, ...details } = effect;
  return details as Json;
}

function removedWorkloads(item: Activity) {
  const workloads: Identity[] = [];
  const { result, results } = item.operation!;
  for (const effect of result ? [result] : results ?? []) {
    if (discarded(effect) || effect.outcome === 'deletion_incomplete') continue;
    if (!effect.primary_removed && (effect.category != null && effect.category !== 'workload' ||
        (effect.status !== 'removed' && effect.status !== 'already_absent'))) continue;
    const workload = effect.workload === undefined && item.method === 'cleanup.start' ? item.target?.workload : effect.workload;
    if (workload) workloads.push(workload);
  }
  return workloads;
}
