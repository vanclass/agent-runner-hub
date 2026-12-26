import { useState } from 'react';
import { asRecord, registrationCompletion } from './projectManagementResults';
import { ManagementLog } from './ManagementLog';
import { useHubTranslation } from './i18n';
import { copyManagementText, DiagnosticDetails, distinctDiagnostics, evidenceText, PresentationDiagnostics, ResultEvidence } from './ProjectDiagnostic';
import { elapsedLabel, operationDiagnostic, operationLabel, operationPresentationDiagnostics,
  operationResultEvidence, outcomeLabel, progressLabel, readableLabel } from './ProjectOperationDetails';
import type { Json, ManagementEvent, Operation } from './projectManagement';

function EventEvidence({ value, label }: { value?: Json; label: string }) {
  return value != null && evidenceText(value) ? <details>
    <summary>{label}</summary>
    <ResultEvidence value={value} />
  </details> : null;
}

type Row = { key: string; operation: Operation; events: ManagementEvent[] };
export function ProjectManagementLog({ row, visible, shown, onShow }: {
  visible: boolean; row?: Row; shown: boolean; onShow: (shown: boolean) => void;
}) {
  const { t } = useHubTranslation();
  const [copy, setCopy] = useState<{ key: string; status: 'ok' | 'failed' }>();
  const describe = (item: Operation) =>
    [item.project, operationLabel(item.operation, t)].filter(Boolean).join(' · ');
  const operation = row?.operation;
  const events = row?.events.length ? row.events : [operation?.last_progress, operation?.last_checkpoint]
    .filter((item): item is ManagementEvent => item != null);
  const lines = events.map(event => ({ event, time: event.elapsed_seconds == null ? '' : elapsedLabel(event.elapsed_seconds),
    label: progressLabel(event, t) }));
  const outcome = operation && (operation.outcome ?? operation.state);
  const diagnostic = operation && operationDiagnostic(operation, events);
  const presentation = operation ? operationPresentationDiagnostics(operation) : [];
  const result = operation && operationResultEvidence(operation);
  const fields = asRecord(result);
  const identity = operation?.project || registrationCompletion(operation)?.project_id ||
    [fields.project_identity, fields.project_id, fields.target_project].find(value => typeof value === 'string');
  const title = operation && [identity, operationLabel(operation.operation, t)].filter(Boolean).join(' · ');
  const evidence = operation?.evidence?.filter(item => item.boundary !== 'presentation_diagnostic');
  return <ManagementLog className="project-log" label={t('project.log')} visible={visible}
    shown={shown} onShow={onShow} minimum={120} reserve={260}
    summary={<>
      {operation && outcome && <span className="management-latest" data-log-operation={operation.request_id}>
        <span title={title}>{title}</span>
        <span className="management-status" data-status={outcome}>{outcomeLabel(outcome, t)}</span>
      </span>}
      {shown && copy && copy.key === row?.key &&
        <span role="status">{t(copy.status === 'ok' ? 'project.copied' : 'preview.copyFailed')}</span>}
      {shown && <button type="button" className="log-copy" disabled={!row}
        aria-label={t('project.copy')} title={t('project.copy')} onClick={() => {
          if (!row || !operation) return;
          const text = [describe(operation), outcomeLabel(operation.outcome ?? operation.state, t),
            ...lines.flatMap(({ event, time, label }, index) => [
              [time, index === lines.length - 1 ? '└─' : '├─', label].filter(Boolean).join(' '),
              event.evidence != null ? evidenceText(event.evidence) : '',
            ]), ...[operation.diagnostic, ...presentation, result, operation.recovery]
              .map(value => value == null ? '' : evidenceText(value))].filter(Boolean).join('\n');
          void copyManagementText(text).then(() => setCopy({ key: row.key, status: 'ok' }),
            () => setCopy({ key: row.key, status: 'failed' }));
        }}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="5.5" y="5.5" width="8" height="9" rx="1.4" />
          <path d="M3.5 10.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v1" />
        </svg>
      </button>}
    </>}>
      {!operation && <p>{t('project.noOperations')}</p>}
      {operation && <div key={row?.key}>
        {!!lines.length && <table className="management-table" aria-label={t('project.log')}>
          <thead><tr>
            <th scope="col">{t('project.logElapsed')}</th>
            <th scope="col">{t('project.logStage')}</th>
            <th scope="col">{t('project.logContent')}</th>
          </tr></thead>
          <tbody>{lines.map(({ event, time, label }, index) => {
            const type = event.event === 'progress' ? t('project.progress')
              : event.event === 'checkpoint' ? t('project.checkpoint')
              : event.event === 'completion' ? t('project.completion') : outcomeLabel(event.event, t);
            const stage = event.stage && readableLabel(event.stage);
            const separate = stage && (event.message || event.label || event.labels?.length) && stage !== label;
            const content = label === type || label === event.event || label === diagnostic?.actual_result
              ? undefined : label;
            const [issue] = distinctDiagnostics([event.diagnostic], [diagnostic, ...presentation]);
            return <tr key={index} data-event={event.event}>
              <td>{time && <time>{time}</time>}</td>
              <td>{type}{separate && stage !== type && <div>{stage}</div>}</td>
              <td>{content}
                {event.next_action && event.next_action !== diagnostic?.recommended_next_action &&
                  event.next_action !== issue?.recommended_next_action &&
                  <div>{t('project.nextAction')} · {event.next_action}</div>}
                <EventEvidence value={event.evidence} label={t('project.evidence')} />
                {issue && <DiagnosticDetails diagnostic={issue} />}
              </td>
            </tr>;
          })}</tbody>
        </table>}
        {diagnostic && <DiagnosticDetails diagnostic={diagnostic} />}
        <PresentationDiagnostics items={presentation} />
        {result != null && (!diagnostic || evidenceText(result) !== evidenceText(diagnostic)) &&
          <EventEvidence value={result} label={t('project.result')} />}
        <EventEvidence label={t('project.evidence')} value={{
          completed_effect_ids: operation.completed_effect_ids ?? [],
          remaining_effect_ids: operation.remaining_effect_ids ?? [],
        }} />
        <EventEvidence value={operation.remaining} label={t('project.recovery')} />
        <EventEvidence value={operation.recovery} label={t('project.recovery')} />
        {evidence?.map(({ boundary, payload }, index) =>
          <EventEvidence key={index} value={payload} label={readableLabel(boundary)} />)}
      </div>}
  </ManagementLog>;
}

