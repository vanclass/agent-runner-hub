import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useHubTranslation } from './i18n';
import { productRunEvent, type ProductRun } from './productRun';
import { runModeLabel } from './runModeLabel';
import { managementWindow, projectKey, type ProjectIdentity } from './projectManagement';

const receipt = productRunEvent + '-receipt';
type Request = { id: string; run: ProductRun };
type Receipt = { id: string; tab?: string };

export function useProductRuns(open: (run: ProductRun) => string | undefined) {
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    const listener = listen<Request>(productRunEvent, ({ payload }) => {
      if (!live || !payload?.id) return;
      let tab;
      try { tab = open(payload.run); } catch { /* Allocation failed before selection. */ }
      void emitTo({ kind: 'WebviewWindow', label: managementWindow }, receipt, { id: payload.id, tab }).catch(() => {});
    });
    return () => { live = false; void listener.then(stop => stop()); };
  }, [open]);
}

export function ProductRunActions({ selected, members, enabled }: {
  selected: Extract<ProjectIdentity, { owner: 'Project' }>; members: ProjectIdentity[]; enabled: boolean;
}) {
  const { t } = useHubTranslation();
  const [result, show] = useState<Receipt>();
  const [waiting, wait] = useState<Request>();
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    function finish(next: Receipt) {
      if (!live || next.id !== waiting?.id) return;
      live = false;
      show(next);
      wait(undefined);
    }
    const unknown = () => finish({ id: waiting.id });
    const timer = window.setTimeout(unknown, 10000);
    const listener = listen<Receipt>(receipt, event => finish(event.payload));
    void listener.then(() => { if (live) return emitTo({ kind: 'WebviewWindow', label: 'main' }, productRunEvent, waiting); })
      .catch(unknown);
    return () => {
      live = false;
      clearTimeout(timer);
      void listener.then(stop => stop()).catch(() => {});
    };
  }, [waiting]);
  const registered = enabled && members.some(item => projectKey(item) === projectKey(selected));
  return <fieldset className="product-runs">
    <legend>{t('quick.productTitle')} · {selected.project}</legend>
    {(['design-run', 'art-run', 'language-run'] as const).map(mode =>
      <button key={mode} disabled={!registered || !!waiting} onClick={() => {
        show(undefined);
        wait({ id: crypto.randomUUID(), run: { mode, product: selected.project, registration: selected.registration_id ?? null,
          members: members.flatMap(item => item.owner === 'Project' ? [item.project] : []) } });
      }}>{runModeLabel(mode)}</button>)}
    {!registered ? <p role="status">{t('quick.productUnavailable')}</p>
      : waiting ? <p role="status">{t('quick.productStarting')}</p>
      : result && <p role="status">{result.tab ? t('quick.productOpened') + ' · ' + result.tab : t('quick.productUnknown')}</p>}
  </fieldset>;
}
