import { captureProduct, restoreProduct } from './ProductRestart';
import { errorText, msg, tr, type HubText, type MessageKey } from './i18n';
import { copy, isSessionProvider, locationFields, same, type ConfigDesired, type SettingKey } from './runnerConfigContract';
import { nextModel, observedSettings, providerChoices, savedModelRequest, savedProvider, settingChanges } from './runnerConfigDefaults';
import { settingDifferences } from './RunnerConfigService';
import { automaticRecovery, recoveryTarget } from './RunnerRecovery';
import { supportsRunMode } from './runnerWork';
import { waitForActionDestination } from './RunnerWorkloadAction';
import type { RunnerSession } from './RunnerSession';
import type { EntryDefaults } from './singleEntry';

export function captureSelections(owner: RunnerSession['hubSelections'], control: RunnerSession['control'], initializing?: string) {
  const saved = owner?.defaults ?? {};
  const { config, snapshot } = control;
  const observation = snapshot.observation;
  const current = config.settings ?? (observation && observedSettings(observation, config.capability?.latest_model_selection));
  const observed = current?.account?.agent_id;
  const provider = savedProvider(saved) ?? (isSessionProvider(observed) ? observed : undefined);
  const picks = providerChoices(saved, provider);
  const matching = provider && observed === provider ? current : undefined;
  const accountIdentity = picks.accountIdentity === undefined ? matching?.account : picks.accountIdentity;
  const tuning = same(accountIdentity, matching?.account) ? matching : undefined;
  const model = picks.model === null ? undefined : picks.model
    ?? (tuning?.model?.id && tuning.model.reasoning_effort && tuning.service_tier
      ? { agent_id: provider, model: tuning.model.id, reasoning_effort: tuning.model.reasoning_effort,
        service_tier: tuning.service_tier } : undefined);
  const runMode = initializing ?? saved.runMode ?? current?.run_mode;
  const root = saved.root ?? current?.root;
  const defaults: EntryDefaults = { provider, providerPreferences: saved.providerPreferences, runMode,
    root, accountIdentity: accountIdentity?.profile_name ? accountIdentity : undefined, model };
  const fields = locationFields(runMode);
  // A workspace recovery hint or legacy saved target cannot authorize a new Project binding.
  const target = fields.target ? (control.observationFresh ? current?.target : owner?.copyTarget) : undefined;
  return copy({ defaults, target, root: fields.root ? root : undefined });
}

export function captureRetiredTab(session: Pick<RunnerSession, 'control' | 'tab' | 'hubSelections' | 'initializingMode'>,
  placement: ReturnType<import('./RunnerNavigation').RunnerNavigation['placement']>,
  recent: ReturnType<import('./RecentRunnerWork').RecentRunnerWork['eligible']>) {
  const { control, tab } = session;
  const { config, snapshot } = control;
  const selections = captureSelections(session.hubSelections, control, session.initializingMode);
  const { provider, accountIdentity, model, runMode } = selections.defaults;
  const observation = snapshot.observation;
  const current = config.settings;
  const effective = observation ? nextModel(observation) : config.actual?.next_execution?.model;
  const location = observation?.context_location;
  const target = selections.target ?? current?.target;
  const selection = { provider, account: accountIdentity, run_mode: runMode, root: selections.root, target,
    service_tier: model?.service_tier ?? current?.service_tier };
  const displayModel = effective ?? (model && { id: model.model, reasoning_effort: model.reasoning_effort });
  const reserved = { ...config.pendingSettings, account: config.reservedAccount, provider: config.reservedProvider };
  const { providers, models, targets } = config.quickSettingsCatalog;
  const catalog = { providers: providers.filter(p => p.agent_id === provider || p.agent_id === reserved.provider),
    models: models.filter(m => m.id === displayModel?.id || m.id === reserved.model?.id),
    targets: targets.filter(t => t.id === target || t.id === reserved.target), accounts: [], modes: [] };
  return copy({ name: tab.name, createdOrder: tab.createdOrder, workCompletionUrl: tab.workCompletionUrl,
    placement, selections, workload: recent?.selection, display: { selection, reserved, catalog, nextModel: displayModel,
      effectiveTier: observation?.selection.service_tier, locationLabel: location?.kind === 'target' && target ? location.label : undefined } });
}

export function restartSelections(session: RunnerSession) {
  const { control, initializingMode } = session;
  const product = !initializingMode && !recoveryTarget(automaticRecovery(control.recovery.saved)) ? captureProduct(control) : undefined;
  const mode = initializingMode ?? product?.request.mode;
  const settings = captureSelections(session.hubSelections, control, mode);
  // A connected-mode hint without a workload can outlive Language entry.
  // Keep the existing initializer on restart even when the saved tab omits it.
  const initialize = product?.request.mode === 'language-run'
    ? { initializingMode: product.request.mode, productRun: product.request } : undefined;
  return { ...settings, product, initialize };
}

const labels = {
  provider: 'quick.provider', account: 'fields.account', model: 'fields.model', reasoning_effort: 'config.reasoning',
  service_tier: 'quick.fastMode', run_mode: 'fields.runMode', root: 'config.root', target: 'fields.target',
  automatic_art_director: 'quick.artDirector',
  automatic_language_director: 'quick.languageDirector',
} satisfies Record<SettingKey, MessageKey>;

