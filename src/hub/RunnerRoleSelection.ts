import { errorText, HubError, msg } from './i18n';
import type { RunnerControl } from './runnerControl';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import { appliedRunMode } from './RunnerConfigService';
import type { SubagentRole } from './runnerConfigContract';
import { confirmedCommand } from './RunnerCommands';

const mode = 'subagent-run';
type Control = Pick<RunnerControl, 'config' | 'snapshot' | 'commands'
  | 'when' | 'tabCommand' | 'fresh' | 'observationFresh'>;
type Assignment = { token: symbol; current: () => boolean };
export class RunnerRoleSelection {
  private selection?: { previous?: string };
  constructor(private readonly control: Control, private readonly quick: RunnerQuickConfig) {}
  get pending() { return !!this.selection; }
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
      && !this.quick.confirmation.hasContinuation
      && this.control.tabCommand('/handoff', token).state === 'available';
  }
  handoff(assignment?: Assignment) {
    const role = this.live?.role_id;
    return this.quick.confirmation.handoff(() => this.canHandoff(assignment?.token)
      && this.live?.role_id === role && (!assignment || assignment.current()));
  }
  get blocked() { return this.selectionBlocked(); }
  private selectionBlocked(token?: symbol) {
    const { config, snapshot: { observation } } = this.control;
    if (!config.supportsRoles)
      return msg('runtime.control.unavailable');
    if (this.pending || this.quick.confirmation.hasContinuation || this.quick.changeActive || config.uncertain)
      return msg('runtime.control.finishPending');
    if (observation?.run_mode !== mode) return this.quick.setting('run_mode').reason;
    const run = this.control.tabCommand('/subject', token);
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
    const identity = () => {
      const { runnerSessionId, presentationGeneration, features, observation } = this.control.snapshot;
      return JSON.stringify([runnerSessionId, presentationGeneration, features?.generation,
        config.observedAgentId, config.providerRevision, observation?.target]);
    };
    const original = identity();
    const request = this.selection = { previous: this.live?.role_id };
    let selecting = snapshot.observation?.run_mode === mode;
    const current = () => identity() === original && (!assignment || assignment.current())
      && (!selecting || this.control.snapshot.observation?.run_mode === mode);
    this.quick.feedback.changed();
    try {
      if (snapshot.observation?.run_mode !== mode) {
        const result = await this.quick.change({ run_mode: mode });
        if (!result?.application || appliedRunMode(result.application) !== mode
          || result.application.result?.results.some(step => step.setting === 'run_mode' && step.reservation_outcome))
          return false;
        await this.control.fresh(true);
      }
      selecting = true;
      if (!current()) return false;
      request.previous = this.live?.role_id;
      if (!restart && request.previous === row.id) return true;
      const priorRun = this.live?.subagent_run_id;
      const available = () => current()
        && this.live?.role_id === request.previous && this.live?.subagent_run_id === priorRun
        && !config.uncertain && !!config.roles?.includes(row) && row.enabled === true
        && this.control.tabCommand('/subject', assignment?.token).state === 'available';
      if (!available()) throw new HubError(msg('quick.reviewAgain'));
      const command = '/subject ' + (restart ? '--new ' : '') + row.id;
      if (!await confirmedCommand(this.control, command, available, current,
        () => this.live?.role_id === row.id && !this.live.subagent_run_id && !restart)) return false;
      const live = this.live;
      if (!current() || !this.control.observationFresh || live?.role_id !== row.id
        || live.session_state !== 'awaiting_input' || !live.input_ready || live.active
        || live.subagent_run_id || live.invocation_id) throw new HubError(msg('quick.reviewAgain'));
      return true;
    } catch (error) {
      if (current()) this.quick.feedback.report(errorText(error), 'error');
      return false;
    } finally {
      this.selection = undefined;
      this.quick.feedback.changed();
    }
  }
}
