import { msg, type HubText } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { runnerOwnsPresentation } from './runnerSubmission';
import type { ControlSnapshot } from './runnerControl';
import { transportDetail, featureDetail, record, type ConfigIdentity, type FeatureAdmission } from './runnerConfigContract';
import { conceptIdentity, matchesArt, isDesignMode, selectedArt, isRunObservation, isRunReceipt, supportsRun, type RunObservation, type RunRequest } from './runnerRunContract';

type Settlement =
  | { state: 'accepted' }
  | { state: 'not-sent' | 'rejected' | 'unknown'; detail: HubText };

type StatusCheck = { id?: number; done: Promise<void>; finish: (failure?: HubText) => void };

type Attempt = {
  design?: {
    runner?: string | null;
    connection?: number;
    binding: string;
    operation?: string | null;
    ticket?: string;
    check?: StatusCheck;
    checkDue: boolean;
    failure?: HubText;
    retired?: boolean;
  };
  settlement?: Settlement;
  presentationDisposition?: unknown;
  identity: ConfigIdentity;
  admission?: Extract<FeatureAdmission, { state: 'submitted' }>;
  timer?: ReturnType<typeof setTimeout>;
  release?: () => void;
};

function designBinding(snapshot: ControlSnapshot, registeredOperation?: string | null) {
  const { target, design_run, run_mode } = snapshot.observation ?? {};
  if (run_mode === 'art-run') {
    const art = selectedArt(snapshot.observation);
    return JSON.stringify([run_mode, target, art?.target, art?.domain, art?.operation,
      ...(art?.concepts !== undefined ? [conceptIdentity(art)] : [])]);
  }
  return JSON.stringify([run_mode, target?.owner, target?.project, target?.binding_state,
    design_run?.target?.project, design_run?.target?.generation, design_run?.target?.product,
    design_run?.target?.product_id, design_run?.domain || '', registeredOperation ?? design_run?.operation,
    ...(design_run?.concept_id !== undefined ? [conceptIdentity(design_run), design_run.inheritance_source] : [])]);
}

export class RunnerTypedRun {
  private readonly observations = new Map<number, RunObservation>();
  private connection?: number;
  private generation?: number;
  private ready = false;
  private runSubscription?: number;
  private needsReconciliation = false;
  private statusError?: HubText;
  observation(id: number) { return this.observations.get(id); }
  async reconcile(id: number) {
    const { session, snapshot, closing } = this.current();
    if (session && !closing && supportsRun(snapshot.features?.run, 'run.status'))
      await this.invoke(session, { operation: 'run.status', api_version: 1, invocation_request_id: id });
  }
  get observedRuns() { return this.observations.values(); }
  startedIssue(issueId: string) {
    let latest: RunObservation | undefined;
    for (const run of this.observations.values()) {
      if (run.initiation_status === 'started' && run.issue_run_id === issueId
        && (!latest || run.invocation_request_id > latest.invocation_request_id)) latest = run;
    }
    return latest;
  }
  receive(value: unknown, pushed = true) {
    if (!record(value) || !isRunObservation(value, Number(value.invocation_request_id))
      || pushed && value.revision === undefined) return;
    const id = value.invocation_request_id;
    const previous = this.observations.get(id);
    if (previous?.revision !== undefined && previous.revision >= (value.revision ?? 0)) return;
    const attempt = this.latest;
    const design = attempt?.design && attempt.admission?.id === id ? attempt : undefined;
    if (design && (!this.ownsDesign(design) || !this.matchesRegistration(value)
      || previous?.dispatch_status === 'returned' && !previous.outcome_unknown
      || previous?.outcome_unknown && value.initiation_status === 'pending')) return;
    this.observations.set(id, value);
    if (design && attempt?.design && value.initiation_status !== 'pending') {
      if (!attempt.settlement || attempt.settlement.state === 'unknown') this.finish(attempt, { state: 'accepted' });
      if (!value.outcome_unknown) attempt.design.failure = undefined;
      attempt.design.check?.finish();
    }
  }
  private readonly attempts = new Set<Attempt>();
  private readonly uncertainStarts = new Map<Attempt, object>();
  private latest?: Attempt;
  private matchesRegistration(run: RunObservation) {
    const observation = this.current().snapshot.observation;
    if (observation?.run_mode === 'art-run') {
      if (!run.art) return this.designMatches && !run.design && run.initiation_status !== 'started';
      const selected = selectedArt(observation);
      return this.designMatches && matchesArt(run.art, selected);
    }
    if (run.art || run.initiation_status === 'started' && !run.design) return false;
    if (!run.design) return this.designMatches;
    const snapshot = this.current().snapshot;
    const selected = snapshot.observation?.design_run;
    // Successful registration clears the operation in the subsequent observation.
    const completed = !!run.publication_revision && ['published', 'unchanged'].includes(run.outcome);
    const original = this.latest?.design;
    const cleared = completed && !selected?.operation && original?.binding === designBinding(snapshot, original?.operation);
    return (this.designMatches || cleared) && run.design.domain === selected?.domain
      && conceptIdentity(run.design) === conceptIdentity(selected)
      && (run.design.inheritance_source ?? null) === (selected.inheritance_source ?? null)
      && (!run.design.operation || !original?.operation || run.design.operation === original.operation)
      && run.design.target?.project === selected.target?.project
      && run.design.target?.product === selected.target?.product
      && run.design.target?.product_id === selected.target?.product_id
      && run.design.target?.generation === selected.target?.generation;
  }
  get designRun() {
    const attempt = this.latest;
    if (!attempt?.design || !attempt.admission || !this.ownsDesign(attempt)) return;
    const run = this.observation(attempt.admission.id);
    return run && this.matchesRegistration(run) ? run : undefined;
  }
  private ownsDesign(attempt: Attempt) {
    const { session, snapshot } = this.current();
    return attempt === this.latest && attempt.identity.session === session
      && attempt.identity.generation === snapshot.features?.generation
      && attempt.design?.runner === snapshot.runnerSessionId
      && attempt.design?.connection === snapshot.presentationGeneration;
  }
  get currentDesignBinding() {
    const { snapshot } = this.current();
    if (isDesignMode(snapshot.observation?.run_mode)) return designBinding(snapshot);
  }

