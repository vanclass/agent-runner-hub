import { useRef, useState } from 'react';
import {
  managementRequest, type Operation, type RegistrationAccepted, type RegistrationKind, type RegistrationView,
} from './projectManagement';

export type RegistrationEntryPoint = RegistrationKind | 'reconnect';

export function useProjectRegistration() {
  const [view, setView] = useState<RegistrationView>();
  const [entryPoint, setEntryPoint] = useState<RegistrationEntryPoint>();
  const [uncertain, setUncertain] = useState(false);
  const current = useRef<RegistrationView>();
  const generation = useRef(0);
  const sending = useRef(false);

  function keep(next?: RegistrationView) {
    current.current = next;
    setView(next);
  }

  function disconnect() {
    ++generation.current;
    if (sending.current || current.current?.busy) setUncertain(true);
    sending.current = false;
    keep();
  }

  async function open(kind: RegistrationEntryPoint) {
    const version = generation.current;
    const reply = await managementRequest<RegistrationView>('registration.open', {
      kind: kind === 'reconnect' ? 'link' : kind,
    });
    if (version === generation.current && reply.result) {
      keep(reply.result);
      setEntryPoint(kind);
    }
    return reply;
  }

  async function refresh(draftId: string, operationId?: string) {
    const version = generation.current;
    const reply = await managementRequest<RegistrationView>('registration.view', { draft_id: draftId });
    if (version !== generation.current || current.current?.draft_id !== draftId ||
        (operationId && current.current.operation_id !== operationId)) return;
    if (reply.result?.draft_id === draftId && (!operationId || reply.result.operation_id === operationId)) {
      keep(reply.result);
      return reply.result;
    }
  }

  async function send(method: string, params: Record<string, unknown> = {}) {
    const active = current.current;
    if (!active || active.closed || active.busy) return;
    const version = generation.current;
    const { draft_id, interaction_id, review_id } = active;
    sending.current = true;
    try {
      const reply = await managementRequest<RegistrationAccepted>(method, {
        ...params, draft_id, interaction_id,
        ...(method === 'registration.invoke' && review_id ? { review_id } : {}),
      });
      if (version !== generation.current) return;
      const accepted = reply.result;
      if (reply.outcome === 'accepted' && accepted?.operation_id && accepted.draft_id === draft_id &&
          accepted.interaction_id === accepted.operation_id) {
        keep({ ...active, interaction_id: accepted.interaction_id, operation_id: accepted.operation_id, busy: true });
      } else {
        await refresh(draft_id);
      }
      return reply;
    } catch (error) {
      if (version === generation.current) {
        setUncertain(true);
        keep();
      }
      throw error;
    } finally {
      if (version === generation.current) sending.current = false;
    }
  }

  async function settle(operation: Operation) {
    const active = current.current;
    if (!active?.busy || operation.draft_id !== active.draft_id || operation.request_id !== active.operation_id) return;
    return refresh(active.draft_id, operation.request_id);
  }

  return { view, entryPoint, uncertain, disconnect, open, send, settle,
    ownsDraft: (id?: string | null) => !!id && current.current?.draft_id === id };
}
