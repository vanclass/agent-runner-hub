import { useEffect, useRef } from 'react';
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
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(false);
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    keep.current?.focus();
    return () => { modal?.close(); if (invoker.isConnected) invoker.focus(); };
  }, [invoker]);
  return <dialog ref={dialog} className="tab-close-dialog" aria-labelledby="tab-close-title"
    aria-describedby="tab-close-target tab-close-consequence tab-close-other-tabs"
    onCancel={event => { event.preventDefault(); onCancel(); }}>
      <h2 id="tab-close-title">{t('tabs.confirmTitle')}</h2>
      <dl id="tab-close-target" className="tab-close-target">
        <dt>{t('tabs.target')}</dt><dd>{name}</dd>
      </dl>
      <p id="tab-close-consequence">{t(copy.consequence)}</p>
      <p id="tab-close-other-tabs">{t('tabs.otherTabs')}</p>
      <div className="tab-close-actions">
        <button ref={keep} type="button" onClick={onCancel}>{t('tabs.cancel')}</button>
        <button className="tab-close-confirm" type="button" onClick={() => {
          if (confirmed.current) return;
          confirmed.current = true;
          onRemove();
        }}>{t(copy.confirm)}</button>
      </div>
  </dialog>;
}