  restoreDesign(binding: string, ticket: string, id?: number) {
    const { session, snapshot } = this.current();
    if (this.latest || !session || !snapshot.features || this.currentDesignBinding !== binding) return;
    const generation = snapshot.features.generation;
    const attempt: Attempt = {
      identity: { session, generation },
      admission: id ? { state: 'submitted', id, generation } : undefined,
      settlement: { state: 'unknown', detail: msg('runtime.session.deliveryUnknown') },
      design: { binding, ticket, operation: snapshot.observation?.design_run?.operation, runner: snapshot.runnerSessionId,
        connection: snapshot.presentationGeneration, checkDue: true },
    };
    this.latest = attempt;
    this.attempts.add(attempt);
    this.observe();
  }

  holdsDesign(ticket: string) {
    return this.latest?.design?.ticket === ticket && this.designBlocked;
  }

  get designMatches() {
    return !this.latest?.design || this.latest.design.binding === designBinding(this.current().snapshot);
  }
  get designBlocked() {
    const attempt = this.latest;
    if (!attempt?.design || !this.attempts.has(attempt)) return false;
    const run = this.designRun;
    return !run || run.dispatch_status !== 'returned' || run.outcome_unknown;
  }
  get designPending() {
    return this.designBlocked && (!this.latest?.settlement
      || this.designRun?.dispatch_status === 'dispatching' && !this.latest.design?.failure);
  }
  get settlement() { return this.latest?.settlement; }
  get pending() { return [...this.attempts].some(attempt => !attempt.settlement); }
  get uncertain() {
    return this.designBlocked || [...this.attempts].some(attempt => attempt.settlement?.state === 'unknown');
  }
  get deliveryBlocked() {
    return [...this.attempts].some(attempt => !attempt.design && attempt.settlement?.state === 'unknown');
  }

  constructor(
    private readonly current: () => { session?: string; snapshot: ControlSnapshot; closing?: boolean },
    private readonly invoke: (id: string, request: RunRequest, ticket?: string) => Promise<FeatureAdmission>,
    private readonly completionMs: number,
    private readonly changed: () => void,
  ) {}

  async submit(identity: ConfigIdentity, text: string, ticket?: string) {
    const { snapshot } = this.current();
    const attempt: Attempt = { identity };
    if (isDesignMode(snapshot.observation?.run_mode)) {
      attempt.design = { runner: snapshot.runnerSessionId, connection: snapshot.presentationGeneration,
        binding: designBinding(snapshot), operation: snapshot.observation?.design_run?.operation, ticket, checkDue: true };
    }
    this.latest = attempt;
    this.attempts.add(attempt);
    const deadline = new Promise<void>(resolve => {
      attempt.timer = setTimeout(() => {
        this.unknown(attempt, 'run.invoke · CONTROL_COMPLETION_TIMEOUT');
        if (attempt.design && this.ownsDesign(attempt)) void this.checkDesign();
      }, this.completionMs);
      attempt.release = resolve;
    });
    this.changed();
    const delivery = this.deliver(attempt, text, ticket);
    await (attempt.design ? Promise.race([delivery, deadline]) : delivery);
    return attempt;
  }

