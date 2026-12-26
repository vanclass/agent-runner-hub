import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useHubTranslation } from './i18n';
import { productRunEvent, type ProductRun } from './productRun';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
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

export function ProductRunActions({ selected, members, enabled, anchor, dismiss }: {
  selected?: Extract<ProjectIdentity, { owner: 'Project' }>; members: ProjectIdentity[]; enabled: boolean;
  anchor?: ContextMenuAnchor; dismiss: () => void;
}) {
  const { t } = useHubTranslation();
  const [result, show] = useState<Receipt & { product: string }>();
  const [waiting, wait] = useState<Request>();
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    function finish(next: Receipt) {
      if (!live || next.id !== waiting?.id) return;
      live = false;
      show({ ...next, product: waiting.run.product });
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
  const registered = selected && enabled && members.some(item => projectKey(item) === projectKey(selected));
  const heading = t('project.runProduct');
  return <>
    {anchor && selected && <HubContextMenu anchor={anchor} label={selected.project} onDismiss={dismiss}
      groups={[{ heading, items: (['design-run', 'art-run', 'language-run'] as const).map(mode => ({
        id: mode, label: t(`project.${mode}`), disabled: !registered || !!waiting,
        disabledReason: !registered ? t('quick.productUnavailable') : waiting ? t('quick.productStarting') : undefined,
        select: () => {
          show(undefined);
          wait({ id: crypto.randomUUID(), run: { mode, product: selected.project, registration: selected.registration_id ?? null,
            members: members.flatMap(item => item.owner === 'Project' ? [item.project] : []) } });
        },
      })) }]} />}
    {(waiting || result) && <p className="product-run-feedback" role="status">
      {waiting?.run.product ?? result?.product} · {waiting ? t('quick.productStarting')
        : result?.tab ? t('quick.productOpened') + ' · ' + result.tab : t('quick.productUnknown')}
    </p>}
  </>;
}
