import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { msg, t, tr, useHubTranslation, type HubText } from './i18n';
import { DirectoryInput } from './DirectoryInput';
import { runModeLabel } from './runModeLabel';
import { same, validDesired, type ConfigAccount, type ConfigSettings, type ConfigDesired, type ConfigModelOption,
  type ProviderOption } from './runnerConfigContract';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import type { HubSelections } from './HubSelections';
import type { RunnerSession } from './RunnerSessions';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import './runnerQuickSettings.css';

type Field = 'provider' | 'account' | 'model' | 'reasoning' | 'mode' | 'location';
const direct = (mode?: string) => mode === 'direct-run' || mode === 'pure-direct-run';

type QuickSettingsProps = {
  scope: string; providerRevision?: number; provider?: string;
  current?: ConfigSettings; shown?: { account?: string; model?: string; effort?: string; tier?: string };
  mode?: string; root: string; locationLabel?: string;
  catalog?: OptionCatalog; optionsFor: (account?: ConfigAccount) => OptionCatalog | undefined;
  providers?: ProviderOption[]; pending: boolean; canEdit: boolean; available: boolean;
  canOpen: (field: Field) => boolean; supported: (key: string) => boolean;
  valid: (desired: ConfigDesired) => boolean;
  selectProvider: (provider: string) => void;
  change: (desired: ConfigDesired, reasoningAccount?: ConfigAccount) => Promise<{ account: ConfigAccount } | void>;
  loading: (field: Field) => boolean; error: (field: Field) => HubText;
  clear?: Partial<Record<Field, () => void>>;
  feedback?: ReactNode;
};

export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
  const { control, quick } = session, { config } = control;
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const effective = observation?.selection, location = observation?.context_location;
  const pending = config.busy || quick.interactionBusy;
  const catalog = config.currentCatalog;
  const related = catalog && effective && same(catalog.inspection.model_options_account,
    { agent_id: effective.agent_id, profile_name: effective.account });
  const actual = config.actual;
  const current: ConfigSettings | undefined = related ? {
    target: catalog.options.targets.find(target => target.owner === observation.target.owner
      && target.project === observation.target.project)?.id ?? '',
    root: location?.kind === 'direct_root' ? location.path : '',
    account: catalog.inspection.model_options_account, run_mode: observation.run_mode,
    model: { id: effective.next_model ?? effective.model, reasoning_effort: effective.next_reasoning_effort ?? effective.reasoning_effort },
    service_tier: effective.next_service_tier ?? effective.service_tier } : undefined;
  const canEdit = !!effective?.agent_id && effective.agent_id !== 'none'
    && quick.available && config.supports('plan') && config.supports('apply');
  const providers = config.providerOutcomeUnknown ? undefined : config.providers?.providers;
  const root = location?.kind === 'direct_root' ? location.path : '';
  const locationLabel = location?.kind === 'target' ? location.label
    : location?.kind === 'direct_root' ? root : observation?.target.project || observation?.target.owner;
  return <QuickSettings scope={session.view.id} providerRevision={config.providerRevision} provider={effective?.agent_id}
    current={current} shown={effective && { account: effective.account, model: effective.model,
      effort: effective.reasoning_effort, tier: effective.service_tier }}
    mode={observation?.run_mode} root={root} locationLabel={locationLabel} catalog={related ? catalog : undefined}
    optionsFor={account => config.optionsFor(account)} providers={providers} pending={pending}
    canEdit={canEdit} available={quick.available} supported={key => key === 'select_provider'
      ? config.supports('select_provider') : actual?.availability[key] !== false}
    canOpen={field => !control.busy && !!effective?.agent_id && (field === 'provider'
      ? config.supports('providers') : effective.agent_id !== 'none' && config.supports('inspect'))}
    valid={desired => !!current && !!catalog && validDesired(desired, current, catalog)}
    selectProvider={provider => void quick.selectProvider(provider)}
    change={(desired, account) => quick.change(desired, account)}
    loading={field => field === 'provider' ? config.providersRefreshing : config.optionsRefreshing}
    error={field => field === 'provider' ? config.providersError : config.optionsError}
    feedback={<RunnerFeedback quick={quick} pending={pending} providerError={config.providerOutcomeUnknown ? config.error : ''} />} />;
}

