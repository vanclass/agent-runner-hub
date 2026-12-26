import { useHubTranslation } from './i18n';
import { useState, type ReactNode } from 'react';
import type { RunnerSession } from './RunnerSession';
import { RunnerLogViewport } from './RunnerLogViewport';
import { RunnerRecoveryAction } from './RunnerRecoveryAction';
import { RunnerStatusStack } from './RunnerStatusStack';

export type FailureActions = { retry: () => void; dismiss?: () => void };

export function RunnerTerminal({ session, ownsLog, failureActions, recover, bookmark }: {
  session: RunnerSession; ownsLog: (session: RunnerSession) => boolean;
  failureActions?: FailureActions; recover?: () => void; bookmark?: ReactNode;
}) {
  const [visited, setVisited] = useState<{ current: RunnerSession; previous?: RunnerSession }>({ current: session });
  const previous = visited.current === session ? visited.previous : visited.current;
  const recentLog = previous && ownsLog(previous) ? previous : undefined;
  if (visited.current !== session || visited.previous !== recentLog)
    setVisited({ current: session, previous: recentLog });
  // Stable order keeps a retained tree in place when the two tabs trade roles.
  const logs = recentLog ? [recentLog, session].sort((a, b) => a.presentationKey - b.presentationKey) : [session];
  const { t } = useHubTranslation();
  return <section className="runner-terminal" aria-label={t('terminal.label')}>
    <RunnerStatusStack key={'status-' + session.view.id} notifications={session.presentation.notifications} />
    <RunnerRecoveryAction key={'recovery-' + session.view.id} session={session} recover={recover} />
    {failureActions && !session.retiredTab && <div className="tab-close-actions">
      {session.canRetryTermination && <button type="button" onClick={failureActions.retry}>
        {t('lifecycle.retryTermination')}
      </button>}
      {failureActions.dismiss && <button type="button" title={t('lifecycle.dismissHelp')} onClick={failureActions.dismiss}>
        {t('lifecycle.dismissLog')}
      </button>}
    </div>}
    {logs.map(owner =>
      <RunnerLogViewport key={owner.presentationKey} session={owner} foreground={owner === session}
        bookmark={owner === session ? bookmark : undefined} />)}
  </section>;
}
