import { sessionInvoke as invoke } from './hubAttachment';
import { errorText, HubError, msg, tr } from './i18n';
import type { Json } from './projectManagement';
import type { RunnerControl } from './runnerControl';
import { isRecoveryReference } from './RunnerRecovery';
import { controlTiming } from './runnerControlTransport';
import {
  record, same, transportDetail, type FeatureAdmission, type FeatureResult, type StructuredInteraction,
} from './runnerConfigContract';
import { actionDelivery, type WorkloadActionInput, type WorkloadActionStart, type WorkloadActionUpdate,
  type WorkloadDelivery } from './workloadManagement';
import type { RunMode } from './RunnerNavigation';

const terminal = (receipt: FeatureResult) =>
  receipt.phase === 'completed' || ['accepted', 'rejected', 'failure', 'not-sent', 'outcome-unknown'].includes(receipt.state);
// The native deadline settles only the local wait. An acknowledged request stays pending
// on its original connection, which applies a later final reply to the same receipt.
const awaitingFinalReceipt = (receipt: FeatureResult) => receipt.state === 'outcome-unknown'
  && receipt.phase === 'queued' && receipt.code === 'CONTROL_COMPLETION_TIMEOUT';
const unknown = { outcome: 'outcome_unknown', diagnostic: { failure_code: 'WORKLOAD_RECEIPT_UNVERIFIED' } };
const projection = (reply: unknown): StructuredInteraction | undefined =>
  record(reply) && record(reply.interaction) && reply.interaction.state === 'active'
    ? reply.interaction as StructuredInteraction : undefined;
const unsupportedInteraction = (reply: unknown) =>
  record(reply) && record(reply.interaction) && reply.interaction.state === 'unsupported';

function requestedMode({ operation, fields }: WorkloadDelivery): RunMode | undefined {
  if (operation === 'workload.reissue' && record(fields.selection)
    && typeof fields.selection.issue_run_id === 'string' && /^ir-[1-9][0-9]*$/.test(fields.selection.issue_run_id))
    return 'issue-run';
  if (operation !== 'recovery.adopt' || !record(fields.reference)) return;
  const { family } = fields.reference;
  if (family === 'task-run' || family === 'issue-run' || family === 'subagent-run'
    || family === 'design-run' || family === 'art-run') return family;
}

function confirmedMode(receipt: FeatureResult, delivery: WorkloadDelivery): RunMode | undefined {
  const { reply } = receipt;
  if (receipt.phase !== 'completed' || !record(reply) || reply.outcome_unknown !== false) return;
  const { fields, operation } = delivery;
  const mode = requestedMode(delivery);
  if (operation === 'recovery.adopt' && receipt.state === 'accepted' && reply.recovery_status === 'recovered'
    && record(fields.reference) && same(fields.reference, reply.reference)) {
    if (mode && (reply.run_mode == null || reply.run_mode === mode)) return mode;
    if (fields.reference.family === 'direct-run' && (reply.run_mode === 'direct-run' || reply.run_mode === 'pure-direct-run'))
      return reply.run_mode;
  }
  if (operation === 'workload.reissue' && mode === 'issue-run' && record(fields.selection)
    && same(fields.selection, reply.selection) && reply.original_issue_run_id === fields.selection.issue_run_id
    && typeof reply.new_issue_run_id === 'string' && /^ir-[1-9][0-9]*$/.test(reply.new_issue_run_id)
    && reply.new_issue_run_id !== reply.original_issue_run_id && reply.outcome !== 'cancelled'
    && (reply.run_mode == null || reply.run_mode === mode)) return mode;
}