export function SingleEntryQuickSettings({ selections }: { selections: HubSelections }) {
  useHubTranslation();
  const { defaults, catalog, loadingOptions, editable } = selections;
  const { accountIdentity, model, target, runMode, root = '' } = defaults;
  const provider = selections.effectiveAgentId;
  const selectedTarget = catalog?.options.targets.find(option => option.owner === target?.owner && option.project === target?.project);
  const current = provider ? { target: selectedTarget?.id ?? '', root, run_mode: runMode ?? '',
    account: accountIdentity ?? { agent_id: provider, profile_name: '' },
    model: { id: model?.model ?? '', reasoning_effort: model?.reasoning_effort ?? '' },
    service_tier: model?.service_tier ?? '' } : undefined;
  const choices = catalog?.options;
  const selectedModel = choices?.models.find(option => option.id === model?.model);
  const unresolved = [
    accountIdentity && catalog?.accountsAvailable && !choices?.accounts.some(choice => same(choice, accountIdentity)) && t('fields.account'),
    model && catalog?.inspection.model_catalog_status !== 'missing' && catalog
      && (!selectedModel || !selectedModel.reasoning_efforts.includes(model.reasoning_effort)
        || !selectedModel.service_tiers.includes(model.service_tier)) && t('fields.model'),
    runMode && choices && !choices.run_modes.includes(runMode) && t('fields.runMode'),
    target && !direct(runMode) && choices && !selectedTarget && t('fields.target'),
  ].filter(Boolean);
  const detail = selections.detail || (unresolved.length ? msg('config.defaultsUnresolved', { fields: unresolved.join(', ') }) : '');
  return <QuickSettings scope="single-entry" provider={provider} current={current}
    shown={{ account: accountIdentity?.profile_name, model: model?.model, effort: model?.reasoning_effort, tier: model?.service_tier }}
    mode={runMode} root={root} locationLabel={direct(runMode) ? root : selectedTarget?.project || target?.project || target?.owner}
    catalog={catalog} optionsFor={() => catalog} providers={selections.providerOptions} pending={false}
    canEdit={editable} available={editable}
    canOpen={field => editable && (field === 'provider' || !!provider)}
    supported={() => true}
    valid={desired => !!catalog && !!current && validDesired(desired, current, catalog)}
    selectProvider={id => selections.selectProvider(id)}
    change={async desired => { selections.changeRequested(desired); }}
    clear={{
      ...(accountIdentity && { account: () => selections.setDefault('accountIdentity', undefined) }),
      ...(model && { model: () => selections.setDefault('model', undefined) }),
      ...(target && !direct(runMode) && { location: () => selections.changeRequested({ target: '' }) }),
    }}
    loading={field => field === 'provider' ? selections.providersLoading : loadingOptions}
    error={field => field === 'provider' ? selections.providersError : detail}
    feedback={detail && <div className="quick-feedback" role="status">{tr(detail)}</div>} />;
}

