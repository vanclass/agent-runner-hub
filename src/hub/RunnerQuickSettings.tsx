import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t, tr, useHubTranslation, type HubText } from './i18n';
import { DirectRootForm } from './DirectoryInput';
import { runModeLabel } from './runModeLabel';
import { isDirectRunMode as direct, same, type ConfigAccount, type ConfigDesired, type SettingKey } from './runnerConfigContract';
import type { RunnerSession } from './RunnerSessions';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import { EditAccountAvatarButton } from './AccountAvatar';
import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import { QuickSettings, QuickOption, QuickProviderOptions, quickProviderLabel, quickModels, quickTierLabel,
  useQuickPopover, type QuickField } from './QuickSettings';

export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const { control, quick } = session, { config } = control;
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const effective = observation?.selection, location = observation?.context_location;
  const settings = config.settings, reserved = config.pendingSettings;
  const mode = observation?.run_mode ?? settings?.run_mode ?? undefined;
  const directMode = direct(mode);
  const root = settings?.root ?? '';
  const pending = config.busy || quick.changeActive || quick.interactionBusy;
  const providers = config.providerOutcomeUnknown ? undefined : config.providers?.providers;
  const provider = config.observedAgentId;
  const currentAccount = settings?.account;
  const account = config.tuningAccount ?? undefined;
  const catalog = config.currentCatalog;
  const tuning = config.tuningCatalog;
  const models = quickModels(tuning, account);
  const currentModel = same(account, currentAccount) ? settings?.model?.id : undefined;
  const selectedModel = models?.find(model => model.id === (reserved.model?.id ?? currentModel));
  const efforts = [...new Set((selectedModel ? [selectedModel] : models)?.flatMap(model => model.reasoning_efforts))];
  const tiers = [...new Set((selectedModel ? [selectedModel] : models)?.flatMap(model => model.service_tiers))];
  const [directory, setDirectory] = useState<string>();
  const popover = useQuickPopover();
  const { open, close } = popover;
  const field = open?.field;
  useLayoutEffect(() => { if (!quick.available) close(); }, [close, quick.available]);

  const labelTarget = (value?: string | null) =>
    catalog?.options.targets.find(target => target.id === value)?.project || value || undefined;
  const locationLabel = directMode ? location?.kind === 'direct_root' ? location.path : root
    : settings?.target === '' ? undefined : location?.kind === 'target' ? location.label : labelTarget(settings?.target);
  function reason(key: SettingKey) {
    if (config.uncertain) return t('config.receiptUnknown');
    if (key === 'provider' ? !config.supports('providers') || !config.supports('select_provider') && !config.supports('reserve_provider')
      : !config.supports('plan') || !config.supports('apply')) return t('config.unsupported');
    const application = config.applicationFor(key);
    if (application === undefined) return t('quick.settingsPending');
    if (application === 'unavailable' && !pending) return t('quick.settingBlocked');
  }

  function apply(desired: ConfigDesired, destination?: ConfigAccount) {
    close(true);
    void quick.change(desired, destination);
  }

  function option(key: string, label: string, selected: boolean, onSelect: () => void,
    blocked?: string, reserved = false, provider?: string) {
    return <QuickOption key={key} label={label} provider={provider} selected={selected}
      reason={blocked} reserved={reserved} onSelect={onSelect} />;
  }

  function cancel(setting: SettingKey, desired: ConfigDesired) {
    return <QuickOption key={`cancel-${setting}`} label={t('quick.cancelReservation')} selected={false} action
      reason={reason(setting)} onSelect={() => apply(desired)} />;
  }

  const reservedAccount = config.reservedAccount;
  const reservedProvider = config.reservedProvider;
  const dependentAccounts = reservedProvider !== null;
  const targetReleaseBlocked = tr(quick.releaseTargetBlocked);
  function contents(): ReactNode {
    switch (field) {
      case 'provider':
        return providers && <QuickProviderOptions choices={providers} value={provider} reserved={reservedProvider}
          reservation={config.applicationFor('provider') === 'reservation'} reason={reason('provider')} onSelect={choice => {
            close(true);
            void quick.selectProvider(choice.agent_id);
          }} />;
      case 'account': {
        const accounts = dependentAccounts ? config.dependentAccounts : catalog?.options.accounts;
        return [
          ...(reservedAccount && dependentAccounts ? [cancel('account', { account: null })] : []),
          ...accounts?.map(candidate => {
            const identity = { ...candidate, installationRoot: session.installationRoot };
            const key = accountAvatarKey(identity);
            const choice = option(key, candidate.profile_name, same(candidate, currentAccount),
              () => apply({ account: candidate }), reason('account'), same(candidate, reservedAccount), candidate.agent_id);
            return !isAccountAvatarKey(key) ? choice : <div key={key} className="quick-account-option">
              <EditAccountAvatarButton identity={identity} preview={session.tabView} fallback={open?.anchor} />{choice}
            </div>;
          }) ?? [],
        ];
      }
      case 'mode':
        return [
          ...(reserved.run_mode ? [cancel('run_mode', { run_mode: null })] : []),
          ...catalog?.options.run_modes.map(choice => option(choice, runModeLabel(choice), choice === mode,
            () => apply({ run_mode: choice }), reason('run_mode'), choice === reserved.run_mode)) ?? [],
        ];
      case 'model':
        return [
          ...(reserved.model?.id ? [cancel('model', { model: { id: null } })] : []),
          ...models?.map(model => option(model.id, model.id, model.id === currentModel,
            () => apply({ model: { id: model.id } }, account), reason('model'), model.id === reserved.model?.id,
            account?.agent_id)) ?? [],
        ];
      case 'reasoning':
        return [
          ...(reserved.model?.reasoning_effort ? [cancel('reasoning_effort', { model: { reasoning_effort: null } })] : []),
          ...efforts.map(effort => option(effort, effort, !!currentModel && effort === settings?.model?.reasoning_effort,
            () => apply({ model: { reasoning_effort: effort } }, account), reason('reasoning_effort'),
            effort === reserved.model?.reasoning_effort)),
        ];
      case 'fast':
        return [
          ...(reserved.service_tier ? [cancel('service_tier', { service_tier: null })] : []),
          ...tiers.map(tier => option(tier, quickTierLabel(tier), !!currentModel && tier === settings?.service_tier,
            () => apply({ service_tier: tier }, account), reason('service_tier'), tier === reserved.service_tier)),
        ];
      case 'location':
        return locationOptions();
    }
  }
  function locationOptions() {
    return <>
      {reserved.root && cancel('root', { root: null })}
      {directory !== undefined
        ? <DirectRootForm value={directory} disabled={!!reason('root')} scope={session.view.id}
          onApply={value => apply({ root: value })} onChange={setDirectory} />
        : option('direct-root', t('config.root'), false, () => setDirectory(reserved.root ?? root), reason('root'))}
      {reserved.target && cancel('target', { target: null })}
      <QuickOption label={t('quick.unset')} selected={quick.targetUnset} action reason={targetReleaseBlocked}
        description={quick.targetUnset ? undefined : t('quick.releaseContext')} onSelect={() => {
          close(true);
          if (!quick.targetUnset) void quick.releaseTarget();
        }} />
      {catalog?.options.targets.map(target => option(target.id, target.project || target.id,
        target.id === settings?.target, () => apply({ target: target.id }), reason('target'), target.id === reserved.target))}
    </>;
  }

  const tuningField = field === 'model' || field === 'reasoning' || field === 'fast';
  const keys = { provider: 'provider', account: 'account', model: 'model', reasoning: 'reasoning_effort',
    fast: 'service_tier', mode: 'run_mode', location: directMode ? 'root' : 'target' } as const;
  const loading = field === 'provider' ? config.providersRefreshing : tuningField ? config.tuningOptionsRefreshing
    : field === 'account' && dependentAccounts ? config.dependentAccountsRefreshing : config.optionsRefreshing;
  const error = field === 'provider' ? !providers && config.providersError
    : tuningField ? !models?.length && config.tuningOptionsError
      : field === 'account' && dependentAccounts ? !config.dependentAccounts && config.dependentAccountsError
        : !catalog && config.optionsError;
  const view = (value?: string | null, queued?: string | null, next?: string | null) => ({
    value: value ?? undefined, reserved: queued ?? undefined, next: next ?? undefined, unavailable: !quick.available,
  });
  const next = (actual?: string, configured?: string | null) => actual !== configured ? configured ?? undefined : undefined;
  const nextTier = next(effective?.service_tier, settings?.service_tier);
  const options = open && contents();
  const empty = !options || Array.isArray(options) && !options.length;
  const optionError = error || (empty && !loading && field && reason(keys[field]));
  return <QuickSettings values={{
    provider: view(quickProviderLabel(providers, provider), reservedProvider
      ? quickProviderLabel(providers, reservedProvider) : undefined),
    account: view(currentAccount?.profile_name, reservedAccount && `${quickProviderLabel(providers, reservedAccount.agent_id)} / ${reservedAccount.profile_name}`),
    model: view(effective?.model ?? settings?.model?.id, reserved.model?.id, next(effective?.model, settings?.model?.id)),
    reasoning: view(effective?.reasoning_effort ?? settings?.model?.reasoning_effort, reserved.model?.reasoning_effort,
      next(effective?.reasoning_effort, settings?.model?.reasoning_effort)),
    mode: view(mode && runModeLabel(mode), reserved.run_mode && runModeLabel(reserved.run_mode)),
    location: view(locationLabel, [labelTarget(reserved.target), reserved.root].filter(Boolean).join(' · ')),
  }} directRoot={directMode} busy={pending} popover={popover}
    onOpen={key => { if (key === 'location') setDirectory(directMode ? reserved.root ?? root : undefined); }}
    panel={open ? { contents: options, error: optionError || undefined, loading,
      incomplete: field === 'location' && !catalog } : undefined}
    fast={{ tier: effective?.service_tier ?? settings?.service_tier ?? undefined, blocked: !quick.available,
      reserved: reserved.service_tier ? quickTierLabel(reserved.service_tier) : undefined,
      next: nextTier && quickTierLabel(nextTier),
    }}
    feedback={<>
      <RunnerFeedback quick={quick} pending={pending}
        providerError={config.providerOutcomeUnknown ? config.presentedError : ''} />
      {config.postRunActions.map(action => {
        const labels = { account_change: 'fields.account', provider_change: 'quick.provider',
          destination_settings_change: 'fields.model', target_change: 'fields.target',
          run_context_change: action.settings?.run_mode ? 'fields.runMode' : 'config.root' } as const;
        const label = labels[action.kind as keyof typeof labels], result = action.settlement;
        if (!label || !result || action.phase === 'cancelled') return null;
        const key = result.outcome === 'completed' ? 'quick.reservationCompleted'
          : result.outcome === 'failed' ? 'quick.reservationFailed' : 'quick.reservationUncertain';
        return <div className="quick-feedback" role="status" key={action.action_id}>
          {t(key, { setting: t(label), code: result.evidence })}
        </div>;
      })}
    </>} />;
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
    {quick.canRefreshInteraction && <button type="button" disabled={quick.interactionBusy} onClick={() => void quick.refreshInteraction()}>{t('quick.refreshInteraction')}</button>}
    {!!(quick.detail || providerError) &&
      <div className="quick-feedback" role="status">{tr(quick.detail || providerError)}</div>}
  </>;
}

function InteractionPanel({ quick }: { quick: RunnerQuickConfig }) {
  const interaction = quick.interaction!;
  const [text, setText] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    const trigger = element?.closest('.runner-quick-settings')?.querySelector<HTMLElement>('.quick-grid button:focus');
    return () => {
      if (document.activeElement === document.body || element?.contains(document.activeElement)) trigger?.focus();
    };
  }, []);
  const action = interaction.actions.includes('confirm') ? 'confirm' : 'select';
  return <div ref={panel} className="quick-interaction" aria-label={interaction.prompt}>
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
