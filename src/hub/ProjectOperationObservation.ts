import { isSettingsApply, managementRequest, projectOperationId, registrationKey, type Diagnostic, type ManagementEvent, type ManagementResponse,
  type Operation } from './projectManagement';
import { registrationEffect, type ProjectEffect } from './projectManagementResults';
import { distinctDiagnostics } from './ProjectDiagnostic';

type Binding = {
  draftId?: string; effect?: ProjectEffect; project?: string; live: boolean;
  workerId: number; jobId?: string; interactionId?: string | null;
  reviewed?: { project_type?: string; scm?: string; repository?: string; scm_mode?: string };
  entryPoint?: import('./useProjectRegistration').RegistrationEntryPoint;
};
export type ProjectOperationIntent = { draftId: string; workerId: number; action: string; effect: ProjectEffect;
  project?: string; entryPoint?: Binding['entryPoint'] };
export type ProjectRequestIssue = ProjectOperationIntent & {
  identity: string; outcome: 'rejected' | 'unsent' | 'unverified'; diagnostic: Diagnostic;
};
type ExecutionRequest = ProjectOperationIntent & { identity: string; previous: Set<string>; candidate?: string };
export type ProjectOperationAttempt = {
  key: string;
  workerId?: number;
  operation: Operation;
  events: ManagementEvent[];
  binding?: Binding;
  responseBound?: boolean;
  settled?: string;
  requirement?: ManagementEvent;
  detailed?: boolean;
  detailRequested?: boolean;
  eventRevision?: number;
};
export class ProjectOperationObservation {
  readonly attempts = new Map<string, ProjectOperationAttempt>();
  readonly requestIssues = new Map<string, ProjectRequestIssue>();
  private readonly uncertainRequests = new Map<string, ExecutionRequest>();
  private readonly inspections = new Map<string, Promise<void>>();
  private requestSequence = 0;
  private drained = false;
  get streamDrained() { return this.drained; }

  registrationAttempt(view: { workerId: number; operation_id?: string }) {
    if (view.operation_id) return this.attempts.get(registrationKey(view.workerId, view.operation_id));
  }

  registrationLog(view: { draft_id: string; workerId: number; operation_id?: string }) {
    let latest: ProjectOperationAttempt | undefined;
    for (const attempt of this.attempts.values()) {
      if (attempt.workerId !== view.workerId || (attempt.operation.draft_id ?? attempt.binding?.draftId) !== view.draft_id ||
          (!attempt.binding?.effect && !registrationEffect(attempt.operation))) continue;
      if (!latest || !attempt.operation.terminal || latest.operation.terminal) latest = attempt;
    }
    return latest ?? this.registrationAttempt(view);
  }
  constructor(private readonly changed: () => void,
    private readonly settled: (operation: Operation, binding: Binding) => Promise<void>,
    private readonly failed: (error: unknown) => void) {}

  beginRequest(intent: ProjectOperationIntent): ExecutionRequest {
    return { ...intent, identity: `request:${++this.requestSequence}`, previous: new Set(this.attempts.keys()) };
  }

  requestResponse(request: ExecutionRequest, reply: ManagementResponse<unknown>, key?: string) {
    if (key) {
      for (const pending of this.uncertainRequests.values()) pending.previous.add(key);
      return;
    }
    if (reply.outcome === 'accepted' && request.candidate) {
      this.admitRequest(request, request.candidate);
      return;
    }
    if (!['accepted', 'rejected', 'failed', 'blocked', 'unverified', 'partial'].includes(reply.outcome)) return;
    const outcome = reply.outcome === 'rejected' ? 'rejected' : 'unverified';
    this.requestIssue(request, outcome, reply.diagnostic);
  }

  requestFailed(request: ExecutionRequest, error: unknown) {
    const failure = error && typeof error === 'object' ? error : {};
    const unsent = 'unsent' in failure && failure.unsent === true;
    const nativeDetail = (unsent || 'request_id' in failure) && 'detail' in failure && typeof failure.detail === 'string'
      ? failure.detail : undefined;
    this.requestIssue(request, unsent ? 'unsent' : 'unverified', nativeDetail ? { actual_result: nativeDetail } : undefined);
  }

