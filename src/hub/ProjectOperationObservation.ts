import { managementRequest, type Diagnostic, type ManagementEvent, type ManagementResponse,
  type Operation } from './projectManagement';
import type { ProjectEffect } from './projectManagementResults';

type Binding = {
  draftId?: string; effect?: ProjectEffect; project?: string; live: boolean;
  entryPoint?: import('./useProjectRegistration').RegistrationEntryPoint;
};
export type ProjectOperationIntent = { draftId: string; action: string; effect: ProjectEffect; project?: string };
export type ProjectRequestIssue = ProjectOperationIntent & {
  identity: string; outcome: 'rejected' | 'unsent' | 'unverified'; diagnostic: Diagnostic;
};
type ExecutionRequest = ProjectOperationIntent & { identity: string; previous: Set<string>; candidate?: string };
export type ProjectOperationAttempt = {
  operation: Operation;
  events: ManagementEvent[];
  binding?: Binding;
  responseBound?: boolean;
  querying?: Promise<void>;
  checkAgain?: boolean;
  timer?: number;
  deadline?: number;
  settled?: string;
  requirement?: ManagementEvent;
  detailed?: boolean;
  detailRequested?: boolean;
  eventRevision?: number;
};
const observationLimit = 120_000;

export class ProjectOperationObservation {
  readonly attempts = new Map<string, ProjectOperationAttempt>();
  readonly requestIssues = new Map<string, ProjectRequestIssue>();
  private readonly uncertainRequests = new Map<string, ExecutionRequest>();
  private requestSequence = 0;
  private generation = 0;
  private drained = false;
  get streamDrained() { return this.drained; }
  constructor(private readonly changed: () => void,
    private readonly settled: (operation: Operation, draftId?: string) => Promise<void>,
    private readonly failed: (error: unknown) => void) {}

  beginRequest(intent: ProjectOperationIntent): ExecutionRequest {
    return { ...intent, identity: `request:${++this.requestSequence}`, previous: new Set(this.attempts.keys()) };
  }

