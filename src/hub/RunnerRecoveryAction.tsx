import { useId, useState } from 'react';
import { useHubTranslation } from './i18n';
import type { RunnerSession } from './RunnerSessions';
import { ConfirmationDialog } from './ConfirmationDialog';

export function RunnerRecoveryAction({ session, recover }: { session: RunnerSession; recover?: () => void }) {
  const { t } = useHubTranslation();
  const [confirmation, setConfirmation] = useState<{ session: RunnerSession; invoker: HTMLElement }>();
  return <>
    {!session.recoveringCrash && session.showRecover && recover && <div className="terminal-tools">
      <button type="button" disabled={!session.canRecover} onClick={event => {
        if (session.view.status === 'running') setConfirmation({ session, invoker: event.currentTarget });
        else recover();
      }}>{t('lifecycle.recover')}</button>
    </div>}
    {confirmation?.session === session && <RunnerRecoveryConfirmation invoker={confirmation.invoker}
      onCancel={() => setConfirmation(undefined)} onConfirm={() => {
        setConfirmation(undefined);
        recover?.();
      }} />}
  </>;
}

export function RunnerRecoveryConfirmation({ invoker, onCancel, onConfirm }: {
  invoker: HTMLElement; onCancel: () => void; onConfirm: () => void;
}) {
  const { t } = useHubTranslation();
  const description = useId();
  return <ConfirmationDialog title={t('lifecycle.recoverDisconnected')} describedBy={description} invoker={invoker}
    description={<p id={description}>{t('lifecycle.recoverDisconnectedDetail')}</p>}
    cancelLabel={t('hubExit.cancel')} confirmLabel={t('lifecycle.recover')}
    onCancel={onCancel} onConfirm={onConfirm} />;
}
