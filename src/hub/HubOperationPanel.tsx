import { useId, useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { operationHasProblem, summarizeOperationGroup, type HubOperation,
  type HubOperationEntry, type HubOperationGroup } from './HubOperations';
import { residualText } from './WorkloadDeletion';
import { useHubTranslation } from './i18n';
import type { ExternalUsage } from './ExternalWorkPresentation';
import './hubOperationPanel.css';

type PanelProps = {
  rows: ReadonlyMap<string, HubOperationEntry>;
  dismiss: (id: string) => void;
  focusWorkspace: () => void;
  externalUsage?: ExternalUsage;
};

export function HubOperationPanel({ rows, dismiss, focusWorkspace, externalUsage }: PanelProps) {
  const { t } = useHubTranslation();
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const focused = useRef<{ entry: string; row: string }>();
  const listId = useId();
  const problemCount = Array.from(rows.values()).filter(entry => 'children' in entry
    ? summarizeOperationGroup(entry).problem : operationHasProblem(entry)).length;
  const countLabel = t('operations.count', { count: rows.size });
  const problemLabel = t('operations.problems', { count: problemCount });
  const toggleLabel = t(expanded ? 'operations.collapse' : 'operations.expand');
  const usage = externalUsage && (rows.size || externalUsage.assigned || externalUsage.starting || externalUsage.idleWithLeases ||
    externalUsage.retiring || externalUsage.unavailable || externalUsage.waiting) ? externalUsage : undefined;
  const visible = !!rows.size || !!usage;
  const usageLabel = usage && t('operations.externalAssigned', { assigned: usage.assigned, capacity: usage.capacity });

  useLayoutEffect(() => {
    if (!visible) {
      if (focused.current) focusWorkspace();
      focused.current = undefined;
      setExpanded(false);
    } else if (focused.current && document.activeElement === document.body) {
      const { entry, row } = focused.current;
      const items = panel.current?.querySelectorAll<HTMLLIElement>('li[data-operation-id]');
      const opener = Array.from(items ?? []).find(item => item.dataset.operationId === row)
        ?? Array.from(items ?? []).find(item => item.dataset.operationId === entry);
      (opener?.querySelector('button') ?? toggle.current)?.focus({ preventScroll: true });
    }
  }, [rows, focusWorkspace, visible]);
  if (!visible) return null;

  return <section className="hub-operation-panel" ref={panel} aria-label={t('operations.title')} data-expanded={expanded}
    onFocusCapture={event => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-operation-id]');
      const entry = row?.parentElement?.closest<HTMLElement>('[data-operation-id]') ?? row;
      focused.current = { entry: entry?.dataset.operationId ?? '', row: row?.dataset.operationId ?? '' };
    }}
    onBlurCapture={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focused.current = undefined;
    }}>
    <button type="button" className="operation-toggle" ref={toggle} aria-controls={listId}
      aria-expanded={expanded} aria-label={[toggleLabel, countLabel, usageLabel, problemCount ? problemLabel : ''].filter(Boolean).join('. ')}
      title={toggleLabel}
      onClick={() => setExpanded(value => !value)}>
      <span aria-hidden="true" className="operation-chevron">{expanded ? '›' : '‹'}</span>
      {expanded && <span className="operation-title">{t('operations.title')}</span>}
      <span className="operation-count" aria-label={countLabel} title={countLabel}>{rows.size}</span>
      {usage && !expanded && <span className="operation-count" title={usageLabel}>{usage.assigned}/{usage.capacity}</span>}
      {problemCount > 0 && <span className="operation-problems" aria-hidden="true" title={problemLabel}>!{problemCount}</span>}
    </button>
    {expanded && usage && <ExternalWorkUsage usage={usage} />}
    <ul id={listId} className="operation-list" hidden={!expanded}>
      {Array.from(rows.values(), entry => 'children' in entry
        ? <OperationGroup key={entry.id} group={entry} dismiss={() => dismiss(entry.id)} />
        : <OperationRow key={entry.id} row={entry} dismiss={() => dismiss(entry.id)} />)}
    </ul>
  </section>;
}

function ExternalWorkUsage({ usage }: { usage: ExternalUsage }) {
  const { t } = useHubTranslation();
  const states = [
    usage.starting > 0 && t('operations.externalStarting', { count: usage.starting }),
    usage.idle > 0 && t('operations.externalIdle', { count: usage.idle }),
    usage.idleWithLeases > 0 && t('operations.externalLeased', { count: usage.idleWithLeases }),
    usage.retiring > 0 && t('operations.externalRetiring', { count: usage.retiring }),
    usage.unavailable > 0 && t('operations.externalUnavailable', { count: usage.unavailable }),
  ];
  return <div className="operation-usage">
    <div>{t('operations.externalAssigned', { assigned: usage.assigned, capacity: usage.capacity })}</div>
    <div>{t('operations.externalWaiting', { count: usage.waiting })}</div>
    {!!states.some(Boolean) && <div className="operation-counts">{states.filter(Boolean).map(label =>
      <span key={String(label)}>{label}</span>)}</div>}
  </div>;
}

