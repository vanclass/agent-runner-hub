import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ConceptGroup } from './QuickOption';
import { languageOperation } from './subjectLabels';
import { HubModal } from './HubModal';
import { t, type MessageKey } from './i18n';
import { record, same } from './runnerConfigContract';
import { WorkloadConfirmation } from './WorkloadActionPresentation';
import { MarkdownPreview } from './MarkdownPreview';
import type { RunnerLanguage } from './RunnerLanguage';
import type { Concept, LanguageDocument, LanguageView } from './languageRun';
import './language.css';

type Props = { language: RunnerLanguage; view: LanguageView };
type Detail = 'response' | 'summary' | 'exact' | 'review';
const labels: Record<string, MessageKey> = {
  title: 'language.title', unsupported: 'language.unsupported', domain: 'language.domain', new: 'language.new',
  modify: 'language.modify', rename: 'language.rename', fresh: 'language.fresh', copy: 'language.copy',
  inspect: 'language.inspect', record: 'language.record', source: 'language.source', name: 'language.name',
  subdomain: 'language.subdomain', reason: 'language.reason', retire: 'language.retire', independent: 'language.independent',
  start: 'language.start', list: 'language.list', empty: 'language.empty', response: 'language.response',
  summary: 'language.summary', exact: 'language.exact', review: 'language.review', reference: 'language.reference',
  raw: 'language.raw', approve: 'language.approve', reject: 'language.reject', renew: 'language.renew',
  withdraw: 'language.withdraw', resume: 'language.resume', recover: 'language.recover', refresh: 'language.refresh',
  leave: 'language.leave', identity: 'language.identity', waiting: 'language.waiting', replace: 'language.replace',
  idle: 'language.idle', selected: 'language.selected', consulting: 'language.consulting', ready_for_review: 'language.ready_for_review',
  held: 'language.held', rejected: 'language.rejected', interrupted: 'language.interrupted', awaiting_confirmation: 'language.awaiting_confirmation',
  publishing: 'language.publishing', completed: 'language.completed', withdrawn: 'language.withdrawn', unchanged: 'language.unchanged',
  stale: 'language.stale', recoverable: 'language.recoverable', unresolved_publication: 'language.unresolved_publication', publication_pending: 'language.publication_pending',
  readback_pending: 'language.readback_pending', accepted: 'language.accepted', executing: 'language.executing', returned: 'language.returned',
  incorporated: 'language.incorporated', unsuccessful: 'language.unsuccessful', unverified: 'language.unverified', back: 'language.back',
  decision: 'language.decision', responseHint: 'language.responseHint',
};
const label = (key: string) => labels[key] ? t(labels[key]) : key;
const display = (value: unknown): string => Array.isArray(value) ? value.map(display).join(' · ')
  : record(value) ? Object.values(value).map(display).join(' · ') : String(value ?? '');

function Sheet({ title, children, close, back, invoker }: {
  title: string; children: ReactNode; close?: () => void; back?: () => void; invoker?: HTMLElement;
}) {
  return <HubModal className="language-sheet" aria-label={title} dismissOnBackdrop={false}
    invoker={invoker} onDismiss={() => (back ?? close)?.()}>
    <header><strong>{title}</strong>{close && <button onClick={close}>{label('back')}</button>}</header>
    {children}
  </HubModal>;
}

function Fields({ value }: { value: unknown }) {
  if (Array.isArray(value)) return <ol>{value.map((item, i) => <li key={i}><Fields value={item} /></li>)}</ol>;
  if (!record(value)) return <span>{String(value)}</span>;
  return <dl>{Object.entries(value).map(([name, item]) => <div key={name}>
    <dt>{name}</dt><dd><Fields value={item} /></dd>
  </div>)}</dl>;
}