  requestResponse(request: ExecutionRequest, reply: ManagementResponse<unknown>, operationId?: string) {
    if (operationId) {
      for (const pending of this.uncertainRequests.values()) pending.previous.add(operationId);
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
    const { identity, draftId, action, effect, project } = request;
    this.requestIssues.set(identity, { identity, draftId, action, effect, project, outcome,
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
    this.bind(operationId, attempt.operation.operation, {
      draftId: request.draftId, effect: request.effect, project: request.project, live: true,
    });
  }

  private matchingRequests(id: string, draftId?: string | null, action?: string, current?: ExecutionRequest) {
    return [...this.uncertainRequests.values(), ...(current ? [current] : [])].filter(request =>
      request.draftId === draftId && request.action === action && !request.previous.has(id) &&
      (!request.candidate || request.candidate === id));
  }

  private ensure(id: string, operation: string, project?: string) {
    let attempt = this.attempts.get(id);
    if (!attempt) {
      attempt = { operation: { request_id: id, operation, project, state: 'accepted', terminal: false }, events: [] };
      this.attempts.set(id, attempt);
    }
    return attempt;
  }

  load(items: Operation[]) {
    const candidates = new Map<ExecutionRequest, Operation[]>();
    for (const item of items) {
      for (const request of this.matchingRequests(item.request_id, item.draft_id, item.action)) {
        const matches = candidates.get(request) ?? [];
        matches.push(item);
        candidates.set(request, matches);
      }
    }
    for (const item of items) {
      const attempt = this.ensure(item.request_id, item.operation, item.project);
      const previous = attempt.operation;
      if (!attempt.detailed || (!previous.terminal && item.terminal) ||
          (!previous.terminal && !attempt.binding && previous.state !== item.state)) {
        attempt.operation = { ...item, project: item.project ?? previous.project };
        attempt.detailed = false;
      } else {
        attempt.operation = { ...item, ...previous };
      }
      if (!attempt.detailed && !attempt.querying) attempt.detailRequested = false;
      const matches = this.matchingRequests(item.request_id, item.draft_id, item.action);
      if (matches.length === 1 && candidates.get(matches[0])?.length === 1) {
        this.admitRequest(matches[0], item.request_id);
        if (!item.outcome) void this.inspect(item.request_id);
        continue;
      }
      // Only attempts already bound in this Hub are eligible for delivery upon recovery.
      const settings = item.operation === 'settings_apply' || item.operation === 'publication_retry';
      if (attempt.binding?.live && settings && attempt.operation.outcome === 'unverified') {
        void this.inspect(item.request_id);
      } else if (attempt.binding?.live && item.terminal && !attempt.operation.outcome) {
        void this.fillLatest(item.request_id);
      }
    }
    this.changed();
  }

  bind(id: string, operation: string, binding: Binding) {
    const attempt = this.ensure(id, operation, binding.project);
    if (binding.draftId) {
      for (const other of this.attempts.values()) {
        if (other !== attempt && other.binding?.draftId === binding.draftId) other.requirement = undefined;
      }
    }
    attempt.binding = binding;
    attempt.responseBound = true;
    if (!attempt.operation.operation) attempt.operation = { ...attempt.operation, operation,
      project: attempt.operation.project ?? binding.project };
    this.changed();
    this.finish(attempt);
    if (!attempt.operation.terminal && attempt.operation.outcome !== 'unverified' && !attempt.deadline) {
      attempt.deadline = Date.now() + observationLimit;
      this.schedule(id, attempt);
    }
  }

  receive(event: ManagementEvent, registration: boolean, intent?: ExecutionRequest) {
    const id = event.operation_id;
    const matches = id ? this.matchingRequests(id, event.draft_id, event.action, intent) : [];
    const pendingResponse = matches.length === 1 ? matches[0] : undefined;
    if (pendingResponse && pendingResponse.effect !== 'settings') registration = true;
    if (!id || (registration && event.interaction_id !== id)) return;
    const operation = event.action === 'settings.retry_publication' ? 'publication_retry' : 'settings_apply';
    const attempt = this.ensure(id, registration ? '' : operation, event.project ?? undefined);
    if (pendingResponse && !attempt.binding) {
      pendingResponse.candidate = id;
      attempt.binding = { draftId: pendingResponse.draftId, effect: pendingResponse.effect,
        project: pendingResponse.project, live: true };
    }
    if (event.project && !attempt.operation.project) attempt.operation = { ...attempt.operation, project: event.project };
    if (!registration && !pendingResponse && !attempt.responseBound &&
        (event.action === 'settings.apply' || event.action === 'settings.retry_publication')) {
      this.bind(id, operation, { live: true, effect: 'settings',
        draftId: event.draft_id ?? undefined, project: event.project ?? undefined });
    }
    if (event.event === 'user_action') attempt.requirement = event;
    if (['progress', 'checkpoint', 'guidance', 'completion', 'release_result', 'user_action'].includes(event.event)) {
      attempt.events.push(event);
    }
    if (event.operation && this.matches(id, event.operation, event.draft_id ?? attempt.binding?.draftId, registration) &&
      (!event.operation.terminal || event.operation.outcome)) {
      attempt.eventRevision = (attempt.eventRevision ?? 0) + 1;
      this.keep(attempt, event.operation);
    } else if (event.event === 'completion' && !attempt.operation.terminal) {
      if (attempt.querying) attempt.checkAgain = true;
      else void this.inspect(id);
    }
    if (pendingResponse && pendingResponse !== intent) this.admitRequest(pendingResponse, id);
    this.changed();
  }

  private matches(id: string, item: Operation, draftId?: string, registration = false) {
    return item.request_id === id && (!item.operation_id || item.operation_id === id) &&
      (!registration || (item.draft_id === draftId && item.operation_id === id)) &&
      (!item.draft_id || !draftId || item.draft_id === draftId);
  }

  private keep(attempt: ProjectOperationAttempt, item: Operation) {
    if (attempt.operation.terminal && !item.terminal) return;
    attempt.detailed = true;
    attempt.operation = { ...attempt.operation, ...item,
      project: item.project ?? attempt.operation.project ?? attempt.binding?.project };
    this.finish(attempt);
  }

  private finish(attempt: ProjectOperationAttempt) {
    const { operation, binding } = attempt;
    if (!operation.terminal && operation.outcome !== 'unverified') return;
    window.clearTimeout(attempt.timer);
    attempt.timer = undefined;
    if (!binding || !attempt.responseBound || !operation.terminal || attempt.settled === operation.outcome) return;
    attempt.settled = operation.outcome;
    void this.settled(operation, binding.draftId).catch(this.failed);
  }

  private schedule(id: string, attempt: ProjectOperationAttempt) {
    if (attempt.timer !== undefined || !attempt.deadline || Date.now() >= attempt.deadline) return;
    attempt.timer = window.setTimeout(() => {
      attempt.timer = undefined;
      if (Date.now() < attempt.deadline!) void this.inspect(id).then(() => {
        if (!attempt.operation.terminal && attempt.operation.outcome !== 'unverified') this.schedule(id, attempt);
      });
    }, 1000);
  }

  fillLatest(id: string) {
    const attempt = this.attempts.get(id);
    if (!attempt || attempt.detailRequested) return;
    attempt.detailRequested = true;
    return this.inspect(id);
  }

  inspect(id: string) {
    const attempt = this.attempts.get(id);
    if (!attempt) return Promise.resolve();
    if (attempt.querying) return attempt.querying;
    const version = this.generation;
    const eventRevision = attempt.eventRevision;
    attempt.querying = (async () => {
      try {
        const reply = await managementRequest<{ operation: Operation }>('operations.get', { operation_id: id });
        if (version !== this.generation) return;
        if (attempt.eventRevision !== eventRevision && attempt.operation.terminal) return;
        const item = reply.result?.operation;
        if (item && this.matches(id, item, attempt.binding?.draftId)) {
          if (item.terminal) attempt.detailRequested = true;
          this.keep(attempt, item);
        } else if (reply.diagnostic?.failure_code === 'PROJECT_MANAGEMENT_OPERATION_UNKNOWN') {
          this.uncertain(attempt, reply.diagnostic);
        } else this.failed(reply.diagnostic?.failure_code ?? reply.outcome);
        this.changed();
      } catch (error) {
        if (version === this.generation) this.failed(error);
      } finally {
        if (version === this.generation) {
          attempt.querying = undefined;
          if (attempt.checkAgain) {
            attempt.checkAgain = false;
            if (!attempt.operation.terminal) void this.inspect(id);
          }
        }
      }
    })();
    return attempt.querying;
  }

  private uncertain(attempt: ProjectOperationAttempt, diagnostic?: Diagnostic) {
    if (attempt.operation.terminal) return;
    attempt.operation = { ...attempt.operation, outcome: 'unverified', cancellable: false, diagnostic };
    this.finish(attempt);
  }

  disconnect(diagnostic?: Diagnostic) {
    ++this.generation;
    for (const attempt of this.attempts.values()) {
      window.clearTimeout(attempt.timer);
      attempt.timer = undefined;
      attempt.querying = undefined;
      attempt.checkAgain = false;
      this.uncertain(attempt, diagnostic);
    }
    this.changed();
  }

  drain() {
    this.drained = true;
    this.disconnect({ failure_code: 'PROJECT_MANAGEMENT_SHUTDOWN_UNVERIFIED' });
  }

}

