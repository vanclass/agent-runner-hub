import { useId, useState, type ReactNode } from 'react';
import { usePin, useProcessDisplay } from './window';
import { t } from '../i18n';
import { processTree, type Row } from './snapshot';
import { useProcessMonitor } from './monitor';
import './processManagement.css';

function reading(metric: Row['cpu'], unit: '%' | 'MiB') {
  if (metric.value === null) return t('processManagement.unavailable');
  const value = unit === '%' ? metric.value : metric.value / 1048576;
  const amount = value > 0 && value < 0.05 ? '<0.1' : value.toFixed(1);
  return <>{metric.partial && <small>{t('processManagement.partial')} </small>}{amount}{unit === '%' ? '%' : ' MiB'}</>;
}

function ProcessRow({ row, totalMemory, depth, expanded, toggle }: {
  row: Row; totalMemory: number | null; depth: number; expanded: boolean; toggle: () => void;
}) {
  const share = depth === 0 && totalMemory && row.memory.value ? row.memory.value / totalMemory : 0;
  const branch = row.pid === undefined;
  return (
    <tr data-process={row.key} className={depth === 0 ? 'process-peer' : row.pid ? 'process-leaf' : 'process-group'}>
      <th scope="row" style={{ paddingInlineStart: 8 + depth * 18 }}>
        {branch ? <button type="button" aria-expanded={row.children.length ? expanded : undefined}
          aria-disabled={!row.children.length} onClick={row.children.length ? toggle : undefined}>
          <span aria-hidden="true">{row.children.length ? (expanded ? '▾' : '▸') : null}</span>{row.label}
        </button> : <span>{row.label}</span>}
      </th>
      <td>{row.pid}</td>
      <td>{reading(row.cpu, '%')}</td>
      <td>
        {reading(row.memory, 'MiB')}
        {share > 0 && <span className="memory-share" aria-hidden="true">
          <span style={{ width: `${share * 100}%` }} />
        </span>}
      </td>
    </tr>
  );
}

function MetricHeading({ label, help }: { label: string; help: string }) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  return <dt>
    <button type="button" aria-describedby={id}
      onPointerEnter={() => setDismissed(false)} onFocus={() => setDismissed(false)}
      onClick={() => setDismissed(false)}
      onKeyDown={event => { if (event.key === 'Escape') setDismissed(true); }}>
      {label}<span aria-hidden="true">?</span>
    </button>
    <span role="tooltip" id={id} hidden={dismissed}>{help}</span>
  </dt>;
}

export function ProcessManagement({ generation }: { generation: string }) {
  const { snapshot, error, activity } = useProcessMonitor(generation);
  const { display, failed } = useProcessDisplay(activity);
  const pin = usePin();
  const [expanded, setExpanded] = useState(() => new Set(['hub', 'pool']));

  const total = snapshot && processTree(snapshot, display?.tabs ?? []);
  const resident = snapshot?.memoryKind === 'resident';
  const memoryLabel = t(resident ? 'processManagement.resident' : 'processManagement.privateWorkingSet');
  const busy = !snapshot && !error;
  const rows: ReactNode[] = [];
  function append(row: Row, depth: number) {
    const open = expanded.has(row.key);
    function toggle() {
      setExpanded(previous => {
        const next = new Set(previous);
        if (previous.has(row.key)) next.delete(row.key);
        else next.add(row.key);
        return next;
      });
    }
    rows.push(<ProcessRow key={row.key} row={row} depth={depth} expanded={open}
      toggle={toggle} totalMemory={total?.memory.value ?? null} />);
    if (open) row.children.forEach(child => append(child, depth + 1));
  }
  total?.children.forEach(row => append(row, 0));
  const label = t('processManagement.pin');
  return <main className="hub process-management" data-theme={display?.theme}>
    <header>
      <h1>{t('processManagement.title')}</h1>
      <button type="button" title={label} aria-label={label} aria-pressed={pin.pinned}
        disabled={pin.pending} onClick={pin.toggle}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor"
          strokeWidth="2" strokeLinejoin="round" fill={pin.pinned ? 'currentColor' : 'none'}>
          <path d="M7 3h10l-1 9 4 4H4l4-4zM12 16v6" />
        </svg>
        {label}
        {pin.pinned && <span aria-hidden="true">✓</span>}
      </button>
    </header>
    {pin.failed && <div role="alert" className="process-error">{t('processManagement.pinError')}</div>}
    {failed && <div role="alert" className="process-error">{t('processManagement.displayError')}</div>}
    <div className="process-actions">
      {total ? <dl className="process-summary" aria-label={total.label}>
        <div>
          <MetricHeading label={total.label + ' · ' + t('processManagement.cpu')}
            help={t('processManagement.cpuHelp')} />
          <dd>{reading(total.cpu, '%')}</dd>
        </div>
        <div>
          <MetricHeading label={total.label + ' · ' + memoryLabel}
            help={t(resident ? 'processManagement.residentNote' : 'processManagement.note')} />
          <dd>{reading(total.memory, 'MiB')}</dd>
        </div>
      </dl> : busy && <span role="status" className="process-busy">{t('processManagement.loading')}</span>}
    </div>
    <div className="process-table" aria-busy={busy}>
      {total && <table>
        <thead><tr>
          <th>{t('processManagement.process')}</th><th>{t('processManagement.pid')}</th>
          <th>{t('processManagement.cpu')}</th><th>{memoryLabel}</th>
        </tr></thead>
        <tbody>{rows}</tbody>
      </table>}
    </div>
    <div role="status" className="process-error process-status">
      {error && t(snapshot ? 'processManagement.stale' : 'processManagement.error')}
    </div>
  </main>;
}
