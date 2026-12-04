import { useHubTranslation, t } from './i18n';
import { useEffect, useId, useRef, useState } from 'react';
import type { RunnerSession } from './RunnerSessions';
import { runModeLabel } from './runModeLabel';
import { failureDiagnostic } from './RunnerTabRestoration';
import { ConfirmationDialog } from './ConfirmationDialog';

export type FailureActions = { retry: () => void; dismiss: () => void };

export function RunnerTerminal({ session, failureActions, recover }: {
  session: RunnerSession; failureActions?: FailureActions; recover?: () => void;
}) {
  const { tr } = useHubTranslation();
  const [showCrash, setShowCrash] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState<{ session: RunnerSession; invoker: HTMLElement }>();
  const crash = session.failure;
  const showingCrash = !!crash && (session.view.status !== 'running' || session.recoveringCrash || showCrash);
  const diagnostics = session.diagnostics;
  const retainedDiagnostic = showingCrash && crash && tr(failureDiagnostic(crash));
  return <section className="runner-terminal" aria-label={t('terminal.label')}>
    {session.modeAssignment?.state === 'pending' &&
      <div className="runner-output-status" role="status">
        {t('assignment.pending', { mode: runModeLabel(session.modeAssignment.mode) })}
      </div>}
    {session.control.recovery.busy && session.control.snapshot.state === 'ready' && !session.recoveringCrash &&
      <div className="runner-output-status" role="status">{t('lifecycle.recovering')}</div>}
    {session.control.snapshot.state === 'connecting'
      && !session.recoveringCrash && ['starting', 'running'].includes(session.view.status) &&
      <div className="runner-output-status" role="status">{t('lifecycle.connecting')}</div>}
    {session.view.status === 'exited' && session.view.exitCode === 0 && !session.view.detail
      && <div className="runner-output-status" role="status">{t('lifecycle.normalExit')}</div>}
    {(diagnostics.length > 0 || session.showRecover || session.recoveringCrash || crash) && <div className="runner-output-diagnostics">
      {retainedDiagnostic && session.view.status === 'running' &&
        <div className="runner-output-diagnostic" role="alert">{retainedDiagnostic}</div>}
      {diagnostics.map((diagnostic, index) =>
        <div className="runner-output-diagnostic" role="alert" key={index}>{tr(diagnostic)}</div>)}
      {crash?.replacementDiagnostic && showingCrash && !diagnostics.some(diagnostic => tr(diagnostic) === crash.replacementDiagnostic) &&
        <div className="runner-output-diagnostic" role="alert">{crash.replacementDiagnostic}</div>}
      {retainedDiagnostic && session.view.status !== 'running' && !diagnostics.some(diagnostic => tr(diagnostic) === retainedDiagnostic) &&
        <div className="runner-output-diagnostic" role="alert">{retainedDiagnostic}</div>}
      {session.recoveringCrash ? <div role="status">{t('lifecycle.recovering')}</div>
        : session.showRecover && recover && <button type="button" disabled={!session.canRecover} onClick={event => {
          setShowCrash(false);
          if (session.view.status === 'running') setConfirmRestart({ session, invoker: event.currentTarget });
          else recover();
        }}>{t('lifecycle.recover')}</button>}
      {crash?.output && session.view.status === 'running' && !session.recoveringCrash && <button type="button" aria-pressed={showingCrash}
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
    {showingCrash && crash?.output ? <section className="runner-failure-output" aria-label={t('lifecycle.crashOutput')}>
      <div>{t('lifecycle.crashOutput')}</div>
      {crash.truncated && <div>{t('lifecycle.crashOutputTruncated')}</div>}
      <pre tabIndex={0}>{crash.output}</pre>
    </section> : <TerminalHost session={session} />}
    {confirmRestart?.session === session && <RunnerRecoveryConfirmation invoker={confirmRestart.invoker}
      onCancel={() => setConfirmRestart(undefined)} onConfirm={() => {
        setConfirmRestart(undefined);
        recover?.();
      }} />}
  </section>;
}

export function RunnerRecoveryConfirmation({ invoker, onCancel, onConfirm }: {
  invoker: HTMLElement; onCancel: () => void; onConfirm: () => void;
}) {
  const description = useId();
  return <ConfirmationDialog title={t('lifecycle.recoverDisconnected')} describedBy={description} invoker={invoker}
    description={<p id={description}>{t('lifecycle.recoverDisconnectedDetail')}</p>}
    cancelLabel={t('hubExit.cancel')} confirmLabel={t('lifecycle.recover')}
    onCancel={onCancel} onConfirm={onConfirm} />;
}

function TerminalHost({ session }: { session: RunnerSession }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host.current) return session.attach(host.current);
  }, [session]);
  return <div className="terminal-host" ref={host} />;
}