function resultOf(receipt: FeatureResult, action: WorkloadActionStart['action']) {
  const reply = record(receipt.reply) ? receipt.reply : {};
  const code = receipt.code || undefined;
  const diagnostic = {
    failure_code: code,
    operation: typeof reply.operation === 'string' ? reply.operation : receipt.operation,
    actual_result: [receipt.decodeError, ...receipt.diagnostics?.filter(line => line !== reply.recommended_next_action) ?? [],
      typeof reply.actual_result === 'string' && !receipt.diagnostics?.includes(reply.actual_result) && reply.actual_result]
      .filter(Boolean).join('\n') || undefined,
    recommended_next_action: typeof reply.recommended_next_action === 'string' ? reply.recommended_next_action : undefined,
  };
  const { selection, reference, ...details } = reply;
  const result = details as Json;
  if (action === 'recover' && typeof reply.recovery_status === 'string') {
    const outcome = ['interaction_required', 'identity_conflict', 'absent'].includes(reply.recovery_status)
      ? 'blocked' : reply.recovery_status;
    return { outcome, diagnostic, result };
  }
  if (action === 'reissue' && typeof reply.new_issue_run_id === 'string' && reply.new_issue_run_id
    && reply.new_issue_run_id !== reply.original_issue_run_id) {
    return { outcome: 'allocated', diagnostic, result };
  }
  if (action === 'settle' && reply.outcome === 'retained')
    return { outcome: 'retained', diagnostic, result };
  if (receipt.state === 'outcome-unknown') return { ...unknown, diagnostic: { ...diagnostic, failure_code: code ?? unknown.diagnostic.failure_code }, result };
  const outcome = receipt.state === 'not-sent' ? 'not_sent' : reply.outcome === 'cancelled' ? 'cancelled'
    : action === 'settle' && receipt.state === 'accepted' && receipt.phase === 'completed'
      && reply.outcome === 'success' && reply.worktree_absent === true && reply.outcome_unknown === false
      ? 'settled' : receipt.state === 'rejected' ? 'rejected' : 'failure';
  return { outcome, diagnostic, result };
}

export type WorkloadActionResult = Omit<WorkloadActionUpdate, 'id' | 'stage'>;

