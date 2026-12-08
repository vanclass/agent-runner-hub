import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t, tr, useHubTranslation, type HubText } from './i18n';
import { DirectRootForm } from './DirectoryInput';
import { runModeLabel } from './runModeLabel';
import { isDirectRunMode as direct, same, type ConfigAccount, type ConfigSettings, type ConfigDesired,
  type ConfigModelOption } from './runnerConfigContract';
import type { RunnerSession } from './RunnerSessions';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import { flattenCommands } from './runnerControl';
import { EditAccountAvatarButton } from './AccountAvatar';
import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import { QuickSettings, QuickOption, QuickProviderOptions, QuickModeOptions, QuickModelOptions, QuickReasoningOptions,
  QuickModelForm, quickProviderLabel, quickModels, quickModelDraft, useQuickPopover,
  type QuickField, type QuickModelDraft } from './QuickSettings';

export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const { control, quick } = session, { config } = control;
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const effective = observation?.selection, location = observation?.context_location;
  const pending = config.busy || quick.changeActive || quick.interactionBusy;
  const available = quick.available;
  const catalog = config.currentCatalog;
  const settings = config.settings;
  const current = settings?.account && settings.model && {
    target: settings.target ?? '', root: settings.root ?? '', run_mode: settings.run_mode,
    account: settings.account, model: settings.model, service_tier: settings.service_tier,
  };
  const canEdit = !!effective?.agent_id && effective.agent_id !== 'none'
    && available && config.supports('plan') && config.supports('apply');
  const providers = config.providerOutcomeUnknown ? undefined : config.providers?.providers;
  const root = location?.kind === 'direct_root' ? location.path : '';
  const locationLabel = location?.kind === 'direct_root' ? root : quick.targetUnset ? undefined
    : location?.kind === 'target' ? location.label : observation?.target.project || observation?.target.owner;
  const supported = (key: string) => key === 'account'
    ? config.reservedProvider !== null
      ? config.capability?.dependent_account_reservation === true && config.accountReservationAvailable === true
      : config.availability?.account === true || config.accountReservationAvailable === true
    : key === 'select_provider'
      ? config.providerAction !== undefined
      : key === 'run_mode' ? config.supports('plan') && config.supports('apply')
        : config.availability?.[key] === true;
  const unavailableReason = (key: string) => {
    const ids: Record<string, string[]> = {
      account: ['account.select', 'account.reserve'], select_provider: ['provider'], target: ['target'],
      run_mode: ['run_mode'], root: ['run_mode'], model: ['model'], service_tier: ['model'],
    };
    if (quick.unavailableReason) return tr(quick.unavailableReason);
    if (key === 'select_provider' ? !config.supports('providers')
      || !config.supports('select_provider') && !config.supports('reserve_provider')
      : !config.supports('plan') || !config.supports('apply') || !config.supports('inspect'))
      return t('config.unsupported');
    return flattenCommands(observation?.commands ?? [])
      .find(command => ids[key]?.includes(command.id) && !command.enabled && command.disabled_reason)?.disabled_reason
      || t(config.availability ? 'quick.settingBlocked' : 'quick.settingsPending');
  };
  const canOpen = (field: QuickField) => available && !!effective?.agent_id && (field === 'provider'
    ? config.supports('providers') : canEdit && config.supports('inspect'));
  const targetRelease = { unset: quick.targetUnset, blocked: tr(quick.releaseTargetBlocked),
    description: t('quick.releaseContext'), run: () => void quick.releaseTarget() };
  const shown = current && { account: current.account.profile_name, model: current.model.id,
    effort: current.model.reasoning_effort, tier: current.service_tier };
  const provider = effective?.agent_id;
  const reservedProvider = config.reservedProvider;
  const providerReservation = config.providerAction === 'reserve_provider';
  const mode = session.requestedRunMode ?? observation?.run_mode;
  const opening = useRef(0);
  const [directory, setDirectory] = useState<{ mode?: string; value: string }>();
  const [account, setAccount] = useState<ConfigAccount>();
  const [modelDraft, setModelDraft] = useState<QuickModelDraft>();
  const resetFlow = useCallback(() => {
    opening.current++;
    setAccount(undefined);
    setDirectory(undefined);
    setModelDraft(undefined);
  }, []);
  const popover = useQuickPopover(resetFlow);
  const { open, close } = popover;
  const field = open?.field;
  const currentModels = quickModels(catalog, current?.account);
  const advertised = currentModels?.find(model => model.id === shown?.model);
  const dependent = reservedProvider !== null;
  const activeContext = direct(mode);
  const setting = {
    provider: 'select_provider', account: 'account', model: 'model', reasoning: 'model', fast: 'service_tier',
    mode: 'run_mode', location: activeContext ? 'root' : 'target',
  };
  const canReleaseTarget = available && !targetRelease.blocked;
  const isTargetField = (key?: QuickField) => key === 'location' && !activeContext;
  const fieldSupported = (key: QuickField) => supported(setting[key]) || (isTargetField(key) && canReleaseTarget);
  const fieldLocked = !!field && !fieldSupported(field);

  useLayoutEffect(() => { close(); }, [close, config.providerRevision, provider, shown?.account, reservedProvider]);
  useLayoutEffect(() => { if (fieldLocked) close(); }, [close, fieldLocked]);

  function openField(key: QuickField) {
    if (key === 'location' && activeContext) setDirectory({ value: root });
  }

  function fieldView(key: QuickField, value?: string) {
    const canOpenField = canOpen(key) || (isTargetField(key) && canReleaseTarget);
    const disabled = !fieldSupported(key) || field !== key && (pending || !canOpenField);
    const reason = disabled ? pending ? t('config.inspecting')
      : unavailableReason(setting[key]) || t('quick.unavailable') : undefined;
    return { value, unavailable: disabled, reason };
  }

  function apply(desired: ConfigDesired, reasoningAccount?: ConfigAccount) {
    close(true);
    void quick.change(desired, reasoningAccount);
  }

  const optionsBlocked = !available || pending;
  const settingsBlocked = optionsBlocked || !canEdit;
  function option(key: string, text: string, selected: boolean, accept: () => void, reason = '', reserved = false,
    action?: { description?: string }) {
    return <QuickOption key={key} label={text} selected={selected} unavailable={action ? optionsBlocked : settingsBlocked}
      reason={reason} action={!!action} description={action?.description} reserved={reserved}
      onSelect={accept} />;
  }
  function selectModel(model: ConfigModelOption, current: ConfigSettings, destination?: ConfigAccount) {
    const draft = quickModelDraft(model, current);
    const { effort, tier } = draft;
    if (effort && tier) apply({ ...(destination && { account: destination }), model: { id: model.id, reasoning_effort: effort } });
    else setModelDraft(draft);
  }

  function contents(): ReactNode {
    if (field === 'provider') return !!providers?.length && <QuickProviderOptions choices={providers}
      value={provider ?? undefined} reserved={reservedProvider} reservation={providerReservation} unavailable={optionsBlocked}
      reason={!supported('select_provider') ? t('config.unsupported') : undefined} onSelect={choice => {
        close(true);
        void quick.selectProvider(choice.agent_id);
      }} />;
    if (directory) return <DirectRootForm value={directory.value} disabled={!canEdit} scope={session.view.id}
      onApply={value => apply({ ...(directory.mode && { run_mode: directory.mode }), root: value })}
      onChange={value => setDirectory(previous => previous && { ...previous, value })} />;
    if (modelDraft) return <QuickModelForm draft={modelDraft} onChange={setModelDraft} unavailable={!canEdit}
      onApply={({ model, effort, tier }) => apply({ ...(account && { account }),
        model: { id: model.id, reasoning_effort: effort }, service_tier: tier })} />;
    if (isTargetField(field)) return [
      option('unset-target-action', t('quick.unset'), targetRelease.unset, () => {
        close(true);
        if (!targetRelease.unset) targetRelease.run();
      }, targetRelease.blocked, false, { description: targetRelease.unset ? undefined : targetRelease.description }),
      ...(catalog?.options.targets.map(target => option(target.id, target.project || target.id,
        target.id === current?.target, () => apply({ target: target.id }),
        supported('target') && canOpen('location') ? '' : t('quick.settingBlocked'))) ?? []),
    ];
    if (field === 'account' && !account) {
      const accounts = dependent ? config.dependentAccounts : catalog?.options.accounts;
      if (!accounts) return;
      const clear = dependent && config.reservedAccount
        ? option('clear-account-reservation', t('quick.clearReservedAccount'), false, () => apply({ account: null }))
        : null;
      return [...(clear ? [clear] : []), ...accounts.map(accountOption)];
    }
    if (!current) return;
    if (field === 'mode') return !!catalog?.options.run_modes.length && <QuickModeOptions choices={catalog.options.run_modes}
      value={mode} unavailable={settingsBlocked} reason={!supported('run_mode') ? t('quick.settingBlocked') : undefined}
      onSelect={choice => {
        if (direct(choice) && choice !== mode) setDirectory({ mode: choice, value: root });
        else apply({ run_mode: choice });
      }} />;
    if (field === 'model' || (field === 'account' && account)) {
      const models = account ? quickModels(destinationCatalog, account) : currentModels;
      return !!models?.length && <QuickModelOptions models={models} value={account ? undefined : shown?.model}
        onSelect={model => selectModel(model, current, account)} unavailable={settingsBlocked} supported={supported('model')} />;
    }
    if (field === 'reasoning' && advertised?.reasoning_efforts.length)
      return <QuickReasoningOptions model={advertised} value={shown?.effort} unavailable={settingsBlocked}
        supported={supported('model')} onSelect={effort =>
          apply({ model: { id: advertised.id, reasoning_effort: effort } }, current.account)} />;
  }

  function accountOption(candidate: ConfigAccount) {
    const identity = { ...candidate, installationRoot: session.installationRoot };
    const key = accountAvatarKey(identity);
    const select = option(key, candidate.profile_name, same(candidate, current?.account), () => {
      const request = opening.current;
      void quick.change({ account: candidate }).then(result => {
        if (request !== opening.current) return;
        if (result) setAccount('account' in result ? result.account : undefined);
        else close(true);
      });
    }, '', same(candidate, config.reservedAccount));
    return !isAccountAvatarKey(key) ? select : <div key={key} className="quick-account-option">
      <EditAccountAvatarButton identity={identity} preview={session.tabView} fallback={open?.anchor} />{select}
    </div>;
  }

  const needsModels = field === 'model' || field === 'reasoning' || !!account;
  const destinationCatalog = needsModels ? config.optionsFor(account) : undefined;
  const options = field && contents();
  const dependentAccountField = field === 'account' && dependent;
  const loaded = field === 'provider' ? !!providers
    : dependentAccountField ? !!config.dependentAccounts
    : !!(catalog && (needsModels ? destinationCatalog?.inspection.model_catalog_status === 'available'
      : field !== 'account' || catalog.accountsAvailable));
  const optionError = field && !loaded && (field === 'provider' ? config.providersError
    : dependentAccountField ? config.dependentAccountsError : config.optionsError);
  const loading = field === 'provider' ? config.providersRefreshing
    : dependentAccountField ? config.dependentAccountsRefreshing : config.optionsRefreshing;
  const tierEditable = supported('service_tier') && canEdit;
  return <QuickSettings values={{
    provider: fieldView('provider', quickProviderLabel(providers, provider ?? undefined)),
    account: fieldView('account', shown?.account), model: fieldView('model', shown?.model),
    reasoning: fieldView('reasoning', shown?.effort), mode: fieldView('mode', mode && runModeLabel(mode)),
    location: fieldView('location', locationLabel),
  }} directRoot={activeContext} busy={pending} popover={popover} onOpen={openField}
    panel={open && !fieldLocked ? { contents: options, error: optionError || undefined, loading,
      incomplete: isTargetField(field) && !loaded } : undefined}
    fast={{ model: advertised, tier: shown?.tier, blocked: !tierEditable || pending,
      reason: tierEditable ? undefined : unavailableReason('service_tier') || t('quick.unavailable'),
      onSelect: service_tier => apply({ service_tier }) }}
    feedback={<RunnerFeedback quick={quick} pending={pending}
      providerError={config.providerOutcomeUnknown ? config.presentedError : ''} />} />;
}


