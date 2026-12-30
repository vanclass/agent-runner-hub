import { useState } from 'react';
import { designOperation } from './subjectLabels';
import { ConceptGroup, QuickOption } from './QuickOption';
import { useDesignOperation } from './DesignOperation';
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

type OperationStep = ReturnType<ReturnType<typeof useDesignOperation>['start']>;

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
  const { artMode, nextStage, subjects, send, busy, reason, changeOperation } = selection;
  const step = useDesignOperation(close);
  if (step.contents) return step.contents;
  function choose(row: Subject, change = false) {
    if (!change && row.id === selection.unchanged) return close();
    if (!artMode && row.registered && row.id.includes(' ') && selection.interactive) {
      send(row.id, step.start(row.id, change ? selection.operation : undefined));
    } else {
      if (!nextStage) close();
      send(row.id);
    }
  }
  const option = (row: Subject) => <div key={row.id}>
    <QuickOption value={row.id} selected={selection.current === row.id}
      label={(artMode && !nextStage && designOperation(row.id)) || row.label || row.id}
      description={artMode ? undefined : [t(row.registered ? 'quick.existingDesign' : 'quick.newDesign'),
        row.description].filter(Boolean).join(' · ')}
      unavailable={busy || !!reason} onSelect={() => choose(row)} />
    {changeOperation === row.id && <QuickOption action label={t('quick.changeDesignOperation')}
      selected={false} unavailable={busy || !!reason} onSelect={() => choose(row, true)} />}
  </div>;
  if (artMode && !nextStage) return <>{selection.details}{subjects?.map(option)}</>;
  const groups = new Map<string, Subject[]>();
  for (const row of subjects ?? []) {
    const domain = row.id.split(' ')[0];
    if (!groups.has(domain)) groups.set(domain, []);
    groups.get(domain)!.push(row);
  }
  return <>{selection.details}{Array.from(groups, ([domain, rows]) => {
    const root = rows.find(row => row.id === domain);
    const names = individualChoices(domain, rows);
    return <ConceptGroup key={domain} heading={root ? option(root) : domain}>
      {rows.filter(row => row !== root).map(option)}
      {!busy && !reason && names.length > 0 && (artMode
        ? names.length > 1 && <ArtCombination key={selection.key} domain={domain} names={names} send={send} />
        : <AdditionalConcept key={selection.key} domain={domain} names={names} choose={id => { close(); send(id); }} />)}
    </ConceptGroup>;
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
  const label = designOperation(design?.operation);
  const describe = (concept?: string | null) => current && [drift.length ? '⚠' : '', current, concept, label,
    !artMode && design?.registered && t('quick.existingDesign')].filter(Boolean).join(' · ');
  const fullValue = describe(identity);
  const names = artMode && identity ? identity.split(' + ') : [];
  const value = names.length > 1 ? describe(names[0] + ' +' + (names.length - 1)) : fullValue;
  const diagnostic = failure?.key === key ? failure.detail
    : recovery && ['failure', 'rejected', 'not-sent'].includes(recovery.state)
      ? recovery.code || recovery.ownerStatus
    : result && result.ownerStatus !== 'CANCELLED' && ['failure', 'rejected', 'not-sent'].includes(result.state)
      ? [result.code || result.ownerStatus, !artMode && t('quick.designFailed')].filter(Boolean).join(' · ') : undefined;

  const rows = commands.subjects;
  const subjects = artMode ? rows : rows?.flatMap<Subject>(row => {
    const entries = Object.entries(list?.concepts?.[row.id] ?? {}).filter(([id]) => conceptId(id));
    if (!entries.length) return [row];
    return entries.map(([name, item]) => ({
      id: row.id + ' ' + name, label: name, registered: true,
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

  function send(id?: string, step?: OperationStep) {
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
    const action = id ? confirmedCommand(control, '/subject ' + id, available, currentScope, observed,
      waiting => step?.observe(control.interactions, waiting))
      .then(valid => {
        if (valid && !observed()) throw new HubError(msg('quick.reviewAgain'));
      }) : commands.command('/subject --list', available);
    void action.catch(error => {
      if (currentScope() && !(step && commands.designResult?.ownerStatus === 'CANCELLED'))
        setFailure({ key, detail: tr(errorText(error)) });
    }).finally(() => step?.finish());
  }

  const proposal = !artMode && design?.proposal;
  const previous = commands.previousDesign;
  const details = <div className="quick-design" role="status">
    {!artMode && !current && previous && previous.productId === bound?.product_id &&
      <p>{t('quick.previousSelection')}{'\n'}{[previous.domain, previous.concept,
        designOperation(previous.operation), previous.source].filter(Boolean).join(' · ')}</p>}
    {current && <p>{design?.target?.project} · {fullValue}{'\n'}{design?.concept}</p>}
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
    value, fullValue, subjects, operation: label,
    interactive: snapshot.features?.interaction?.version === 1 &&
      ['interaction.observe', 'interaction.respond'].every(op => snapshot.features?.interaction?.operations.includes(op)),
    artMode, nextStage: artMode && stage === 'domain', send, details, busy, reason };
}
