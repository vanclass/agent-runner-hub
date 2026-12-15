import { useEffect, useRef, useState } from 'react';
import { HubDialog } from '../HubDialog';
import { t } from '../i18n';
import { monitorProcesses, processTree, type Snapshot, type ProcessTab, type Row } from './snapshot';
import './processManagement.css';

export type { ProcessTab };

function reading(metric: Row['cpu'], unit: '%' | 'MiB') {
  if (metric.value === null) return t('processManagement.unavailable');
  const value = unit === '%' ? metric.value : metric.value / 1048576;
  const amount = value > 0 && value < 0.05 ? '<0.1' : value.toFixed(1);
  return <>{metric.partial && <small>{t('processManagement.partial')} </small>}{amount}{unit === '%' ? '%' : ' MiB'}</>;
}

function ProcessRow({ row, totalMemory, depth = 0 }: { row: Row; totalMemory: number | null; depth?: number }) {
  const [expanded, setExpanded] = useState(row.key === 'hub' || row.key === 'pool');
  const share = depth === 0 && totalMemory && row.memory.value ? row.memory.value / totalMemory : 0;
  const branch = row.children.length > 0;
  return <>
    <tr data-process={row.key} className={depth === 0 ? 'process-peer' : row.pid ? 'process-leaf' : 'process-group'}>
      <th scope="row" style={{ paddingInlineStart: 8 + depth * 18 }}>
        {branch ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>{row.label}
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
    {expanded && row.children.map(child =>
      <ProcessRow key={child.key} row={child} totalMemory={totalMemory} depth={depth + 1} />)}
  </>;
}

export function ProcessManagement({ tabs, onClose }: { tabs: readonly ProcessTab[]; onClose: () => void }) {
  const refresh = useRef<() => void>(() => {});
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const monitor = monitorProcesses();
    let active = true;
    let timer: number | undefined;
    function load(opening = false) {
      setStatus('loading');
      monitor.sample().then(result => {
        if (!active || !result) return;
        setSnapshot(result);
        if (opening && result.native.cpu === null) {
          timer = window.setTimeout(() => load(), 300);
        } else {
          setStatus('ready');
        }
      }, () => {
        if (!active) return;
        setSnapshot(undefined);
        setStatus('error');
      });
    }
    refresh.current = load;
    load(true);
    return () => {
      active = false;
      window.clearTimeout(timer);
      monitor.close();
    };
  }, []);

  const total = snapshot && processTree(snapshot, tabs);
  const resident = snapshot?.memoryKind === 'resident';
  const memoryLabel = t(resident ? 'processManagement.resident' : 'processManagement.privateWorkingSet');
  const busy = status === 'loading';
  return <HubDialog className="process-management" title={t('processManagement.title')} onClose={onClose}>
    <div className="process-actions">
      {total ? <dl className="process-summary" aria-label={total.label}>
        <div><dt>{total.label} · {t('processManagement.cpu')}</dt><dd>{reading(total.cpu, '%')}</dd></div>
        <div><dt>{total.label} · {memoryLabel}</dt><dd>{reading(total.memory, 'MiB')}</dd></div>
      </dl> : <span role="status" className={busy ? 'process-busy' : 'process-error'}>
        {t(busy ? 'processManagement.loading' : 'processManagement.error')}
      </span>}
      <button type="button" disabled={status === 'loading'} onClick={() => refresh.current()}>
        <span className={busy && total ? 'process-busy' : undefined} role="status"
          aria-label={busy && total ? t('processManagement.loading') : undefined}>
          {t('processManagement.refresh')}
        </span>
      </button>
    </div>
    <div className="process-table" aria-busy={busy}>
      {total && <table>
        <thead><tr>
          <th>{t('processManagement.process')}</th><th>{t('processManagement.pid')}</th>
          <th>{t('processManagement.cpu')}</th><th>{memoryLabel}</th>
        </tr></thead>
        <tbody>{total.children.map(row =>
          <ProcessRow key={row.key} row={row} totalMemory={total.memory.value} />)}</tbody>
      </table>}
    </div>
    <p>{t(resident ? 'processManagement.residentNote' : 'processManagement.note')}</p>
  </HubDialog>;
}