function RunnerFeedback({ quick, pending, providerError }: { quick: RunnerQuickConfig; pending: boolean; providerError: HubText }) {
  return <>{!!quick.confirmations.length && <div className="quick-feedback" role="status">
      <span>{t('config.confirmation')}</span>
      {quick.continuationEnabled && <button type="button" onClick={() => void quick.openContinuation()}>
        {quick.continuationCommand === '/clear' ? t('quick.releaseContext')
          : quick.continuationCommand === '/queue' ? t('quick.openReservation')
          : t('quick.openCommand', { command: quick.continuationCommand })}
      </button>}
      {!quick.continuationEnabled && !quick.interaction && !quick.canRefreshInteraction && !pending && <span>{t('quick.unsupportedInteraction')}</span>}
    </div>}
    {quick.interaction && <InteractionPanel key={quick.interaction.interaction_id} quick={quick} />}
    {quick.canRefreshInteraction && <button type="button" disabled={pending} onClick={() => void quick.refreshInteraction()}>{t('quick.refreshInteraction')}</button>}
    {!!(quick.detail || providerError) &&
      <div className="quick-feedback" role="status">{tr(quick.detail || providerError)}</div>}
  </>;
}

function InteractionPanel({ quick }: { quick: RunnerQuickConfig }) {
  const interaction = quick.interaction!;
  const [text, setText] = useState('');
  const action = interaction.actions.includes('confirm') ? 'confirm' : 'select';
  return <div className="quick-interaction" aria-label={interaction.prompt}>
    <strong>{interaction.prompt}</strong>
    {interaction.context && <p>{interaction.context}</p>}
    {interaction.consequences?.map((item, index) => <div key={index} data-role={item.role}>
      <p>{item.text}</p>{item.details.map((detail, index) => <p key={index}>{detail}</p>)}
    </div>)}
    {interaction.choices.map(choice => <button key={choice.choice_id} type="button" disabled={!choice.enabled || quick.interactionBusy}
      title={choice.disabled_reason || choice.description} onClick={() => void quick.respond({ action, choice_id: choice.choice_id })}>
      {choice.label}{(choice.disabled_reason || choice.description) && <small>{choice.disabled_reason || choice.description}</small>}
    </button>)}
    {interaction.actions.includes('text') && <form onSubmit={event => { event.preventDefault(); if (text.length) void quick.respond({ action: 'text', text }); }}>
      <input aria-label={interaction.prompt} value={text} onChange={event => setText(event.target.value)} required />
      <button type="submit" disabled={!text.length}>{t('quick.respond')}</button>
    </form>}
    {interaction.actions.filter(action => action === 'back' || action === 'cancel').map(action =>
      <button type="button" key={action} onClick={() => void quick.respond({ action })}>{t(action === 'back' ? 'quick.back' : 'quick.cancelledAction')}</button>)}
  </div>;
}
