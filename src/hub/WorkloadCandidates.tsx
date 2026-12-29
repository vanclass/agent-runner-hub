import { useState } from 'react';
import { useHubTranslation } from './i18n';
import en from './locales/en.json';
import { Review } from './ProjectDiagnostic';
import type { Json } from './projectManagement';
import { record } from './runnerConfigContract';
import { CandidateEvidence } from './WorkloadDetails';
import { WorkloadStatus } from './WorkloadManagementLog';
import { actionDelivery, actionLabels, candidateStatus, identityKey, kindLabels, statusLabels,
  type Action, type Candidate, type Candidates, type InventoryRow, type Selector } from './workloadManagement';
import { useRecoveryDestination } from './RecoveryDestinationPicker';
import type { RecoveryDestination } from './workloadManagement';
import './workloadCandidates.css';
import './recoveryDestination.css';

function value(...items: unknown[]) {
  return items.find((item): item is string => typeof item === 'string' && !!item.trim());
}

function CandidateFacts({ item, history, language, multiple }: {
  item: Candidate; history?: InventoryRow; language: string; multiple: boolean;
}) {
  const { t } = useHubTranslation();
  const display = record(item.display) ? item.display : {};
  const reference = record(item.reference) ? item.reference : {};
  const selection = record(item.selection) ? item.selection : {};
  const origin = item.origin ?? history?.origin;
  const stage = value(display.lifecycle_stage, display.stage, display.disposition, display.lifecycle_status, history?.classification);
  const stageLabel = stage && (Object.hasOwn(en.workloads.stages, stage)
    ? t(`workloads.stages.${stage as keyof typeof en.workloads.stages}`)
    : Object.hasOwn(statusLabels, stage) ? t(statusLabels[stage]) : stage);
  const used = value(display.last_used, display.last_activity, history?.last_used);
  const date = used && new Date(used);
  const generation = value(display.worktree_name, reference.generation_id, reference.generation,
    reference.task_workload_id, reference.run_id, selection.candidate_id, selection.issue_run_id);
  return <dl className="candidate-facts">
    {origin?.project && <div><dt>{t('workloads.project')}</dt><dd>{origin.project}</dd></div>}
    {stage && <div><dt>{t('workloads.lifecycleStage')}</dt>
      <dd>{stageLabel}</dd></div>}
    {used && <div><dt>{t('workloads.lastUsed')}</dt><dd><time dateTime={used} title={used}>
      {date && Number.isFinite(date.getTime())
        ? date.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : used}
    </time></dd></div>}
    {multiple && generation && <div><dt>{t('workloads.identifier')}</dt>
      <dd title={generation}>{generation.length > 32 ? generation.slice(0, 12) + '…' + generation.slice(-12) : generation}</dd></div>}
  </dl>;
}

function Warnings({ warnings }: { warnings?: Json }) {
  if (!warnings || (typeof warnings === 'object' && !Object.keys(warnings).length)) return null;
  return <div className="workload-incomplete"><Review value={warnings} /></div>;
}

export function WorkloadCandidates({ action, target, label, result, history, language, ready, close, submit, background }: {
  background: boolean;
  action: Action; target: Selector; label: string; result: Candidates; history?: InventoryRow;
  language: string; ready: boolean; close: () => void;
  submit: (candidate: Candidate, label: string, destination?: RecoveryDestination) => void;
}) {
  const { t } = useHubTranslation();
  const [choice, setChoice] = useState<Candidate>();
  const options = result.rows.filter(item => item.workload && actionDelivery(action, item));
  const selected = options.length === 1 ? options[0] : choice;
  const single = action === 'recover' && !background && !!options.length;
  const targetTab = useRecoveryDestination(single ? selected : undefined);
  const exact = (item: Candidate) => item.workload && target.workload
    && identityKey(item.workload) === identityKey(target.workload);
  const itemLabel = (item: Candidate) => exact(item) ? label : item.title || item.workload?.identity || t('workloads.noTitle');
  const multiple = result.rows.length > 1;
  const id = target.workload?.identity;
  const match = result.rows.find(item => exact(item));
  const mode = match && record(match.display) && value(match.display.run_mode);
  const title = [language === 'ko' && history?.title_kr, history?.title, label, match?.title]
    .find(text => text && text !== id);

  return <>
    <div className="workload-candidate-options">
      <h3 className="workload-decision-label">{title || t('workloads.noTitle')}</h3>
      <div className="candidate-identity">
        {id && <span>{t('workloads.workloadId')} · {id}</span>}
        <span>{mode === 'pure-direct-run' ? t('workloads.pureDirect') : t(kindLabels[target.scope.kind])}</span>
      </div>
      {!result.complete && <p className="workload-incomplete">{t('workloads.partialDiscovery')}</p>}
      {result.code && <p className="workload-reason">{result.code}</p>}
      <Warnings warnings={result.diagnostics} />
      {!result.rows.length && <p>{t(result.complete ? 'workloads.noCandidates' : 'workloads.incompleteEmpty')}</p>}
      {options.length > 1 && <p>{t('workloads.chooseCandidate')}</p>}
      {result.rows.map((item, index) => {
        const available = options.includes(item);
        const status = candidateStatus(item);
        const display = record(item.display) ? item.display : {};
        const reason = item.unavailable?.reason || item.unavailable?.code;
        const summary = <>
          <span className="candidate-heading">
            {multiple && <strong>{t('workloads.candidateNumber', { number: index + 1 })}</strong>}
            <WorkloadStatus status={!available && status === 'eligible' ? 'unavailable' : status} />
          </span>
          {item.title && item.title !== item.workload?.identity && item.title !== title &&
            item.title !== history?.title && item.title !== history?.title_kr && <strong>{item.title}</strong>}
          {!exact(item) && item.workload && <span>{t(kindLabels[item.workload.kind])} · {item.workload.identity}</span>}
          <CandidateFacts item={item} history={exact(item) ? history : undefined} language={language} multiple={multiple} />
        </>;
        return <section className="workload-candidate-option" key={index}>
          {available && options.length > 1 ? <label>
            <input type="radio" name="candidate" checked={item === selected} onChange={() => setChoice(item)} />
            <div>{summary}</div>
          </label> : summary}
          {reason && <p className="workload-reason">{reason}</p>}
          <Warnings warnings={display.warnings ?? display.warning} />
          <details>
            <summary>{t('workloads.technicalDetails')}</summary>
            <CandidateEvidence candidate={item} />
          </details>
        </section>;
      })}
      {single && targetTab.picker}
    </div>
    <footer className="workload-dialog-buttons">
      {single && targetTab.summary}
      <button type="button" onClick={close}>{t(options.length ? 'workloads.cancel' : 'workloads.close')}</button>
      {!!options.length && <button type="button" className="workload-primary" disabled={!ready || !selected || !targetTab.ready}
        onClick={() => selected && submit(selected, itemLabel(selected), targetTab.destination)}>{t(actionLabels[action])}</button>}
    </footer>
  </>;
}
