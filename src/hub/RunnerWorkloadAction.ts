import { invoke } from '@tauri-apps/api/core';
import { errorText, HubError, msg, tr } from './i18n';
import type { Json } from './projectManagement';
import { commandNamed, controlTiming, type RunnerControl } from './runnerControl';
import {
  record, type ConfigDesired, type FeatureAdmission, type FeatureResult, type StructuredInteraction,
} from './runnerConfigContract';
import { configuredTarget } from './runnerConfigDefaults';
import { actionDelivery, type WorkloadActionInput, type WorkloadActionStart, type WorkloadActionUpdate } from './workloadManagement';

const terminal = (receipt: FeatureResult) =>
  receipt.phase === 'completed' || ['accepted', 'rejected', 'failure', 'not-sent', 'outcome-unknown'].includes(receipt.state);
const unknown = { outcome: 'outcome_unknown', diagnostic: { failure_code: 'WORKLOAD_RECEIPT_UNVERIFIED' } };
const projection = (reply: unknown): StructuredInteraction | undefined =>
  record(reply) && record(reply.interaction) && reply.interaction.state === 'active'
    ? reply.interaction as StructuredInteraction : undefined;
const unsupportedInteraction = (reply: unknown) =>
  record(reply) && record(reply.interaction) && reply.interaction.state === 'unsupported';

function resultOf(receipt: FeatureResult, action: WorkloadActionStart['action']) {
  const reply = record(receipt.reply) ? receipt.reply : {};
  const code = receipt.code || undefined;
  const diagnostic = {
    failure_code: code,
    operation: typeof reply.operation === 'string' ? reply.operation : receipt.operation,
    actual_result: typeof reply.actual_result === 'string' ? reply.actual_result : undefined,
    recommended_next_action: typeof reply.recommended_next_action === 'string' ? reply.recommended_next_action : undefined,
  };
  const { selection, reference, ...details } = reply;
  const result = details as Json;
  if (action === 'recover' && typeof reply.recovery_status === 'string') {
    const outcome = ['interaction_required', 'identity_conflict', 'absent'].includes(reply.recovery_status)
      ? 'blocked' : reply.recovery_status;
    return { outcome, diagnostic, result, refresh: outcome === 'recovered' || outcome === 'partial' || outcome === 'blocked' };
  }
  if (action === 'reissue' && typeof reply.new_issue_run_id === 'string' && reply.new_issue_run_id
    && reply.new_issue_run_id !== reply.original_issue_run_id) {
    return { outcome: 'allocated', diagnostic, result, refresh: true };
  }
  if (action === 'settle' && reply.outcome === 'retained')
    return { outcome: 'retained', diagnostic, result, refresh: true };
  if (receipt.state === 'outcome-unknown') return { ...unknown, diagnostic: { ...diagnostic, failure_code: code ?? unknown.diagnostic.failure_code }, result };
  const outcome = receipt.state === 'not-sent' ? 'not_sent' : reply.outcome === 'cancelled' ? 'cancelled'
    : action === 'settle' && receipt.state === 'accepted' && reply.outcome === 'success' && reply.worktree_absent === true
      ? 'settled' : receipt.state === 'rejected' ? 'rejected' : 'failure';
  return { outcome, diagnostic, result, refresh: outcome === 'settled' || !!code?.endsWith('SELECTION_UNAVAILABLE') };
}

