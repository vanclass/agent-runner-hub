import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import { runnerOwnsPresentation } from './runnerSubmission';
import { msg } from './i18n';
import { same, type ConfigDesired, type PostRunAction } from './runnerConfigContract';

export class RunnerConfigReservations {
  private observedProviderReservation?: { current: string; destination: string };
  private settledActions = new Map<string, { outcome: string }>();

  constructor(private readonly control: Pick<QuickConfigSession, 'config' | 'observationFresh'>,
    private readonly selections: QuickConfigSelections, private readonly feedback: Pick<QuickConfigFeedback, 'report'>) {}

  checkpoint() {
    return { provider: this.observedProviderReservation, settlements: [...this.settledActions] };
  }

  restore(saved: ReturnType<RunnerConfigReservations['checkpoint']>) {
    // Runner still owns the reservations. Retain only the previous observation
    // needed to recognize a transition or an already presented settlement.
    this.observedProviderReservation = saved.provider;
    this.settledActions = new Map(saved.settlements);
  }

  observe() {
    const { config, observationFresh } = this.control;
    if (!observationFresh || !config.observedAgentId) return;
    const previous = this.observedProviderReservation;
    this.observedProviderReservation = config.reservedProvider === null ? undefined
      : { current: config.observedAgentId, destination: config.reservedProvider };
    if (!config.capability?.independent_quick_settings && previous
      && previous.current !== config.observedAgentId && previous.destination === config.observedAgentId)
      this.selections()?.synchronizeProvider(config);
    const actions = config.postRunActions;
    const keys = new Set(actions.map(action => this.actionKey(action)));
    for (const key of this.settledActions.keys()) if (!keys.has(key)) this.settledActions.delete(key);
    for (const action of actions) this.observeSettlement(action);
  }

  private actionKey(action: PostRunAction) {
    return JSON.stringify([action.run_id, action.action_id]);
  }

  private observeSettlement(action: PostRunAction) {
    const { settlement } = action;
    const labels = { account_change: 'fields.account', provider_change: 'quick.provider',
      destination_settings_change: 'fields.model', target_change: 'fields.target',
      run_context_change: action.settings?.run_mode ? 'fields.runMode' : 'config.root' } as const;
    const label = labels[action.kind as keyof typeof labels];
    if (!label || !settlement) return;
    const key = this.actionKey(action), previous = this.settledActions.get(key);
    if (previous?.outcome === settlement.outcome) return;
    const source = { outcome: settlement.outcome };
    this.settledActions.set(key, source);
    if (previous?.outcome === 'uncertain') this.feedback.report('', 'warning', previous);
    if (action.phase !== 'cancelled' && settlement.outcome !== 'completed') {
      const redundant = settlement.outcome === 'failed' ? () => {
        const latest = this.control.config.postRunActions.find(candidate => this.actionKey(candidate) === key);
        return same(latest?.settlement, settlement) && runnerOwnsPresentation(latest?.presentation_disposition);
      } : undefined;
      this.feedback.report(msg(settlement.outcome === 'failed' ? 'quick.reservationFailed' : 'quick.reservationUncertain',
        { setting: msg(label), code: settlement.evidence }), settlement.outcome === 'uncertain' ? 'warning' : 'error',
        source, redundant);
    }
    if (settlement.outcome !== 'completed') return;
    const { config } = this.control, current = config.settings;
    if (!current) return;
    const committed: ConfigDesired = {};
    if (action.kind === 'account_change') committed.account = current.account;
    if (action.settings?.model) committed.model = current.model;
    if (action.settings?.service_tier) committed.service_tier = current.service_tier;
    if (action.settings?.run_mode) committed.run_mode = current.run_mode;
    if (action.settings?.root != null) committed.root = current.root ?? action.settings.root;
    if (Object.keys(committed).length || action.kind === 'provider_change')
      this.selections()?.synchronizeConfirmed(config, committed, current, action.kind === 'provider_change');
  }
}
