import { t, tr, useHubTranslation, type HubText, type MessageKey } from './i18n';
import type { RunnerConfigService } from './RunnerConfigService';
import './hubActivity.css';

type ConfigActivity = Pick<RunnerConfigService, 'activity' | 'busy' | 'loadingOptions'>;

export function hubActivityKey(config?: ConfigActivity, changeActive = false): MessageKey | undefined {
  if (config?.activity === 'inspecting' || config?.activity === 'catalog') return 'activity.options';
  if (changeActive || config?.busy) return 'activity.changing';
  if (config?.loadingOptions) return 'activity.options';
}

export function HubActivity({ config, changeActive, entryStatus, settlement }: {
  config?: ConfigActivity; changeActive?: boolean; entryStatus?: HubText; settlement?: MessageKey;
}) {
  useHubTranslation();
  const key = settlement ?? hubActivityKey(config, changeActive);
  return <div className="hub-activity" role="status" aria-live="polite" aria-atomic="true">
    {key ? <span className="hub-activity-message">{t('activity.label')} {t(key)}</span>
      : entryStatus && <span className="hub-activity-message" title={tr(entryStatus)}>{t('activity.label')} {tr(entryStatus)}</span>}
  </div>;
}
