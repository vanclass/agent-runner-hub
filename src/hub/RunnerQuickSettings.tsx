import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { msg, t, tr, useHubTranslation, type HubText } from './i18n';
import { DirectRootForm } from './DirectoryInput';
import { runModeLabel } from './runModeLabel';
import { isDirectRunMode as direct, same, type ConfigAccount, type ConfigSettings, type ConfigDesired, type ConfigModelOption,
  type ProviderOption } from './runnerConfigContract';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import type { SingleEntry } from './singleEntry';
import { isSessionProvider } from './runnerConfigContract';
import { runModes } from './runnerWork';
import type { RunnerSession } from './RunnerSessions';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import { flattenCommands } from './runnerControl';
import { EditAccountAvatarButton } from './AccountAvatar';
import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import { ProviderIcon, providerName } from './ProviderIcon';
import type { RunnerView } from './model';
import './runnerQuickSettings.css';

type Field = 'provider' | 'account' | 'model' | 'reasoning' | 'mode' | 'location';

type QuickSettingsProps = {
  scope: string; providerRevision?: number; provider?: string;
  runner: RunnerView; installationRoot: string;
  current?: ConfigSettings; shown?: { account?: string; model?: string; effort?: string; tier?: string };
  mode?: string; root: string; locationLabel?: string;
  reservedAccount?: ConfigAccount | null;
  reservedProvider?: string | null;
  dependentAccounts?: ConfigAccount[];
  providerReservation: boolean;
  unavailableReason?: (key: string) => string;
  catalog?: OptionCatalog; optionsFor: (account?: ConfigAccount) => OptionCatalog | undefined;
  providers?: ProviderOption[]; pending: boolean; canEdit: boolean; available: boolean;
  canOpen: (field: Field) => boolean; supported: (key: string) => boolean;
  selectProvider: (provider: string) => void;
  targetRelease: { unset: boolean; blocked?: string; description?: string; run: () => void };
  change: (desired: ConfigDesired, reasoningAccount?: ConfigAccount) => Promise<{ account: ConfigAccount } | void>;
  loading: (field: Field) => boolean; error: (field: Field) => HubText;
  feedback?: ReactNode;
};

export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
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
  return <QuickSettings scope={session.view.id} runner={session.tabView} installationRoot={session.installationRoot}
    providerRevision={config.providerRevision} provider={effective?.agent_id}
    current={current} shown={current && { account: current.account.profile_name, model: current.model.id,
      effort: current.model.reasoning_effort, tier: current.service_tier }}
    reservedAccount={config.reservedAccount} reservedProvider={config.reservedProvider}
    dependentAccounts={config.dependentAccounts} providerReservation={config.providerAction === 'reserve_provider'}
    unavailableReason={unavailableReason}
    mode={session.requestedRunMode ?? observation?.run_mode} root={root} locationLabel={locationLabel} catalog={catalog}
    optionsFor={account => config.optionsFor(account)} providers={providers} pending={pending}
    canEdit={canEdit} available={available} supported={supported}
    canOpen={field => available && !!effective?.agent_id && (field === 'provider'
      ? config.supports('providers') : canEdit && config.supports('inspect'))}
    targetRelease={{ unset: quick.targetUnset, blocked: tr(quick.releaseTargetBlocked),
      description: t('quick.releaseContext'), run: () => void quick.releaseTarget() }}
    selectProvider={provider => void quick.selectProvider(provider)}
    change={async (desired, account) => {
      const result = await quick.change(desired, account);
      if (result?.account) return { account: result.account };
    }}
    loading={field => field === 'provider' ? config.providersRefreshing
      : field === 'account' && config.reservedProvider !== null ? config.dependentAccountsRefreshing : config.optionsRefreshing}
    error={field => field === 'provider' ? config.providersError
      : field === 'account' && config.reservedProvider !== null ? config.dependentAccountsError : config.optionsError}
    feedback={<RunnerFeedback quick={quick} pending={pending}
      providerError={config.providerOutcomeUnknown ? config.presentedError : ''} />} />;
}