  private async deliver(attempt: Attempt, text: string, ticket?: string) {
    const { identity } = attempt;
    try {
      const admission = await this.invoke(identity.session,
        { operation: 'run.invoke', api_version: 1, ...(text.length ? { text } : {}) }, ticket);
      if (attempt.design && !this.ownsDesign(attempt)) return;
      if (admission.state === 'not-sent') {
        this.finish(attempt, { state: 'not-sent', detail: msg('runtime.entry.unsent', { reason: admission.detail }) });
      } else if (admission.state !== 'submitted' || admission.generation !== identity.generation) {
        this.unknown(attempt, admission.state === 'submitted' ? msg('runtime.session.connectionChanged', { expected: identity.generation, actual: admission.generation }) : admission.detail);
      } else {
        attempt.admission = admission;
        this.observe();
      }
    } catch (error) {
      this.unknown(attempt, transportDetail('run.invoke', error));
    }
  }

  get designDiagnostic(): HubText | undefined {
    const attempt = this.latest;
    if (!attempt?.design || !this.designBlocked) return;
    const run = this.designRun;
    const reason = run?.code || (attempt.settlement?.state === 'unknown' ? attempt.settlement.detail : '');
    if (this.designPending && !reason) return;
    return msg(this.current().snapshot.observation?.run_mode === 'art-run' ? 'quick.artUnknown' : 'quick.designUnknown', { reason, status: attempt.design.failure || '' });
  }

  retireDesign() {
    const attempt = this.latest;
    if (!attempt?.design) return;
    this.latest = undefined;
    this.attempts.delete(attempt);
    attempt.design.retired = true;
    attempt.design.check?.finish();
    this.unknown(attempt, msg('runtime.session.runUnverified'));
  }

  checkDesign() {
    const attempt = this.latest;
    const { snapshot, closing } = this.current();
    if (!attempt?.design || !attempt.admission || !this.designBlocked || !this.ownsDesign(attempt)
      || closing || snapshot.state !== 'ready') return;
    const design = attempt.design;
    if (design.check) return design.check.done;
    design.checkDue = false;
    if (!supportsRun(snapshot.features?.run, 'run.status')) {
      design.failure = msg('runtime.control.unavailable');
      return;
    }
    let resolve!: () => void;
    const done = new Promise<void>(complete => { resolve = complete; });
    const finish = (failure?: HubText) => {
      if (design.check?.done !== done) return;
      clearTimeout(timer);
      design.check = undefined;
      design.failure = failure;
      resolve();
      this.changed();
    };
    const timer = setTimeout(() => finish('run.status · CONTROL_COMPLETION_TIMEOUT'), this.completionMs);
    design.check = { done, finish };
    this.requestStatus(attempt, attempt.admission.id, design.check);
    return done;
  }

  private async requestStatus(attempt: Attempt, id: number, check: StatusCheck) {
    try {
      const admission = await this.invoke(attempt.identity.session,
        { operation: 'run.status', api_version: 1, invocation_request_id: id });
      if (attempt.design?.check !== check) return;
      if (admission.state !== 'submitted') return check.finish(admission.detail);
      if (admission.generation !== attempt.identity.generation || !this.ownsDesign(attempt))
        return check.finish(msg('runtime.session.runUnverified'));
      check.id = admission.id;
      this.readStatus(attempt, this.current().snapshot);
    } catch (error) {
      check.finish(transportDetail('run.status', error));
    }
  }

  private readStatus(attempt: Attempt, snapshot: ControlSnapshot) {
    const check = attempt.design?.check;
    if (!check?.id || !attempt.admission) return;
    const result = snapshot.features?.results.find(item => item.id === check.id
      && item.feature === 'run' && item.operation === 'run.status');
    if (!result || ['sending', 'queued', 'pending-interaction'].includes(result.state)) return;
    const reply = record(result.reply) ? result.reply : undefined;
    if (result.state === 'accepted' && result.phase === 'completed'
      && isRunObservation(reply?.run, attempt.admission.id) && this.matchesRegistration(reply.run)) {
      const previous = this.designRun;
      if (previous?.revision && previous.revision > (reply.run.revision ?? 0))
        return check.finish(msg('runtime.control.freshUnavailable'));
      this.receive(reply.run, false);
      check.finish();
    } else {
      const code = featureDetail(result) || reply?.code || (result.state === 'accepted' ? 'INVALID_RUN_STATUS' : result.state);
      check.finish(['run.status', code, reply?.reason].filter(Boolean).join(' · '));
    }
  }

