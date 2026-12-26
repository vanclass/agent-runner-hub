import { useState } from 'react';
import { useHubTranslation } from './i18n';
import { managementRequest, type ManagementResponse } from './projectManagement';
import { ReviewTable, reviewFieldLabel } from './ProjectDiagnostic';

type Scalar = boolean | string | number;
type Value = Scalar | { protected: true; configured: boolean };
type Fields = Record<string, Value>;
type Draft = {
  draft_id: string; repository_id: string | null; project: string; projects: string[];
  sources: Record<string, Fields>; conflicts: string[]; drift: string[]; origin: Fields;
  previous: Fields; options: Record<string, string[]>; branch: string;
};
type Reviewed = { draft_id: string; review_id: string; review: {
  projects: string[]; values: Fields; previous: Fields; changed: string[]; connection?: string;
} };
type Editor = { draft: Draft; worker: number; choices: Record<string, string>;
  edits: Record<string, Scalar>; connection?: string; reviewed?: Reviewed; uncertain?: boolean };
type Saved = { repository_id: string; settings_generation: string; projects: string[]; closed: boolean };

export function useRepositorySettings(
  act: (work: () => Promise<void>) => Promise<void>,
  feedback: (reply: ManagementResponse<unknown>) => void,
  saved: (result: Saved) => Promise<void>,
) {
  const [editor, setEditor] = useState<Editor>();
  const [result, setResult] = useState<Saved>();
  function open(project: string, repository_id?: string) {
    if (editor) return;
    return act(async () => {
      setResult(undefined);
      const reply = await managementRequest<Draft>('repositories.open', { project, repository_id });
      feedback(reply);
      const draft = reply.result;
      if (draft && draft.project === project && (!repository_id || draft.repository_id === repository_id))
        setEditor({ draft, worker: reply.workerId, choices: {}, edits: {} });
    });
  }
  function submit(action: 'review' | 'apply' | 'discard') {
    if (!editor || (action === 'apply' && !editor.reviewed) || (editor.uncertain && action !== 'discard')) return;
    const { draft, worker, choices, edits, connection, reviewed } = editor;
    const draft_id = draft.draft_id;
    return act(async () => {
      const params = action === 'review' ? { choices, edits, connection }
        : action === 'apply' ? { review_id: reviewed!.review_id } : {};
      setEditor({ ...editor, reviewed: undefined, uncertain: action === 'apply' });
      const reply = await managementRequest<Reviewed | Saved>('repositories.' + action, { draft_id, ...params }, worker);
      feedback(reply);
      const data = reply.result;
      if (reply.workerId !== worker || reply.outcome !== 'success' || !data) {
        if (reply.diagnostic?.failure_code?.endsWith('DRAFT_UNKNOWN')) setEditor(undefined);
        return;
      }
      if (action === 'review' && 'review_id' in data && data.draft_id === draft_id && data.review_id) {
        setEditor(current => current && { ...current, reviewed: data });
      } else if ('closed' in data && data.closed) {
        setEditor(undefined);
        if (action === 'apply' && data.repository_id) {
          setResult(data);
          await saved(data);
        }
      }
    });
  }
  return { editor, open, result, submit,
    change: (patch: Partial<Pick<Editor, 'edits' | 'choices' | 'connection'>>) =>
      setEditor(current => current && { ...current, ...patch, reviewed: undefined }),
    disconnect: (worker: number) => setEditor(current => current?.worker === worker ? undefined : current) };
}