export function SingleEntryQuickSettings({ entry }: { entry: SingleEntry }) {
  useHubTranslation();
  const providers = entry.providerOptions?.filter(choice => isSessionProvider(choice.agent_id)) ?? [];
  const provider = entry.defaults.provider;
  return <section className="runner-quick-settings" aria-label={t('quick.label')}>
    <label className="entry-provider">{t('quick.provider')} <ProviderIcon provider={provider} />
      <select className="entry-provider-select" data-entry-setting="provider" value={provider ?? ''} onChange={event => {
      const id = event.target.value;
      entry.setDefault('provider', isSessionProvider(id) ? id : undefined);
    }}>
      <option value="">{t('quick.unset')}</option>
      {provider && !providers.some(choice => choice.agent_id === provider)
        && <ProviderIcon provider={provider} option={{ label: providerName(provider) ?? provider }} />}
      {providers.map(choice => <ProviderIcon key={choice.agent_id} provider={choice.agent_id}
        option={{ label: choice.label, disabled: !choice.available }} />)}
    </select></label>
    <label>{t('fields.runMode')} <select data-entry-setting="mode" value={entry.defaults.runMode ?? ''} onChange={event => {
      entry.setDefault('runMode', runModes.find(mode => mode === event.target.value));
    }}>
      <option value="">{t('quick.unset')}</option>
      {runModes.map(mode => <option key={mode} value={mode}>{runModeLabel(mode)}</option>)}
    </select></label>
  </section>;
}