  observe() {
    const { session, snapshot, closing } = this.current();
    const ready = snapshot.state === 'ready' && !snapshot.deliveryIncomplete && !!session && !closing;
    const latest = this.latest;
    if (latest?.design && ready && snapshot.runnerSessionId
      && (latest.design.runner !== snapshot.runnerSessionId || latest.identity.session !== session))
      this.retireDesign();
    if (this.connection !== snapshot.presentationGeneration || this.generation !== snapshot.features?.generation) {
      this.connection = snapshot.presentationGeneration;
      this.generation = snapshot.features?.generation;
      this.statusError = undefined;
      this.latest?.design?.check?.finish(msg('runtime.session.runUnverified'));
      this.observations.clear();
      this.uncertainStarts.clear();
      this.runSubscription = undefined;
      this.needsReconciliation = false;
    }
    if (ready && this.latest?.design && snapshot.observation && !this.attempts.has(this.latest)
      && !this.designMatches && !this.designRun) this.retireDesign();
    if (ready && this.latest?.design && snapshot.observation?.run_mode === 'art-run') {
      const attempt = this.latest;
      if (this.designMatches && attempt.admission && attempt.design && this.attempts.has(attempt)
        && snapshot.features && !this.ownsDesign(attempt) && snapshot.runnerSessionId
        && attempt.design.runner === snapshot.runnerSessionId && attempt.identity.session === session) {
        // Receipts belong to the original Runner process. Only rebind the status request.
        attempt.identity = { session, generation: snapshot.features.generation };
        attempt.design.connection = snapshot.presentationGeneration;
        attempt.design.checkDue = true;
      }
    }
    if (this.latest?.design && !this.ready && ready) this.latest.design.checkDue = true;
    this.ready = ready;
    for (const result of snapshot.features?.results ?? [])
      if (result.feature === 'run' && result.state === 'accepted' && result.phase === 'completed' && record(result.reply)
        && (result.operation === 'run.status' ? !isDesignMode(snapshot.observation?.run_mode)
          : isRunReceipt(result.reply, result.id))) this.receive(result.reply.run, false);
    const subscription = !snapshot.deliveryIncomplete && snapshot.coverage?.includes('run.changed')
      ? snapshot.subscription ?? undefined : undefined;
    if (this.runSubscription !== undefined && subscription !== this.runSubscription) {
      this.needsReconciliation = true;
      if (this.latest?.design) {
        this.latest.design.checkDue = true;
        if (subscription === undefined) this.latest.design.check?.finish(msg('runtime.control.freshUnavailable'));
      }
    }
    if (this.runSubscription === undefined && subscription !== undefined && this.latest?.design
      && this.latest.settlement && this.designBlocked) this.latest.design.checkDue = true;
    this.runSubscription = subscription;
    if (this.needsReconciliation && !closing && subscription !== undefined && session
      && supportsRun(snapshot.features?.run, 'run.status')) {
      this.needsReconciliation = false;
      // Reconcile only outstanding invocation identities when authenticated event coverage returns.
      for (const run of this.observations.values()) {
        if (run.initiation_status !== 'started' || run.lifecycle_terminal || run.design || run.art) continue;
        const connection = this.connection;
        void this.reconcile(run.invocation_request_id).catch(error => {
          if (this.connection !== connection || this.observation(run.invocation_request_id)?.lifecycle_terminal) return;
          this.statusError = msg('runtime.session.deliveryFailure', { diagnostic: transportDetail('run.status', error) });
          this.changed();
        });
      }
    }
    for (const attempt of this.attempts) {
      if (session !== attempt.identity.session || snapshot.features?.generation !== attempt.identity.generation
        || attempt.design && !this.ownsDesign(attempt)) {
        const reason = attempt.design && !this.ownsDesign(attempt) ? msg('runtime.session.bindingChanged')
          : msg('runtime.session.connectionChanged', {
            expected: attempt.identity.session + '/' + attempt.identity.generation,
            actual: session + '/' + snapshot.features?.generation,
          });
        this.unknown(attempt, reason);
        if (attempt.design) attempt.design.failure = reason;
        continue;
      }
      this.observeAttempt(attempt, snapshot);
      if (!attempt.design) continue;
      if (!ready) attempt.design.check?.finish(snapshot.detail || msg('runtime.control.unavailable'));
      else {
        this.readStatus(attempt, snapshot);
        if (attempt.design.checkDue && attempt.settlement && !this.needsReconciliation) void this.checkDesign();
      }
    }
  }

