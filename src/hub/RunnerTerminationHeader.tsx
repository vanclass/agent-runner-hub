import { useId } from 'react';
import { useHubTranslation, type HubText } from './i18n';

export function RunnerTerminationHeader({ previous, expanded, exitCode, diagnostic, onToggle, onDismiss }: {
  previous: boolean; expanded: boolean; exitCode: number | null; diagnostic: HubText;
  onToggle: () => void; onDismiss: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const details = useId();
  const toggleHelp = t(expanded ? 'lifecycle.collapseTermination' : 'lifecycle.expandTermination');
  const dismiss = t('lifecycle.dismissTermination');
  const reason = typeof diagnostic !== 'string' && diagnostic.key === 'lifecycle.exit'
    ? diagnostic.values?.diagnostic : diagnostic;
  const detail = expanded && (typeof reason === 'number' ? String(reason) : tr(reason)).trim();
  return <>
    <div className="runner-termination-header" data-previous={previous}>
      <button type="button" className="runner-termination-toggle" aria-expanded={expanded}
        aria-controls={details} title={toggleHelp} onClick={onToggle}>
        <svg className="runner-termination-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4m0 4h.01" />
        </svg>
        <span>{t(previous ? 'lifecycle.previousTermination' : 'lifecycle.currentTermination')}</span>
        {exitCode !== null && <span className="runner-termination-code">{t('lifecycle.terminationExitCode', { code: exitCode })}</span>}
        <svg className="runner-termination-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d={expanded ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
        </svg>
      </button>
      {expanded && <button type="button" className="runner-termination-dismiss"
        aria-label={dismiss} title={dismiss} onClick={onDismiss}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
      </button>}
    </div>
    <div id={details} className="runner-termination-detail" hidden={!detail}>{detail}</div>
  </>;
}
