import { useHubTranslation } from './i18n';
import type { RunnerSession } from './RunnerSession';

export function RunnerRecoveryAction({ session, recover }: { session: RunnerSession; recover?: () => void }) {
  const { t } = useHubTranslation();
  if (session.recoveringCrash || !session.showRecover || !recover) return null;
  return <div className="terminal-tools">
    <button type="button" disabled={!session.canRecover} onClick={recover}>{t('lifecycle.recover')}</button>
  </div>;
}
