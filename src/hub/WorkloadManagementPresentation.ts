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
import { mainWindow, workloadActionWindow, type Candidates, type Selector } from './workloadManagement';

const updateEvent = 'workload-management-operation';
const cancelEvent = 'workload-management-operation-cancel';

const categories = new Map<string, MessageKey>([
  ['export.prepare', 'workloads.exportZip'], ['export.start', 'workloads.exportZip'],
  ['cleanup.start', 'workloads.cleanSelected'], ['cleanup.bulk', 'workloads.cleanScope'],
  ['cleanup.cancel', 'workloads.cancelWaiting'], ['tag.write', 'workloads.saveTag'],
  ['recovery.adopt', 'workloads.recover'], ['workload.reissue', 'workloads.reissue'], ['workload.settle', 'workloads.settle'],
]);

type Cancel = { requestId: string; token: string };
type Update = { requestId: string } & ({ row: WorkloadRow } | { cancelProblem: HubText }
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
  recordResolution?: (item: Decision & { method: string }, outcome: string, detail?: string) => void) {
  const sendTail = useRef(Promise.resolve());
  const membership = useRef(new Map<string, WorkloadGroup>());
  const [groups, setGroups] = useState<WorkloadGroup[]>([]);
  const cancelLatest = useRef(cancel);
  cancelLatest.current = cancel;
  useEffect(() => {
    let live = true;
    const subscription = listen<Cancel>(cancelEvent, ({ payload }) => {
      if (live) cancelLatest.current(payload.requestId, payload.token);
    }, { target: workloadActionWindow });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, []);

  const send = useCallback((update: Update) => {
    sendTail.current = sendTail.current.then(() => emitTo(mainWindow, updateEvent, update)).catch(() => {});
  }, []);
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

  return { observe, submit, resolveUnavailable, groups,
    bind: (requestId: string) => ({ operationId: operationId(requestId), groupId: membership.current.get(requestId)?.id }),
    abandon: (requestId: string) => resolve(requestId, 'cancelled') };
}

export function useWorkloadManagementFeed(revise: ReviseHubOperation, update: UpdateHubOperations) {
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
