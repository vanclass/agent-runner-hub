import { useEffect } from 'react';
import { i18n, t, tr, useHubTranslation } from './i18n';
import type { RunnerSession } from './RunnerSession';
import { rolePresentation } from './RunnerComposer';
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
    design={design} locationLabel={locationLabel}
    busy={pending || session.roles.pending} unavailable={!session.actions.quickSettings || session.roles.pending}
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
    />;
}
