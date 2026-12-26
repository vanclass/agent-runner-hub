import { useCallback, useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { HubOperationGroup, ReviseHubOperation, UpdateHubOperations } from './HubOperations';
import { msg, type HubText, type MessageKey } from './i18n';
import { evidenceText } from './ProjectDiagnostic';
import { projectManagementAvailable } from './projectManagement';
import { activeActivity, type Activity } from './useWorkloadOperations';
import {
  projectWorkloadActivity, workloadDiagnosticText, workloadStatus, workloadTarget, type WorkloadRow,
} from './WorkloadOperationPresentation';
import { discarded, identityKey, retryable, type Inventory, type Scope, mainWindow, workloadActionWindow, type Candidates, type Selector } from './workloadManagement';

const updateEvent = 'workload-management-operation';
const retryEvent = 'workload-management-operation-retry';
const cancelEvent = 'workload-management-operation-cancel';

const categories = new Map<string, MessageKey>([
  ['export.prepare', 'workloads.exportZip'], ['export.start', 'workloads.exportZip'],
  ['cleanup.start', 'workloads.cleanSelected'], ['cleanup.bulk', 'workloads.cleanScope'],
  ['cleanup.cancel', 'workloads.cancelWaiting'], ['tag.write', 'workloads.saveTag'],
  ['recovery.adopt', 'workloads.recover'], ['workload.reissue', 'workloads.reissue'], ['workload.settle', 'workloads.settle'],
]);

type Cancel = { requestId: string; token: string };
type Update = { requestId: string } & ({ row: WorkloadRow } | { current: 'resolved' | 'busy' | Inventory['rows'][number] } | { cancelProblem: HubText }
  | { resolution: 'cancelled' | 'unavailable'; detail?: HubText })
  | { group: Omit<HubOperationGroup, 'children'>; children: WorkloadRow[] };
type Decision = { requestId: string; label: string; target: Selector };
export type WorkloadGroup = { id: string; method: string; name: HubText; members: readonly Decision[]; decision: boolean };
const operationId = (requestId: string) => 'workload-management:' + requestId;

export function workloadRow(requestId: string, method: string, target: string, selector?: Selector): WorkloadRow | undefined {
  const category = categories.get(method);
  if (!category) return;
  return {
    id: operationId(requestId), name: msg(category), target,
    fullTarget: selector && workloadTarget(selector), status: 'pending', label: msg('operations.preparing'),
  };
}

export function useWorkloadManagementPresentation(cancel: (requestId: string, token: string) => void,
  retry: (item: Decision) => void,
  recordResolution?: (item: Decision & { method: string }, outcome: string, detail?: string) => void) {
  const sendTail = useRef(Promise.resolve());
  const membership = useRef(new Map<string, WorkloadGroup>());
  const [groups, setGroups] = useState<WorkloadGroup[]>([]);
  const attention = useRef(new Map<string, Activity>());
  const busy = useRef(new Set<string>());
  const available = useRef(new Map<string, Decision>());
  const retryLatest = useRef(retry);
  retryLatest.current = retry;
  const cancelLatest = useRef(cancel);
  cancelLatest.current = cancel;
  useEffect(() => {
    let live = true;
    const retries = listen<string>(retryEvent, ({ payload }) => {
      const decision = available.current.get(payload);
      if (live && decision) retryLatest.current(decision);
    }, { target: workloadActionWindow });
    const subscription = listen<Cancel>(cancelEvent, ({ payload }) => {
      if (live) cancelLatest.current(payload.requestId, payload.token);
    }, { target: workloadActionWindow });
    return () => {
      live = false;
      for (const sub of [subscription, retries]) void sub.then(stop => stop()).catch(() => {});
    };
  }, []);

  const send = useCallback((update: Update) => {
    sendTail.current = sendTail.current.then(() => emitTo(mainWindow, updateEvent, update)).catch(() => {});
  }, []);
  function reconcile(scope: Scope, inventory: Inventory) {
    if (!attention.current.size) return;
    const rows = new Map(inventory.rows.map(row => [identityKey(row.workload), row]));
    for (const [requestId, item] of attention.current) {
      const target = item.target!;
      if (JSON.stringify(target.scope) !== JSON.stringify(scope)) continue;
      const id = identityKey(target.workload!);
      const record = rows.get(id);
      available.current.delete(requestId);
      if (busy.current.has(id) || !record && !inventory.complete) {
        send({ requestId, current: 'busy' });
      } else if (!record || !discarded(record)) {
        attention.current.delete(requestId);
        send({ requestId, current: 'resolved' });
      } else {
        if (retryable(record)) available.current.set(requestId, {
          requestId, label: item.displayTarget ?? item.identity, target,
        });
        send({ requestId, current: record });
      }
    }
  }

  function observe(item: Activity) {
    const { requestId } = item;
    if (!requestId) return;
    if (item.presentationMethod && item.method.endsWith('.cancel')) {
      if (!activeActivity(item) && !['success', 'cancelled'].includes(item.outcome)) {
        const message = item.method === 'export.cancel' ? 'workloads.exportCancelResult'
          : item.method === 'cleanup.cancel' ? 'workloads.cleanupCancelResult' : 'workloads.queueCancelResult';
        send({ requestId, cancelProblem: msg(message, { status: workloadStatus(item.outcome), detail: workloadDiagnosticText(item) }) });
      }
      return;
    }
    const row = workloadRow(requestId, item.presentationMethod ?? item.method, item.displayTarget ?? item.identity, item.target);
    if (!row) return;
    if (item.method === 'cleanup.start' && item.target?.workload) {
      const key = identityKey(item.target.workload);
      if (activeActivity(item)) {
        busy.current.add(key);
        for (const [id, prior] of attention.current) {
          if (identityKey(prior.target!.workload!) !== key || !available.current.delete(id)) continue;
          send({ requestId: id, current: 'busy' });
        }
      } else {
        busy.current.delete(key);
        if (item.outcome === 'deletion_incomplete') attention.current.set(requestId, item);
      }
    }
    const decision = (item.method === 'export.prepare' || item.method === 'actions.resolve') && item.outcome === 'success';
    send({ requestId, row: projectWorkloadActivity(row, decision ? { ...item, outcome: 'decision_required' } : item) });
  }

  function submit(method: string, members: readonly Decision[], decision = false) {
    const children = members.flatMap(({ requestId, label, target }) => {
      const row = workloadRow(requestId, method, label, target);
      return !row ? [] : decision ? [{ ...row, status: 'decision' as const, label: msg('workloads.decisionRequired') }] : [row];
    });
    if (children.length > 1) {
      const id = 'workload-management:batch:' + crypto.randomUUID();
      const name = children[0].name;
      const definition = { id, method, name, members, decision };
      for (const member of members) membership.current.set(member.requestId, definition);
      setGroups(previous => [definition, ...previous]);
      send({ group: { id, name }, children });
    }
    else if (children.length) send({ requestId: members[0].requestId, row: children[0] });
  }

  function resolveUnavailable(requestId: string, result?: Candidates) {
    const detail = result && evidenceText({
      code: result.code ?? null,
      diagnostics: result.diagnostics,
      candidates: result.rows.flatMap(({ title, unavailable }) => unavailable ? [{ title, ...unavailable }] : []),
    });
    resolve(requestId, 'unavailable', detail);
  }

  function resolve(requestId: string, resolution: 'cancelled' | 'unavailable', detail?: string) {
    const group = membership.current.get(requestId);
    const member = group?.members.find(candidate => candidate.requestId === requestId);
    if (group && member) recordResolution?.({ ...member, method: group.method }, resolution, detail);
    send({ requestId, resolution, detail });
  }

  return { observe, reconcile, submit, resolveUnavailable, groups,
    bind: (requestId: string) => ({ operationId: operationId(requestId), groupId: membership.current.get(requestId)?.id }),
    abandon: (requestId: string) => resolve(requestId, 'cancelled') };
}

export function useWorkloadManagementFeed(revise: ReviseHubOperation, update: UpdateHubOperations, open?: () => Promise<void>) {
  const openLatest = useRef(open);
  openLatest.current = open;
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let live = true;
    const subscription = listen<Update>(updateEvent, ({ payload }) => {
      if (!live) return;
      if ('group' in payload) {
        update([], [{ ...payload.group, children: payload.children.map(row => ({ ...row, cancel: undefined })) }]);
        return;
      }
      const { requestId } = payload;
      revise(operationId(requestId), previous => {
        if ('cancelProblem' in payload) return previous && previous.status !== 'problem'
          ? { ...previous, detail: payload.cancelProblem } : previous;
        if ('resolution' in payload) return previous && {
          ...previous, status: payload.resolution === 'cancelled' ? 'cancelled' : 'problem',
          label: workloadStatus(payload.resolution), cancel: undefined, detail: payload.detail,
          awaitingReceipt: undefined,
        };
        if ('current' in payload) {
          if (previous?.cleanupOutcome !== 'deletion_incomplete') return previous;
          const record = payload.current;
          if (record === 'busy') return { ...previous, retryDeletion: undefined };
          if (record === 'resolved') return {
            ...previous, status: 'success', label: workloadStatus('removed'), cleanupOutcome: 'removed',
            retryDeletion: undefined, residuals: undefined, detail: undefined,
          };
          const retryDeletion = retryable(record) ? () => {
            void (openLatest.current?.() ?? Promise.resolve()).then(() =>
              emitTo(workloadActionWindow, retryEvent, requestId)).catch(() => {});
          } : undefined;
          return { ...previous, retryDeletion, residuals: record.unresolved,
            label: msg('workloads.remainingDeletion', { count: record.remaining_count }) };
        }
        const row = payload.row;
        const action = row.cancel;
        const cancel = action && {
          label: action.label,
          run: () => { void emitTo(workloadActionWindow, cancelEvent, {
            requestId, token: action.token,
          } satisfies Cancel).catch(() => {}); },
        };
        return { ...row, cancel, fullTarget: row.fullTarget ?? previous?.fullTarget,
          detail: row.detail ?? (row.status !== 'problem' ? previous?.detail : undefined) };
      });
    }, { target: mainWindow });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [revise, update]);
}
