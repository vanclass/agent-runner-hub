import { useRef } from 'react';
import { ConfirmationDialog } from './ConfirmationDialog';
import { t, useHubTranslation } from './i18n';
import type { RunnerRemovalRisk } from './model';

const removalCopy = {
  settled: { consequence: 'tabs.consequence.settled', confirm: 'tabs.confirmClose.settled' },
  active: { consequence: 'tabs.consequence.active', confirm: 'tabs.confirmClose.active' },
  unknown: { consequence: 'tabs.consequence.unknown', confirm: 'tabs.confirmClose.unknown' },
} as const;

export function RunnerTabRemoval({ name, risk, invoker, onRemove, onCancel }: {
  name: string; risk: RunnerRemovalRisk; invoker: HTMLButtonElement; onRemove: () => void; onCancel: () => void;
}) {
  useHubTranslation();
  const copy = removalCopy[risk];
  const confirmed = useRef(false);
  return <ConfirmationDialog title={t('tabs.confirmTitle')} invoker={invoker}
    describedBy="tab-close-target tab-close-consequence tab-close-other-tabs"
    cancelLabel={t('tabs.cancel')} confirmLabel={t(copy.confirm)} onCancel={onCancel} onConfirm={() => {
      if (confirmed.current) return;
      confirmed.current = true;
      onRemove();
    }} description={<>
      <dl id="tab-close-target" className="tab-close-target">
        <dt>{t('tabs.target')}</dt><dd>{name}</dd>
      </dl>
      <p id="tab-close-consequence">{t(copy.consequence)}</p>
      <p id="tab-close-other-tabs">{t('tabs.otherTabs')}</p>
    </>} />;
}
