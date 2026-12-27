import { useRef, useState } from 'react';
import type { HubLanguage } from './preferences';
import { errorText, HubError, msg, type HubText } from './i18n';
import { registrationEffect } from './projectManagementResults';
import {
  managementRequest, type Diagnostic, type Operation, type ProjectJobUpdate, type RegistrationAccepted, type RegistrationKind,
  type RegistrationView,
} from './projectManagement';

export type RegistrationEntryPoint = RegistrationKind;

export type RegistrationEdit = (method: string, params?: Record<string, unknown>,
  expected?: RegistrationView) => Promise<{
    operationId?: string;
    settled?: Promise<RegistrationSettlement | undefined>;
  } | undefined>;

export type RegistrationSettlement = {
  view?: RegistrationView; operation?: Operation; outcome?: string; diagnostic?: Diagnostic;
};

export type RegistrationRequestActivity = {
  id: string; outcome: string; diagnostic?: Diagnostic; issue?: HubText; noticeId?: string;
};

export function sameRegistrationInteraction(a: RegistrationView | undefined, b: RegistrationView) {
  return a?.draft_id === b.draft_id && a.workerId === b.workerId && a.interaction_id === b.interaction_id;
}

export function useProjectRegistration(language: HubLanguage) {
  const locale = useRef(language);
  locale.current = language;
  const [views, setViews] = useState<Partial<Record<RegistrationEntryPoint, RegistrationView>>>({});
  const [requests, setRequests] = useState<Partial<Record<RegistrationEntryPoint, RegistrationRequestActivity>>>({});
  const current = useRef(views);
  const lost = useRef(new Set<number>()).current;
  const [refreshing, setRefreshing] = useState<Partial<Record<RegistrationEntryPoint, boolean>>>({});
  const refreshes = useRef<Partial<Record<RegistrationEntryPoint, Promise<RegistrationView | undefined>>>>({}).current;
  const unlinkRefreshDeferred = useRef(false);

  function keep(kind: RegistrationEntryPoint, next?: RegistrationView) {
    current.current = { ...current.current, [kind]: next };
    setViews(current.current);
  }

  function entryForDraft(id?: string | null, worker?: number) {
    return id ? (Object.keys(current.current) as RegistrationEntryPoint[])
      .find(kind => current.current[kind]?.draft_id === id && current.current[kind]?.workerId === worker) : undefined;
  }

  function leaveClosedSelector(kind: RegistrationEntryPoint, view: RegistrationView) {
    if (!view.closed || !sameRegistrationInteraction(current.current[kind], view)) return false;
    keep(kind);
    return true;
  }

  function disconnect(workerId: number) {
    lost.add(workerId);
    for (const kind of Object.keys(current.current) as RegistrationEntryPoint[]) {
      const view = current.current[kind];
      if (view?.workerId !== workerId || view.closed) continue;
      keep(kind);
    }
  }

  function requestActivity(kind: RegistrationEntryPoint, activity?: RegistrationRequestActivity) {
    setRequests(current => ({ ...current, [kind]: activity }));
  }

  function requestFailed(kind: RegistrationEntryPoint, jobId: string, error: unknown) {
    const failure = error && typeof error === 'object' ? error : {};
    const id = 'request_id' in failure && typeof failure.request_id === 'string' ? failure.request_id : jobId;
    const outcome = 'kind' in failure && failure.kind === 'cancelled' ? 'cancelled'
      : 'unsent' in failure && failure.unsent ? 'unsent' : 'unverified';
    requestActivity(kind, { id, outcome, issue: errorText(error) });
  }

  async function open(kind: RegistrationEntryPoint, jobId: string) {
    requestActivity(kind, { id: jobId, outcome: 'running' });
    const reply = await managementRequest<RegistrationView>('registration.open', { kind, language: locale.current }, undefined, jobId);
    if (!lost.has(reply.workerId) && reply.result) {
      if (reply.result.intent !== kind || reply.result.operation !== kind) {
        throw new HubError(msg('project.registrationUnavailable'));
      }
      if (kind === 'unlink') unlinkRefreshDeferred.current = false;
      keep(kind, { ...reply.result, workerId: reply.workerId, inputIdentity: reply.result.interaction_id });
    }
    requestActivity(kind, reply.outcome === 'success' ? undefined
      : { id: reply.id || jobId, outcome: reply.outcome, diagnostic: reply.diagnostic });
    return reply;
  }

  function projectView(kind: RegistrationEntryPoint, previous: RegistrationView, next?: RegistrationView,
    operation?: Operation, rejected = false) {
    const { draft_id: draftId, workerId } = previous;
    const operationId = operation?.request_id;
    const active = current.current[kind];
    if (lost.has(workerId) || active?.draft_id !== draftId || active.workerId !== workerId ||
        (operationId ? active.operation_id !== operationId : active.interaction_id !== previous.interaction_id)) return;
    if (next?.draft_id === draftId && next.intent === kind && next.operation === kind && !next.busy &&
        (!operationId || (next.operation_id === operationId && next.interaction_id === operationId))) {
      const before = previous.user_action;
      const after = next.user_action;
      const sameInput = rejected && before?.kind === 'input' && after?.kind === 'input' &&
        !before.protected && !after.protected && before.setting_id === after.setting_id &&
        before.continuation === after.continuation && JSON.stringify(before.types) === JSON.stringify(after.types) &&
        JSON.stringify(before.accepted_value) === JSON.stringify(after.accepted_value);
      const view = { ...next, workerId, restoredEntry: next.restoredEntry ?? previous.restoredEntry,
        inputIdentity: sameInput ? previous.inputIdentity : next.interaction_id };
      keep(kind, view);
      return view;
    }
    if (registrationEffect(operation)) {
      const completed = { ...active, closed: true, busy: false, entries: [], user_action: undefined,
        review: undefined, review_id: undefined, back_available: false, diagnostic: undefined,
        guidance: undefined, recovery: undefined };
      keep(kind, completed);
      return completed;
    }
    keep(kind, { ...active, busy: false, unavailable: true });
  }

  async function send(kind: RegistrationEntryPoint, method: string, params: Record<string, unknown> = {},
    jobId?: string, observe?: (update: ProjectJobUpdate<RegistrationAccepted>) => void) {
    const active = current.current[kind];
    if (!active || active.closed || active.busy || active.unavailable || refreshes[kind]) return;
    const { draft_id, interaction_id, review_id, workerId } = active;
    try {
      const reply = await managementRequest<RegistrationAccepted>(method, {
        ...params, draft_id, interaction_id,
        ...(method === 'registration.invoke' && review_id ? { review_id } : {}),
      }, workerId, jobId, observe);
      const accepted = reply.result;
      const admitted = reply.outcome === 'accepted' && accepted?.operation_id && accepted.draft_id === draft_id &&
        accepted.interaction_id === accepted.operation_id && reply.workerId === workerId ? accepted : undefined;
      if (!lost.has(workerId) && admitted) {
        keep(kind, { ...active, interaction_id: admitted.interaction_id, operation_id: admitted.operation_id, busy: true });
      }
      return { reply, active, operationId: admitted?.operation_id };
    } catch (error) {
      if (!(error && typeof error === 'object' && 'unsent' in error && error.unsent)) {
        keep(kind);
      }
      throw error;
    }
  }

  function settle(kind: RegistrationEntryPoint, previous: RegistrationView, next: RegistrationView | undefined,
    operation: Operation, action?: unknown) {
    if (!operation.terminal || operation.draft_id !== previous.draft_id) return;
    if (action && next && previous.screen === 'registration_recovery' && next.screen !== previous.screen &&
        operation.outcome === 'success') {
      const restored = previous.entries.find(row => row.id === action && row.enabled &&
        (row.recovery_draft_id || row.recovery_attempt_id));
      if (restored) next = { ...next, restoredEntry: { label: restored.label, description: restored.description } };
    }
    return projectView(kind, previous, next, operation, operation.action === 'submit' &&
      ['rejected', 'failed'].includes(operation.outcome ?? ''));
  }

  async function refreshRejected(kind: RegistrationEntryPoint, previous: RegistrationView) {
    if (lost.has(previous.workerId)) return;
    const reply = await managementRequest<RegistrationView>('registration.view',
      { draft_id: previous.draft_id, language: locale.current }, previous.workerId);
    return projectView(kind, previous, reply.result, undefined, true);
  }

  function refresh(kind: RegistrationEntryPoint) {
    if (refreshes[kind]) return refreshes[kind];
    const previous = current.current[kind];
    if (!previous || previous.closed || lost.has(previous.workerId)) return;
    if (previous.busy) {
      if (kind === 'unlink') unlinkRefreshDeferred.current = true;
      return;
    }
    if (!previous.refresh_available && !previous.recovery_projection_unavailable) return;
    if (kind === 'unlink') unlinkRefreshDeferred.current = false;
    setRefreshing(state => ({ ...state, [kind]: true }));
    const refreshView = (view: RegistrationView) => managementRequest<RegistrationView>('registration.refresh',
      { draft_id: view.draft_id, interaction_id: view.interaction_id }, view.workerId);
    refreshes[kind] = (async () => {
      if (previous.recovery_projection_unavailable) return refreshRejected(kind, previous);
      let active = previous;
      let reply = await refreshView(active);
      if (reply.diagnostic?.failure_code === 'PROJECT_MANAGEMENT_INTERACTION_CHANGED') {
        const latest = await refreshRejected(kind, active);
        if (!latest?.refresh_available || latest.closed) return;
        active = latest;
        reply = await refreshView(active);
      }
      if (!reply.result) {
        if (!lost.has(active.workerId) && current.current[kind] === active) {
          keep(kind, { ...active, unavailable: true, diagnostic: reply.diagnostic });
        }
        return;
      }
      // Refresh projects an idle view. It does not admit or settle an operation.
      if (reply.workerId === active.workerId) return projectView(kind, active, reply.result);
    })().catch(error => {
      if (!lost.has(previous.workerId) && sameRegistrationInteraction(current.current[kind], previous)) {
        keep(kind, { ...previous, unavailable: true });
      }
      throw error;
    }).finally(() => {
      delete refreshes[kind];
      setRefreshing(state => ({ ...state, [kind]: false }));
    });
    return refreshes[kind];
  }

  async function localize(kind: RegistrationEntryPoint, previous: RegistrationView, language: HubLanguage) {
    if (lost.has(previous.workerId) || refreshes[kind]) return;
    const { result } = await managementRequest<RegistrationView>('registration.view',
      { draft_id: previous.draft_id, language }, previous.workerId);
    if (current.current[kind] !== previous || lost.has(previous.workerId) ||
        !result || result.busy || result.intent !== kind || result.operation !== kind || result.draft_id !== previous.draft_id ||
        result.interaction_id !== previous.interaction_id || result.review_id !== previous.review_id ||
        result.language !== locale.current) return;
    keep(kind, { ...result, workerId: previous.workerId, inputIdentity: previous.inputIdentity,
      restoredEntry: previous.restoredEntry });
  }

  return { views, requests, requestActivity, requestFailed, disconnect, open, send, settle, refreshRejected, refresh, refreshing, entryForDraft, localize,
    projectView, leaveClosedSelector, unlinkRefreshDeferred: () => unlinkRefreshDeferred.current,
    currentView: (kind: RegistrationEntryPoint) => current.current[kind] };
}
