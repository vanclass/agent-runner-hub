import { useHubTranslation } from './i18n';
import type { ReactNode } from 'react';
import type { RunnerSession } from './RunnerSession';
import { RunnerLogViewport } from './RunnerLogViewport';
import { RunnerRecoveryAction } from './RunnerRecoveryAction';
import { publishedRejection } from './runnerSubmission';
import { RunnerStatusStack } from './RunnerStatusStack';

export type FailureActions = { retry: () => void; dismiss?: () => void };

export function RunnerTerminal({ session, failureActions, recover, bookmark }: {
  session: RunnerSession; failureActions?: FailureActions; recover?: () => void; bookmark?: ReactNode;
}) {
  const { t } = useHubTranslation();
  return <section className="runner-terminal" aria-label={t('terminal.label')}>
    <RunnerStatusStack key={'status-' + session.view.id} notifications={session.presentation.notifications}
      rejectionCode={publishedRejection(session.control.work.attempts.at(-1))} />
    <RunnerRecoveryAction key={'recovery-' + session.view.id} session={session} recover={recover} />
    {failureActions && <div className="tab-close-actions">
      {session.canRetryTermination && <button type="button" onClick={failureActions.retry}>
        {t('lifecycle.retryTermination')}
      </button>}
      {failureActions.dismiss && <button type="button" title={t('lifecycle.dismissHelp')} onClick={failureActions.dismiss}>
        {t('lifecycle.dismissLog')}
      </button>}
    </div>}
    <RunnerLogViewport key={session.view.id} session={session} bookmark={bookmark} />
  </section>;
}
