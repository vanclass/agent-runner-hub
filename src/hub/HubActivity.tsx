import { t, tr, useHubTranslation, type HubText, type MessageKey } from './i18n';
import { appliedRunMode, type RunnerConfigService } from './RunnerConfigService';
import { isPlan } from './runnerConfigContract';
import './hubActivity.css';

type SelectionActivity = { loadingOptions: boolean; detail: HubText };
type ConfigActivity = Pick<RunnerConfigService, 'activity' | 'busy' | 'presentedProgress' | 'presentedRequests'
  | 'presentedApplications' | 'presentedError' | 'presentedPlan'>;

export function hubActivityKey(selections?: SelectionActivity, config?: ConfigActivity, changeActive = false): MessageKey | undefined {
  if (changeActive) return 'activity.changing';
  if (selections?.loadingOptions || config?.activity === 'inspecting' || config?.activity === 'catalog')
    return 'activity.options';
  if (config?.busy) return undefined;
  const error = config?.presentedError;
  const planReceipt = config?.presentedRequests?.filter(r => r.operation === 'session_config.plan').at(-1);
  const plan = config?.presentedPlan ?? (!error && planReceipt?.phase === 'completed' && isPlan(planReceipt.reply)
    ? planReceipt.reply : undefined);
  if (plan?.plan_status === 'confirmation_required' && !plan.continuation) return 'activity.interaction';
  if (plan?.plan_status === 'invalid') return 'activity.rejected';
  const application = config?.presentedApplications.at(-1);
  if (application) {
    const { receipt, result, verification } = application;
    if (receipt.state === 'not-sent') return 'activity.notSent';
    if (receipt.state === 'rejected' || receipt.admission === 'rejected') return 'activity.rejected';
    if (receipt.state === 'failure' && !result) return 'activity.failure';
    if (verification === 'unknown' || result?.outcome_unknown || result?.apply_status === 'unknown') return 'activity.unknown';
    if (result?.apply_status === 'partial') return 'activity.partial';
    if (result?.apply_status === 'rejected') return 'activity.rejected';
    if (result?.apply_status === 'failed' || result?.apply_status === 'cancelled') return 'activity.failure';
    if (result?.apply_status === 'applied' && verification === 'verified') {
      if (result.results?.some(step => step.reservation_outcome || step.reservation_changed != null))
        return 'activity.reserved';
      const requestedMode = application.plan.desired.run_mode;
      if (!requestedMode) return 'activity.success';
      const mode = appliedRunMode(application);
      if (mode === undefined) return 'activity.finalUnavailable';
      return mode === requestedMode ? 'activity.success' : 'assignment.mismatch';
    }
    return 'activity.finalUnavailable';
  }
  if (selections?.detail) {
    const key = typeof selections.detail === 'string' ? '' : selections.detail.key;
    switch (key) {
      case 'config.chooseTarget': return 'activity.chooseTarget';
      case 'config.incomplete': return 'activity.incomplete';
      case 'config.unsupported': return 'activity.unsupported';
      default: return 'activity.inspectionFailed';
    }
  }
  if (error) {
    const progress = config?.presentedProgress;
    if (progress?.state === 'not-sent') return 'activity.notSent';
    if (progress?.state === 'rejected') return 'activity.rejected';
    if (progress?.state === 'outcome-unknown') return 'activity.unknown';
    return 'activity.failure';
  }
  return undefined;
}

export function HubActivity({ selections, config, changeActive, entryStatus, communication }: {
  selections?: SelectionActivity; config?: ConfigActivity; changeActive?: boolean; entryStatus?: HubText; communication?: HubText;
}) {
  useHubTranslation();
  const key = hubActivityKey(selections, config, changeActive);
  return <div className="hub-activity" role="status" aria-live="polite" aria-atomic="true">
    {communication ? <span className="hub-activity-message" title={tr(communication)}>{t('activity.label')} {tr(communication)}</span>
      : key ? <span className="hub-activity-message">{t('activity.label')} {t(key)}</span>
      : entryStatus && <span className="hub-activity-message" title={tr(entryStatus)}>{t('activity.label')} {tr(entryStatus)}</span>}
  </div>;
}