function OperationRow({ row, dismiss }: { row: HubOperation; dismiss?: () => void }) {
  const { t, tr } = useHubTranslation();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); opener.current?.focus({ preventScroll: true }); };
  const label = tr(row.label);
  const inlineOutcome = row.inlineOutcome || row.cleanupOutcome === 'deletion_incomplete' || row.cleanupOutcome === 'partial';
  const diagnostic = [row.residuals && residualText({ unresolved: row.residuals }), tr(row.detail)]
    .filter(Boolean).join('\n\n');
  const target = tr(row.target);
  return <li data-operation-id={row.id} data-status={row.status} onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }}>
    <button type="button" className="operation-row" ref={opener} aria-expanded={open}
      title={row.fullTarget ?? target} onClick={() => setOpen(value => !value)}>
      <span className="operation-icon" role="img" aria-label={label}>
        {row.status === 'problem' && <span aria-hidden="true">⚠</span>}
        {row.status === 'decision' && <span aria-hidden="true">?</span>}
        {row.status === 'success' && <span aria-hidden="true">✓</span>}
        {row.status === 'cancelled' && <span aria-hidden="true">×</span>}
      </span>
      <span className="operation-name">{tr(row.name)}</span>
      <span className="operation-target">{target}</span>
      {(!dismiss || inlineOutcome) && <span className="operation-outcome" aria-hidden={row.inlineOutcome}>{label}</span>}
    </button>
    {open && <div className="operation-detail">
      <div className="operation-full-target">{row.fullTarget ?? target}</div>
      {!inlineOutcome && <div className="operation-state">{label}</div>}
      {row.retryDeletion && <div className="operation-detail-actions">
        <button type="button" onClick={row.retryDeletion}>{t('workloads.retryDeletion')}</button>
      </div>}
      {row.progress && <OperationProgress {...row.progress} />}
      {row.facts?.map((fact, index) => <div key={index}>{tr(fact)}</div>)}
      {row.cancel && <div className="operation-detail-actions">
        <button type="button" onClick={row.cancel.run}>{tr(row.cancel.label)}</button>
      </div>}
      {(row.detail || row.status === 'problem') &&
        <OperationDiagnostic detail={diagnostic} onClose={close}
          onDismiss={row.status === 'problem' ? dismiss : undefined} />}
    </div>}
  </li>;
}

function OperationGroup({ group, dismiss }: { group: HubOperationGroup; dismiss: () => void }) {
  const { t, tr } = useHubTranslation();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const { completed, total, status, problem, dismissible } = summarizeOperationGroup(group);
  const name = tr(group.name);
  const progress = t('operations.progress', { completed, total });
  return <li data-operation-id={group.id} data-status={status} onKeyDown={event => {
    if (!open || event.key !== 'Escape') return;
    event.stopPropagation();
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  }}>
    <button type="button" ref={opener} className="operation-row operation-group-row" aria-expanded={open}
      aria-controls={listId} aria-label={[name, progress, problem ? t('operations.problems', { count: 1 }) : '']
        .filter(Boolean).join('. ')} onClick={() => setOpen(value => !value)}>
      <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      <span className="operation-group-name">{name}</span>
      {problem && <span className="operation-problems" aria-hidden="true">!</span>}
      <span className="operation-target" title={progress}>{completed} / {total}</span>
    </button>
    <OperationGroupSummary group={group} />
    <ul id={listId} className="operation-children" hidden={!open}>
      {group.children.map(row => <OperationRow key={row.id} row={row} />)}
    </ul>
    {open && dismissible && <div className="operation-detail operation-detail-actions">
      <button type="button" onClick={dismiss}>{t('operations.dismiss')}</button>
    </div>}
  </li>;
}

export function OperationGroupSummary({ group }: { group: HubOperationGroup }) {
  const { t } = useHubTranslation();
  const { completed, total, counts } = summarizeOperationGroup(group);
  const states = [
    t('operations.groupCounts.running', { count: counts.running }),
    t('operations.groupCounts.pending', { count: counts.pending }),
    (counts.success > 0 || counts.deletionIncomplete > 0) && t('operations.groupCounts.success', { count: counts.success }),
    counts.deletionIncomplete > 0 && t('workloads.incompleteCount', { count: counts.deletionIncomplete }),
    (counts.problem > 0 || counts.deletionIncomplete > 0) && t('operations.groupCounts.problem', { count: counts.problem }),
    counts.cancelled > 0 && t('operations.groupCounts.cancelled', { count: counts.cancelled }),
    counts.uncertain > 0 && t('operations.groupCounts.uncertain', { count: counts.uncertain }),
    counts.decision > 0 && t('operations.groupCounts.decision', { count: counts.decision }),
  ];
  return <div className="operation-group-summary">
    <OperationProgress completed={completed} total={total} compact />
    <div className="operation-counts">{states.filter(Boolean).map(label => <span key={String(label)}>{label}</span>)}</div>
  </div>;
}

function OperationProgress({ completed, total, compact = false }: NonNullable<HubOperation['progress']> & { compact?: boolean }) {
  const { t } = useHubTranslation();
  if (completed == null && total == null) return null;
  const label = completed == null ? t('operations.total', { total })
    : total == null ? t('operations.completed', { completed })
    : t('operations.progress', { completed, total });
  return <div className="operation-progress">
    {!compact && <span>{label}</span>}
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