function Reading({ doc }: { doc: LanguageDocument }) {
  const { value } = doc;
  const turn = record(value.turn) ? value.turn : undefined;
  const body = value.summary ?? value.review ?? (turn?.answer || turn?.preparation);
  const concept = value.concept ?? (record(value.record) ? value.record.concept : undefined);
  return <>
    {typeof body === 'string' && body && <MarkdownPreview text={body} />}
    {turn && !body && <p>{label('responseHint')}</p>}
    {record(concept) && <Fields value={concept} />}
    {typeof value.instructions === 'string' && <MarkdownPreview text={value.instructions} />}
    {typeof value.base === 'string' && <code>{value.base}</code>}
    <details><summary>{label('raw')}</summary><small>{doc.digest}</small><pre>{doc.raw}</pre></details>
  </>;
}

function Concepts({ language, view, close }: Props & { close: () => void }) {
  const [source, setSource] = useState(view.target.product);
  const [rows, setRows] = useState<Concept[]>();
  const [choice, select] = useState<Concept>();
  const [operation, choose] = useState<string>();
  const [name, setName] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [reason, setReason] = useState('');
  const [reading, show] = useState<LanguageDocument>();
  const groups = new Map<string, Concept[]>([['', []]]);
  for (const item of rows ?? []) {
    const name = record(item.subject) && typeof item.subject.name === 'string' ? item.subject.name : '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  }
  function conceptRow(item: Concept) {
    const current = !copy && view.concept?.id === item.id;
    const detail = [display(item.scope), item.id, display(item.subject)].filter(Boolean).join(' · ');
    return <label className="language-row" key={item.id} aria-current={current} title={detail}>
      <input type="radio" name="concept" value={item.id} checked={item.id === id} onChange={() => {
        language.previousConcept = undefined;
        select(item); show(undefined);
        if (action === 'new' && supports('modify')) choose('modify');
      }} />
      <span><strong>{current && '✓ '}{item.name}</strong>{item.revision != null && ' · r' + item.revision}
        <small>{display(item.scope)} · {item.id}</small></span>
    </label>;
  }
  const supports = (op: string) => !!language.capability?.subjects.includes(op);
  const copy = operation === 'copy';
  const prior = language.previousConcept;
  const previous = !copy && !view.concept && !view.recoverable && !view.discussion_run_id
    && prior && same(prior.target, view.target) && prior.domain === view.domain ? prior : undefined;
  const candidate = choice ?? previous;
  const selected = candidate && rows?.find(item => item.id === candidate.id
    && (candidate.revision == null || item.revision === candidate.revision));
  const id = selected?.id ?? '';
  const action = operation ?? (selected && supports('modify') ? 'modify' : 'new');
  const destination = copy ? source : view.target.product;
  const named = action !== 'modify';
  const optional = ['new', 'fresh', 'copy'].includes(action);
  async function list() {
    show(undefined);
    const scope = language.discussionKey;
    const options = await language.concepts(view, destination);
    if (!scope || scope !== language.discussionKey) return;
    setRows(options);
    if (previous && options && language.previousConcept === previous
      && !options.some(item => item.id === previous.id
        && (previous.revision == null || item.revision === previous.revision))) language.previousConcept = undefined;
  }
  return <Sheet title={label('title') + ' · ' + view.target.product} close={close}>
    <p>{label('domain')}</p>
    {previous && <p>{t('quick.previousSelection')} · {previous.domain} · {previous.id}</p>}
    <fieldset disabled={language.busy}>
      <div className="language-actions">
        {['new','modify','rename','fresh','copy'].filter(supports).map(op =>
          <button key={op} aria-pressed={op === action} onClick={() => {
            language.previousConcept = undefined;
            if (copy !== (op === 'copy')) { select(undefined); setRows(undefined); }
            else select(op === 'new' ? undefined : selected);
            choose(op); show(undefined);
          }}>{op === action && <span aria-hidden="true">✓ </span>}{label(op)}</button>)}
      </div>
      {copy && <label>{label('source')}<select value={source} onChange={e => {
        setSource(e.target.value); select(undefined); setRows(undefined);
      }}>{language.members.map(product => <option key={product}>{product}</option>)}</select></label>}
      {action === 'fresh' && <p>{label('retire')}</p>}
      {copy && <p>{label('independent')}</p>}
      <button disabled={!supports('list')} onClick={list}>{label('list')} · {destination}</button>
      {rows?.length === 0 && <p>{label('empty')}</p>}
      {!!rows?.length && <ConceptGroup heading={view.domain}>
        {Array.from(groups, ([key, items]) => key
          ? <ConceptGroup key={key} heading={key}>{items.map(conceptRow)}</ConceptGroup>
          : items.map(conceptRow))}
      </ConceptGroup>}
      {selected && !copy && <div className="language-actions">{['inspect', 'exact'].filter(supports).map(op =>
        <button key={op} onClick={async () => show(await language.read(view,
          { operation: 'language.subject', action: op, id }))}>{label(op === 'exact' ? 'record' : op)}</button>)}</div>}
      {reading && <Reading doc={reading} />}
      <form onChange={() => {
        if (action === 'new') language.previousConcept = undefined;
      }} onSubmit={async e => {
        e.preventDefault();
        if (language.busy || !supports(action) || action !== 'new' && !selected) return;
        if (await language.act(view, { operation: 'language.subject', action,
          ...(action === 'new' ? { domain: 'system' } : { id }), ...(copy && { product: source }),
          ...(named && { name }), ...(optional && subdomain && { subdomain, reason }) })) close();
      }}>
        {named && <label>{label('name')}<input required value={name} onChange={e => setName(e.target.value)} /></label>}
        {optional && <label>{label('subdomain')}<input value={subdomain} onChange={e => setSubdomain(e.target.value)} /></label>}
        {optional && subdomain && <label>{label('reason')}<input required value={reason} onChange={e => setReason(e.target.value)} /></label>}
        <button className="language-primary" disabled={!supports(action) || action !== 'new' && !selected
          || named && !name.trim() || optional && !!subdomain && (!reason.trim() || !subdomain.trim())}>
          {label('start')} · {label(action)}
        </button>
      </form>
    </fieldset>
    <Status language={language} />
  </Sheet>;
}

function Status({ language }: Pick<Props, 'language'>) {
  return language.error ? <details role="alert">
    <summary>{label(language.error.includes('LANGUAGE_RESUME_REQUIRED') ? 'resume' : 'refresh')}</summary>
    {language.error}
  </details>
    : language.busy && !language.confirming ? <span role="status">{label('waiting')}</span> : null;
}

function Discussion({ language, view, leave, status }: Props & { leave: () => void; status: string }) {
  const [concepts, manage] = useState(false);
  const [reading, show] = useState<{ action: Detail; doc: LanguageDocument; invoker: HTMLButtonElement }>();
  const { state, proposal_id: proposal, concept, target, publication } = view;
  const pending = ['publication_pending','unresolved_publication','readback_pending'].includes(state);
  const reference = !proposal || state !== 'ready_for_review';
  const run = (action: string) => language.act(view, { operation: 'language.run', action });
  const has = (action: string) => language.capability?.decisions.includes(action);
  const details: Detail[] = ['response','summary','exact','review'];
  const restore = view.next_action === 'resume' || language.error.includes('LANGUAGE_RESUME_REQUIRED');
  const readable = !pending && !['idle', 'recoverable', 'stale', 'completed', 'selected'].includes(state)
    && !(restore && !view.consultation_ready && !proposal);
  const blocked = language.busy || ['consulting','publishing','awaiting_confirmation'].includes(state)
    || language.progress === 'accepted' || language.progress === 'executing';
  return <div className="language-discussion">
    <div className="language-actions">
      <strong>{target.product}</strong>
      {concept && <span>{[view.domain, concept.subdomain, concept.name, concept.revision != null && 'r' + concept.revision,
        languageOperation(view.operation)].filter(Boolean).join(' · ')}</span>}
      <span role="status">{status}{language.progress && ' · ' + label(language.progress)}</span>
      <details><summary>{label('identity')}</summary>
        <code>{[target.project, target.product_id, concept?.id, view.discussion_run_id, proposal,
          view.checkpoint, publication?.revision ?? view.publication_revision].filter(Boolean).join(' · ')}</code>
      </details>
    </div>
    {view.blocker && <p role="alert">{view.blocker}</p>}
    <fieldset className="language-actions" disabled={blocked}>
      <button onClick={() => manage(true)}>{label('title')}</button>
      {readable && view.discussion_run_id && details.filter(action => language.capability?.details.includes(action)
        && (action !== 'summary' || proposal)).map(action =>
        <button key={action} onClick={async event => {
          const invoker = event.currentTarget;
          const doc = await language.read(view, { operation: 'language.detail', action });
          if (doc) show({ action, doc, invoker });
        }}>{label(action)}</button>)}
      {restore &&
        <button onClick={() => language.act(view, { operation: 'language.resume' })}>{label(pending ? 'recover' : 'resume')}</button>}
      {view.next_action === 'renew' && has('renew') && <button onClick={() => run('renew')}>{label('renew')}</button>}
      {view.withdrawal_available && has('withdraw') && <button onClick={() => run('withdraw')}>{label('withdraw')}</button>}
      <button onClick={async () => { if (await language.act(view, { operation: 'language.leave' })) leave(); }}>{label('leave')}</button>
    </fieldset>
    {!language.confirming && <button disabled={language.busy} onClick={() => language.update()}>{label('refresh')}</button>}
    <Status language={language} />
    {concepts && <Concepts language={language} view={view} close={() => manage(false)} />}
    {reading && <Sheet invoker={reading.invoker} title={label(reading.action) + ' · ' + concept?.name} close={() => show(undefined)}>
      {reference && <strong>{label('reference')}</strong>}
      <Reading doc={reading.doc} />
      {!reference && <fieldset className="language-actions" disabled={blocked}>
        {has('reject') && <button onClick={() => run('reject')}>{label('reject')}</button>}
        {has('approve') && reading.action !== 'response' && <button className="language-primary"
          disabled={view.approval_eligible !== true} onClick={() => run('approve')}>{label('approve')}</button>}
      </fieldset>}
      <Status language={language} />
    </Sheet>}
  </div>;
}

export function languageSetting(language: RunnerLanguage, leave: () => void) {
  const { view } = language;
  const published = view?.publication;
  const verified = view?.state !== 'completed' || published?.outcome === 'published' && !!published.revision && !!published.sha256;
  const status = view ? label(verified ? view.state : 'unverified') : label(language.available ? 'unverified' : 'unsupported');
  const value = [language.error || view?.blocker ? '⚠' : '', view?.domain, view?.concept?.subdomain,
    view?.concept?.name, languageOperation(view?.operation), status, language.progress && label(language.progress)].filter(Boolean).join(' · ');
  const fullValue = [value, view?.concept?.id !== view?.concept?.name && view?.concept?.id].filter(Boolean).join(' · ');
  return { label: label('title'), value, fullValue, contents: <LanguagePanel language={language} leave={leave} status={status} /> };
}

function LanguagePanel({ language, leave, status }: { language: RunnerLanguage; leave: () => void; status: string }) {
  const { view } = language;
  return <>
    {view ? <Discussion key={language.discussionKey}
      language={language} view={view} leave={leave} status={status} />
      : <div className="language-discussion">{status}
        {!language.confirming && <button disabled={language.busy || !language.available} onClick={() => language.update()}>{label('refresh')}</button>}
        <Status language={language} /></div>}
    {language.confirming && !language.prompt && <button onClick={() => language.checkDecision()}>{label('refresh')}</button>}
  </>;
}

export function LanguageDecision({ language }: Pick<Props, 'language'>) {
  const { prompt } = language;
  return prompt && createPortal(<Sheet title={label(prompt.decision)} back={() => {
      if (prompt.menu.actions.includes('back')) void language.respond(prompt, { action: 'back' });
    }}>
      <p>{label('decision')}</p>
      <WorkloadConfirmation interaction={prompt.menu} pending={prompt.sending}
        runner={[prompt.view.target.product, prompt.view.concept?.name, prompt.view.concept?.id, prompt.view.proposal_id].join(' · ')}
        respond={action => void language.respond(prompt, action)} />
    </Sheet>, document.body);
}
