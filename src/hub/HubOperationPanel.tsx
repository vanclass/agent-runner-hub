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
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<{ id: string; opener: HTMLButtonElement }>();
  const toggle = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const problemCount = Array.from(rows.values()).filter(row => row.status === 'problem' || row.detail).length;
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
      {problemCount > 0 && <span className="operation-problems" aria-hidden="true" title={problemLabel}>!{problemCount}</span>}
    </button>
    <ul id={listId} className="operation-list" hidden={!expanded}>
      {Array.from(rows.values(), row => {
        const open = selected?.id === row.id;
        const label = tr(row.label);
        const target = tr(row.target);
        return <li key={row.id} data-operation-id={row.id} data-status={row.status} onKeyDown={event => {
          if (open && event.key === 'Escape') {
            event.stopPropagation();
            closeDetail(false);
          }
        }}>
          <button type="button" className="operation-row" aria-expanded={open}
            title={row.fullTarget ?? target} onClick={event => open
              ? closeDetail(false) : setSelected({ id: row.id, opener: event.currentTarget })}>
            <span className="operation-icon" role="img" aria-label={label}>
              {row.status === 'problem' && <span aria-hidden="true">⚠</span>}
              {row.status === 'decision' && <span aria-hidden="true">?</span>}
            </span>
            <span className="operation-name">{tr(row.name)}</span>
            <span className="operation-target">{target}</span>
          </button>
          {open && <div className="operation-detail">
            <div className="operation-full-target">{row.fullTarget ?? target}</div>
            <div className="operation-state">{label}</div>
            {row.progress && <OperationProgress {...row.progress} />}
            {row.facts?.map((fact, index) => <div key={index}>{tr(fact)}</div>)}
            {row.cancel && <div className="operation-detail-actions">
              <button type="button" onClick={row.cancel.run}>{tr(row.cancel.label)}</button>
            </div>}
            {(row.detail || row.status === 'problem') &&
              <OperationDiagnostic detail={tr(row.detail)} onClose={() => closeDetail(false)}
                onDismiss={row.status === 'problem' ? () => closeDetail(true) : undefined} />}
          </div>}
        </li>;
      })}
    </ul>
  </section>;
}

function OperationProgress({ completed, total }: NonNullable<HubOperation['progress']>) {
  const { t } = useHubTranslation();
  if (completed == null && total == null) return null;
  const label = completed == null ? t('operations.total', { total })
    : total == null ? t('operations.completed', { completed })
    : t('operations.progress', { completed, total });
  return <div className="operation-progress">
    <span>{label}</span>
    {completed != null && total != null && total > 0 && completed >= 0 && completed <= total &&
      <progress aria-label={label} value={completed} max={total} />}
  </div>;
}

function OperationDiagnostic({ detail, onClose, onDismiss }: {
  detail: string; onClose: () => void; onDismiss?: () => void;
}) {
  const { t } = useHubTranslation();
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  const close = useRef<HTMLButtonElement>(null);
  const terminal = !!onDismiss;
  useLayoutEffect(() => { if (terminal) close.current?.focus({ preventScroll: true }); }, [terminal]);

  return <>
    <div className="operation-detail-actions">
      <button type="button" ref={close} onClick={onClose}>{t('operations.closeLog')}</button>
      {detail && <button type="button" onClick={async () => {
        try {
          if (isTauri()) await writeText(detail);
          else await navigator.clipboard.writeText(detail);
          setCopy('ok');
        } catch { setCopy('failed'); }
      }}>{t('operations.copy')}</button>}
      {onDismiss && <button type="button" onClick={onDismiss}>{t('operations.dismiss')}</button>}
    </div>
    {copy && <p role="status">{t(copy === 'ok' ? 'operations.copied' : 'preview.copyFailed')}</p>}
    {detail && <pre tabIndex={0}>{detail}</pre>}
  </>;
}
