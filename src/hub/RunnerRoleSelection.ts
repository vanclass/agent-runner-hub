import { errorText, HubError, msg } from './i18n';
import type { RunnerControl } from './runnerControl';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import type { Interaction } from './RunnerConfigConfirmation';
import { appliedRunMode } from './RunnerConfigService';
import { record, type InteractionAction, type SubagentRole } from './runnerConfigContract';
import { controlTiming } from './runnerControlTransport';

const mode = 'subagent-run';
type Control = Pick<RunnerControl, 'config' | 'snapshot' | 'typedRun' | 'commands' | 'interactions'
  | 'when' | 'tabCommand' | 'fresh' | 'observationFresh'>;
type Assignment = { token: symbol; current: () => boolean };
type Selection = {
  assignment?: Assignment; confirmed?: boolean;
  provider?: string; generation?: number; requested: SubagentRole; previous?: string;
  attempt?: Awaited<ReturnType<Control['commands']['runTyped']>>;
};

export function roleChoice(rows: SubagentRole[], requested: SubagentRole, view: Interaction) {
  if (!view.actions.includes('select') || view.choices.length !== rows.length) return;
  const matches = (row: SubagentRole) => view.choices.filter(choice => choice.label === row.label);
  if (!rows.some(row => row.id === requested.id && row.label === requested.label)) return;
  if (!rows.every(row => matches(row).length === 1)
    || new Set(rows.map(row => matches(row)[0].choice_id)).size !== rows.length) return;
  const choice = matches(requested)[0];
  return choice?.enabled ? choice.choice_id : undefined;
}

export class RunnerRoleSelection {
  private selection?: Selection;
  interaction?: Interaction;
  interactionBusy = false;
  private uncertain = false;
  constructor(private readonly control: Control, private readonly quick: RunnerQuickConfig) {}
  get pending() { return !!this.selection; }
  get canRefreshInteraction() { return this.pending && !this.interaction && !this.interactionBusy; }
  get requested() { return this.selection?.requested; }
  get live() {
    const { observation, state } = this.control.snapshot;
    if (state === 'ready' && observation?.run_mode === mode) return observation.subagent_run;
  }
  get committed() {
    const id = this.selection ? this.selection.previous : this.live?.role_id;
    return this.control.config.roles?.find(row => row.id === id);
  }
  get inputBlocked() {
    return this.control.snapshot.observation?.run_mode === mode && this.control.config.supportsRoles
      && (!this.control.observationFresh || !this.live?.input_ready || !this.committed?.enabled
        || !(this.committed.dialogue || this.committed.specialist));
  }
  get handoffAvailable() { return this.canHandoff(); }
  private canHandoff(token?: symbol) {
    return !this.pending && !!this.committed?.handoff && !!this.live?.input_ready
      && !!this.control.snapshot.features?.interaction && !this.quick.confirmation.hasContinuation
      && this.control.tabCommand('/handoff', token).state === 'available';
  }
  handoff(assignment?: Assignment) {
    const role = this.live?.role_id;
    return this.quick.confirmation.handoff(() => this.canHandoff(assignment?.token)
      && this.live?.role_id === role && (!assignment || assignment.current()));
  }
  get blocked() { return this.selectionBlocked(); }
  private selectionBlocked(token?: symbol) {
    const { config, commands, snapshot: { features, observation } } = this.control;
    if (!features?.interaction || !commands.canRunTyped || !features.run?.run_modes?.includes(mode))
      return msg('quick.unsupportedInteraction');
    if (this.pending || this.quick.confirmation.hasContinuation || this.quick.changeActive || config.uncertain)
      return msg('runtime.control.finishPending');
    if (observation?.run_mode !== mode) return this.quick.setting('run_mode').reason;
    const run = this.control.tabCommand('/run', token);
    return run.state === 'available' ? '' : run.state === 'blocked' && run.reason || msg('runtime.control.unavailable');
  }

  async applyAssigned(id: string, assignment: Assignment) {
    const { config } = this.control;
    await config.requireRoles();
    const row = config.roles?.find(role => role.id === id);
    if (!row?.enabled || !assignment.current() || this.pending
      || this.control.snapshot.observation?.run_mode !== mode) return false;
    if (this.live?.role_id) return this.live.role_id === id;
    return this.select(row, false, assignment);
  }

  async select(row: SubagentRole, restart = false, assignment?: Assignment) {
    if (!row.enabled || this.selectionBlocked(assignment?.token) || !this.control.config.roles?.includes(row)) return;
    if (!restart && this.live?.role_id === row.id) return;
    const { config, snapshot } = this.control;
    const request: Selection = { provider: config.observedAgentId, generation: snapshot.features?.generation,
      assignment, requested: row, previous: this.live?.role_id };
    this.selection = request;
    await this.perform(async () => {
      if (snapshot.observation?.run_mode !== mode) {
        const result = await this.quick.change({ run_mode: mode });
        if (!result?.application || appliedRunMode(result.application) !== mode
          || result.application.result?.results.some(step => step.setting === 'run_mode' && step.reservation_outcome)) {
          this.clear(); return;
        }
        await this.control.fresh(true);
      }
      if (!this.current(request) || this.control.snapshot.observation?.run_mode !== mode
        || this.control.tabCommand('/run', assignment?.token).state !== 'available' || config.uncertain
        || !config.roles?.includes(row)) throw new HubError(msg('quick.reviewAgain'));
      if (!restart && this.live?.role_id === row.id) { this.clear(); return; }
      request.previous = this.live?.role_id;
      request.attempt = await this.control.commands.runTyped('');
      await this.read(request, true);
    });
    return request.confirmed;
  }

