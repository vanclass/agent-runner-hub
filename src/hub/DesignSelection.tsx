import { useState } from 'react';
import { confirmedCommand } from './RunnerCommands';
import { errorText, HubError, msg, t, tr } from './i18n';
import type { RunnerControl } from './runnerControl';
import { conceptId, conceptIdentity, validConcepts, isDesignMode, selectedArt, type Applicability, type ArtObservation } from './runnerRunContract';

function scopeText(item?: Applicability | null) {
  if (!item || !Array.isArray(item.purposes)) return;
  const describe = (value: unknown) => value && typeof value === 'object'
    ? Object.entries(value).filter(([, text]) => typeof text === 'string')
      .map(([key, text]) => key + ' — ' + text).join(', ') : '';
  return [item.purposes.filter(p => typeof p === 'string').join(', '), describe(item.shared),
    ...(Array.isArray(item.exceptions) ? item.exceptions.map(describe) : [])].filter(Boolean).join(' · ');
}

type Subject = { id: string; registered: boolean; label?: string; description?: string };

function individualChoices(domain: string, rows?: Subject[]) {
  return rows?.filter(row => row.id.startsWith(domain + ' ') && row.id.split(' ').length === 2)
    .map(row => row.id.slice(domain.length + 1)) ?? [];
}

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
    {validConcepts(art.related_concepts) && '\n' + t('quick.related') + ' · ' + art.related_concepts.join(', ')}
  </p>;
}

export function ConceptOptions({ selection, close }: { selection: DesignSelection; close: () => void }) {
  const { artMode, nextStage, subjects, domains, send, busy, reason } = selection;
  if (busy || reason || artMode && !nextStage) return null;
  return <>{domains?.map(({ id }) => {
    const names = individualChoices(id, subjects);
    if (!names.length || artMode && names.length < 2) return null;
    return artMode ? <ArtCombination key={id} domain={id} names={names} send={send} />
      : <AdditionalConcept key={id} domain={id} names={names} choose={argument => {
        close();
        send(argument);
      }} />;
  })}</>;
}

function AdditionalConcept({ domain, names, choose }: {
  domain: string; names: string[]; choose: (argument: string) => void;
}) {
  const [name, setName] = useState('');
  const [source, setSource] = useState('');
  const valid = conceptId(name) && !names.includes(name) && (!source || names.includes(source));
  return <details className="quick-add-concept">
    <summary>{t('quick.addConcept')} · {domain}</summary>
    <form onSubmit={event => {
      event.preventDefault();
      if (valid) choose(domain + ' +' + name + (source ? ' from ' + source : ''));
    }}>
      <label>{t('quick.conceptId')}
        <input value={name} onChange={event => setName(event.target.value)} placeholder="minigame"
          aria-invalid={!!name && !valid} />
      </label>
      {name && !valid && <small>{t('quick.conceptNameHint')}</small>}
      <label>{t('quick.inherit')}
        <select value={source} onChange={event => setSource(event.target.value)}>
          <option value="">—</option>
          {names.map(id => <option key={id}>{id}</option>)}
        </select>
      </label>
      <button type="submit" disabled={!valid}>{t('quick.addConcept')}</button>
    </form>
  </details>;
}

