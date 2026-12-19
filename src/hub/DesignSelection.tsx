import { useState } from 'react';
import { confirmedCommand } from './RunnerCommands';
import { errorText, HubError, msg, t, tr } from './i18n';
import type { RunnerControl } from './runnerControl';
import { isDesignMode, selectedArt, type ArtObservation } from './runnerRunContract';

function operationLabel(id?: string | null) {
  if (id === 'inspect') return t('quick.inspect');
  if (id === 'inspect-with-correction') return t('quick.inspectCorrect');
  return id;
}

function ArtResult({ art, settled, interrupted }: { art: ArtObservation; settled: boolean; interrupted: boolean }) {
  if (!art.workload_id) return null;
  const published = settled && !art.pending && art.outcome === 'corrected' && art.publication_revision;
  return <p>
    {[art.inspection, art.correction, art.pending, art.pending && interrupted && '/resume'].filter(Boolean).join(' · ')}
    {art.correction === 'corrected' && ('\n' + (published
      ? t('quick.published') + ' · ' + published : t('quick.artNotPublished')))}
    {'\n'}{art.workload_id}
    {!!art.completed?.length && ' · ' + art.completed.join(', ')}
    {'\n'}{art.result_path}
  </p>;
}

export type DesignSelection = NonNullable<ReturnType<typeof useDesignSelection>>;

export function useDesignSelection(control: RunnerControl, follow: () => void, pending: boolean) {
  const [failure, setFailure] = useState<{ key: string; detail: string }>();
  const { snapshot, commands, typedRun } = control;
  const { observation } = snapshot;
  if (snapshot.state !== 'ready' || !isDesignMode(observation?.run_mode)) return;
  const { target, run_mode } = observation;
  const artMode = run_mode === 'art-run';
  const art = selectedArt(observation);
  const design = artMode ? art : observation.design_run;
  const current = design?.domain;
  const key = JSON.stringify([snapshot.runnerSessionId, snapshot.features?.generation, snapshot.presentationGeneration,
    observation.selection.agent_id, target, design?.target, run_mode, current, art?.operation, art?.revision]);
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
  const invocation = typedRun.designRun;
  const recovered = recovery?.phase === 'completed' ? recovery.art : undefined;
  const evidence = recovered ?? invocation?.art ?? art;
  const interrupted = !commands.designBusy && (recovered
    ? recovery?.state === 'rejected' || recovery?.state === 'failure'
    : invocation?.dispatch_status === 'returned' && !invocation.outcome_unknown
      && invocation.owner_status !== 'SUCCESS' && !!invocation.art?.pending);
  const settled = recovered ? recovery?.state === 'accepted' && recovery.ownerStatus === 'SUCCESS'
    && recovery.outcome === recovered.outcome
    : invocation ? invocation.initiation_status === 'started' && invocation.dispatch_status === 'returned' && invocation.owner_status === 'SUCCESS'
      && !invocation.outcome_unknown && invocation.outcome === invocation.art?.outcome
    : !!art?.outcome && !art.pending;
  const run = !artMode && !resumed && current ? invocation : undefined;
  const revision = resumed ? resumed.publicationRevision : run?.publication_revision;
  const outcome = resumed ? resumed.outcome : run?.outcome;
  const decision = resumed ? resumed.userInputRequired : run?.user_input_required;
  const status = typedRun.designDiagnostic ? tr(typedRun.designDiagnostic)
    : typedRun.designPending ? t(artMode ? 'quick.artPending' : 'quick.registering') : decision ? t('quick.designDecision')
    : revision && outcome === 'published' ? t('quick.published')
    : revision && outcome === 'unchanged' ? t('quick.unchanged')
    : run && (run.initiation_status === 'not_started' || run.dispatch_status === 'returned' && run.owner_status !== 'SUCCESS')
      ? run.code || run.owner_status : undefined;
  const stage = result?.stage ?? art?.stage;
  const operation = art?.operation ?? undefined;
  const value = artMode ? [current, operationLabel(operation)].filter(Boolean).join(' · ') || undefined
    : current && [drift.length ? '⚠' : '', current,
    design?.registered ? t('quick.existingDesign') : t('quick.newDesign')].filter(Boolean).join(' · ');
  const diagnostic = failure?.key === key ? failure.detail
    : recovery && ['failure', 'rejected', 'not-sent'].includes(recovery.state)
      ? recovery.code || recovery.ownerStatus
    : result && ['failure', 'rejected', 'not-sent'].includes(result.state)
      ? [result.code || result.ownerStatus, !artMode && t('quick.designFailed')].filter(Boolean).join(' · ') : undefined;

  function send(id?: string) {
    if (busy || reason) return;
    setFailure(undefined);
    follow();
    const currentScope = () => {
      const next = control.snapshot;
      return next.runnerSessionId === snapshot.runnerSessionId
        && next.features?.generation === snapshot.features?.generation
        && next.presentationGeneration === snapshot.presentationGeneration
        && next.observation?.run_mode === run_mode
        && next.observation.selection.agent_id === observation?.selection.agent_id
        && JSON.stringify(next.observation.target) === JSON.stringify(target)
        && (!design?.target?.product_id || JSON.stringify((artMode ? next.observation.art_run
          : next.observation.design_run)?.target) === JSON.stringify(design.target));
    };
    const available = () => currentScope() && control.tabCommand('/subject').state === 'available';
    const observed = () => {
      const view = control.snapshot.observation;
      if (!artMode) return view?.design_run?.domain === id;
      return (stage === 'operation' ? view?.art_run?.operation : view?.art_run?.domain) === id;
    };
    const action = id ? confirmedCommand(control, '/subject ' + id, available, currentScope, observed)
      .then(valid => {
        if (valid && !observed()) throw new HubError(msg('quick.reviewAgain'));
      }) : commands.command('/subject --list', available);
    void action.catch(error => {
      if (currentScope()) setFailure({ key, detail: tr(errorText(error)) });
    });
  }

  const details = <div className="quick-design" role="status">
    {current && <p>{design?.target?.project} · {value}{'\n'}{design?.concept}</p>}
    {artMode && <>
      {invocation && <p>{[invocation.initiation_status, invocation.dispatch_status, invocation.owner_status,
        invocation.outcome, invocation.code].filter(Boolean).join(' · ')}</p>}
      {evidence && <ArtResult art={evidence} settled={settled} interrupted={interrupted} />}
      {result?.availability?.map(item => <p key={item.id}>{item.id} · {item.code}{'\n'}{item.reason}</p>)}
    </>}
    {status && <p>{resumed && revision && t('quick.resumed') + ' · '}{status}{'\n'}{revision}</p>}
    {reason || diagnostic || (busy && !status ? t(artMode ? 'quick.artLoading' : 'quick.designLoading') : null)}
    {!!drift.length && <>
      <strong>{t('quick.referenceChanges')}</strong>
      {drift.map(item => <p key={item.path}>{item.path} · {item.purpose}{'\n'}
        {t('quick.approvedDigest')} · {item.expected}{'\n'}
        {t('quick.observedDigest')} · {item.observed ?? (item.status === 'missing'
          ? t('quick.missingReference') : t('quick.unsupportedReference'))}</p>)}
      <p>{t('quick.repairDesign')}</p>
    </>}
  </div>;
  return { key, current: stage === 'operation' ? operation : current, value, subjects: commands.subjects,
    artMode, nextStage: artMode && stage === 'domain', send, details, busy, reason };
}
