import { useEffect } from 'react';
import { i18n, t, tr, useHubTranslation } from './i18n';
import type { RunnerSession } from './RunnerSession';
import { rolePresentation } from './RunnerComposer';
import { nextModel } from './runnerConfigDefaults';
import { useDesignSelection } from './DesignSelection';
import { QuickSettings } from './QuickSettings';
import { LanguageDecision, languageSetting } from './LanguagePanel';
import { releaseForLanguage, releaseNeeded } from './productRun';
import { runModeLabel } from './runModeLabel';


function setupSetting({ pendingProduct, quick, control, view }: Pick<RunnerSession, 'pendingProduct' | 'quick' | 'control' | 'view'>) {
  if (!pendingProduct) return;
  const { snapshot, language } = control;
  const failed = quick.initializationFailed || view.status === 'failed' || view.status === 'exited' || snapshot.state === 'disconnected';
  const status = t(failed ? 'quick.productFailed' : 'quick.productStarting');
  return { busy: !failed, label: runModeLabel(pendingProduct.mode), value: failed ? '⚠ ' + status : status,
    contents: <div className="quick-startup-note">
      <p role="status">{pendingProduct.product} · {status}</p>
      {pendingProduct.mode === 'language-run' && quick.initializationFailed && <>
        <p>{t(language.available ? 'language.setup' : 'language.unsupported')}</p>
        {language.error && <details><summary>{t('workloads.technicalDetails')}</summary>{language.error}</details>}
        {snapshot.observationFailure && <p>{t('lifecycle.observationDiagnostic', {
          request: snapshot.observationFailure.requestId,
          code: snapshot.observationFailure.code ?? snapshot.observationFailure.status,
        })}</p>}
        {snapshot.state === 'disconnected' && snapshot.detail &&
          <p>{t('runtime.control.compatibility', { detail: snapshot.detail })}</p>}
        {releaseNeeded(control) && <button disabled={control.busy} onClick={async () => {
          try { if (await releaseForLanguage(control)) quick.retryMode(); }
          catch (error) { language.report(error); }
        }}>{t('quick.releaseContext')}</button>}
      </>}
      {quick.initializationFailed && <button disabled={control.busy}
        onClick={() => quick.retryMode()}>{t('language.refresh')}</button>}
    </div> };
}

export function RunnerQuickSettings({ session, returnToProduct }: { session: RunnerSession; returnToProduct: () => void }) {
  useHubTranslation();
  const { control, quick } = session, { config } = control, { confirmation } = quick;
  const follow = () => session.presentation.pages.follow();
  const language = control.snapshot.observation?.run_mode === 'language-run' || control.language.confirming;
  const readOnly = !!session.pendingProduct || control.language.confirming;
  useEffect(() => {
    if (!readOnly && config.supportsRoles && !config.roles) config.prepareOptions();
  }, [config, readOnly, i18n.language]);
  const observation = control.snapshot.state === 'ready' ? control.snapshot.observation : undefined;
  const settings = config.settings;
  const observed = observation?.selection;
  const requestedModelId = observed && !observed.model_selection && !config.capability?.latest_model_selection
    ? observed.source === 'configuration' ? observed.model : undefined
    : settings?.model?.id;
  const location = observation?.context_location;
  const pending = config.busy || quick.changeActive || confirmation.interactionBusy;
  const design = useDesignSelection(control, follow, pending);
  const setup = setupSetting(session);
  const product = setup ?? (language ? languageSetting(control.language, returnToProduct) : undefined);
  const reserved = { ...config.pendingSettings, account: config.reservedAccount, provider: config.reservedProvider };
  const locationLabel = location?.kind === 'target' && settings?.target ? location.label : undefined;
  if (session.stopped) {
    const { defaults, target } = session.tab.stopped!;
    const { model, provider, accountIdentity, root, runMode } = defaults;
    return <QuickSettings unavailable locationLabel={target?.replace(/^project:/, '')} catalog={config.quickSettingsCatalog} onChange={() => {}}
      nextModel={model && { id: model.model, reasoning_effort: model.reasoning_effort }}
      selection={{ provider, target, root, run_mode: runMode, account: accountIdentity,
        service_tier: model?.service_tier }} />;
  }
  return <>
    <QuickSettings startupControl={control} catalog={config.quickSettingsCatalog} installationRoot={session.installationRoot}
    startupFailure={detail => {
      const timeout = control.snapshot.observationFailure?.code === 'CONTROL_COMPLETION_TIMEOUT';
      if (timeout && detail === 'CONTROL_COMPLETION_TIMEOUT') return;
      quick.feedback.showCommandDetail(detail);
    }}
    avatarPreview={session.tabView} selection={{ ...settings, provider: config.observedAgentId, requestedModelId }}
    reserved={reserved} effectiveTier={observation?.selection.service_tier}
    nextModel={observation ? nextModel(observation) : config.actual?.next_execution?.model}
    roles={config.supportsRoles ? { rows: config.roles, committed: session.roles.committed,
      bound: !!session.roles.live?.subagent_run_id && !!session.roles.live.input_ready,
      handoff: rolePresentation(session.roles.committed).action || undefined,
      handoffAvailable: session.roles.handoffAvailable,
      onHandoff: () => { follow(); void session.roles.handoff(); },
      blocked: tr(session.roles.blocked), select: (row, restart) => {
        follow();
        void session.roles.select(row, restart);
      } } : undefined}
    product={product} design={product ? undefined : design} locationLabel={locationLabel}
    boundLanguage={language}
    busy={pending || session.roles.pending || !!setup?.busy} unavailable={readOnly || !session.actions.quickSettings || session.roles.pending}
    releaseNotice={key => config.capability?.reservation_consent === true && config.settingApplication(key) === 'reservation'}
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
    />
    {language && <LanguageDecision language={control.language} />}
  </>;
}
