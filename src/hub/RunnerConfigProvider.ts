import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, tr, type HubText } from './i18n';

export class RunnerConfigProvider {
  constructor(private readonly control: Pick<QuickConfigSession, 'config' | 'assignmentLocked' | 'fresh'>,
    private readonly selections: QuickConfigSelections, private readonly feedback: QuickConfigFeedback,
    private readonly selectionBlocked: (assignment?: symbol) => HubText,
    private readonly rejectBeforeDispatch: (detail: HubText, assigned?: boolean) => void) {}

  async change(agentId: string, explicit = false, assignment?: symbol) {
    const blocked = explicit ? this.selectionBlocked(assignment) : '';
    if (blocked) {
      if (explicit) this.rejectBeforeDispatch(blocked, assignment !== undefined);
      return;
    }
    const { config } = this.control;
    const action = assignment === undefined && explicit ? config.providerAction : 'select_provider';
    if (!action || !config.supports(action)) {
      this.rejectBeforeDispatch(msg('config.unsupported'), assignment !== undefined);
      return;
    }
    if (action === 'select_provider' && config.observedAgentId === agentId) {
      this.feedback.detail = ''; this.feedback.changed();
      return true;
    }
    const owner = this.selections();
    if (assignment === undefined) this.control.assignmentLocked = true;
    if (explicit) this.feedback.changing = true;
    this.feedback.detail = ''; this.feedback.changed();
    let tone: 'error' | 'warning' = 'error';
    let redundant: (() => boolean) | undefined;
    try {
      const result = await config.selectProvider(agentId, action);
      if (!result) { this.feedback.detail = config.error || msg('config.notSent'); return; }
      if (!result.confirmed) {
        if (result.receipt?.state === 'outcome-unknown' || result.confirmations?.length) tone = 'warning';
        const parts = [result.code, result.reason, ...result.confirmations ?? []].filter(Boolean);
        if (result.confirmations?.length) parts.push(tr(msg('quick.openCommand', { command: '/provider' })));
        this.feedback.detail = parts.join('\n') || msg('config.requestFailed', { code: 'CONFIG_PROVIDER_REJECTED' });
        redundant = () => !result.receipt?.decodeError && runnerOwnsPresentation(result.receipt?.presentation_disposition);
        return;
      }
      if (result.reservation) {
        await this.control.fresh();
        return true;
      }
      const observed = await this.control.fresh(config.observedAgentId === agentId);
      if (observed.observation?.selection.agent_id !== agentId) throw new HubError(msg('config.identityChanged'));
      if (explicit && assignment === undefined && owner === this.selections()) owner?.synchronizeProvider(config);
      return true;
    } catch (reason) { this.feedback.detail = errorText(reason); }
    finally {
      if (explicit && assignment === undefined) this.feedback.report(this.feedback.detail, tone, undefined, redundant);
      this.feedback.changing = false;
      if (assignment === undefined) this.control.assignmentLocked = false;
      this.feedback.changed();
    }
  }
}