function ArtCombination({ domain, names, send }: { domain: string; names: string[]; send: (id: string) => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  return <fieldset className="quick-concepts">
    <legend>{t('quick.combineConcepts')} · {domain}</legend>
    {names.map(name => <label key={name}><input type="checkbox" checked={chosen.includes(name)}
      onChange={event => setChosen(event.target.checked ? [...chosen, name] : chosen.filter(id => id !== name))} />
      {name}</label>)}
    <button type="button" disabled={chosen.length < 2}
      onClick={() => send([domain, ...chosen].join(' '))}>{t('quick.selectConcepts')}</button>
  </fieldset>;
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
  const invocation = typedRun.designRun;
  const registered = invocation?.publication_revision && invocation.design?.registered
    && (invocation.outcome === 'published' || invocation.outcome === 'unchanged')
    && invocation.owner_status === 'SUCCESS' && !invocation.outcome_unknown ? invocation.design : undefined;
  const selection = observation.design_run;
  const design = artMode ? art : registered && (!selection?.registered || selection.revision !== registered.revision)
    ? registered : selection;
  const identity = conceptIdentity(design);
  const current = design?.domain;
  const key = JSON.stringify([snapshot.runnerSessionId, snapshot.features?.generation, snapshot.presentationGeneration,
    observation.selection.agent_id, target, design?.target, run_mode, art?.stage, current, identity,
    design?.operation, design?.inheritance_source, design?.registered, design?.revision, invocation?.publication_revision]);
  const command = control.tabCommand('/subject');
  const reason = target.owner !== 'Project' || target.binding_state !== 'bound' ? t('quick.designTarget')
    : command.state === 'blocked' ? command.reason
    : command.state === 'unavailable' ? t('assignment.unavailable') : undefined;
  const busy = pending || commands.designBusy || command.state !== 'available';
  const drift = Array.isArray(design?.reference_integrity)
    ? design.reference_integrity.filter(item => item && item.status !== 'approved') : [];
  const result = commands.designResult;
  const recovery = commands.resumeResult;
  const resumed = recovery?.state === 'accepted' && recovery.phase === 'completed'
    && recovery.ownerStatus === 'SUCCESS' && (recovery.publicationRevision || recovery.userInputRequired)
    ? recovery : undefined;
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
  const list = commands.subjectList;
  const stage = artMode ? list?.stage ?? art?.stage : undefined;
  const operation = art?.operation ?? undefined;
  const value = artMode ? [current, identity, operationLabel(operation)].filter(Boolean).join(' · ') || undefined
    : current && [drift.length ? '⚠' : '', current, identity,
      design?.operation !== 'new' && design?.operation,
      design?.registered ? t('quick.existingDesign') : t('quick.newDesign')].filter(Boolean).join(' · ');
  const diagnostic = failure?.key === key ? failure.detail
    : recovery && ['failure', 'rejected', 'not-sent'].includes(recovery.state)
      ? recovery.code || recovery.ownerStatus
    : result && ['failure', 'rejected', 'not-sent'].includes(result.state)
      ? [result.code || result.ownerStatus, !artMode && t('quick.designFailed')].filter(Boolean).join(' · ') : undefined;

  const rows = commands.subjects;
  const subjects = artMode ? rows : rows?.flatMap<Subject>(row => {
    const entries = Object.entries(list?.concepts?.[row.id] ?? {}).filter(([id]) => conceptId(id));
    if (!entries.length) return [row];
    return entries.map(([name, item]) => ({
      id: row.id + ' ' + name, label: row.id + ' · ' + name, registered: true,
      description: scopeText(item),
    }));
  });
  const invalid = !!result?.art && result.command === '/resume' && !recovery
    || identity === null || !!design?.applicability && !scopeText(design.applicability)
    || !!rows && list?.subjects?.some(row =>
    row?.registered !== false && !rows.includes(row) && !list.availability?.some(item => item?.id === row?.id))
    || !artMode && rows?.some(row => Object.entries(list?.concepts?.[row.id] ?? {})
      .some(([id, entry]) => !conceptId(id) || !scopeText(entry)));

  const bound = design?.target;
  const confirmed = control.authenticatedConnection && control.observationFresh && (artMode || design === selection)
    && bound?.project === target.project && bound?.product && bound.product_id && identity && current;
  const explicit = confirmed && !artMode && design?.registered && !design.inheritance_source
    && (design.operation === 'fresh' || design.operation === 'modify')
    && individualChoices(current, subjects).includes(identity) ? current + ' ' + identity : undefined;
  const implicit = confirmed && !artMode && design?.registered === false && design.operation === 'new'
    && !design.inheritance_source && identity === 'main'
    && subjects?.some(row => row.id === current && !row.registered) ? current : undefined;
  const activeInspection = confirmed && stage === 'operation' && !art?.workload_id ? operation : undefined;
  const unchanged = artMode ? activeInspection : explicit ?? implicit;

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
    const available = () => currentScope() && commands.designResult === result
      && commands.subjectList === list && control.tabCommand('/subject').state === 'available';
    const observed = () => {
      const view = control.snapshot.observation;
      if (!id) return false;
      const [domain, ...ids] = id.split(' ');
      if (!artMode) {
        const next = view?.design_run;
        return next?.domain === domain && (!ids.length || next.concept_id === ids[0].replace(/^\+/, '')
          && (next.inheritance_source ?? undefined) === ids[2]);
      }
      const next = selectedArt(view);
      if (!next) return false;
      if (stage === 'operation') return next.domain === current && next.operation === id
        && conceptIdentity(next) === identity;
      const expected = ids.length ? ids : individualChoices(domain, rows);
      return next.domain === domain && conceptIdentity(next) !== null
        && (!expected.length || conceptIdentity(next) === expected.sort().join(' + '));
    };
    const action = id ? confirmedCommand(control, '/subject ' + id, available, currentScope, observed)
      .then(valid => {
        if (valid && !observed()) throw new HubError(msg('quick.reviewAgain'));
      }) : commands.command('/subject --list', available);
    void action.catch(error => {
      if (currentScope()) setFailure({ key, detail: tr(errorText(error)) });
    });
  }

  const proposal = !artMode && design?.proposal;
  const details = <div className="quick-design" role="status">
    {current && <p>{design?.target?.project} · {value}{'\n'}{design?.concept}</p>}
    {!artMode && design?.inheritance_source && <p>{t('quick.inherit')} · {design.inheritance_source}</p>}
    {!artMode && design?.applicability && <p>{scopeText(design.applicability)}</p>}
    {proposal && <section>
      <strong>{t(proposal.scope_only ? 'quick.scopeOnly' : 'quick.scopeReview')}</strong>
      {Object.entries(proposal.changes ?? {}).map(([name, entry]) =>
        <p key={name}>{name} · {scopeText(entry) || t('quick.invalidSubject')}</p>)}
    </section>}
    {invalid && <p>{t('quick.invalidSubject')}</p>}
    {result?.diagnostics?.map((detail, i) => <p key={i}>{detail}</p>)}
    {artMode && <>
      {invocation && <p>{[invocation.initiation_status, invocation.dispatch_status, invocation.owner_status,
        invocation.outcome, invocation.code].filter(Boolean).join(' · ')}</p>}
      {evidence && <ArtResult art={evidence} settled={settled} interrupted={interrupted} />}
      {list?.availability?.map((item, i) => <p key={i}>
        {typeof item?.id === 'string' && typeof item.code === 'string' && typeof item.reason === 'string'
          ? [item.id + ' · ' + item.code, item.reason].join('\n') : t('quick.invalidSubject')}</p>)}
    </>}
    {status && <p>{resumed && revision && t('quick.resumed') + ' · '}{status}{'\n'}{revision}</p>}
    {reason || diagnostic || (busy && !status ? t(artMode ? 'quick.artLoading' : 'quick.designLoading') : null)}
    {!!drift.length && <>
      <strong>{t('quick.referenceChanges')}</strong>
      {drift.map(item => <p key={JSON.stringify([item.concept_id, item.path])}>
        {item.concept_id && item.concept_id + ' · '}{item.path} · {item.purpose}{'\n'}
        {t('quick.approvedDigest')} · {item.expected}{'\n'}
        {t('quick.observedDigest')} · {item.observed ?? (item.status === 'missing'
          ? t('quick.missingReference') : t('quick.unsupportedReference'))}</p>)}
      <p>{t('quick.repairDesign')}</p>
    </>}
  </div>;
  return { key, current: stage === 'operation' ? operation : implicit ?? [current, identity].filter(Boolean).join(' '),
    unchanged, changeOperation: explicit,
    value, subjects, domains: rows?.filter(row => !row.id.includes(' ')),
    artMode, nextStage: artMode && stage === 'domain', send, details, busy, reason };
}
