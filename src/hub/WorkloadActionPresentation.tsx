import { useState } from 'react';
import { useHubTranslation } from './i18n';
import { WorkloadStatus } from './WorkloadManagementLog';
import { methodLabels, type WorkloadActionUpdate } from './workloadManagement';
import type { Activity } from './useWorkloadOperations';
import type { InteractionAction, StructuredInteraction } from './runnerConfigContract';

export function WorkloadActionStatus({ item, update, showDetails, retry }: {
  retry?: () => void;
  item: Activity; update: WorkloadActionUpdate; showDetails: () => void;
}) {
  const { t } = useHubTranslation();
  const action = t(methodLabels[item.method]);
  const stageLabels = {
    allocating: 'workloads.allocatingRunner',
    running: 'workloads.awaitingResult', confirmation: 'workloads.confirmation',
  } as const;
  const result = update.result && typeof update.result === 'object' && !Array.isArray(update.result) ? update.result : undefined;
  let detail = item.identity;
  if (update.stage !== 'finished') detail = t(stageLabels[update.stage]);
  else if (update.outcome === 'allocated' && typeof result?.new_issue_run_id === 'string') {
    const issue = t('workloads.freshIssue', { id: result.new_issue_run_id });
    detail = result.execution_outcome === 'not_started' ? issue + ' ' + t('workloads.executionNotStarted') : issue;
  } else if (update.outcome === 'settled') {
    if (typeof result?.task_number === 'string' && result.task_number)
      detail = t('workloads.settledTask', { id: result.task_number });
    else if (typeof result?.worktree_name === 'string') detail = result.worktree_name;
  }
  else if (update.outcome === 'retained' && typeof result?.retained_reason === 'string') detail = result.retained_reason;
  else if (update.outcome === 'outcome_unknown')
    detail = t(update.awaitingReceipt ? 'workloads.awaitingFinalReceipt' : 'workloads.uncertain');
  else if (update.outcome !== 'cancelled') {
    detail = typeof update.diagnostic?.actual_result === 'string' ? update.diagnostic.actual_result
      : update.diagnostic?.failure_code || detail;
  }
  return <section className="workload-action-status" aria-label={action}>
    <div className="workload-action-copy" role="status">
      <div className="workload-action-heading"><strong>{action}</strong>
        {update.outcome && <WorkloadStatus status={update.outcome} />}
        {update.runner && <span className="workload-meta">{update.runner}</span>}
      </div>
      <p>{detail}</p>
    </div>
    {retry && <button type="button" onClick={retry}>{t('workloads.chooseRunner')}</button>}
    {update.stage === 'finished' && <button type="button" onClick={showDetails}>{t('workloads.resultDetails')}</button>}
  </section>;
}

export function WorkloadConfirmation({ interaction, pending, runner, respond }: {
  interaction: StructuredInteraction; pending: boolean; runner?: string; respond: (input: InteractionAction) => void;
}) {
  const { t } = useHubTranslation();
  const [text, setText] = useState('');
  const action = interaction.actions.includes('confirm') ? 'confirm' : 'select';
  return <div className="workload-confirmation" aria-busy={pending}>
    {runner && <span className="workload-meta">{runner}</span>}
    <p className="workload-decision-label">{interaction.prompt}</p>
    {interaction.context && <p>{interaction.context}</p>}
    {!!interaction.consequences?.length && <ul className="workload-consequences">
      {interaction.consequences.map((item, index) => <li key={index} data-role={item.role}>
        {item.text}{item.details.length > 0 && <ul>{item.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
      </li>)}
    </ul>}
    {interaction.actions.includes('text') && <form onSubmit={event => {
      event.preventDefault();
      if (text.length && !pending) respond({ action: 'text', text });
    }}>
      <input aria-label={interaction.prompt} value={text} onChange={event => setText(event.target.value)} required />
      <button type="submit" disabled={!text.length || pending}>{t('quick.respond')}</button>
    </form>}
    <div className="workload-dialog-buttons">
      {interaction.actions.filter(action => action === 'back' || action === 'cancel').map(action =>
        <button type="button" key={action} disabled={pending} onClick={() => respond({ action })}>
          {t(action === 'back' ? 'quick.back' : 'workloads.cancel')}
        </button>)}
      {interaction.actions.includes(action) && interaction.choices.map(choice =>
        <button type="button" key={choice.choice_id} disabled={!choice.enabled || pending}
          className="workload-confirm-choice" onClick={() => respond({ action, choice_id: choice.choice_id })}>
          {choice.label}{(choice.disabled_reason || choice.description) && <small>{choice.disabled_reason || choice.description}</small>}
        </button>)}
    </div>
  </div>;
}
