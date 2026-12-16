import { useState } from 'react';
import { selectSubject } from './RunnerCommands';
import { errorText, HubError, msg, t, tr } from './i18n';
import type { RunnerControl } from './runnerControl';

export type DesignSelection = NonNullable<ReturnType<typeof useDesignSelection>>;

export function useDesignSelection(control: RunnerControl, follow: () => void, pending: boolean) {
  const [failure, setFailure] = useState<{ key: string; detail: string }>();
  const { snapshot, commands, typedRun } = control;
  const { observation } = snapshot;
  if (snapshot.state !== 'ready' || observation?.run_mode !== 'design-run') return;
  const { target, design_run: design } = observation;
  const current = design?.domain;
  const key = JSON.stringify([snapshot.runnerSessionId, snapshot.features?.generation, snapshot.presentationGeneration,
    observation.selection.agent_id, target, design?.target, current]);
  const command = control.tabCommand('/subject');
  const reason = target.owner !== 'Project' || target.binding_state !== 'bound' ? t('quick.designTarget')
    : command.state === 'blocked' ? command.reason
    : command.state === 'unavailable' ? t('assignment.unavailable') : undefined;
  const busy = pending || commands.designBusy || command.state !== 'available';
  const drift = design?.reference_integrity.filter(item => item.status !== 'approved') ?? [];
  const result = commands.designResult;
  const recovery = commands.resumeResult;
  const resumed = recovery?.state === 'accepted' && recovery.phase === 'completed'
    && recovery.ownerStatus === 'SUCCESS' && (recovery.publicationRevision || recovery.userInputRequired)
    ? recovery : undefined;
  const run = !resumed && current && typedRun.designRun?.design?.domain === current
    && typedRun.designRun?.design?.target?.project === design?.target?.project
    && typedRun.designRun?.design?.target?.generation === design?.target?.generation ? typedRun.designRun : undefined;
  const revision = resumed ? resumed.publicationRevision : run?.publication_revision;
  const outcome = resumed ? resumed.outcome : run?.outcome;
  const decision = resumed ? resumed.userInputRequired : run?.user_input_required;
  const status = typedRun.designDiagnostic ? tr(typedRun.designDiagnostic)
    : typedRun.designPending ? t('quick.registering') : decision ? t('quick.designDecision')
    : revision && outcome === 'published' ? t('quick.published')
    : revision && outcome === 'unchanged' ? t('quick.unchanged')
    : run?.initiation_status === 'not_started' ? run.code || run.owner_status : undefined;
  const value = current && [drift.length ? '⚠' : '', current,
    design.registered ? t('quick.existingDesign') : t('quick.newDesign')].filter(Boolean).join(' · ');
  const diagnostic = failure?.key === key ? failure.detail
    : recovery && ['failure', 'rejected', 'not-sent'].includes(recovery.state)
      ? recovery.code || recovery.ownerStatus
    : result && ['failure', 'rejected', 'not-sent'].includes(result.state)
      ? [result.code || result.ownerStatus, t('quick.designFailed')].filter(Boolean).join(' · ') : undefined;

  function send(id?: string) {
    if (busy || reason) return;
    setFailure(undefined);
    follow();
    const currentScope = () => {
      const next = control.snapshot;
      return next.runnerSessionId === snapshot.runnerSessionId
        && next.features?.generation === snapshot.features?.generation
        && next.presentationGeneration === snapshot.presentationGeneration
        && next.observation?.run_mode === 'design-run'
        && next.observation.selection.agent_id === observation?.selection.agent_id
        && JSON.stringify(next.observation.target) === JSON.stringify(target);
    };
    const available = () => currentScope() && control.tabCommand('/subject').state === 'available';
    const observed = () => control.snapshot.observation?.design_run?.domain === id;
    const action = id ? selectSubject(control, '/subject ' + id, available, currentScope, observed)
      .then(valid => {
        if (valid && !observed()) throw new HubError(msg('quick.reviewAgain'));
      }) : commands.command('/subject --list', available);
    void action.catch(error => {
      if (currentScope()) setFailure({ key, detail: tr(errorText(error)) });
    });
  }

  const details = <div className="quick-design" role="status">
    {current && <p>{design.target?.project} · {value}{'\n'}{design.concept}</p>}
    {status && <p>{resumed && revision && t('quick.resumed') + ' · '}{status}{'\n'}{revision}</p>}
    {reason || diagnostic || (busy && !status ? t('quick.designLoading') : null)}
    {!!drift.length && <>
      <strong>{t('quick.referenceChanges')}</strong>
      {drift.map(item => <p key={item.path}>{item.path} · {item.purpose}{'\n'}
        {t('quick.approvedDigest')} · {item.expected}{'\n'}
        {t('quick.observedDigest')} · {item.observed ?? (item.status === 'missing'
          ? t('quick.missingReference') : t('quick.unsupportedReference'))}</p>)}
      <p>{t('quick.repairDesign')}</p>
    </>}
  </div>;
  return { key, current, value, subjects: commands.subjects, send, details, busy, reason };
}
