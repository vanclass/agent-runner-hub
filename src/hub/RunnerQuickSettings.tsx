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
import { ProviderIcon, providerName } from './ProviderIcon';
import { QuickButton, QuickOption, QuickPopover, QuickSettingsBar, QuickTrigger, useQuickPopover } from './QuickSettings';

type Field = 'provider' | 'account' | 'model' | 'reasoning' | 'mode' | 'location';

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
  const canOpen = (field: Field) => available && !!effective?.agent_id && (field === 'provider'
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
  const [modelDraft, setModelDraft] = useState<{ model: ConfigModelOption; effort: string; tier: string }>();
  const resetFlow = useCallback(() => {
    opening.current++;
    setAccount(undefined);
    setDirectory(undefined);
    setModelDraft(undefined);
  }, []);
  const { open, close, toggle } = useQuickPopover<Field>(resetFlow);
  const field = open?.field;
  const advertised = same(current?.account, catalog?.inspection.model_options_account)
    ? catalog?.options.models.find(m => m.id === shown?.model) : undefined;
  const nextTier = shown?.tier === 'fast' ? 'default' : 'fast';
  const fastSupported = !!advertised?.service_tiers.includes('fast');
  const providerLabel = (id?: string | null) => providers?.find(p => p.agent_id === id)?.label
    ?? providerName(id ?? undefined) ?? (id === 'none' ? t('config.providerNone') : id ?? undefined);
  const dependent = reservedProvider !== null;
  const activeContext = direct(mode);
  const setting = {
    provider: 'select_provider', account: 'account', model: 'model', reasoning: 'model',
    mode: 'run_mode', location: activeContext ? 'root' : 'target',
  };
  const canReleaseTarget = available && !targetRelease.blocked;
  const isTargetField = (key?: Field) => key === 'location' && !activeContext;
  const fieldSupported = (key: Field) => supported(setting[key]) || (isTargetField(key) && canReleaseTarget);
  const fieldLocked = !!field && !fieldSupported(field);

  useLayoutEffect(() => { close(); }, [close, config.providerRevision, provider, shown?.account, reservedProvider]);
  useLayoutEffect(() => { if (fieldLocked) close(); }, [close, fieldLocked]);

  function selectField(key: Field, button: HTMLButtonElement) {
    if (toggle(key, button) && key === 'location' && activeContext) setDirectory({ value: root });
  }
  const label = (key: Field) => ({
    provider: t('quick.provider'), account: t('fields.account'), model: t('fields.model'),
    reasoning: t('config.reasoning'), mode: t('fields.runMode'),
    location: activeContext ? t('config.root') : t('fields.target'),
  })[key];

  function button(key: Field, value?: string) {
    const canOpenField = canOpen(key) || (isTargetField(key) && canReleaseTarget);
    const disabled = !fieldSupported(key) || field !== key && (pending || !canOpenField);
    const reason = disabled ? pending ? t('config.inspecting')
      : unavailableReason(setting[key]) || t('quick.unavailable') : undefined;
    return <QuickTrigger name={key} label={label(key)} value={value} open={field === key}
      unavailable={disabled} reason={reason} onActivate={button => selectField(key, button)} />;
  }

  function apply(desired: ConfigDesired, reasoningAccount?: ConfigAccount) {
    close(true);
    void quick.change(desired, reasoningAccount);
  }

  function option(key: string, text: string, selected: boolean, accept: () => void, reason = '', reserved = false,
    action?: { description?: string }, choiceProvider?: string) {
    const disabled = !available || pending || (!action && field !== 'provider' && !canEdit);
    return <QuickOption key={key} label={text} selected={selected} unavailable={disabled} reason={reason}
      action={!!action} description={action?.description} graphic={choiceProvider && <ProviderIcon provider={choiceProvider} />}
      marker={reserved ? { icon: <span className="quick-reserved">◷</span>, label: t('quick.reserved') } : undefined}
      onSelect={accept} />;
  }
  function selectModel(model: ConfigModelOption, current: ConfigSettings, destination?: ConfigAccount) {
    const effort = model.reasoning_efforts.includes(current.model.reasoning_effort) ? current.model.reasoning_effort : '';
    const tier = model.service_tiers.includes(current.service_tier) ? current.service_tier : '';
    if (effort && tier) apply({ ...(destination && { account: destination }), model: { id: model.id, reasoning_effort: effort } });
    else setModelDraft({ model, effort, tier });
  }

  function contents(): ReactNode {
    if (field === 'provider') return providers?.map(choice =>
      option(choice.agent_id, choice.label, choice.agent_id === provider, () => {
        close(true);
        void quick.selectProvider(choice.agent_id);
      }, !providerReservation && !choice.available ? choice.disabled_reason || t('quick.unavailable')
        : !supported('select_provider') ? t('config.unsupported') : '', choice.agent_id === reservedProvider,
        undefined, choice.agent_id));
    if (directory) return <DirectRootForm value={directory.value} disabled={!canEdit} scope={session.view.id}
      onApply={value => apply({ ...(directory.mode && { run_mode: directory.mode }), root: value })}
      onChange={value => setDirectory(previous => previous && { ...previous, value })} />;
    if (modelDraft) return <form onSubmit={event => {
      event.preventDefault();
      if (canEdit && modelDraft.effort && modelDraft.tier) apply({ ...(account && { account }),
        model: { id: modelDraft.model.id, reasoning_effort: modelDraft.effort }, service_tier: modelDraft.tier });
    }}>
      <p>{modelDraft.model.id}</p>
      <label>{t('config.reasoning')}<select value={modelDraft.effort}
        onChange={event => setModelDraft({ ...modelDraft, effort: event.target.value })}>
        <option value="" disabled>{t('quick.choose')}</option>
        {modelDraft.model.reasoning_efforts.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>{t('quick.tier')}<select value={modelDraft.tier}
        onChange={event => setModelDraft({ ...modelDraft, tier: event.target.value })}>
        <option value="" disabled>{t('quick.choose')}</option>
        {modelDraft.model.service_tiers.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button type="submit" disabled={!canEdit || !modelDraft.effort || !modelDraft.tier}>{t('quick.apply')}</button>
    </form>;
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
    const candidates = account ? config.optionsFor(account) : catalog;
    if (!candidates || !current) return;
    const { options } = candidates;
    if (field === 'mode') return options.run_modes.map(choice => option(choice, runModeLabel(choice), choice === mode, () => {
      if (direct(choice) && choice !== mode) setDirectory({ mode: choice, value: root });
      else apply({ run_mode: choice });
    }, supported('run_mode') ? '' : t('quick.settingBlocked')));
    if (field === 'model' || (field === 'account' && account)) {
      if (!same(candidates.inspection.model_options_account, account ?? current.account)) return;
      return options.models.map(model => option(model.id, model.id, !account && model.id === shown?.model,
        () => selectModel(model, current, account), supported('model') && model.reasoning_efforts.length && model.service_tiers.length
          ? '' : t('quick.unavailable')));
    }
    if (field === 'reasoning') {
      const model = shown?.model === current.model.id ? advertised : undefined;
      return model?.reasoning_efforts.map(effort => {
        const desired = { model: { id: model.id, reasoning_effort: effort } };
        return option(effort, effort, effort === shown?.effort, () => apply(desired, current.account),
          supported('model') ? '' : t('quick.unavailable'));
      });
    }
  }

  function accountOption(candidate: ConfigAccount) {
    const identity = { ...candidate, installationRoot: session.installationRoot };
    const key = accountAvatarKey(identity);
    const select = option(key, candidate.profile_name, same(candidate, current?.account), () => {
      const request = opening.current;
      void quick.change({ account: candidate }).then(result => {
        if (request !== opening.current) return;
        if (result) setAccount(result.account);
        else close(true);
      });
    }, '', same(candidate, config.reservedAccount));
    return !isAccountAvatarKey(key) ? select : <div key={key} className="quick-account-option">
      <EditAccountAvatarButton identity={identity} preview={session.tabView} fallback={open?.anchor} />{select}
    </div>;
  }

  const fastEnabled = canEdit && !pending && fastSupported && supported('service_tier')
    && advertised?.service_tiers.includes(nextTier);
  const fastLabel = t(!advertised ? 'quick.fastUnavailable' : !fastSupported ? 'quick.fastUnsupported'
    : shown?.tier === 'fast' ? 'quick.fastActive' : 'quick.fastInactive');
  const options = field && contents();
  const needsModels = field === 'model' || field === 'reasoning' || !!account;
  const dependentAccountField = field === 'account' && dependent;
  const loaded = field === 'provider' ? !!providers
    : dependentAccountField ? !!config.dependentAccounts
    : !!(catalog && (needsModels ? config.optionsFor(account)?.inspection.model_catalog_status === 'available'
      : field !== 'account' || catalog.accountsAvailable));
  const optionError = field && !loaded && (field === 'provider' ? config.providersError
    : dependentAccountField ? config.dependentAccountsError : config.optionsError);
  const loading = field === 'provider' ? config.providersRefreshing
    : dependentAccountField ? config.dependentAccountsRefreshing : config.optionsRefreshing;
  const accountHeading = dependent ? providerLabel(reservedProvider) : account?.profile_name;
  const popover = open && !fieldLocked && <QuickPopover anchor={open.anchor} label={label(open.field)}
    heading={field === 'account' && accountHeading ? label('account') + ' ? ' + accountHeading : undefined}
    onDismiss={close}>
    {options}
    {optionError && <p role="status">{tr(optionError)}</p>}
    {!optionError && (!options || Array.isArray(options) && options.length === 0 || isTargetField(field) && !loaded) &&
      <p role="status">{loading ? t('config.inspecting') : t('quick.noOptions')}</p>}
  </QuickPopover>;

  return <QuickSettingsBar busy={pending} popover={popover} feedback={<RunnerFeedback quick={quick} pending={pending}
    providerError={config.providerOutcomeUnknown ? config.presentedError : ''} />}>
    {button('provider', providerLabel(provider))}{button('account', shown?.account)}
    {button('model', shown?.model)}{button('reasoning', shown?.effort)}
    <QuickButton className="quick-fast" aria-label={fastLabel} aria-pressed={shown?.tier === 'fast'}
      data-supported={fastSupported} unavailable={!fastEnabled} title={!supported('service_tier') || !canEdit
        ? unavailableReason('service_tier') || t('quick.unavailable') : fastLabel}
      onActivate={() => apply({ service_tier: nextTier })}>⚡︎</QuickButton>
    {button('mode', mode && runModeLabel(mode))}{button('location', locationLabel)}
  </QuickSettingsBar>;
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
