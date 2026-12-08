import { useRef, useState } from 'react';
import type { HubLanguage } from './preferences';
import { HubError, msg } from './i18n';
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

export function sameRegistrationInteraction(a: RegistrationView | undefined, b: RegistrationView) {
  return a?.draft_id === b.draft_id && a.workerId === b.workerId && a.interaction_id === b.interaction_id;
}

export function useProjectRegistration(language: HubLanguage) {
  const locale = useRef(language);
  locale.current = language;
  const [views, setViews] = useState<Partial<Record<RegistrationEntryPoint, RegistrationView>>>({});
  const [uncertain, setUncertain] = useState(false);
  const current = useRef(views);
  const lost = useRef(new Set<number>()).current;
  const [refreshing, setRefreshing] = useState(false);
  const refreshingUnlink = useRef<Promise<RegistrationView | undefined>>();
  const unlinkRefreshDeferred = useRef(false);

  function keep(kind: RegistrationEntryPoint, next?: RegistrationView) {
    current.current = { ...current.current, [kind]: next };
    setViews(current.current);
  }

  function entryForDraft(id?: string | null, worker?: number) {
    return id ? (Object.keys(current.current) as RegistrationEntryPoint[])
      .find(kind => current.current[kind]?.draft_id === id && current.current[kind]?.workerId === worker) : undefined;
  }

  function disconnect(workerId: number) {
    lost.add(workerId);
    for (const kind of Object.keys(current.current) as RegistrationEntryPoint[]) {
      const view = current.current[kind];
      if (view?.workerId !== workerId || view.closed) continue;
      if (view.busy) setUncertain(true);
      keep(kind);
    }
  }

  async function open(kind: RegistrationEntryPoint) {
    const reply = await managementRequest<RegistrationView>('registration.open', { kind, language: locale.current });
    if (!lost.has(reply.workerId) && reply.result) {
      if (reply.result.intent !== kind) throw new HubError(msg('project.registrationUnavailable'));
      if (kind === 'unlink') unlinkRefreshDeferred.current = false;
      keep(kind, { ...reply.result, workerId: reply.workerId, inputIdentity: reply.result.interaction_id });
    }
    return reply;
  }

  function projectView(kind: RegistrationEntryPoint, previous: RegistrationView, next?: RegistrationView,
    operationId?: string, rejected = false) {
    const { draft_id: draftId, workerId } = previous;
    const active = current.current[kind];
    if (lost.has(workerId) || active?.draft_id !== draftId || active.workerId !== workerId ||
        (operationId ? active.operation_id !== operationId : active.interaction_id !== previous.interaction_id)) return;
    if (next?.draft_id === draftId && next.intent === kind && !next.busy &&
        (!operationId || (next.operation_id === operationId && next.interaction_id === operationId))) {
      const before = previous.user_action;
      const after = next.user_action;
      const sameInput = rejected && before?.kind === 'input' && after?.kind === 'input' &&
        !before.protected && !after.protected && before.setting_id === after.setting_id &&
        before.continuation === after.continuation && JSON.stringify(before.types) === JSON.stringify(after.types) &&
        JSON.stringify(before.accepted_value) === JSON.stringify(after.accepted_value);
      const view = { ...next, workerId, inputIdentity: sameInput ? previous.inputIdentity : next.interaction_id };
      keep(kind, view);
      return view;
    }
    keep(kind, { ...active, unavailable: true });
  }

  async function send(kind: RegistrationEntryPoint, method: string, params: Record<string, unknown> = {},
    jobId?: string, observe?: (update: ProjectJobUpdate<RegistrationAccepted>) => void) {
    const active = current.current[kind];
    if (!active || active.closed || active.busy || active.unavailable ||
        (kind === 'unlink' && refreshingUnlink.current)) return;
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
        setUncertain(true);
        keep(kind);
      }
      throw error;
    }
  }

  function settle(kind: RegistrationEntryPoint, previous: RegistrationView, next: RegistrationView | undefined,
    operation: Operation) {
    if (!operation.terminal || operation.draft_id !== previous.draft_id) return;
    return projectView(kind, previous, next, operation.request_id, operation.action === 'submit' &&
      ['rejected', 'failed'].includes(operation.outcome ?? ''));
  }

  async function refreshRejected(kind: RegistrationEntryPoint, previous: RegistrationView) {
    if (lost.has(previous.workerId)) return;
    const reply = await managementRequest<RegistrationView>('registration.view',
      { draft_id: previous.draft_id, language: locale.current }, previous.workerId);
    return projectView(kind, previous, reply.result, undefined, true);
  }

  function refreshUnlink() {
    if (refreshingUnlink.current) return refreshingUnlink.current;
    const previous = current.current.unlink;
    if (!previous || previous.closed || lost.has(previous.workerId)) return;
    if (previous.busy) {
      unlinkRefreshDeferred.current = true;
      return;
    }
    if (!previous.refresh_available) return;
    unlinkRefreshDeferred.current = false;
    setRefreshing(true);
    const refresh = async (view: RegistrationView) => managementRequest<RegistrationView>('registration.refresh',
      { draft_id: view.draft_id, interaction_id: view.interaction_id }, view.workerId);
    refreshingUnlink.current = (async () => {
      let active = previous;
      let reply = await refresh(active);
      if (reply.diagnostic?.failure_code === 'PROJECT_MANAGEMENT_INTERACTION_CHANGED') {
        const latest = await refreshRejected('unlink', active);
        if (!latest?.refresh_available || latest.closed) return;
        active = latest;
        reply = await refresh(active);
      }
      if (!reply.result) {
        if (!lost.has(active.workerId) && current.current.unlink === active) {
          keep('unlink', { ...active, unavailable: true, diagnostic: reply.diagnostic });
        }
        return;
      }
      // Refresh projects an idle view. It does not admit or settle an operation.
      return projectView('unlink', active, reply.result);
    })().catch(error => {
      const active = current.current.unlink;
      if (!lost.has(previous.workerId) && active?.draft_id === previous.draft_id && active.workerId === previous.workerId) {
        keep('unlink', { ...active, unavailable: true });
      }
      throw error;
    }).finally(() => { refreshingUnlink.current = undefined; setRefreshing(false); });
    return refreshingUnlink.current;
  }

  async function localize(kind: RegistrationEntryPoint, previous: RegistrationView, language: HubLanguage) {
    if (lost.has(previous.workerId) || (kind === 'unlink' && refreshingUnlink.current)) return;
    const { result } = await managementRequest<RegistrationView>('registration.view',
      { draft_id: previous.draft_id, language }, previous.workerId);
    if (current.current[kind] !== previous || lost.has(previous.workerId) ||
        !result || result.busy || result.intent !== kind || result.draft_id !== previous.draft_id ||
        result.interaction_id !== previous.interaction_id || result.review_id !== previous.review_id ||
        result.language !== locale.current) return;
    keep(kind, { ...previous, ...result, workerId: previous.workerId });
  }

  return { views, uncertain, disconnect, open, send, settle, refreshRejected, refreshUnlink, refreshing, entryForDraft, localize,
    unlinkRefreshDeferred: () => unlinkRefreshDeferred.current,
    currentView: (kind: RegistrationEntryPoint) => current.current[kind] };
}