  presentInitiations(notifications: RunnerStatusNotifications) {
    const { snapshot } = this.current();
    if (this.statusError) {
      notifications.publish({}, { text: this.statusError, tone: 'warning' });
      this.statusError = undefined;
    }
    const diagnostic = this.designDiagnostic;
    if (diagnostic && this.latest?.settlement?.state === 'accepted')
      notifications.publish(this, { text: diagnostic, tone: 'warning' }, true);
    else notifications.remove(this);
    for (const attempt of [...this.attempts, ...this.uncertainStarts.keys()]) {
      if (attempt.settlement?.state !== 'accepted') continue;
      const connected = attempt.identity.generation === snapshot.features?.generation;
      const id = attempt.admission?.id;
      const run = connected && id !== undefined ? this.observation(id) : undefined;
      if (attempt.design && (this.designBlocked || attempt.design.retired)) continue;
      if (connected && snapshot.state !== 'disconnected' && (!run || run.initiation_status === 'pending')) continue;
      this.attempts.delete(attempt);
      const source = this.uncertainStarts.get(attempt) ?? {};
      if (!run || run.initiation_status === 'pending' || run.outcome_unknown) {
        if (connected && id !== undefined) this.uncertainStarts.set(attempt, source);
        notifications.publish(source, { text: msg('runtime.session.runStartUnconfirmed'), tone: 'warning' });
        continue;
      }
      this.uncertainStarts.delete(attempt);
      if (run.initiation_status === 'not_started' && !(attempt.design && run.user_input_required)
        && !runnerOwnsPresentation(run.presentation_disposition)) {
        notifications.publish(source, {
          tone: 'error', text: msg('runtime.session.runNotStarted'), status: run.code || run.owner_status,
        }, undefined, () => {
          const latest = this.observation(run.invocation_request_id);
          return attempt.identity.generation === this.current().snapshot.features?.generation
            && latest?.initiation_status === 'not_started' && latest.code === run.code
            && latest.owner_status === run.owner_status && runnerOwnsPresentation(latest.presentation_disposition);
        });
      } else notifications.remove(source);
    }
  }

  private observeAttempt(attempt: Attempt, snapshot: ControlSnapshot) {
    if (attempt.settlement?.state === 'accepted') return;
    if ((attempt.design || attempt.settlement?.state === 'unknown') && attempt.admission && this.observation(attempt.admission.id)) {
      this.finish(attempt, { state: 'accepted' });
      return;
    }
    const result = snapshot.features?.results.find(result => result.id === attempt.admission?.id
      && result.feature === 'run' && result.operation === 'run.invoke');
    if (result?.state === 'not-sent') {
      this.finish(attempt, { state: 'not-sent', detail: msg('runtime.entry.unsent', { reason: result.code || '' }) });
    } else if (result?.state === 'accepted' && result.phase === 'completed' && isRunReceipt(result.reply, result.id)) {
      this.finish(attempt, { state: 'accepted' });
    } else if (result && (result.state === 'rejected' || result.admission === 'rejected'
      || result.state === 'failure' && record(result.reply) && result.reply.outcome_unknown === false)) {
      attempt.presentationDisposition = result.presentation_disposition;
      this.finish(attempt, { state: 'rejected', detail: msg('config.requestFailed', {
        code: ['/run', featureDetail(result), record(result.reply) && result.reply.reason].filter(Boolean).join(' · '),
      }) });
    } else if (snapshot.state === 'disconnected' || result?.state === 'outcome-unknown'
      || result?.phase === 'completed') {
      const reply = record(result?.reply) ? result.reply : undefined;
      const reason = runnerOwnsPresentation(result?.presentation_disposition) ? result?.decodeError
        : [featureDetail(result) || reply?.code, reply?.reason].filter(Boolean).join(' · ');
      this.unknown(attempt, reason || snapshot.detail);
    }
  }

  private unknown(attempt: Attempt, reason?: HubText) {
    if (!attempt.settlement) this.finish(attempt, { state: 'unknown', detail: reason
      ? msg('runtime.session.deliveryFailure', { diagnostic: reason }) : msg('runtime.session.deliveryUnknown') });
  }

  private finish(attempt: Attempt, settlement: Settlement) {
    clearTimeout(attempt.timer);
    attempt.release?.();
    attempt.settlement = settlement;
    if (settlement.state !== 'unknown' && settlement.state !== 'accepted') this.attempts.delete(attempt);
    this.changed();
  }
}
