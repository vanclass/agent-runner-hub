import { useEffect, useId, useState, type ReactNode } from 'react';
import { usePin, useProcessDisplay } from './window';
import { t } from '../i18n';
import { processTree, type Row, type System } from './snapshot';
import { CpuReading, MemoryReading } from './readings';
import { useProcessMonitor } from './monitor';
import './processManagement.css';

function ProcessRow({ row, capacity, depth, expanded, toggle }: {
  row: Row; capacity: number | null; depth: number; expanded: boolean; toggle: () => void;
}) {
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
      <td><CpuReading metric={row.cpu} /></td>
      <td><MemoryReading metric={row.memory} capacity={capacity} /></td>
    </tr>
  );
}

type Metric = 'cpu' | 'memory';

function MetricSummary({ total, system, resident }: { total: Row; system: System; resident: boolean }) {
  const id = useId();
  const [focused, setFocused] = useState<Metric | null>(null);
  const [hovered, setHovered] = useState<Metric | null>(null);
  const active = hovered ?? focused;

  useEffect(() => {
    if (!active) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setFocused(null);
      setHovered(null);
    }
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [active]);

  function card(metric: Metric, label: string, help: string, pc: ReactNode, family: ReactNode) {
    const description = id + metric;
    return <section className="process-metric" aria-labelledby={description + '-title'}>
      <div className="metric-heading" onPointerEnter={() => setHovered(metric)} onPointerLeave={() => setHovered(null)}>
        <h2 id={description + '-title'}>
          <button type="button" aria-describedby={description}
            onFocus={() => {
              setFocused(metric);
              if (hovered !== metric) setHovered(null);
            }}
            onBlur={() => setFocused(null)}
            onClick={event => {
              if (event.currentTarget.matches(':focus')) setFocused(metric);
              else setHovered(metric);
            }}>
            {label}<span aria-hidden="true">?</span>
          </button>
        </h2>
        <span role="tooltip" id={description} hidden={active !== metric}>{help}</span>
      </div>
      <dl>
        <div><dt>{t('processManagement.pcTotal')}</dt><dd>{pc}</dd></div>
        <div className="hub-family"><dt>{total.label}</dt><dd>{family}</dd></div>
      </dl>
    </section>;
  }

  const capacity = system.memoryCapacity;
  return <div className="process-summary">
    {card('cpu', t('processManagement.cpu'), t('processManagement.cpuHelp'),
      <CpuReading metric={{ value: system.cpu, partial: false }} />, <CpuReading metric={total.cpu} />)}
    {card('memory', t('processManagement.memory'), t(resident ? 'processManagement.residentNote' : 'processManagement.note'),
      <MemoryReading metric={{ value: system.memoryUsed, partial: false }} capacity={capacity} />,
      <MemoryReading metric={total.memory} capacity={capacity} />)}
  </div>;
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
      toggle={toggle} capacity={snapshot?.system.memoryCapacity ?? null} />);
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
      {snapshot && total ? <MetricSummary total={total} system={snapshot.system} resident={resident} />
        : busy && <span role="status" className="process-busy">{t('processManagement.loading')}</span>}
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
