import { useId, useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { HubOperation } from './HubOperations';
import { useHubTranslation } from './i18n';
import './hubOperationPanel.css';

type PanelProps = {
  rows: ReadonlyMap<string, HubOperation>;
  dismiss: (id: string) => void;
  focusWorkspace: () => void;
};

export function HubOperationPanel(props: PanelProps) {
  return props.rows.size > 0 ? <OperationPanel {...props} /> : null;
}

function OperationPanel({ rows, dismiss, focusWorkspace }: PanelProps) {
  const { t, tr } = useHubTranslation();
  const [expanded, setExpanded] = useState(true);
  const [selected, setSelected] = useState<{ id: string; opener: HTMLButtonElement }>();
  const toggle = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const problemCount = Array.from(rows.values()).filter(row => row.status === 'problem').length;
  const countLabel = t('operations.count', { count: rows.size });
  const problemLabel = t('operations.problems', { count: problemCount });
  const toggleLabel = t(expanded ? 'operations.collapse' : 'operations.expand');

  function closeDetail(remove: boolean) {
    if (!selected) return;
    setSelected(undefined);
    if (!remove) {
      selected.opener.focus({ preventScroll: true });
    } else {
      dismiss(selected.id);
      if (rows.size > 1) toggle.current?.focus({ preventScroll: true });
      else focusWorkspace();
    }
  }

  return <section className="hub-operation-panel" aria-label={t('operations.title')} data-expanded={expanded}>
    <button type="button" className="operation-toggle" ref={toggle} aria-controls={listId}
      aria-expanded={expanded} aria-label={[toggleLabel, countLabel, problemCount ? problemLabel : ''].filter(Boolean).join('. ')}
      title={toggleLabel}
      onClick={() => { setSelected(undefined); setExpanded(value => !value); }}>
      <span aria-hidden="true" className="operation-chevron">{expanded ? '›' : '‹'}</span>
      {expanded && <span className="operation-title">{t('operations.title')}</span>}
      <span className="operation-count" aria-label={countLabel} title={countLabel}>{rows.size}</span>
      {problemCount > 0 && <span className="operation-problems" aria-label={problemLabel} title={problemLabel}>!</span>}
    </button>
    <ul id={listId} className="operation-list" hidden={!expanded}>
      {Array.from(rows.values(), row => <li key={row.id} data-operation-id={row.id} data-status={row.status}>
        <div className="operation-name">{tr(row.name)}</div>
        <div className="operation-target" title={row.target}>{row.target}</div>
        <div className="operation-state">
          <span>{tr(row.label)}</span>
          {row.status === 'problem' && <button type="button" aria-expanded={selected?.id === row.id}
            onClick={event => selected?.id === row.id
              ? closeDetail(false) : setSelected({ id: row.id, opener: event.currentTarget })}>
            {t('operations.viewLog')}
          </button>}
        </div>
        {row.status === 'problem' && selected?.id === row.id &&
          <OperationDetail detail={tr(row.detail)} onClose={() => closeDetail(false)} onDismiss={() => closeDetail(true)} />}
      </li>)}
    </ul>
  </section>;
}

function OperationDetail({ detail, onClose, onDismiss }: {
  detail: string; onClose: () => void; onDismiss: () => void;
}) {
  const { t } = useHubTranslation();
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { close.current?.focus({ preventScroll: true }); }, []);

  return <div className="operation-detail" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <div className="operation-detail-actions">
      <button type="button" ref={close} onClick={onClose}>{t('operations.closeLog')}</button>
      <button type="button" onClick={async () => {
        try {
          if (isTauri()) await writeText(detail);
          else await navigator.clipboard.writeText(detail);
          setCopy('ok');
        } catch { setCopy('failed'); }
      }}>{t('operations.copy')}</button>
      <button type="button" onClick={onDismiss}>{t('operations.dismiss')}</button>
    </div>
    {copy && <p role="status">{t(copy === 'ok' ? 'operations.copied' : 'preview.copyFailed')}</p>}
    <pre tabIndex={0}>{detail}</pre>
  </div>;
}
