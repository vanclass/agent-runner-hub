import { Component, createRef, useEffect, useId, useState, type ReactNode } from 'react';
import { processIntervals, type ProcessView } from '../preferences';
import { usePin, useProcessDisplay } from './window';
import { t } from '../i18n';
import { processTree, type Row, type System } from './snapshot';
import { CpuReading, MemoryReading } from './readings';
import { useProcessMonitor } from './monitor';
import { ProcessDetails } from './details';
import './processManagement.css';

function ProcessRow({ row, capacity, depth, expanded, toggle, details }: {
  row: Row; capacity: number | null; depth: number; expanded: boolean; toggle: () => void; details: string;
}) {
  const branch = row.pid === undefined;
  const tag = row.tag && <small className="process-tag">{row.tag}</small>;
  let name;
  if (branch) {
    name = <button type="button" aria-expanded={row.children.length ? expanded : undefined}
      aria-disabled={!row.children.length} onClick={row.children.length ? toggle : undefined}>
      <span aria-hidden="true">{row.children.length ? (expanded ? '▾' : '▸') : null}</span>{row.label}{tag}
    </button>;
  } else if (row.created !== undefined) {
    // A process with a creation identity offers details on demand.
    name = <button type="button" className="process-name" aria-expanded={expanded}
      aria-controls={expanded ? details : undefined} onClick={toggle}>{row.label}{tag}</button>;
  } else name = <span>{row.label}{tag}</span>;
  return (
    <tr data-process={row.key} className={depth === 0 ? 'process-peer' : row.pid ? 'process-leaf' : 'process-group'}>
      <th scope="row" style={{ paddingInlineStart: 8 + depth * 18 }}>{name}</th>
      <td>{row.pid}</td>
      <td><CpuReading metric={row.cpu} /></td>
      <td><MemoryReading metric={row.memory} capacity={capacity} /></td>
    </tr>
  );
}

type Metric = 'cpu' | 'memory';

function siblings(rows: Row[], { metric, direction }: ProcessView) {
  if (!metric) return rows;
  return [...rows].sort((a, b) => {
    // A verified root stays ahead of the processes that support it.
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const left = a[metric].value;
    const right = b[metric].value;
    if (left === right) return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return direction === 'ascending' ? left - right : right - left;
  });
}

type TableProps = { children: ReactNode; sort: string };
class ProcessTable extends Component<TableProps> {
  private table = createRef<HTMLTableElement>();

  // Capture before React moves keyed nodes. A DOM move can blur a retained button.
  getSnapshotBeforeUpdate(previous: TableProps) {
    const table = this.table.current!;
    const viewport = table.parentElement!;
    const focus = document.activeElement;
    const button = focus instanceof HTMLButtonElement && table.tBodies[0].contains(focus) ? focus : null;
    const top = table.tHead!.getBoundingClientRect().bottom;
    const bottom = viewport.getBoundingClientRect().bottom;
    const anchors = [];
    if (previous.sort === this.props.sort && (viewport.scrollTop || button)) {
      for (const row of Array.from(table.tBodies[0].rows)) {
        const rect = row.getBoundingClientRect();
        if (rect.top >= bottom) break;
        if (rect.bottom <= top) continue;
        const anchor = { row, y: rect.top };
        if (button && row.contains(button)) anchors.unshift(anchor);
        else anchors.push(anchor);
      }
    }
    return { anchors, button };
  }

  componentDidUpdate(_: TableProps, __: unknown, snapshot: ReturnType<ProcessTable['getSnapshotBeforeUpdate']>) {
    const { anchors, button } = snapshot;
    const anchor = anchors.find(item => item.row.isConnected);
    if (button && document.activeElement !== button) {
      const target = button.isConnected ? button : anchor?.row.querySelector('button')
        ?? this.table.current!.querySelector('button');
      target?.focus({ preventScroll: true });
    }
    if (anchor) {
      this.table.current!.parentElement!.scrollTop += anchor.row.getBoundingClientRect().top - anchor.y;
    }
  }

  render() {
    return <table ref={this.table}>{this.props.children}</table>;
  }
}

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
  const { snapshot, error, activity, setIntervalMs } = useProcessMonitor(generation);
  const { display, failed, settings, change } = useProcessDisplay(activity);
  useEffect(() => setIntervalMs.current(settings.interval), [setIntervalMs, settings.interval]);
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
    const details = `${generation}-details-${row.key}`;
    rows.push(<ProcessRow key={row.key} row={row} depth={depth} expanded={open} details={details}
      toggle={toggle} capacity={snapshot?.system.memoryCapacity ?? null} />);
    if (open && row.pid !== undefined && row.created !== undefined) {
      rows.push(<ProcessDetails key={details} id={details} generation={generation} pid={row.pid} created={row.created} />);
    }
    if (open) siblings(row.children, settings).forEach(child => append(child, depth + 1));
  }
  if (total) siblings(total.children, settings).forEach(row => append(row, 0));

  function header(metric: Metric, title: string) {
    const direction = settings.metric === metric ? settings.direction : undefined;
    return <th scope="col" aria-sort={direction}>
      <button type="button" onClick={() => change({ ...settings, metric,
        direction: direction === 'descending' ? 'ascending' : 'descending' })}>
        {title}<span aria-hidden="true">{direction === 'descending' ? '↓' : direction ? '↑' : '↕'}</span>
      </button>
    </th>;
  }
  const label = t('processManagement.pin');
  return <main className="hub process-management" aria-label={t('processManagement.title')} data-theme={display?.theme}>
    <header>
      <label>{t('processManagement.refresh')}
        <select value={settings.interval} onChange={event => {
          const interval = processIntervals.find(ms => ms === Number(event.target.value));
          if (interval) change({ ...settings, interval });
        }}>
          {processIntervals.map(ms => <option key={ms} value={ms}>{t('processManagement.interval', { ms })}</option>)}
        </select>
      </label>
      <button type="button" title={label} aria-label={label} aria-pressed={pin.pinned}
        disabled={pin.pending} onClick={pin.toggle}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor"
          strokeWidth="2" strokeLinejoin="round" fill={pin.pinned ? 'currentColor' : 'none'}>
          <path d="M7 3h10l-1 9 4 4H4l4-4zM12 16v6" />
        </svg>
      </button>
    </header>
    {pin.failed && <div role="alert" className="process-error">{t('processManagement.pinError')}</div>}
    {failed && <div role="alert" className="process-error">{t('processManagement.displayError')}</div>}
    <div className="process-actions">
      {snapshot && total ? <MetricSummary total={total} system={snapshot.system} resident={resident} />
        : busy && <span role="status" className="process-busy">{t('processManagement.loading')}</span>}
    </div>
    <div className="process-table" aria-busy={busy}>
      {total && <ProcessTable sort={String(settings.metric) + settings.direction}>
        <thead><tr>
          <th>{t('processManagement.process')}</th><th>{t('processManagement.pid')}</th>
          {header('cpu', t('processManagement.cpu'))}{header('memory', memoryLabel)}
        </tr></thead>
        <tbody>{rows}</tbody>
      </ProcessTable>}
    </div>
    <div role="status" className="process-error process-status">
      {error && t(snapshot ? 'processManagement.stale' : 'processManagement.error')}
    </div>
  </main>;
}