  private requestIssue(request: ExecutionRequest, outcome: ProjectRequestIssue['outcome'], diagnostic?: Diagnostic) {
    if (outcome === 'unverified' && request.candidate) {
      this.admitRequest(request, request.candidate);
      return;
    }
    const { identity, draftId, workerId, action, effect, project, entryPoint } = request;
    this.requestIssues.set(identity, { identity, draftId, workerId, action, effect, project, entryPoint, outcome,
      diagnostic: { ...diagnostic, failure_code: diagnostic?.failure_code ?? ({
        rejected: 'PROJECT_MANAGEMENT_REQUEST_REJECTED', unsent: 'PROJECT_MANAGEMENT_REQUEST_UNSENT',
        unverified: 'PROJECT_MANAGEMENT_REQUEST_DELIVERY_UNVERIFIED',
      })[outcome] } });
    if (outcome === 'unverified') this.uncertainRequests.set(identity, request);
    this.changed();
  }

  private admitRequest(request: ExecutionRequest, operationId: string) {
    const attempt = this.attempts.get(operationId);
    if (!attempt) return;
    this.uncertainRequests.delete(request.identity);
    this.requestIssues.delete(request.identity);
    this.bind(attempt.operation.request_id, attempt.operation.operation, {
      draftId: request.draftId, workerId: request.workerId, effect: request.effect,
      project: request.project, entryPoint: request.entryPoint, live: true,
    }, operationId);
  }

  private matchingRequests(id: string, draftId?: string | null, action?: string, workerId?: number, current?: ExecutionRequest) {
    return [...this.uncertainRequests.values(), ...(current ? [current] : [])].filter(request =>
      request.draftId === draftId && request.action === action && !request.previous.has(id) &&
      (workerId === undefined || request.workerId === workerId) &&
      (!request.candidate || request.candidate === id));
  }

  private ensure(key: string, id: string, operation: string, project?: string, workerId?: number) {
    let attempt = this.attempts.get(key);
    if (!attempt) {
      attempt = { key, workerId, operation: { request_id: id, operation, project, state: 'accepted', terminal: false }, events: [] };
      this.attempts.set(key, attempt);
    }
    attempt.workerId ??= workerId;
    return attempt;
  }

  load(items: Operation[], observedWorker: number) {
    const identity = (item: Operation) => {
      const worker = item.operation_id && item.draft_id && item.sequence == null ? observedWorker : undefined;
      return { worker, key: worker === undefined ? item.request_id : registrationKey(worker, item.request_id) };
    };
    const candidates = new Map<ExecutionRequest, Operation[]>();
    for (const item of items) {
      const { key, worker } = identity(item);
      for (const request of this.matchingRequests(key, item.draft_id, item.action, worker)) {
        const matches = candidates.get(request) ?? [];
        matches.push(item);
        candidates.set(request, matches);
      }
    }
    for (const item of items) {
      const { key, worker } = identity(item);
      const attempt = this.ensure(key, item.request_id, item.operation, item.project, worker);
      if (item.operation === 'project_update') {
        if (!attempt.detailed || attempt.operation.completed_at !== item.completed_at) {
          attempt.operation = item;
          attempt.detailed = false;
          attempt.detailRequested = false;
        }
        continue;
      }
      if (worker === undefined && attempt.operation.terminal && !item.terminal) {
        void this.inspect(key);
        continue;
      }
      const previous = attempt.operation;
      if (previous.outcome === 'unverified' && !item.terminal && attempt.binding?.live) {
        if (key === item.request_id) void this.inspect(key);
        continue;
      }
      if ((!attempt.detailed && (!previous.terminal || item.terminal)) || (!previous.terminal && item.terminal) ||
          (!previous.terminal && !attempt.binding && previous.state !== item.state)) {
        attempt.operation = { ...item, project: item.project ?? previous.project };
        attempt.detailed = false;
      } else {
        attempt.operation = { ...item, ...previous };
      }
      if (!attempt.detailed && !this.inspections.has(key)) attempt.detailRequested = false;
      const matches = this.matchingRequests(key, item.draft_id, item.action, worker);
      if (matches.length === 1 && candidates.get(matches[0])?.length === 1) {
        this.admitRequest(matches[0], key);
        if (!item.outcome) void this.inspect(key);
        continue;
      }
      // Only attempts already bound in this Hub are eligible for delivery upon recovery.
      const settings = isSettingsApply(item.operation) || item.operation === 'publication_retry';
      if (attempt.binding?.live && settings && attempt.operation.outcome === 'unverified') {
        void this.inspect(key);
      } else if (attempt.binding?.live && item.terminal && !attempt.operation.outcome) {
        void this.fillLatest(key);
      } else {
        this.finish(attempt);
      }
    }
    this.changed();
  }

