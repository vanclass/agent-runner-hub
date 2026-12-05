import { useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { Diagnostic, Json } from './projectManagement';
import type { InteractionAction } from './runnerConfigContract';
import {
  actionDelivery, announceWorkloadResult, identityKey, mainWindow, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadDiagnostic, workloadRequest, workloadResult, WorkloadRequestError,
  type Action, type Candidate, type WorkloadActionStart, type WorkloadActionUpdate,
  type Effect, type Operation, type Reservation, type Selector, type WorkloadLink,
} from './workloadManagement';

type Request = { method: string; params: object; target?: Selector; identity: string;
  requestId?: string; sourceTabName?: string };
export type Activity = Request & { id: number; time: number; outcome: string; diagnostic?: Diagnostic;
  data?: Json; connectionId?: number; operation?: Operation };
type SelectedAction = { item: Activity; update: WorkloadActionUpdate; inputPending?: boolean };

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

export function useWorkloadOperations(connection: WorkloadLink | undefined,
  onEffects?: (request: Request, outcome: string) => void) {
  const management = !!onEffects;
  const [log, setLog] = useState<Activity[]>([]);
  const [reservations, setReservations] = useState<Map<string, Reservation>>(new Map());
  const active = useRef(new Map<number, Activity>());
  const sequence = useRef(0);
  const settled = useRef(onEffects);
  settled.current = onEffects;
  const [observing, setObserving] = useState(false);
  const [actionReady, setActionReady] = useState(false);
  const [selectedAction, setSelectedAction] = useState<SelectedAction>();
  const selected = useRef<SelectedAction>();

  function publishAction(next: SelectedAction) {
    selected.current = next;
    setSelectedAction(next);
  }

  function record(item: Activity, notify = false) {
    setLog(previous => {
      if (!management) return [item, ...previous.filter(entry => entry.method !== item.method)];
      return previous.some(entry => entry.id === item.id)
        ? previous.map(entry => entry.id === item.id ? item : entry)
        : [item, ...previous];
    });
    if (notify) {
      const effect = item.operation?.result ?? item.operation?.results?.find(result => result.failure_code);
      const archive = item.method === 'export.start' && item.operation?.state === 'settled'
        && item.operation.result?.status === 'success' ? item.operation.result.archive : undefined;
      void announceWorkloadResult({ method: item.method, outcome: item.outcome,
        code: item.diagnostic?.failure_code ?? effect?.failure_code, archive,
        operationId: item.operation?.operation_id, requestId: item.requestId, sourceTabName: item.sourceTabName }).catch(() => {});
    }
  }

  useEffect(() => {
    if (!management) return;
    let live = true;
    const subscription = listen<WorkloadActionUpdate>(workloadActionUpdate, ({ payload }) => {
      const current = selected.current;
      if (!live || !current || current.update.id !== payload.id || current.update.stage === 'finished') return;
      const next = { ...payload, runner: payload.runner ?? current.update.runner,
        requestId: payload.requestId ?? current.update.requestId };
      publishAction({ item: current.item, update: next });
      const finished = next.stage === 'finished';
      record({ ...current.item, outcome: finished ? next.outcome ?? 'outcome_unknown'
        : next.stage === 'confirmation' ? 'decision_required' : next.stage === 'running' ? 'running' : 'pending',
        diagnostic: next.diagnostic, data: next.result }, finished);
      if (finished && next.refresh) settled.current?.(current.item, next.outcome ?? 'outcome_unknown');
    }, { target: workloadActionWindow });
    void subscription.then(() => { if (live) setActionReady(true); }).catch(() => {});
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [management]);

  async function run<T extends object>(link: WorkloadLink, request: Request, mutating = false) {
    const item: Activity = { ...request, connectionId: link.id, id: ++sequence.current, time: Date.now(), outcome: 'pending' };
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
        if (mutating && response.outcome === 'success') settled.current?.(request, outcome);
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

  function local(method: string, identity: string, error?: unknown) {
    record({ id: ++sequence.current, time: Date.now(), method, identity, params: {},
      outcome: error ? 'failure' : 'success', diagnostic: error ? workloadDiagnostic(error) : undefined }, !!error);
  }

  function startAction(link: WorkloadLink, action: Action, candidate: Candidate, target: Selector) {
    const delivery = actionDelivery(action, candidate);
    if (!actionReady || !delivery || !candidate.workload || (selected.current && selected.current.update.stage !== 'finished')) return;
    const id = crypto.randomUUID();
    const item = { id: ++sequence.current, time: Date.now(), method: delivery.operation, identity: candidate.workload.identity,
      target, params: {}, connectionId: link.id, outcome: 'pending' };
    const start: WorkloadActionStart = { id, action, candidate };
    publishAction({ item, update: { id, stage: 'allocating' } });
    record(item);
    void emitTo(mainWindow, workloadActionStart, start).catch(error => {
      if (selected.current?.update.id !== id || selected.current.update.stage !== 'allocating') return;
      const diagnostic = workloadDiagnostic(error);
      publishAction({ item, update: { id, stage: 'finished', outcome: 'not_sent', diagnostic } });
      record({ ...item, outcome: 'not_sent', diagnostic }, true);
    });
  }

  useEffect(() => {
    if (!observing) return;
    let stopped = false;
    let timer: number;
    async function observe() {
      const items = [...active.current.values()];
      const pending = items.filter(item => item.connectionId === connection?.id);
      const queue = connection?.methods.includes('cleanup.reservations') && pending.some(item => item.method.startsWith('cleanup.'));
      const reservationRequest = queue && connection
        ? workloadResult<{ reservations: Reservation[] }>(connection.id, 'cleanup.reservations').catch(() => undefined)
        : Promise.resolve(undefined);
      const updates = await Promise.all(items.map(async item => {
        try {
          if (!connection || item.connectionId !== connection.id) throw new Error('Originating Runner process disconnected.');
          const operation = await workloadResult<Operation>(connection.id, 'operations.get', { operation_id: item.operation!.operation_id });
          if (operation.operation_id !== item.operation!.operation_id) throw new Error('Runner returned a different operation ID.');
          return { ...item, outcome: operation.state === 'settled' ? settledOutcome(operation) : operation.state, operation };
        } catch (error) {
          return { ...item, outcome: 'outcome_unknown', diagnostic: workloadDiagnostic(error) };
        }
      }));
      const reserved = await reservationRequest;
      if (stopped) return;
      setReservations(new Map(reserved?.reservations.map(row => [identityKey(row.workload), row])));
      for (const item of updates) {
        const terminal = item.operation?.state === 'settled' || item.outcome === 'outcome_unknown';
        if (terminal) active.current.delete(item.id);
        else active.current.set(item.id, item);
        record(item, terminal);
        if (terminal) settled.current?.(item, item.outcome);
      }
      if (active.current.size) timer = window.setTimeout(() => void observe(), observationIntervalMs);
      else { setReservations(new Map()); setObserving(false); }
    }
    void observe();
    return () => { stopped = true; clearTimeout(timer); };
  }, [connection, observing]);

  function respondAction(input: InteractionAction) {
    const item = selected.current;
    const interaction = item?.update.interaction;
    if (!item || !interaction || item.inputPending) return;
    const { id } = item.update;
    publishAction({ ...item, inputPending: true });
    void emitTo(mainWindow, workloadActionInput, { id, interactionId: interaction.interaction_id, input }).catch(() => {
      if (selected.current?.update === item.update) publishAction(item);
    });
  }

  const exportBusy = () => [...active.current.values()].some(item => item.method === 'export.start');
  return { log, reservations, run, local, selectedAction, actionReady, startAction, respondAction, exportBusy };
}

export function effectDetails(effect: Effect) {
  const { status, archive, failure_code, recommended_action, ...details } = effect;
  return details as Json;
}
