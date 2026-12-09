import { useLayoutEffect, useRef, useState } from 'react';
import { t, tr, useHubTranslation, type HubText } from './i18n';
import { isDirectRunMode, type PostRunAction } from './runnerConfigContract';
import type { RunnerSession } from './RunnerSessions';
import type { RunnerQuickConfig } from './RunnerQuickConfig';
import { QuickSettings } from './QuickSettings';


export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const { control, quick } = session, { config } = control;
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const settings = config.settings;
  const location = observation?.context_location;
  const pending = config.busy || quick.changeActive || quick.interactionBusy;
  const reserved = { ...config.pendingSettings, account: config.reservedAccount, provider: config.reservedProvider };
  const locationLabel = isDirectRunMode(settings?.run_mode) && location?.kind === 'direct_root' ? location.path
    : location?.kind === 'target' && settings?.target !== '' ? location.label : undefined;
  return <QuickSettings catalog={config.quickSettingsCatalog} installationRoot={session.installationRoot}
    avatarPreview={session.tabView} selection={{ ...settings, provider: config.observedAgentId }}
    reserved={reserved} effective={observation?.selection} locationLabel={locationLabel}
    busy={pending} unavailable={!quick.available} blocked={() => config.uncertain ? t('config.receiptUnknown') : undefined}
    onChange={change => {
      if ('provider' in change) {
        if (change.provider !== undefined) void quick.selectProvider(change.provider);
      } else void quick.change(change.desired, change.modelProvider);
    }}
    releaseTarget={{ selected: quick.targetUnset, reason: tr(quick.releaseTargetBlocked),
      run: () => { if (!quick.targetUnset) void quick.releaseTarget(); } }}
    feedback={<>
      <RunnerFeedback quick={quick} pending={pending}
        providerError={config.providerOutcomeUnknown ? config.presentedError : ''} />
      <ReservationSettlements actions={config.postRunActions} />
    </>} />;
}

function ReservationSettlements({ actions }: { actions: PostRunAction[] }) {
  return <>{actions.map(action => {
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
  })}</>;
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