  bind(id: string, operation: string, binding: Binding, key = id) {
    const attempt = this.ensure(key, id, operation, binding.project, binding.workerId);
    const configuration = binding.effect === 'settings' || binding.effect === 'publication_retry';
    const acceptedSettings = key === id && !!binding.jobId && configuration &&
      (attempt.operation.operation === operation ||
        isSettingsApply(attempt.operation.operation) && isSettingsApply(operation));
    const differentWorker = attempt.workerId !== binding.workerId;
    if (differentWorker && !acceptedSettings) return;
    const previousJob = attempt.binding?.jobId;
    const retainedTerminal = attempt.operation.terminal && attempt.binding?.draftId !== binding.draftId;
    const crossedInteraction = binding.interactionId && attempt.events.some(event =>
      event.draft_id !== binding.draftId || event.interaction_id !== binding.interactionId);
    if (acceptedSettings && (differentWorker || crossedInteraction ||
        (previousJob && previousJob !== binding.jobId) || retainedTerminal)) {
      attempt.workerId = binding.workerId;
      attempt.operation = { request_id: id, operation, project: binding.project ?? attempt.operation.project,
        sequence: attempt.operation.sequence, accepted_at: attempt.operation.accepted_at,
        state: 'accepted', terminal: false };
      attempt.events = [];
      attempt.requirement = undefined;
      attempt.settled = undefined;
      attempt.detailed = false;
      attempt.detailRequested = false;
      attempt.eventRevision = (attempt.eventRevision ?? 0) + 1;
    }
    if (binding.draftId) {
      for (const other of this.attempts.values()) {
        if (other !== attempt && other.binding?.draftId === binding.draftId &&
            other.workerId === binding.workerId) other.requirement = undefined;
      }
    }
    attempt.binding = binding;
    attempt.responseBound = true;
    if (!attempt.operation.operation) attempt.operation = { ...attempt.operation, operation,
      project: attempt.operation.project ?? binding.project };
    this.changed();
    this.finish(attempt);
  }

  receive(workerId: number, event: ManagementEvent, registration: boolean, intent?: ExecutionRequest) {
    const id = event.operation_id;
    if (!id || (registration && event.interaction_id !== id)) return;
    const key = registration ? registrationKey(workerId, id) : id;
    const matches = this.matchingRequests(key, event.draft_id, event.action, workerId, intent);
    const pendingResponse = matches.length === 1 ? matches[0] : undefined;
    const operation = event.action === 'settings.retry_publication' ? 'publication_retry' : 'settings_apply';
    const attempt = this.ensure(key, id, registration ? '' : operation, event.project ?? undefined, workerId);
    if (attempt.workerId !== workerId || attempt.binding?.draftId && attempt.binding.draftId !== event.draft_id) return;
    if (attempt.binding?.interactionId && attempt.binding.interactionId !== event.interaction_id) return;
    if (pendingResponse && !attempt.binding) {
      pendingResponse.candidate = key;
      attempt.binding = { draftId: pendingResponse.draftId, effect: pendingResponse.effect,
        project: pendingResponse.project, workerId, entryPoint: pendingResponse.entryPoint, live: true };
    }
    if (event.project && !attempt.operation.project) attempt.operation = { ...attempt.operation, project: event.project };
    if (event.event === 'user_action') attempt.requirement = event;
    if (['progress', 'checkpoint', 'guidance', 'completion', 'release_result', 'user_action'].includes(event.event)) {
      attempt.events.push(event);
    }
    if (event.operation && this.matches(id, event.operation, event.draft_id ?? attempt.binding?.draftId, registration) &&
      (!event.operation.terminal || event.operation.outcome)) {
      attempt.eventRevision = (attempt.eventRevision ?? 0) + 1;
      this.keep(attempt, event.operation);
    }
    if (pendingResponse && pendingResponse !== intent) this.admitRequest(pendingResponse, key);
    this.changed();
  }

  receipt(key: string, workerId: number, item: Operation) {
    const attempt = this.attempts.get(key);
    if (!attempt || attempt.workerId !== workerId ||
        !this.matches(attempt.operation.request_id, item, attempt.binding?.draftId, key !== item.request_id)) return;
    this.keep(attempt, item);
    this.changed();
  }

  unverifiable(key: string, diagnostic?: Diagnostic) {
    const attempt = this.attempts.get(key);
    if (attempt) { this.uncertain(attempt, diagnostic); this.changed(); }
  }

  presentationFailed(key: string, workerId: number, diagnostic: Diagnostic) {
    const attempt = this.attempts.get(key);
    if (attempt?.workerId !== workerId || !attempt.operation.terminal) return false;
    attempt.operation = { ...attempt.operation, presentation_diagnostics: distinctDiagnostics([
      ...(attempt.operation.presentation_diagnostics ?? []), diagnostic]) };
    this.changed();
    return true;
  }

