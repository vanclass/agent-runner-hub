import { useHubTranslation, t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { RunnerSession } from './RunnerSessions';
import { runModeLabel } from './runModeLabel';

export type FailureActions = { retry: () => void; dismiss: () => void };

export function RunnerTerminal({ session, failureActions, recover }: {
  session: RunnerSession; failureActions?: FailureActions; recover?: () => void;
}) {
  const { tr } = useHubTranslation();
  const [showCrash, setShowCrash] = useState(false);
  const crash = session.crashTerminal;
  const showingCrash = !!crash && (session.recoveringCrash || showCrash);
  const diagnostics = showingCrash ? [...crash.diagnostics, ...session.diagnostics] : session.diagnostics;
  return <section className="runner-terminal" aria-label={t('terminal.label')}>
    {session.modeAssignment?.state === 'pending' &&
      <div className="runner-output-status" role="status">
        {t('assignment.pending', { mode: runModeLabel(session.modeAssignment.mode) })}
      </div>}
    {session.view.status === 'exited' && session.view.exitCode === 0 && !session.view.detail
      && <div className="runner-output-status" role="status">{t('lifecycle.normalExit')}</div>}
    {(diagnostics.length > 0 || session.showRecover || session.recoveringCrash || crash) && <div className="runner-output-diagnostics">
      {diagnostics.map((diagnostic, index) =>
        <div className="runner-output-diagnostic" role="alert" key={index}>{tr(diagnostic)}</div>)}
      {session.recoveringCrash ? <div role="status">{t('lifecycle.recovering')}</div>
        : session.showRecover && recover && <button type="button" disabled={!session.canRecover} onClick={() => {
          setShowCrash(false);
          recover();
        }}>{t('lifecycle.recover')}</button>}
      {crash && !session.recoveringCrash && <button type="button" aria-pressed={showingCrash}
        onClick={() => setShowCrash(!showingCrash)}>{t('lifecycle.crashOutput')}</button>}
    </div>}
    {failureActions && <div className="tab-close-actions">
      {session.canRetryTermination && <button type="button" onClick={failureActions.retry}>
        {t('lifecycle.retryTermination')}
      </button>}
      <button type="button" title={t('lifecycle.dismissHelp')} onClick={failureActions.dismiss}>
        {t('lifecycle.dismissLog')}
      </button>
    </div>}
    <TerminalHost key={showingCrash ? 'crash' : 'current'} session={showingCrash ? crash : session} />
  </section>;
}

function TerminalHost({ session }: { session: RunnerSession }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host.current) return session.attach(host.current);
  }, [session]);
  return <div className="terminal-host" ref={host} />;
}
