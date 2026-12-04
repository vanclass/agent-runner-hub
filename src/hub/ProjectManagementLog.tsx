import { useRef, useState } from 'react';
import { useHubTranslation } from './i18n';
import { copyManagementText, DiagnosticDetails, evidenceText, ResultEvidence } from './ProjectDiagnostic';
import { elapsedLabel, operationLabel, outcomeLabel, progressLabel } from './ProjectOperationDetails';
import type { ManagementEvent, Operation } from './projectManagement';

type Row = { operation: Operation; events: ManagementEvent[] };
export function ProjectManagementLog({ rows, shown, onShow, selected, onSelect }: {
  rows: Row[]; shown: boolean; onShow: (shown: boolean) => void;
  selected?: string; onSelect: (id: string) => void;
}) {
  const { t } = useHubTranslation();
  const [height, setHeight] = useState(220);
  const [maximized, setMaximized] = useState(false);
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  const drag = useRef<{ y: number; height: number }>();
  const describe = (item: Operation) =>
    [item.project, operationLabel(item.operation, t)].filter(Boolean).join(' · ');
  const row = rows.find(item => item.operation.request_id === selected) ?? rows.at(-1);
  const operation = row?.operation;
  const events = row?.events.length ? row.events : [operation?.last_progress, operation?.last_checkpoint]
    .filter((item): item is ManagementEvent => item != null);
  const lines = events.map(event => ({ event, time: event.elapsed_seconds == null ? '' : elapsedLabel(event.elapsed_seconds),
    label: progressLabel(event, t) }));
  function resize(value: number) { setHeight(Math.max(120, Math.min(value, window.innerHeight - 160))); }
  return <section className="management-log" aria-label={t('project.log')}
    data-maximized={shown && maximized} style={shown && !maximized ? { height, maxHeight: '65vh' } : undefined}>
    {shown && !maximized && <div className="management-log-resize" tabIndex={0} role="separator"
      aria-label={t('project.resizeLog')} aria-orientation="horizontal" aria-valuenow={height}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          resize(height + (event.key === 'ArrowUp' ? 20 : -20));
        }
      }}
      onPointerDown={event => {
        drag.current = { y: event.clientY, height };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => { if (drag.current) resize(drag.current.height + drag.current.y - event.clientY); }}
      onLostPointerCapture={() => { drag.current = undefined; }} />}
    <header className="management-log-tools">
      <button type="button" aria-expanded={shown} aria-controls="management-log-body" onClick={() => onShow(!shown)}>
        {shown ? '▾' : '▸'} {t('project.log')}
      </button>
      {shown && <>
        <select aria-label={t('project.operationsMenu')} value={operation?.request_id ?? ''}
          onChange={event => { onSelect(event.target.value); setCopy(undefined); }}>
          {!rows.length && <option value="">{t('project.noOperations')}</option>}
          {rows.map(({ operation: item }) => <option key={item.request_id} value={item.request_id}>
            {describe(item)} · {outcomeLabel(item.outcome ?? item.state, t)}
          </option>)}
        </select>
        <button type="button" onClick={() => setMaximized(!maximized)}>
          {t(maximized ? 'project.restoreLog' : 'project.maximizeLog')}
        </button>
        <button type="button" disabled={!row} onClick={() => {
          if (!operation) return;
          const text = [describe(operation), outcomeLabel(operation.outcome ?? operation.state, t),
            ...lines.flatMap(({ event, time, label }, index) => [
              [time, index === lines.length - 1 ? '└─' : '├─', label].filter(Boolean).join(' '),
              event.evidence != null ? evidenceText(event.evidence) : '',
            ]), ...[operation.diagnostic, operation.result, operation.recovery]
              .map(value => value == null ? '' : evidenceText(value))].filter(Boolean).join('\n');
          void copyManagementText(text).then(() => setCopy('ok'), () => setCopy('failed'));
        }}>{t('project.copy')}</button>
        {copy && <span role="status">{t(copy === 'ok' ? 'project.copied' : 'preview.copyFailed')}</span>}
      </>}
    </header>
    <div id="management-log-body" className="management-log-body" hidden={!shown}>
      {operation && <strong data-log-operation={operation.request_id}>{describe(operation)} · {
        outcomeLabel(operation.outcome ?? operation.state, t)
      }</strong>}
      <ol>{lines.map(({ event, time, label }, index) => <li key={index} data-event={event.event}>
        <time>{time}</time><span>{label}</span>
        {event.evidence != null && <ResultEvidence value={event.evidence} />}
      </li>)}</ol>
      {operation?.diagnostic && <DiagnosticDetails key={operation.request_id} diagnostic={operation.diagnostic} />}
    </div>
  </section>;
}

