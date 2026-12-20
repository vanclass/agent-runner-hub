import { t, tr, useHubTranslation, type HubText, type MessageKey } from './i18n';
import type { RunnerConfigService } from './RunnerConfigService';
import './hubActivity.css';

type ConfigActivity = Pick<RunnerConfigService, 'activity' | 'busy' | 'loadingOptions'>;

export function hubActivityKey(config?: ConfigActivity, changeActive = false): MessageKey | undefined {
  if (config?.activity === 'inspecting' || config?.activity === 'catalog') return 'activity.options';
  if (changeActive || config?.busy) return 'activity.changing';
  if (config?.loadingOptions) return 'activity.options';
}

export function HubActivity({ config, changeActive, entryStatus, progress }: {
  config?: ConfigActivity; changeActive?: boolean; entryStatus?: HubText; progress?: HubText;
}) {
  useHubTranslation();
  const key = hubActivityKey(config, changeActive);
  const message = progress ? tr(progress) : key ? t(key) : entryStatus && tr(entryStatus);
  return <div className="hub-activity" role="status" aria-live="polite" aria-atomic="true">
    {message && <span className="hub-activity-message" title={message}>{t('activity.label')} {message}</span>}
  </div>;
}