export async function applySelections(session: Pick<RunnerSession, 'control' | 'quick' | 'ownsAssignment' | 'view'
  | 'hubSelections' | 'initializingMode'>,
  settings: { defaults: EntryDefaults; target?: string; product?: ReturnType<typeof captureProduct> },
  token: symbol, launched?: Promise<void>) {
  const { control, quick } = session, { config } = control;
  const { defaults, target } = settings;
  const { provider, accountIdentity, model, runMode } = defaults;
  const root = locationFields(runMode).root ? defaults.root : undefined;
  let problem: import('./RunnerRestarts').RestartProblem | undefined;
  let field: HubText = msg('tabMenu.duplicate');
  const fail = (detail: HubText, uncertain = config.uncertain) => {
    const text = msg(launched ? 'tabMenu.copyFailed' : 'tabMenu.restoreFailed', { setting: field, detail });
    if (!problem || uncertain) problem = { state: uncertain ? 'restoration-uncertain' : 'restoration-failed', detail: text };
    if (session.ownsAssignment(token)) quick.feedback.showCommandDetail(text, undefined, uncertain ? 'warning' : 'error');
    return false;
  };
  try {
    if (launched) {
      await launched;
      if (session.view.status !== 'running') return;
      await waitForActionDestination(control);
    }
    const connection = control.authenticatedConnection;
    const owns = () => !!connection && session.ownsAssignment(token)
      && same(connection, control.authenticatedConnection);
    const apply = async (desired: ConfigDesired) => {
      field = config.settingKeys(desired).map(key => tr(msg(labels[key]))).join(' / ');
      const revision = config.providerRevision;
      const current = () => owns() && revision === config.providerRevision;
      if (!current() || !control.observationFresh || control.snapshot.deliveryIncomplete
        || (desired.account || desired.model || desired.service_tier) && provider !== config.observedAgentId)
        return fail(msg('runtime.control.freshUnavailable'), true);
      const changed = () => Object.keys(settingChanges(desired, config.settings ?? {})).length > 0;
      if (!changed()) return true;
      if (config.blocksSettings(config.settingKeys(desired))) return fail(msg('config.receiptUnknown'), true);
      // A bound Target requires an interactive /clear, never an empty plan value.
      if (desired.target === '') return fail(msg('quick.releaseContext'));
      const result = await quick.change(desired, undefined, token);
      const application = result?.application;
      if (!current()) return fail(msg('config.identityChanged'), true);
      if (!application) {
        config.resetDraft();
        return fail(quick.detail || msg('config.receiptUnknown'));
      }
      const { receipt, verification, result: reply } = application;
      const applied = verification === 'verified' && reply?.apply_status === 'applied' && receipt.state === 'accepted';
      const observed = verification === 'observed' && receipt.reply == null && receipt.phase === 'completed'
        && receipt.admission === 'queued' && receipt.operation === 'session_config.apply'
        && receipt.state === 'outcome-unknown' && receipt.stateBeforeDecode === 'accepted' && !!receipt.decodeError;
      if (!applied) config.resetDraft();
      if (!applied && !observed) return fail(quick.detail || msg('config.receiptUnknown'));
      if (applied && (!control.observationFresh || changed())) await control.fresh();
      if (!current() || !control.observationFresh || control.snapshot.deliveryIncomplete || !config.settings)
        return fail(msg('runtime.control.freshUnavailable'), true);
      const mismatch = settingDifferences(desired, config.settings)[0];
      if (!mismatch) return true;
      const detail = msg('config.settingDifference', { setting: mismatch.setting,
        expected: JSON.stringify(mismatch.expected), observed: JSON.stringify(mismatch.observed) });
      return fail(quick.detail ? msg('quick.outcome', { status: detail, code: quick.detail }) : detail);
    };

    field = msg(labels.provider);
    const selected = !provider || provider === config.observedAgentId
      || owns() && await quick.selectAssignedProvider(provider, token);
    if (!selected) fail(quick.detail || msg('config.notSent'));
    else if (!accountIdentity || await apply({ account: accountIdentity })) {
      if (model && await apply({ model: savedModelRequest(model.agent_id, model.model, model.reasoning_effort) }))
        await apply({ service_tier: model.service_tier });
    }
    field = msg(labels.run_mode);
    // The initialization owner binds its own mode and Product after the assignment releases.
    const product = settings.product;
    if (session.initializingMode) {
      if (owns() && product?.language && session.initializingMode === 'language-run')
        control.language.previousConcept = product.language;
      return problem;
    }
    if (product && product.request.mode !== 'language-run') {
      field = product.request.product;
      if (!owns() || !await restoreProduct(control, product, token, owns))
        fail(msg('quick.productRestore'), !control.observationFresh || config.uncertain);
      else if (config.settings?.target) session.hubSelections?.rememberTarget(config.settings.target);
      return problem;
    }
    if (runMode === 'language-run' || runMode && !supportsRunMode(runMode)) fail(msg('assignment.unsupported'));
    else if (!runMode || await apply({ run_mode: runMode })) {
      if (root !== undefined) await apply({ root });
      if (target !== undefined && await apply({ target })) session.hubSelections?.rememberTarget(target);
    }
  } catch (reason) {
    fail(errorText(reason), true);
  }
  return problem;
}
