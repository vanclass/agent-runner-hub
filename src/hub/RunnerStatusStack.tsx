import { useId, useReducer } from 'react';
import { useHubTranslation } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { RetainedTerminationOutput } from './RunnerTerminationNotice';

type Entry = RunnerStatusNotifications['entries'][number];

function StatusIncident({ entry, toggle, dismiss }: {
  entry: Entry; toggle: () => void; dismiss: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const details = useId();
  const diagnostic = tr(entry.text).trim();
  const firstLine = diagnostic.split('\n', 1)[0].trim();
  const title = tr(entry.title).trim() || firstLine;
  const statusText = tr(entry.status).trim();
  const status = statusText !== title ? statusText : '';
  const summaryText = tr(entry.summary).trim();
  const caption = summaryText !== title && summaryText !== status ? summaryText : '';
  const header = [title, status, caption];
  const lines = diagnostic.split('\n');
  while (lines.length && header.includes(lines[0].trim())) lines.shift();
  const body = lines.join('\n').trimEnd();
  const hasDetails = !!body || !!entry.output;
  const preview = !caption && !entry.expanded ? lines[0]?.trim() : '';
  const summary = caption || preview;
  const label = [...header, !caption && lines[0]?.trim()].filter(Boolean).join(' · ');
  const dismissLabel = t('lifecycle.dismissMessage', { summary: title });
  const { expanded } = entry;
  const { tone } = entry;
  const heading = <>
    <svg className="runner-status-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d={tone === 'result' ? 'm8 12 3 3 5-6' : 'M12 8v4m0 4h.01'} />
    </svg>
    <span className="runner-status-title">{title}</span>
    {status && <span className="runner-status-code">{status}</span>}
    {summary && <span className="runner-status-summary">{summary}</span>}
  </>;
  const category = entry.tone === 'result' ? 'runner-output-result' : 'runner-output-diagnostic';
  return <div className={'runner-status-incident ' + category} data-tone={tone}>
    <div className="runner-status-header">
      {hasDetails ? <button type="button" className="runner-status-toggle" aria-expanded={expanded}
        aria-controls={details} aria-label={label}
        title={t(expanded ? 'lifecycle.collapseMessage' : 'lifecycle.expandMessage')} onClick={toggle}>
        {heading}
        <svg className="runner-status-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d={expanded ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
        </svg>
      </button> : <div className="runner-status-toggle" title={label}>
        {heading}
      </div>}
      {(expanded || !hasDetails) && <button type="button" className="runner-status-dismiss"
        aria-label={dismissLabel} title={dismissLabel} onClick={dismiss}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
      </button>}
    </div>
    {hasDetails && <div id={details} className="runner-status-detail" hidden={!expanded}>
      {preview ? lines.slice(1).join('\n') : body}{expanded && entry.output && <RetainedTerminationOutput output={entry.output} />}
    </div>}
  </div>;
}

export function RunnerStatusStack({ notifications, role }: {
  notifications: RunnerStatusNotifications;
  role?: 'alert';
}) {
  const [, redraw] = useReducer(value => value + 1, 0);
  const { entries } = notifications;
  if (!entries.length) return null;
  return <div className="runner-output-diagnostics" role={role}>
    {entries.map(entry => <StatusIncident key={entry.id} entry={entry}
      toggle={() => { notifications.toggle(entry.id); redraw(); }}
      dismiss={() => { notifications.dismiss(entry.id); redraw(); }} />)}
  </div>;
}