  private matches(id: string, item: Operation, draftId?: string, registration = false) {
    return item.request_id === id && (!item.operation_id || item.operation_id === id) &&
      (!registration || (item.draft_id === draftId && item.operation_id === id)) &&
      (!item.draft_id || !draftId || item.draft_id === draftId);
  }

  private keep(attempt: ProjectOperationAttempt, item: Operation, exactObservation = false) {
    const reopened = attempt.operation.terminal && !item.terminal;
    if (reopened && !exactObservation) return;
    const newSettlement = item.operation === 'project_update' && item.completed_at !== attempt.operation.completed_at;
    if (reopened || newSettlement) {
      attempt.detailRequested = false;
      attempt.events = [];
    }
    attempt.detailed = true;
    const previous = reopened || newSettlement ? undefined : attempt.operation;
    const retained = distinctDiagnostics([...(previous?.presentation_diagnostics ?? []),
      ...(item.presentation_diagnostics ?? []), previous?.presentation_diagnostic], [item.presentation_diagnostic]);
    attempt.operation = { ...previous, ...item,
      ...(retained.length && { presentation_diagnostics: retained }),
      project: item.project ?? attempt.operation.project ?? attempt.binding?.project };
    this.finish(attempt);
  }

  private finish(attempt: ProjectOperationAttempt) {
    const { operation, binding } = attempt;
    if (!binding || !attempt.responseBound || !operation.terminal || attempt.settled === operation.outcome) return;
    attempt.settled = operation.outcome;
    void this.settled(operation, binding).catch(this.failed);
  }

  fillLatest(id: string) {
    const attempt = this.attempts.get(id);
    if (!attempt || attempt.detailRequested) return;
    attempt.detailRequested = true;
    return this.inspect(id);
  }

  retainedSettings(id: string, project: string) {
    this.ensure(id, id, 'settings_apply', project);
    return this.fillLatest(id);
  }

  settlement(id: string, completedAt: string) {
    const attempt = this.attempts.get(id);
    if (attempt?.detailed && attempt.operation.operation === 'project_update' &&
        attempt.operation.terminal && attempt.operation.completed_at === completedAt) return attempt;
  }

  inspect(id: string, completedAt?: string) {
    const attempt = this.attempts.get(id);
    if (completedAt ? this.settlement(id, completedAt) : !attempt) return Promise.resolve();
    // Active reads are supplied by the native assignment. Registration receipts are process-local.
    if (attempt && (id !== attempt.operation.request_id || attempt.binding?.jobId &&
        !attempt.operation.terminal && attempt.operation.outcome !== 'unverified')) return Promise.resolve();
    const pending = this.inspections.get(id);
    if (pending) return pending;
    const eventRevision = attempt?.eventRevision;
    const inspection = (async () => {
      try {
        const operationId = projectOperationId(attempt?.binding?.jobId ?? 'history:' + id);
        const reply = await managementRequest<{ operation: Operation }>('operations.get', { operation_id: id },
          undefined, undefined, undefined, { operationId });
        const current = this.attempts.get(id);
        if (current?.eventRevision !== eventRevision) return;
        const item = reply.result?.operation;
        if (item && this.matches(id, item, current?.binding?.draftId) &&
            (!completedAt || item.operation === 'project_update')) {
          const observed = current ?? this.ensure(id, id, item.operation, item.project);
          this.keep(observed, item, true);
          if (item.terminal) observed.detailRequested = true;
        } else if (reply.diagnostic?.failure_code === 'PROJECT_MANAGEMENT_OPERATION_UNKNOWN') {
          if (current) this.uncertain(current, reply.diagnostic);
        } else this.failed(reply.diagnostic?.failure_code ?? reply.outcome);
        this.changed();
      } catch (error) {
        this.failed(error);
      } finally {
        this.inspections.delete(id);
      }
    })();
    this.inspections.set(id, inspection);
    return inspection;
  }

  private uncertain(attempt: ProjectOperationAttempt, diagnostic?: Diagnostic) {
    if (attempt.operation.terminal) return;
    attempt.operation = { ...attempt.operation, outcome: 'unverified', cancellable: false, diagnostic };
    this.finish(attempt);
  }

  disconnect(workerId: number | undefined, diagnostic?: Diagnostic) {
    for (const attempt of this.attempts.values()) {
      if (workerId === undefined || attempt.workerId === workerId) this.uncertain(attempt, diagnostic);
    }
    this.changed();
  }

  drain() {
    this.drained = true;
    this.disconnect(undefined, { failure_code: 'PROJECT_MANAGEMENT_SHUTDOWN_UNVERIFIED' });
  }

}

