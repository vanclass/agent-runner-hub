import { i18n, useHubTranslation, msg, t } from './i18n';
import { useId, useState, type ReactNode } from 'react';
import type { RunnerSession } from './RunnerSessions';
import { failureDiagnostic, replacementDiagnostic, truncatedOutputNotice } from './RunnerTabRestoration';
import { RunnerHeaderMessages, type RunnerHeaderMessage } from './RunnerHeaderMessages';
import { ConfirmationDialog } from './ConfirmationDialog';
import { RunnerLogViewport } from './RunnerLogViewport';
import { RunnerTerminationHeader } from './RunnerTerminationHeader';

export type FailureActions = { retry: () => void; dismiss: () => void };

export function RunnerTerminal({ session, failureActions, recover, bookmark }: {
  session: RunnerSession; failureActions?: FailureActions; recover?: () => void; bookmark?: ReactNode;
}) {
  useHubTranslation();
  const [expansion, setExpansion] = useState<{ session: RunnerSession; incident: object; expanded: boolean }>();
  const [confirmRestart, setConfirmRestart] = useState<{ session: RunnerSession; invoker: HTMLElement }>();
  const crash = session.failure;
  const dismissals = session.presentation.headerDismissals;
  const termination = crash && failureDiagnostic(crash);
  const incident = termination?.source;
  const visibleTermination = !!incident && !dismissals.isDismissed(incident);
  const previous = session.view.status === 'running';
  const showingCrash = visibleTermination && (expansion?.session === session && expansion.incident === incident
    ? expansion.expanded : !previous);
  const showingSavedOutput = showingCrash && crash?.output;
  const messages: RunnerHeaderMessage[] = [];
  const { recovery, snapshot } = session.control;
  const { status, exitCode, detail } = session.view;
  const wait = session.startupCacheWait;
  const progress = session.recoveringCrash || recovery.busy && snapshot.state === 'ready' ? msg('lifecycle.recovering')
    : wait ? msg('lifecycle.startupCacheWait', { elapsed: wait.elapsedMs === undefined ? undefined
      : msg('lifecycle.startupCacheElapsed', { seconds: new Intl.NumberFormat(i18n.language).format(wait.elapsedMs / 1000) }) })
    : status === 'starting' ? msg('lifecycle.starting')
    : status === 'running' && snapshot.state === 'connecting' ? msg('lifecycle.connecting') : undefined;
  if (progress) messages.push({ source: session, text: progress, progress: true });
  if (status === 'exited' && exitCode === 0 && !detail)
    messages.push({ source: session, text: msg('lifecycle.normalExit'), result: true });
  messages.push(...session.diagnostics.filter(message => message.source !== incident));
  if (crash) {
    const replacement = replacementDiagnostic(crash);
    if (replacement && (!previous || showingCrash)) messages.push(replacement);
    const truncated = showingSavedOutput && truncatedOutputNotice(crash);
    if (truncated) messages.push(truncated);
  }
  const canOfferRecovery = !session.recoveringCrash && session.showRecover && recover;
  return <section className="runner-terminal" aria-label={t('terminal.label')}>
    {visibleTermination && crash && termination && <RunnerTerminationHeader
      previous={previous} expanded={showingCrash} exitCode={crash.exitCode} diagnostic={termination.text}
      onToggle={() => setExpansion({ session, incident: termination.source, expanded: !showingCrash })}
      onDismiss={() => {
        dismissals.dismiss(termination.source);
        setExpansion({ session, incident: termination.source, expanded: false });
      }} />}
    <RunnerHeaderMessages messages={messages} dismissals={dismissals} />
    {canOfferRecovery && <div className="terminal-tools">
      <button type="button" disabled={!session.canRecover} onClick={event => {
          setExpansion(undefined);
          if (session.view.status === 'running') setConfirmRestart({ session, invoker: event.currentTarget });
          else recover();
        }}>{t('lifecycle.recover')}</button>
    </div>}
    {failureActions && <div className="tab-close-actions">
      {session.canRetryTermination && <button type="button" onClick={failureActions.retry}>
        {t('lifecycle.retryTermination')}
      </button>}
      <button type="button" title={t('lifecycle.dismissHelp')} onClick={failureActions.dismiss}>
        {t('lifecycle.dismissLog')}
      </button>
    </div>}
    {showingSavedOutput ? <div className="runner-log-viewport">
      <section className="runner-failure-output" aria-label={t('lifecycle.terminationOutput')}>
        <pre tabIndex={0}>{showingSavedOutput}</pre>
      </section>
      {bookmark}
    </div> : <RunnerLogViewport key={session.view.id} session={session} bookmark={bookmark} />}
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
