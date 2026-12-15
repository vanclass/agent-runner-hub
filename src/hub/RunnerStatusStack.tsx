import { useId, useReducer } from 'react';
import { useHubTranslation } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import type { TaskUserAction } from './runnerControl';
import { RetainedTerminationOutput } from './RunnerTerminationNotice';

type Entry = RunnerStatusNotifications['entries'][number];

function StatusIncident({ entry, toggle, dismiss }: {
  entry: Entry; toggle: () => void; dismiss: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const details = useId();
  const diagnostic = tr(entry.text).trim();
  const [firstLine, nextLine] = diagnostic.split('\n').map(line => line.trim()).filter(Boolean);
  const title = tr(entry.title) || firstLine;
  const summary = title === firstLine ? nextLine : firstLine;
  const status = tr(entry.status);
  const label = [title, status, summary].filter(Boolean).join(' · ');
  const dismissLabel = t('lifecycle.dismissMessage', { summary: title });
  const { expanded } = entry;
  const tone = entry.kind === 'truncation' ? 'warning' : entry.tone ?? 'error';
  const category = entry.tone === 'result' ? 'runner-output-result' : 'runner-output-diagnostic';
  return <div className={'runner-status-incident ' + category} data-tone={tone}>
    <div className="runner-status-header">
      <button type="button" className="runner-status-toggle" aria-expanded={expanded}
        aria-controls={details} aria-label={label}
        title={t(expanded ? 'lifecycle.collapseMessage' : 'lifecycle.expandMessage')} onClick={toggle}>
        <svg className="runner-status-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d={tone === 'result' ? 'm8 12 3 3 5-6' : 'M12 8v4m0 4h.01'} />
        </svg>
        <span className="runner-status-title">{title}</span>
        {status && <span className="runner-status-code">{status}</span>}
        {summary && <span className="runner-status-summary">{summary}</span>}
        <svg className="runner-status-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d={expanded ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
        </svg>
      </button>
      {expanded && <button type="button" className="runner-status-dismiss"
        aria-label={dismissLabel} title={dismissLabel} onClick={dismiss}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
      </button>}
    </div>
    <div id={details} className="runner-status-detail" hidden={!expanded}>
      {diagnostic}{expanded && entry.output && <RetainedTerminationOutput output={entry.output} />}
    </div>
  </div>;
}

export function RunnerStatusStack({ notifications, action }: {
  notifications: RunnerStatusNotifications; action?: TaskUserAction;
}) {
  const { tr, t } = useHubTranslation();
  const [, redraw] = useReducer(value => value + 1, 0);
  const { entries, progress } = notifications;
  if (!entries.length && !progress && !action) return null;
  return <div className="runner-output-diagnostics">
    {action && <details className="runner-output-status" key={action.exec_run_id}>
      <summary><strong>{t('notificationSounds.taskAction')}</strong> · {action.user_action}</summary>
      <div>{t('notificationSounds.blockingReason')} · {action.reason}</div>
      <div>{t('notificationSounds.remainingWork')} · {action.requirement}</div>
      <div>{t('notificationSounds.taskIdentity', { id: action.task_workload_id })} · {t('notificationSounds.executionIdentity', { id: action.exec_run_id })}</div>
    </details>}
    {entries.map(entry => <StatusIncident key={entry.id} entry={entry}
      toggle={() => { notifications.toggle(entry.id); redraw(); }}
      dismiss={() => { notifications.dismiss(entry.id); redraw(); }} />)}
    {progress && <div className="runner-output-status"><div role="status">{tr(progress)}</div></div>}
  </div>;
}
