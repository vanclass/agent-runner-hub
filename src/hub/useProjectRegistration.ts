import { useRef, useState } from 'react';
import {
  managementRequest, type ManagementResponse, type Operation, type RegistrationAccepted, type RegistrationKind,
  type RegistrationView,
} from './projectManagement';

export type RegistrationEntryPoint = RegistrationKind | 'reconnect';

export function useProjectRegistration() {
  const [views, setViews] = useState<Partial<Record<RegistrationEntryPoint, RegistrationView>>>({});
  const [uncertain, setUncertain] = useState(false);
  const current = useRef(views);
  const generation = useRef(0);
  const sending = useRef(false);

  function keep(kind: RegistrationEntryPoint, next?: RegistrationView) {
    current.current = { ...current.current, [kind]: next };
    setViews(current.current);
  }

  function entryForDraft(id?: string | null) {
    return id ? (Object.keys(current.current) as RegistrationEntryPoint[])
      .find(kind => current.current[kind]?.draft_id === id) : undefined;
  }

  function disconnect() {
    ++generation.current;
    if (sending.current || Object.values(current.current).some(view => view?.busy)) setUncertain(true);
    sending.current = false;
    current.current = {};
    setViews(current.current);
  }

  async function open(kind: RegistrationEntryPoint) {
    const version = generation.current;
    const reply = await managementRequest<RegistrationView>('registration.open', {
      kind: kind === 'reconnect' ? 'link' : kind,
    });
    if (version === generation.current && reply.result) {
      keep(kind, { ...reply.result, inputIdentity: reply.result.interaction_id });
    }
    return reply;
  }

  async function refresh(kind: RegistrationEntryPoint, draftId: string, operationId?: string, rejected = false) {
    const version = generation.current;
    const previous = current.current[kind];
    const reply = await managementRequest<RegistrationView>('registration.view', { draft_id: draftId }).catch(error => {
      const active = current.current[kind];
      if (version === generation.current && active?.draft_id === draftId &&
          (!operationId || active.operation_id === operationId)) keep(kind, { ...active, unavailable: true });
      throw error;
    });
    const active = current.current[kind];
    if (version !== generation.current || active?.draft_id !== draftId ||
        (operationId && active.operation_id !== operationId)) return;
    if (reply.result?.draft_id === draftId && (!operationId || reply.result.operation_id === operationId)) {
      const before = previous?.user_action;
      const after = reply.result.user_action;
      const sameInput = rejected && before?.kind === 'input' && after?.kind === 'input' &&
        !before.protected && !after.protected && before.setting_id === after.setting_id &&
        before.continuation === after.continuation && JSON.stringify(before.types) === JSON.stringify(after.types) &&
        JSON.stringify(before.accepted_value) === JSON.stringify(after.accepted_value);
      const view = { ...reply.result, inputIdentity: sameInput ? previous?.inputIdentity : reply.result.interaction_id };
      keep(kind, view);
      return view;
    }
    keep(kind, { ...active, unavailable: true });
  }

  async function send(kind: RegistrationEntryPoint, method: string, params: Record<string, unknown> = {},
    observeReply?: (reply: ManagementResponse<RegistrationAccepted>, operationId?: string) => void) {
    const active = current.current[kind];
    if (!active || active.closed || active.busy || active.unavailable) return;
    const version = generation.current;
    const { draft_id, interaction_id, review_id } = active;
    sending.current = true;
    try {
      const reply = await managementRequest<RegistrationAccepted>(method, {
        ...params, draft_id, interaction_id,
        ...(method === 'registration.invoke' && review_id ? { review_id } : {}),
      });
      const accepted = reply.result;
      const admitted = reply.outcome === 'accepted' && accepted?.operation_id && accepted.draft_id === draft_id &&
        accepted.interaction_id === accepted.operation_id ? accepted : undefined;
      const currentGeneration = version === generation.current;
      if (currentGeneration && admitted) {
        keep(kind, { ...active, interaction_id: admitted.interaction_id, operation_id: admitted.operation_id, busy: true });
      }
      observeReply?.(reply, admitted?.operation_id);
      if (!currentGeneration) return;
      if (!admitted) await refresh(kind, draft_id, undefined, true);
      return reply;
    } catch (error) {
      if (version === generation.current) {
        setUncertain(true);
        keep(kind);
      }
      throw error;
    } finally {
      if (version === generation.current) sending.current = false;
    }
  }

  async function settle(operation: Operation) {
    const kind = entryForDraft(operation.draft_id);
    const active = kind && current.current[kind];
    if (!kind || !active || !active.busy || operation.request_id !== active.operation_id) return;
    return refresh(kind, active.draft_id, operation.request_id, operation.action === 'submit' &&
      ['rejected', 'failed'].includes(operation.outcome ?? ''));
  }

  return { views, uncertain, disconnect, open, send, settle, entryForDraft };
}