function QuickSettings({ scope, providerRevision, provider, current, shown, mode, root, locationLabel, targetRelease,
  runner, installationRoot,
  catalog, optionsFor, providers, pending, canEdit, available, canOpen, supported, reservedAccount, reservedProvider,
  dependentAccounts, providerReservation, unavailableReason,
  selectProvider, change, loading, error, feedback }: QuickSettingsProps) {
  useHubTranslation();
  const [field, setField] = useState<Field>();
  const opening = useRef(0);
  const [directory, setDirectory] = useState<{ mode?: string; value: string }>();
  const [account, setAccount] = useState<ConfigAccount>();
  const [modelDraft, setModelDraft] = useState<{ model: ConfigModelOption; effort: string; tier: string }>();
  const anchor = useRef<HTMLButtonElement>();
  const panel = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLElement>(null);
  const advertised = same(current?.account, catalog?.inspection.model_options_account)
    ? catalog?.options.models.find(m => m.id === shown?.model) : undefined;
  const nextTier = shown?.tier === 'fast' ? 'default' : 'fast';
  const fastSupported = !!advertised?.service_tiers.includes('fast');
  const providerLabel = (id?: string | null) => providers?.find(p => p.agent_id === id)?.label
    ?? providerName(id ?? undefined) ?? (id === 'none' ? t('config.providerNone') : id ?? undefined);
  const dependent = reservedProvider != null;
  const activeContext = direct(mode);
  const setting = {
    provider: 'select_provider', account: 'account', model: 'model', reasoning: 'model',
    mode: 'run_mode', location: activeContext ? 'root' : 'target',
  };
  const canReleaseTarget = available && !targetRelease.blocked;
  const isTargetField = (key?: Field) => key === 'location' && !activeContext;
  const fieldSupported = (key: Field) => supported(setting[key]) || (isTargetField(key) && canReleaseTarget);
  const fieldLocked = !!field && !fieldSupported(field);

  function close(restoreFocus = false) {
    opening.current++;
    setField(undefined); setAccount(undefined); setDirectory(undefined); setModelDraft(undefined);
    if (restoreFocus) anchor.current?.focus();
  }

  useLayoutEffect(() => { close(); }, [providerRevision, provider, shown?.account, reservedProvider]);
  useLayoutEffect(() => { if (fieldLocked) close(); }, [fieldLocked]);

  useLayoutEffect(() => {
    const popup = panel.current, trigger = anchor.current, settings = row.current;
    if (!field || !popup || !trigger || !settings) return;
    const place = () => {
      const { left, top, bottom } = trigger.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const below = (top + bottom) / 2 < viewportHeight / 2;
      const edge = 8, gap = 5;
      const offset = Math.max(edge, below ? bottom + gap : viewportHeight - top + gap);
      const width = popup.offsetWidth;
      popup.style.left = Math.max(edge, Math.min(left, window.innerWidth - width - edge)) + 'px';
      popup.style.top = below ? offset + 'px' : '';
      popup.style.bottom = below ? '' : offset + 'px';
      popup.style.maxHeight = Math.max(0, viewportHeight - offset - edge) + 'px';
    };
    const dismiss = (event: PointerEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof Node && !popup.contains(event.target) && !trigger.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(true); }
    };
    place();
    popup.focus();
    const resize = new ResizeObserver(place);
    resize.observe(settings);
    for (let sibling = settings.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      resize.observe(sibling);
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismiss);
    popup.addEventListener('keydown', escape);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismiss);
      popup.removeEventListener('keydown', escape);
    };
  }, [field]);

  function selectField(key: Field, button: HTMLButtonElement) {
    if (field === key) { close(true); return; }
    close();
    anchor.current = button; setField(key);
    if (key === 'location' && activeContext) setDirectory({ value: root });
  }

  const label = (key: Field) => ({
    provider: t('quick.provider'), account: t('fields.account'), model: t('fields.model'),
    reasoning: t('config.reasoning'), mode: t('fields.runMode'),
    location: activeContext ? t('config.root') : t('fields.target'),
  })[key];

  function button(key: Field, effectiveValue?: string) {
    const value = effectiveValue || t('quick.unset');
    const name = t('quick.value', { field: label(key), value });
    const canOpenField = canOpen(key) || (isTargetField(key) && canReleaseTarget);
    const disabled = !fieldSupported(key) || field !== key && (pending || !canOpenField);
    return <button type="button" aria-haspopup="dialog" aria-expanded={field === key} aria-label={name}
      aria-disabled={disabled} title={disabled ? name + ' · ' + (pending ? t('config.inspecting')
        : unavailableReason?.(setting[key]) || t('quick.unavailable')) : name}
      onClick={event => { if (!disabled) selectField(key, event.currentTarget); }}>
      {value}
    </button>;
  }

  function apply(desired: ConfigDesired, reasoningAccount?: ConfigAccount) {
    close(true);
    void change(desired, reasoningAccount);
  }

  function option(key: string, text: string, selected: boolean, accept: () => void, reason = '', reserved = false,
    action?: { description?: string }, choiceProvider?: string) {
    const disabled = !!reason || !available || pending || (!action && field !== 'provider' && !canEdit);
    return <button key={key} type="button" className="quick-option" aria-current={selected}
      aria-disabled={disabled} aria-label={action && text} aria-description={action?.description}
      title={reason || action?.description || text} onClick={() => { if (!disabled) accept(); }}>
      <span aria-hidden="true">{selected ? '✓' : reserved ? <span className="quick-reserved">◷</span> : ''}</span>
      <span>{choiceProvider && <ProviderIcon provider={choiceProvider} />}{text}
        {(reason || action?.description) && <small>{reason || action?.description}</small>}</span>
      {reserved && <span className="quick-reserved">{t('quick.reserved')}</span>}
    </button>;
  }

  function selectModel(model: ConfigModelOption, current: ConfigSettings, destination?: ConfigAccount) {
    const effort = model.reasoning_efforts.includes(current.model.reasoning_effort) ? current.model.reasoning_effort : '';
    const tier = model.service_tiers.includes(current.service_tier) ? current.service_tier : '';
    if (effort && tier) apply({ ...(destination && { account: destination }), model: { id: model.id, reasoning_effort: effort } });
    else setModelDraft({ model, effort, tier });
  }

  function contents(): ReactNode {
    if (field === 'provider') return providers?.map(choice =>
      option(choice.agent_id, choice.label, choice.agent_id === provider, () => { close(true); selectProvider(choice.agent_id); },
        !providerReservation && !choice.available ? choice.disabled_reason || t('quick.unavailable')
          : !supported('select_provider') ? t('config.unsupported') : '', choice.agent_id === reservedProvider,
        undefined, choice.agent_id));
    if (directory) return <DirectRootForm value={directory.value} disabled={!canEdit} scope={scope}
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
      const accounts = dependent ? dependentAccounts : catalog?.options.accounts;
      if (!accounts) return;
      const clear = dependent && reservedAccount
        ? option('clear-account-reservation', t('quick.clearReservedAccount'), false, () => apply({ account: null }))
        : null;
      return [...(clear ? [clear] : []), ...accounts.map(accountOption)];
    }
    const candidates = account ? optionsFor(account) : catalog;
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
    const identity = { ...candidate, installationRoot };
    const key = accountAvatarKey(identity);
    const select = option(key, candidate.profile_name, same(candidate, current?.account), () => {
      const request = opening.current;
      void change({ account: candidate }).then(result => {
        if (request !== opening.current) return;
        if (result) setAccount(result.account);
        else close(true);
      });
    }, '', same(candidate, reservedAccount));
    return !isAccountAvatarKey(key) ? select : <div key={key} className="quick-account-option">
      <EditAccountAvatarButton identity={identity} preview={runner} fallback={anchor.current} />{select}
    </div>;
  }

  const fastEnabled = canEdit && !pending && fastSupported && supported('service_tier')
    && advertised?.service_tiers.includes(nextTier);
  const fastLabel = t(!advertised ? 'quick.fastUnavailable' : !fastSupported ? 'quick.fastUnsupported'
    : shown?.tier === 'fast' ? 'quick.fastActive' : 'quick.fastInactive');
  const options = field && contents();
  const needsModels = field === 'model' || field === 'reasoning' || !!account;
  const loaded = field === 'provider' ? !!providers
    : field === 'account' && dependent ? !!dependentAccounts
    : !!(catalog && (needsModels ? optionsFor(account)?.inspection.model_catalog_status === 'available'
      : field !== 'account' || catalog.accountsAvailable));
  const optionError = field && !loaded && error(field);
  return <section ref={row} className="runner-quick-settings" aria-label={t('quick.label')} aria-busy={pending}>
    <div className="quick-scroll">
      <div className="quick-grid">
        {button('provider', providerLabel(provider))}{button('account', shown?.account)}
        {button('model', shown?.model)}{button('reasoning', shown?.effort)}
        <button className="quick-fast" type="button" aria-label={fastLabel} aria-pressed={shown?.tier === 'fast'}
          data-supported={fastSupported} aria-disabled={!fastEnabled} title={!supported('service_tier') || !canEdit
            ? unavailableReason?.('service_tier') || t('quick.unavailable') : fastLabel}
          onClick={() => { if (fastEnabled) apply({ service_tier: nextTier }); }}>⚡︎</button>
        {button('mode', mode && runModeLabel(mode))}{button('location', locationLabel)}
      </div>
    </div>
    {field && !fieldLocked && <div className="quick-popover" role="dialog" aria-label={label(field)} tabIndex={-1} ref={panel}>
      <div className="quick-heading">{label(field)}{field === 'account' && (dependent
        ? ' · ' + providerLabel(reservedProvider) : account ? ' · ' + account.profile_name : '')}</div>
      {options}
      {optionError && <p role="status">{tr(optionError)}</p>}
      {!optionError && (!options || Array.isArray(options) && options.length === 0 || isTargetField(field) && !loaded) &&
        <p role="status">{loading(field) ? t('config.inspecting') : t('quick.noOptions')}</p>}
    </div>}
    {feedback}
  </section>;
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