  private current(request: Selection) {
    return this.selection === request && request.generation === this.control.snapshot.features?.generation
      && request.provider === this.control.config.observedAgentId
      && (!request.assignment || request.assignment.current());
  }
  private clear() {
    this.selection = undefined;
    this.interaction = undefined;
    this.uncertain = false;
  }
  private async perform(action: () => Promise<void>) {
    this.interactionBusy = true;
    this.quick.feedback.changed();
    try { await action(); }
    catch (error) {
      if (!this.selection?.attempt) this.clear();
      this.quick.feedback.report(errorText(error));
    } finally { this.interactionBusy = false; this.quick.feedback.changed(); }
  }
  private run(request: Selection) {
    const id = request.attempt?.admission?.id;
    return id === undefined ? undefined : this.control.typedRun.observation(id);
  }
  observe() {
    const request = this.selection;
    if (!request?.attempt) return;
    if (this.control.observationFresh && this.control.snapshot.observation?.run_mode !== mode) { this.clear(); return; }
    if (!this.current(request)) { this.clear(); return; }
    const settlement = request.attempt.settlement;
    if (settlement?.state === 'not-sent' || settlement?.state === 'rejected') {
      this.clear(); this.quick.feedback.report(settlement.detail); return;
    }
    const run = this.run(request);
    if (!run || run.initiation_status !== 'not_started') return;
    this.interaction = undefined;
    const live = this.live;
    if (run.owner_status !== 'SUCCESS' || this.control.observationFresh && run.role_id && run.role_id === live?.role_id
      && run.session_state === live.session_state && !live.subagent_run_id && !live.invocation_id) {
      request.confirmed = run.owner_status === 'SUCCESS' && run.role_id === request.requested.id
        && !run.outcome_unknown && settlement?.state === 'accepted' && !this.uncertain;
      this.clear();
    }
  }
  private async read(request: Selection, automatic = false) {
    this.observe();
    if (!this.current(request)) return;
    await this.control.when(() => !this.current(request) || this.run(request)?.initiation_status === 'not_started'
      || this.ownsPrompt(request) || undefined, controlTiming.refreshMs);
    this.observe();
    if (!this.current(request) || !this.ownsPrompt(request)) return;
    const receipt = await this.control.interactions.request({ operation: 'interaction.observe' });
    const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
    if (!this.ownsPrompt(request) || receipt.state !== 'accepted' || !record(view) || view.state !== 'active') return;
    this.interaction = view as Interaction;
    const choice = automatic && roleChoice(this.control.config.roles ?? [], request.requested, this.interaction);
    if (choice) await this.send(request, { action: 'select', choice_id: choice });
  }
  private ownsPrompt(request: Selection) {
    return this.current(request) && !this.uncertain && this.control.observationFresh
      && this.run(request)?.initiation_status === 'pending'
      && !!this.control.snapshot.observation?.attention.foreground_interaction_active;
  }
  async refreshInteraction() {
    const request = this.selection;
    if (!request || !this.canRefreshInteraction) return;
    await this.perform(async () => {
      const id = request.attempt?.admission?.id;
      if (id) await this.control.typedRun.reconcile(id);
      await this.control.fresh();
      await this.read(request);
    });
  }
  async respond(action: InteractionAction) {
    const request = this.selection;
    if (request && !this.interactionBusy) await this.perform(() => this.send(request, action));
  }
  private async send(request: Selection, action: InteractionAction) {
    const view = this.interaction;
    if (!this.ownsPrompt(request)) { this.interaction = undefined; return; }
    if (!view || !view.actions.includes(action.action)
      || 'choice_id' in action && !view.choices.some(c => c.choice_id === action.choice_id && c.enabled)) return;
    this.interaction = undefined;
    const receipt = await this.control.interactions.request({ operation: 'interaction.respond',
      interaction_id: view.interaction_id, ...action });
    if (!this.current(request)) return;
    if (receipt.state === 'outcome-unknown' || record(receipt.reply) && receipt.reply.outcome_unknown) {
      this.uncertain = true;
      throw new HubError(msg('config.receiptUnknown'));
    }
    if (receipt.state !== 'accepted') throw new HubError(msg('quick.reviewAgain'));
    await this.control.when(() => !this.current(request) || this.run(request)?.initiation_status === 'not_started'
      || undefined, controlTiming.refreshMs);
    this.observe();
  }
}