export class RunnerWorkloadAction {
  private handleInput?: (input: WorkloadActionInput) => void;
  /** Resolves with the original request's authoritative receipt after its local deadline expired. */
  finalReceipt?: Promise<WorkloadActionResult | undefined>;
  constructor(private readonly start: WorkloadActionStart,
    private readonly publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {}

  respond(input: WorkloadActionInput) {
    if (input.id === this.start.id) this.handleInput?.(input);
  }

  get placementMode() {
    const delivery = actionDelivery(this.start.action, this.start.candidate);
    return delivery && requestedMode(delivery);
  }

  supportedBy(control: RunnerControl) {
    const { action, candidate } = this.start;
    const delivery = actionDelivery(action, candidate);
    const features = control.snapshot.features;
    if (!delivery || !features) return false;
    if (action !== 'recover') return features.workloadActions?.operations.includes(delivery.operation) === true
      && (action !== 'settle' || control.snapshot.observation?.run_mode === 'task-run');
    const reference = delivery.fields.reference;
    return features.recovery?.operations.includes(delivery.operation) === true && record(reference)
      && typeof reference.family === 'string' && features.recovery.families?.includes(reference.family) === true;
  }

  async execute(control: RunnerControl, ownsTab: () => boolean, place: (mode: RunMode) => void,
    terminalSubmitted?: (requestId: number) => void) {
    const { action, candidate } = this.start;
    const delivery = actionDelivery(action, candidate);
    if (!delivery) return { outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_CANDIDATE_UNAVAILABLE' } };

    const initial = control.snapshot;
    const id = control.sessionId, generation = initial.features?.generation;
    const feature = action === 'recover' ? 'recovery' : 'workload_actions';
    const reference = delivery.fields.reference;
    const successor = action === 'recover' && record(reference) && reference.family === 'direct-run'
      ? reference.session_id : undefined;
    const connected = () => {
      const { runnerSessionId, state, features } = control.snapshot;
      return !!id && control.sessionId === id && features?.generation === generation
        && !control.tabClosing && state !== 'disconnected'
        && (runnerSessionId === initial.runnerSessionId || !!successor && runnerSessionId === successor);
    };
    const current = () => ownsTab() && connected();
    if (!current())
      return { outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_ACTION_UNSUPPORTED' } };

    const target = action === 'recover' && isRecoveryReference(reference) ? reference : undefined;
    const options = target ? control.recovery.replayOptions(target, initial.features?.recovery,
      !!this.start.destination && !this.start.background) : {};
    // Keep the discovered API version and all nested identity/evidence values intact.
    const admission = await invoke<FeatureAdmission>('runner_feature', {
      id, request: { feature, request: { ...delivery.fields, ...options, operation: delivery.operation } },
    }).catch(reason => ({ state: 'outcome-unknown' as const,
      detail: 'WORKLOAD_ADMISSION_UNVERIFIED · ' + transportDetail(delivery.operation, reason) }));
    if (admission.state !== 'submitted') return { outcome: admission.state.replace('-', '_'),
      diagnostic: { actual_result: admission.detail } };
    if (admission.generation !== generation) return unknown;
    const requestId = admission.id;
    terminalSubmitted?.(requestId);
    this.publish({ stage: 'running', requestId });
    const receipt = () => control.snapshot.features?.results.find(result =>
      result.id === requestId && result.feature === feature && result.operation === delivery.operation);
    const settled = () => {
      if (!current()) return false;
      const result = receipt();
      return result && terminal(result) ? result : undefined;
    };
    const finish = (result: FeatureResult) => {
      if (!current()) return unknown;
      const mode = confirmedMode(result, delivery);
      if (mode) {
        if (target && record(result.reply)) control.recovery.replayReceipt(target, options, result.reply.historical_replay);
        place(mode);
      }
      if (awaitingFinalReceipt(result)) {
        // Observe only the original receipt while its connection can still deliver it.
        // Releasing the tab assignment does not change the request's native correlation.
        this.finalReceipt = control.when(() => {
          const late = connected() ? receipt() : undefined;
          if (!late) return false;
          return awaitingFinalReceipt(late) || !terminal(late) ? undefined : late;
        }).then(late => {
          if (!late) return;
          if (target && confirmedMode(late, delivery) && record(late.reply)
            && (this.start.destination && current() || same(control.recovery.connectedReference, target)))
            control.recovery.replayReceipt(target, options, late.reply.historical_replay);
          return resultOf(late, action);
        });
      }
      return resultOf(result, action);
    };

    try {
      if (terminalSubmitted) {
        const final = await control.when(settled);
        return final ? finish(final) : unknown;
      }
      const pending = await control.when(() => settled() ?? (receipt()?.state === 'pending-interaction' ? true : undefined));
      if (!pending) return unknown;
      if (pending !== true) return finish(pending);
      const finalResult = control.when(settled);
      if (!control.snapshot.features?.interaction)
        return { ...unknown, diagnostic: { failure_code: 'WORKLOAD_INTERACTION_UNAVAILABLE' } };
      const response = await control.interactions.request({ operation: 'interaction.observe' });
      if (unsupportedInteraction(response.reply) && settled() === undefined)
        return { ...unknown, diagnostic: { failure_code: 'WORKLOAD_INTERACTION_UNAVAILABLE' } };
      let interaction = projection(response.reply);
      while (interaction && settled() === undefined) {
        const view = interaction;
        this.publish({ stage: 'confirmation', requestId, interaction: view });
        const input = new Promise<WorkloadActionInput>(resolve => {
          this.handleInput = input => {
            if (input.interactionId === view.interaction_id && view.actions.includes(input.input.action)) {
              this.handleInput = undefined;
              resolve(input);
            }
          };
        });
        const next = await Promise.race([input, finalResult]);
        if (!next) return unknown;
        if (!('input' in next)) return finish(next);
        if (settled() !== undefined) break;
        this.publish({ stage: 'running', requestId });
        const reply = await control.interactions.request({
          operation: 'interaction.respond', interaction_id: view.interaction_id, ...next.input,
        });
        interaction = projection(reply.reply);
        if ((interaction || reply.state !== 'accepted') && settled() === undefined) {
          // Native input admission requires an observe receipt for each current prompt.
          const observed = await control.interactions.request({ operation: 'interaction.observe' });
          if ((observed.state !== 'accepted' || unsupportedInteraction(observed.reply)) && settled() === undefined)
            return { ...unknown, diagnostic: { failure_code: observed.code ?? 'WORKLOAD_INTERACTION_UNAVAILABLE' } };
          interaction = projection(observed.reply);
        }
      }
      if (response.state !== 'accepted' && settled() === undefined) {
        return { ...unknown, diagnostic: { failure_code: response.code ?? unknown.diagnostic.failure_code } };
      }
      const final = await finalResult;
      return final ? finish(final) : unknown;
    } finally {
      this.handleInput = undefined;
    }
  }
}

export function actionError(error: unknown) {
  return { outcome: 'not_sent', diagnostic: { actual_result: tr(errorText(error)) } };
}

export async function waitForActionDestination(control: RunnerControl) {
  const ready = await control.when(() => control.connectionFailed || control.observationFailed || control.tabClosing ? false
    : control.observationFresh ? true : undefined, controlTiming.completionMs);
  if (!ready) throw new HubError(control.communicationDiagnostic || msg('runtime.control.unavailable'));
}