function QuickSettings({ scope, providerRevision, provider, current, shown, mode, root, locationLabel,
  catalog, optionsFor, providers, pending, canEdit, available, canOpen, supported, valid,
  selectProvider, change, loading, error, clear, feedback }: QuickSettingsProps) {
  useHubTranslation();
  const [field, setField] = useState<Field>();
  const opening = useRef(0);
  const [directory, setDirectory] = useState<{ mode?: string; value: string }>();
  const [account, setAccount] = useState<ConfigAccount>();
  const [modelDraft, setModelDraft] = useState<{ model: ConfigModelOption; effort: string; tier: string }>();
  const anchor = useRef<HTMLButtonElement>();
  const panel = useRef<HTMLDivElement>(null);
  const advertised = catalog?.options.models.find(m => m.id === shown?.model);
  const nextTier = shown?.tier === 'fast' ? 'default' : 'fast';
  const fastSupported = !!advertised?.service_tiers.includes('fast');
  const providerLabel = providers?.find(p => p.agent_id === provider)?.label
    ?? (provider === 'codex' ? 'Codex' : provider === 'claude' ? 'Claude'
      : provider === 'none' ? t('config.providerNone') : provider);
  const activeContext = direct(mode);

  function close(restoreFocus = false) {
    opening.current++;
    setField(undefined); setAccount(undefined); setDirectory(undefined); setModelDraft(undefined);
    if (restoreFocus) anchor.current?.focus();
  }

  useLayoutEffect(() => { close(); }, [providerRevision, provider, shown?.account]);

  useLayoutEffect(() => {
    const popup = panel.current, trigger = anchor.current;
    if (!field || !popup || !trigger) return;
    const place = () => {
      const { left, top } = trigger.getBoundingClientRect();
      const width = popup.offsetWidth;
      popup.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px';
      popup.style.bottom = Math.max(8, window.innerHeight - top + 5) + 'px';
      popup.style.maxHeight = Math.max(44, top - 14) + 'px';
    };
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.contains(event.target) && !trigger.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(true); }
    };
    place();
    popup.focus();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismiss);
    popup.addEventListener('keydown', escape);
    return () => {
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
    const disabled = field !== key && (pending || !canOpen(key));
    return <button type="button" aria-haspopup="dialog" aria-expanded={field === key} aria-label={name}
      aria-disabled={disabled} title={disabled ? name + ' · ' + t(pending ? 'config.inspecting' : 'quick.unavailable') : name}
      onClick={event => { if (!disabled) selectField(key, event.currentTarget); }}>{value}</button>;
  }

  function apply(desired: ConfigDesired, reasoningAccount?: ConfigAccount) {
    close(true);
    void change(desired, reasoningAccount);
  }

  function option(key: string, text: string, selected: boolean, accept: () => void, reason = '') {
    const disabled = !!reason || !available || pending || (field !== 'provider' && !canEdit);
    return <button key={key} type="button" className="quick-option" aria-current={selected}
      aria-disabled={disabled} title={reason || text} onClick={() => { if (!disabled) accept(); }}>
      <span aria-hidden="true">{selected ? '✓' : ''}</span><span>{text}{reason && <small>{reason}</small>}</span>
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
        !choice.available ? choice.disabled_reason || t('quick.unavailable')
          : !supported('select_provider') ? t('config.unsupported') : ''));
    if (directory) return <form onSubmit={event => {
      event.preventDefault();
      if (canEdit && directory.value.trim()) apply({ ...(directory.mode && { run_mode: directory.mode }), root: directory.value });
    }}>
      <DirectoryInput label={t('config.root')} value={directory.value} disabled={!canEdit}
        scope={scope} isCurrent={() => canEdit}
        onPick={value => apply({ ...(directory.mode && { run_mode: directory.mode }), root: value })}
        onChange={value => setDirectory(previous => previous && { ...previous, value })} />
      <button type="submit" disabled={!canEdit || !directory.value.trim()}>{t('quick.apply')}</button>
    </form>;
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
    const candidates = account ? optionsFor(account) : catalog;
    if (!candidates || !current) return;
    const { options } = candidates;
    if (field === 'account' && !account) return options.accounts.map(candidate => option(candidate.profile_name,
      candidate.profile_name, candidate.profile_name === shown?.account, () => {
        const request = opening.current;
        void change({ account: candidate }).then(result => {
          if (request !== opening.current) return;
          if (result) setAccount(result.account);
          else close(true);
        });
      }, supported('account') ? '' : t('quick.unavailable')));
    if (field === 'model' || (field === 'account' && account)) {
      if (!same(candidates.inspection.model_options_account, account ?? current.account)) return;
      return options.models.map(model => option(model.id, model.id, !account && model.id === shown?.model,
        () => selectModel(model, current, account), supported('model') && model.reasoning_efforts.length && model.service_tiers.length
          ? '' : t('quick.unavailable')));
    }
    if (field === 'reasoning') {
      const model = shown?.model === current.model.id
        ? options.models.find(candidate => candidate.id === current.model.id) : undefined;
      return model?.reasoning_efforts.map(effort => {
        const desired = { model: { id: model.id, reasoning_effort: effort } };
        return option(effort, effort, effort === shown?.effort, () => apply(desired, current.account),
          supported('model') && valid(desired) ? '' : t('quick.unavailable'));
      });
    }
    if (field === 'mode') return options.run_modes.map(choice => option(choice, runModeLabel(choice), choice === mode, () => {
      if (direct(choice) && choice !== mode) setDirectory({ mode: choice, value: root });
      else apply({ run_mode: choice });
    }, supported('run_mode') ? '' : t('quick.unavailable')));
    if (field === 'location') return options.targets.map(target => option(target.id, target.project || target.id,
      target.id === current.target,
      () => apply({ target: target.id }), supported('target') ? '' : t('quick.unavailable')));
  }

  const fastEnabled = canEdit && !pending && fastSupported && supported('service_tier') && valid({ service_tier: nextTier });
  const fastLabel = t(!advertised ? 'quick.fastUnavailable' : !fastSupported ? 'quick.fastUnsupported'
    : shown?.tier === 'fast' ? 'quick.fastActive' : 'quick.fastInactive');
  const options = field && contents();
  const needsModels = field === 'model' || field === 'reasoning' || !!account;
  const loaded = field === 'provider' ? !!providers
    : !!(catalog && (needsModels ? optionsFor(account)?.inspection.model_catalog_status === 'available'
      : field !== 'account' || catalog.accountsAvailable));
  const optionError = field && !loaded && error(field);
  return <section className="runner-quick-settings" aria-label={t('quick.label')} aria-busy={pending}>
    <div className="quick-scroll">
      <div className="quick-grid">
        {button('provider', providerLabel)}{button('account', shown?.account)}
        {button('model', shown?.model)}{button('reasoning', shown?.effort)}
        <button className="quick-fast" type="button" aria-label={fastLabel} aria-pressed={shown?.tier === 'fast'}
          data-supported={fastSupported} aria-disabled={!fastEnabled} title={fastLabel}
          onClick={() => { if (fastEnabled) apply({ service_tier: nextTier }); }}>⚡︎</button>
        {button('mode', mode && runModeLabel(mode))}{button('location', locationLabel)}
      </div>
    </div>
    {field && <div className="quick-popover" role="dialog" aria-label={label(field)} tabIndex={-1} ref={panel}>
      <div className="quick-heading">{label(field)}{account && field === 'account' ? ' · ' + account.profile_name : ''}</div>
      {options}
      {clear?.[field] && !account && !modelDraft && option('unset',
        t(field === 'account' ? 'entry.clearAccount' : 'entry.useRunner'), false, () => {
        close(true);
        clear[field]?.();
      })}
      {optionError && <p role="status">{tr(optionError)}</p>}
      {!optionError && (!options || Array.isArray(options) && options.length === 0) &&
        <p role="status">{loading(field) ? t('config.inspecting')
          : loaded ? t('quick.noOptions') : t('quick.unavailable')}</p>}
    </div>}
    {feedback}
  </section>;
}

function RunnerFeedback({ quick, pending, providerError }: { quick: RunnerQuickConfig; pending: boolean; providerError: HubText }) {
  return <>{!!quick.confirmations.length && <div className="quick-feedback" role="status">
      <span>{t('config.confirmation')}</span>
      {quick.continuationEnabled && <button type="button" onClick={() => void quick.openContinuation()}>
        {quick.continuationCommand === '/clear' ? t('quick.releaseContext') : t('quick.openCommand', { command: quick.continuationCommand })}
      </button>}
      {!quick.continuationEnabled && !quick.interaction && !quick.canRefreshInteraction && !pending && <span>{t('quick.unsupportedInteraction')}</span>}
    </div>}
    {quick.interaction && <InteractionPanel key={quick.interaction.interaction_id} quick={quick} />}
    {quick.canRefreshInteraction && <button type="button" disabled={pending} onClick={() => void quick.refreshInteraction()}>{t('quick.refreshInteraction')}</button>}
    {!!(quick.detail || providerError) &&
      <div className="quick-feedback" role="status">{tr(quick.detail || providerError)}</div>}
    {quick.restorationPending && !quick.detail && !quick.confirmations.length &&
      <div className="quick-feedback" role="status">{t('quick.restorePending')}</div>}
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