export class RunnerWorkloadAction {
  private handleInput?: (input: WorkloadActionInput) => void;
  constructor(private readonly start: WorkloadActionStart,
    private readonly publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {}

  respond(input: WorkloadActionInput) {
    if (input.id === this.start.id) this.handleInput?.(input);
  }

  supportedBy(control: RunnerControl) {
    const { action, candidate } = this.start;
    const delivery = actionDelivery(action, candidate);
    const features = control.snapshot.features;
    if (!delivery || !features?.interaction) return false;
    if (action !== 'recover') return features.workloadActions?.operations.includes(delivery.operation) === true;
    const reference = delivery.fields.reference;
    return features.recovery?.operations.includes(delivery.operation) === true && record(reference)
      && typeof reference.family === 'string' && features.recovery.families?.includes(reference.family) === true;
  }

  async execute(control: RunnerControl) {
    const { action, candidate } = this.start;
    const delivery = actionDelivery(action, candidate);
    if (!delivery) return { outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_CANDIDATE_UNAVAILABLE' } };

    const initial = await control.fresh(true);
    const id = control.sessionId, generation = initial.features?.generation;
    const feature = action === 'recover' ? 'recovery' : 'workload_actions';
    const current = () => !!id && control.sessionId === id && control.snapshot.features?.generation === generation
      && !control.tabClosing && control.snapshot.state !== 'disconnected';
    if (!current() || !this.supportedBy(control))
      return { outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_ACTION_UNSUPPORTED' } };

    const desired: ConfigDesired = {};
    if (action === 'settle' && initial.observation?.run_mode !== 'task-run') desired.run_mode = 'task-run';
    if (action === 'reissue' && initial.observation?.target.binding_state === 'unset' && candidate.origin) {
      const { owner, project } = candidate.origin;
      desired.target = configuredTarget({ binding_state: 'bound', owner, project: project ?? '' });
    }
    if (Object.values(desired).some(value => value !== undefined)) {
      this.publish({ stage: 'configuring' });
      const { config } = control;
      try {
        config.setDraft(desired);
        await config.createPlan();
        if (current() && config.canApply) await config.apply(undefined, current);
      } finally { config.resetDraft(); }
      if (!current() || config.uncertain)
        return { outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_DESTINATION_CONFIG_UNVERIFIED' } };
    }
    const observed = Object.values(desired).some(value => value !== undefined) ? await control.fresh(true) : initial;
    const command = commandNamed(observed, '/' + action);
    if (!current() || !command?.enabled) return { outcome: 'not_sent', diagnostic: {
      failure_code: 'WORKLOAD_COMMAND_UNAVAILABLE', actual_result: command?.disabled_reason,
    } };

    // Keep the discovered API version and all nested identity/evidence values intact.
    const admission = await invoke<FeatureAdmission>('runner_feature', {
      id, request: { feature, request: { ...delivery.fields, operation: delivery.operation } },
    }).catch(() => ({ state: 'outcome-unknown' as const, detail: 'WORKLOAD_ADMISSION_UNVERIFIED' }));
    if (admission.state !== 'submitted') return { outcome: admission.state.replace('-', '_'),
      diagnostic: { actual_result: admission.detail } };
    if (admission.generation !== generation) return unknown;
    const requestId = admission.id;
    this.publish({ stage: 'running', requestId });
    const receipt = () => control.snapshot.features?.results.find(result =>
      result.id === requestId && result.feature === feature && result.operation === delivery.operation);
    const settled = () => {
      const result = receipt();
      return result && terminal(result) ? result : !current() ? false : undefined;
    };

    try {
      const finalResult = control.when(settled);
      const pending = await control.when(() => settled() ?? (receipt()?.state === 'pending-interaction' ? true : undefined));
      if (!pending) return unknown;
      if (pending !== true) return resultOf(pending, action);
      const response = await control.interaction({ operation: 'interaction.observe' });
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
        if (!('input' in next)) return resultOf(next, action);
        if (settled() !== undefined) break;
        this.publish({ stage: 'running', requestId });
        const reply = await control.interaction({
          operation: 'interaction.respond', interaction_id: view.interaction_id, ...next.input,
        });
        interaction = projection(reply.reply);
        if ((interaction || reply.state !== 'accepted') && settled() === undefined) {
          // Native input admission requires an observe receipt for each current prompt.
          const observed = await control.interaction({ operation: 'interaction.observe' });
          if ((observed.state !== 'accepted' || unsupportedInteraction(observed.reply)) && settled() === undefined)
            return { ...unknown, diagnostic: { failure_code: observed.code ?? 'WORKLOAD_INTERACTION_UNAVAILABLE' } };
          interaction = projection(observed.reply);
        }
      }
      if (response.state !== 'accepted' && settled() === undefined) {
        return { ...unknown, diagnostic: { failure_code: response.code ?? unknown.diagnostic.failure_code } };
      }
      const final = await finalResult;
      return final ? resultOf(final, action) : unknown;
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
