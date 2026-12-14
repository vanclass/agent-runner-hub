import { useEffect, useState } from 'react';
import { HubDialog } from '../HubDialog';
import { t } from '../i18n';
import { inspectProcesses, processTree, type ProcessTab, type Row } from './snapshot';
import './processManagement.css';

export type { ProcessTab };

function reading(metric: Row['cpu'], unit: '%' | 'MiB') {
  if (metric.value === null) return t('processManagement.unavailable');
  const value = unit === '%' ? metric.value : metric.value / 1048576;
  const amount = value > 0 && value < 0.05 ? '<0.1' : value.toFixed(1);
  return <>{metric.partial && <small>{t('processManagement.partial')} </small>}{amount}{unit === '%' ? '%' : ' MiB'}</>;
}

function ProcessRow({ row, depth = 0 }: { row: Row; depth?: number }) {
  const [expanded, setExpanded] = useState(depth === 0 || row.key === 'pool');
  const branch = row.children.length > 0;
  return <>
    <tr data-process={row.key} className={row.pid ? 'process-leaf' : 'process-group'}>
      <th scope="row" style={{ paddingInlineStart: 8 + depth * 18 }}>
        {branch ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>{row.label}
        </button> : <span>{row.label}</span>}
      </th>
      <td>{row.pid}</td>
      <td>{reading(row.cpu, '%')}</td>
      <td>{reading(row.memory, 'MiB')}</td>
    </tr>
    {expanded && row.children.map(child => <ProcessRow key={child.key} row={child} depth={depth + 1} />)}
  </>;
}

export function ProcessManagement({ tabs, onClose }: { tabs: readonly ProcessTab[]; onClose: () => void }) {
  const [request, setRequest] = useState(0);
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof inspectProcesses>>>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let active = true;
    inspectProcesses().then(result => {
      if (!active) return;
      setSnapshot(result);
      setStatus('ready');
    }, () => {
      if (!active) return;
      setSnapshot(undefined);
      setStatus('error');
    });
    return () => { active = false; };
  }, [request]);

  return <HubDialog className="process-management" title={t('processManagement.title')} onClose={onClose}>
    <div className="process-actions">
      <span role="status">{status !== 'ready' && t(status === 'loading' ? 'processManagement.loading' : 'processManagement.error')}</span>
      <button type="button" disabled={status === 'loading'} onClick={() => {
        setStatus('loading');
        setRequest(n => n + 1);
      }}>{t('processManagement.refresh')}</button>
    </div>
    <div className="process-table" aria-busy={status === 'loading'}>
      {snapshot && <table>
        <thead><tr>
          <th>{t('processManagement.process')}</th><th>{t('processManagement.pid')}</th>
          <th>{t('processManagement.cpu')}</th><th>{t('processManagement.memory')}</th>
        </tr></thead>
        <tbody><ProcessRow row={processTree(snapshot, tabs)} /></tbody>
      </table>}
    </div>
    <p>{t('processManagement.note')}</p>
  </HubDialog>;
}