export function RepositorySettings({ state, disabled }: {
  state: ReturnType<typeof useRepositorySettings>; disabled: boolean;
}) {
  const { t } = useHubTranslation();
  const { editor, change, submit } = state;
  if (!editor) return null;
  const { draft, choices, edits, connection, reviewed, uncertain } = editor;
  const { projects, sources, previous, conflicts, drift, options } = draft;
  const fields = Object.keys(previous);
  const label = (key: string) => {
    const localized = reviewFieldLabel(key);
    return localized ? t(localized) : key.replaceAll('_', ' ');
  };
  const display = (value: Value) => typeof value === 'object'
    ? t(value.configured ? 'project.configured' : 'project.unset') : String(value);
  const source = (field: string) => sources[choices[field] ?? draft.project][field];
  const value = (field: string) => edits[field] ?? source(field);
  const remote = value('backend') === 'git' && previous.management_mode === 'local' && value('management_mode') === 'remote';
  function edit(key: string, next: Scalar) {
    change({ edits: { ...edits, [key]: next }, connection: undefined });
  }
  const review = reviewed?.review;
  function reviewedValue(key: string, values: Fields) {
    if (!Object.hasOwn(values, key)) return null;
    const item = values[key];
    if (typeof previous[key] === 'object' && typeof item !== 'object') return t('project.reviewFields.protected');
    return display(item);
  }
  return <section className="management-review repository-settings">
    <h3>{t('project.reviewFields.branch')} · {draft.branch || '—'}</h3>
    <details><summary>{t('project.members')}</summary>
      {projects.map(name => <div key={name}><strong>{name}</strong>
        <dl>{fields.map(key => <div key={key}><dt>{label(key)}</dt><dd>{display(sources[name][key])}</dd></div>)}</dl>
      </div>)}
    </details>
    <fieldset disabled={disabled || uncertain}>
      <legend>{t('project.repoFields')}</legend>
      {fields.map(key => {
        const original = source(key);
        const current = value(key);
        const name = label(key);
        return <div key={key} className="repository-field">
          <strong>{name}</strong>
          {conflicts.includes(key) && <select aria-label={t('project.conflictSource') + ' · ' + name}
            value={choices[key] ?? ''} onChange={event => {
              const next = { ...edits };
              delete next[key];
              change({ choices: { ...choices, [key]: event.target.value }, edits: next, connection: undefined });
            }}>
            <option value="" disabled>{t('project.conflictSource')}</option>
            {projects.map(id => <option key={id} value={id}>{id} · {display(sources[id][key])}</option>)}
          </select>}
          {drift.includes(key) && <div role="alert">{t('project.drift')} · {display(draft.origin[key])}
            <button onClick={() => edit(key, draft.origin[key] as Scalar)}>{t('project.acceptOrigin')}</button>
          </div>}
          {typeof original === 'object' ? <label>{display(original)}
            <input type="password" autoComplete="new-password" aria-label={name}
              placeholder={t('project.replaceSecret')} value={String(edits[key] ?? '')}
              onChange={event => {
                const next = { ...edits };
                if (event.target.value) next[key] = event.target.value;
                else delete next[key];
                change({ edits: next });
              }} /></label>
            : options[key] ? <select aria-label={name} value={String(current)} onChange={event => edit(key, event.target.value)}>
              {!options[key].includes(String(current)) && <option disabled>{String(current)}</option>}
              {options[key].map(item => <option key={item}>{item}</option>)}
            </select>
            : typeof current === 'boolean' ? <input type="checkbox" aria-label={name} checked={current}
              onChange={event => edit(key, event.target.checked)} />
            : <input aria-label={name} value={String(current)} type={typeof current === 'number' ? 'number' : 'text'}
              onChange={event => edit(key, typeof current === 'number' ? event.target.valueAsNumber : event.target.value)} />}
        </div>;
      })}
      {remote && <label>{t('project.connection')}
        <select value={connection ?? ''} onChange={event => change({ connection: event.target.value })}>
          <option value="" disabled>—</option>
          {options.connection.map(item => <option key={item} value={item}>
            {t(item === 'connect' ? 'project.connectRemote' : 'project.createRemote')}</option>)}
        </select></label>}
    </fieldset>
    {review && <>
      <h3>{t('project.repoReview')} · {draft.repository_id ?? draft.project}</h3>
      <p><strong>{t('project.affectedProjects')}</strong> · {review.projects.join(', ')}</p>
      {review.connection && <p>{t('project.connection')} · {review.connection}</p>}
      <ReviewTable>
        {Array.from(new Set([...Object.keys(review.previous), ...Object.keys(review.values)])).map(key => {
          const changed = review.changed.includes(key);
          const paired = Object.hasOwn(review.previous, key) && Object.hasOwn(review.values, key);
          return <tr key={key} data-changed={changed}>
            <th scope="row">{label(key)}
              {(changed || paired) && <small>{t(changed ? 'project.modified' : 'project.retained')}</small>}
            </th>
            <td>{reviewedValue(key, review.previous)}</td>
            <td>{reviewedValue(key, review.values)}</td>
          </tr>;
        })}
      </ReviewTable>
    </>}
    {uncertain && !disabled && <p role="alert">{t('project.repoRetry')}</p>}
    <div className="management-buttons settings-commands">
      <button data-discard disabled={disabled} onClick={() => submit('discard')}>{t('project.discard')}</button>
      {review ? <button disabled={disabled} onClick={() => submit('apply')}>{t('project.repoApply')}</button>
        : <button disabled={disabled || uncertain || conflicts.some(key => !choices[key]) || (remote && !connection)}
          onClick={() => submit('review')}>{t('project.repoReview')}</button>}
    </div>
  </section>;
}
