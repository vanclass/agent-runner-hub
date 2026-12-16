import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { i18n, t, tr, useHubTranslation } from './i18n';
import type { RunnerSession } from './RunnerSession';
import type { RunnerConfigConfirmation } from './RunnerConfigConfirmation';
import { nextModel } from './runnerConfigDefaults';
import { useDesignSelection } from './DesignSelection';
import { QuickSettings } from './QuickSettings';


export function RunnerQuickSettings({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const { control, quick } = session, { config } = control, { confirmation } = quick;
  const follow = () => session.presentation.pages.follow();
  useEffect(() => {
    if (config.supportsRoles && !config.roles) config.prepareOptions();
  }, [config, i18n.language]);
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const settings = config.settings;
  const observed = observation?.selection;
  const requestedModelId = observed && !observed.model_selection && !config.capability?.latest_model_selection
    ? observed.source === 'configuration' ? observed.model : undefined
    : settings?.model?.id;
  const location = observation?.context_location;
  const pending = config.busy || quick.changeActive || confirmation.interactionBusy;
  const design = useDesignSelection(control, follow, pending);
  const reserved = { ...config.pendingSettings, account: config.reservedAccount, provider: config.reservedProvider };
  const locationLabel = location?.kind === 'target' && settings?.target ? location.label : undefined;
  return <QuickSettings startupControl={control} catalog={config.quickSettingsCatalog} installationRoot={session.installationRoot}
    avatarPreview={session.tabView} selection={{ ...settings, provider: config.observedAgentId, requestedModelId }}
    reserved={reserved} effectiveTier={observation?.selection.service_tier}
    nextModel={observation ? nextModel(observation) : config.actual?.next_execution?.model}
    roles={config.supportsRoles ? { rows: config.roles, committed: session.roles.committed,
      blocked: tr(session.roles.blocked), select: (row, restart) => {
        follow();
        void session.roles.select(row, restart);
      } } : undefined}
    design={design} locationLabel={locationLabel}
    busy={pending || session.roles.pending} unavailable={!session.actions.quickSettings || session.roles.pending}
    blocked={key => tr(session.actions.setting(key).reason) || undefined}
    onChange={change => {
      if ('provider' in change) {
        if (change.provider === undefined) return;
        follow();
        void quick.selectProvider(change.provider);
      } else {
        follow();
        void quick.change(change.desired, change.modelProvider);
      }
    }}
    releaseTarget={{ selected: confirmation.targetUnset, reason: tr(confirmation.releaseTargetBlocked),
      run: () => {
        if (confirmation.targetUnset) return;
        follow();
        void confirmation.releaseTarget();
      } }}
    feedback={session.roles.pending ? <div className="quick-feedback" role="status">
      {t('quick.requestedRole', { role: session.roles.requested?.label })}
      {session.roles.interaction && <InteractionPanel key={session.roles.interaction.interaction_id} confirmation={session.roles} follow={follow} />}
      {session.roles.canRefreshInteraction && <button type="button" onClick={() => void session.roles.refreshInteraction()}>
        {t('quick.refreshInteraction')}</button>}
    </div> : <RunnerFeedback confirmation={confirmation} follow={follow} />} />;
}

function RunnerFeedback({ confirmation, follow }: { confirmation: RunnerConfigConfirmation; follow: () => void }) {
  return <>{!!confirmation.confirmations.length && <div className="quick-feedback" role="status">
      <span>{t('config.confirmation')}</span>
      {confirmation.continuationEnabled && <button type="button" onClick={() => { follow(); void confirmation.openContinuation(); }}>
        {confirmation.continuationCommand === '/clear' ? t('quick.releaseContext')
          : confirmation.continuationCommand === '/queue' ? t('quick.openReservation')
          : t('quick.openCommand', { command: confirmation.continuationCommand })}
      </button>}
    </div>}
    {confirmation.interaction && <InteractionPanel key={confirmation.interaction.interaction_id} confirmation={confirmation} follow={follow} />}
    {confirmation.unsupportedCode && <div role="status" className="quick-feedback">
      {t('quick.unsupportedInteraction')} {confirmation.unsupportedCode}
    </div>}
    {confirmation.canRefreshInteraction && <button type="button" disabled={confirmation.interactionBusy} onClick={() => void confirmation.refreshInteraction()}>{t('quick.refreshInteraction')}</button>}
  </>;
}

function InteractionPanel({ confirmation, follow }: {
  confirmation: Pick<RunnerConfigConfirmation, 'interaction' | 'interactionBusy' | 'respond'>;
  follow: () => void;
}) {
  function respond(input: Parameters<RunnerConfigConfirmation['respond']>[0]) {
    follow();
    void confirmation.respond(input);
  }
  const interaction = confirmation.interaction!;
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
    {interaction.choices.map(choice => <button key={choice.choice_id} type="button" disabled={!choice.enabled || confirmation.interactionBusy}
      title={choice.disabled_reason || choice.description} onClick={() => respond({ action, choice_id: choice.choice_id })}>
      {choice.label}{(choice.disabled_reason || choice.description) && <small>{choice.disabled_reason || choice.description}</small>}
    </button>)}
    {interaction.actions.includes('text') && <form onSubmit={event => { event.preventDefault(); if (text.length) respond({ action: 'text', text }); }}>
      <input aria-label={interaction.prompt} value={text} onChange={event => setText(event.target.value)} required />
      <button type="submit" disabled={!text.length}>{t('quick.respond')}</button>
    </form>}
    {interaction.actions.filter(action => action === 'back' || action === 'cancel').map(action =>
      <button type="button" key={action} onClick={() => respond({ action })}>{t(action === 'back' ? 'quick.back' : 'quick.cancelledAction')}</button>)}
  </div>;
}
