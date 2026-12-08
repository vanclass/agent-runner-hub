
import { useEffect, useState } from 'react';
import { useHubTranslation } from './i18n';
import { draftKey, type Json, type SettingsEntry, type SettingsView, type UserAction } from './projectManagement';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';

type Edit = (method: string, params?: Record<string, unknown>) => void;
type InputBuffer = { type: string; text: string; boolean: boolean };
export type SettingsInputMemory = Map<string, { identity: string; value: InputBuffer }>;
const display = (value: Json | undefined) => value == null ? '—'
  : typeof value === 'string' ? value : JSON.stringify(value);

export function InputAction({ action, disabled, edit, retained, remember, inputId = 'project-setting-input' }: {
  action: Extract<UserAction, { kind: 'input' }>; disabled: boolean; edit: Edit; inputId?: string;
  retained?: InputBuffer; remember?: (value: InputBuffer) => void;
}) {
  const { t } = useHubTranslation();
  const [type, setType] = useState(retained?.type ?? action.types[0] ?? '');
  const [text, setText] = useState(retained?.text ??
    (action.accepted_value == null || action.protected ? '' : display(action.accepted_value)));
  const [boolean, setBoolean] = useState(retained?.boolean ?? (!action.protected && action.accepted_value === true));
  const [issue, setIssue] = useState(false);
  const numeric = type === 'number' || type === 'integer';
  useEffect(() => {
    if (!action.protected) remember?.({ type, text, boolean });
  }, [action.protected, remember, type, text, boolean]);
  return <form className="management-input" onSubmit={event => {
    event.preventDefault();
    setIssue(false);
    try {
      let value: Json;
      switch (type) {
        case 'string': value = text; break;
        case 'boolean': value = boolean; break;
        case 'number':
        case 'integer':
          value = text === '' && action.empty_allowed ? null : Number(text);
          if (value !== null && (!Number.isFinite(value) || (type === 'integer' && !Number.isSafeInteger(value)))) {
            throw new Error();
          }
          break;
        case 'null': value = null; break;
        case 'array':
        case 'object':
          if (text === '' && action.empty_allowed) { value = null; break; }
          value = JSON.parse(text) as Json;
          if (type === 'array' ? !Array.isArray(value) : !value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error();
          }
          break;
        default: throw new Error();
      }
      edit(action.continuation, { value });
      if (action.protected) { setText(''); setBoolean(false); }
    } catch { setIssue(true); }
  }}>
    <label htmlFor={type === 'null' ? undefined : inputId}>{action.prompt}</label>
    {action.consumer_precondition && <small>{action.consumer_precondition}</small>}
    {action.types.length > 1 && <select aria-label={t('project.valueType')} value={type} disabled={disabled}
      onChange={event => setType(event.target.value)}>
      {action.types.map(kind => <option key={kind} value={kind}>{kind}</option>)}
    </select>}
    {type === 'null' ? null : type === 'boolean'
      ? <input id={inputId} type="checkbox" checked={boolean} disabled={disabled}
          onChange={event => setBoolean(event.target.checked)} />
      : type === 'object' || type === 'array'
        ? <textarea id={inputId} value={text} disabled={disabled}
            onChange={event => setText(event.target.value)} spellCheck={false} />
        : <input id={inputId} type={action.protected ? 'password' : numeric ? 'number' : 'text'}
            step={type === 'integer' ? 1 : numeric ? 'any' : undefined} autoComplete="off"
            required={!action.empty_allowed} disabled={disabled} value={text} onChange={event => setText(event.target.value)} />}
    {issue && <span role="alert">{t('project.invalidValue')}</span>}
    <button type="submit" disabled={disabled}>{t('project.submit')}</button>
  </form>;
}

function entryAction(entry: SettingsEntry, view: SettingsView, edit: Edit) {
  switch (entry.id) {
    case 'review': edit('settings.review'); break;
    case 'apply': if (view.review_id) edit('settings.apply', { review_id: view.review_id }); break;
    case 'discard': edit('settings.discard'); break;
    case 'retry_publish': edit('settings.retry_publication'); break;
    default: edit('settings.invoke', { action_id: entry.id });
  }
}

function Row({ entry, view, disabled, edit }: { entry: SettingsEntry; view: SettingsView; disabled: boolean; edit: Edit }) {
  const { t } = useHubTranslation();
  const field = entry.field;
  const dependencies = field?.dependencies;
  const editsValue = ['toggle', 'choice', 'scalar'].includes(entry.kind);
  const locked = disabled || !entry.enabled || (editsValue && field?.editable === false);
  const set = (value: Json) => edit('settings.set', { field_id: entry.id, value });
  return <li className="management-entry" data-entry-id={entry.id} data-child={!!entry.parent_id}>
    <div>
      <strong>{entry.label}</strong>
      {entry.description && <small>{entry.description}</small>}
      {entry.state_text && <small>{entry.state_text}</small>}
      {!entry.state_text && field?.value !== undefined && <small>{display(field.value)}</small>}
      {field?.type && <small>{t('project.valueType')}: {field.type}</small>}
      {dependencies && <ul className="management-dependencies">
        <li>{t('project.parentSetting')}: {dependencies.parent_setting}</li>
        {dependencies.requires.length > 0 && <li>{t('project.requires')}: {dependencies.requires.join(', ')}</li>}
        {dependencies.conflicts.length > 0 && <li>{t('project.conflicts')}: {dependencies.conflicts.join(', ')}</li>}
        {dependencies.exclusive && <li>{t('project.exclusive')}</li>}
        {dependencies.creation_only && <li>{t('project.creationOnly')}</li>}
      </ul>}
    </div>
    {entry.kind === 'toggle' && typeof field?.value === 'boolean' && field.editable
      ? <input type="checkbox" aria-label={entry.label} checked={field.value} disabled={locked}
          onChange={event => set(event.target.checked)} />
      : entry.kind === 'choice' && field?.choices?.length && field.editable
        ? <select aria-label={entry.label} disabled={locked}
            value={field.choices.findIndex(value => JSON.stringify(value) === JSON.stringify(field.value))}
            onChange={event => set(field.choices![Number(event.target.value)])}>
            <option value="-1" disabled>{display(field.value)}</option>
            {field.choices.map((value, index) => <option key={index} value={index}>{display(value)}</option>)}
          </select>
        : entry.enabled || entry.kind === 'disabled'
          ? <button type="button" disabled={locked || (entry.id === 'apply' && !view.review_id)}
              aria-label={entry.label} aria-pressed={entry.selected ?? undefined}
              onClick={() => entryAction(entry, view, edit)}>{entry.selected ? '✓' : '›'}</button>
          : null}
  </li>;
}

export function ProjectSettingsView({ view, disabled, edit, openLog, inputMemory }: {
  view: SettingsView; disabled: boolean; edit: Edit; openLog?: () => void; inputMemory: SettingsInputMemory;
}) {
  const { t } = useHubTranslation();
  const action = view.user_action;
  const key = draftKey(view.workerId, view.draft_id);
  const inputIdentity = action?.kind === 'input' && JSON.stringify([key, view.interaction_id, action.setting_id,
    action.continuation, action.types, action.protected ? undefined : action.accepted_value]);
  const retained = inputMemory.get(key);
  useEffect(() => {
    if (!inputIdentity || action?.kind !== 'input' || action.protected) inputMemory.delete(key);
  }, [key, inputIdentity, action, inputMemory]);
  const canReview = view.screen === 'project_settings_root' && !view.path.length && !action
    && !view.entries.some(entry => entry.id === 'review');
  return <section className="management-settings" aria-label={t('project.settings')}
    aria-busy={view.busy} data-draft-id={view.draft_id} data-settings-screen={view.screen}>
    {!!view.path.length && <p className="management-path">{view.path.join(' / ')}</p>}
    {view.guidance && <p role="status">{view.guidance}</p>}
    {view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {view.busy && <p role="status">{t('project.working')}</p>}
    {view.review != null && <div className="management-review"><h3>{t('project.review')}</h3><Review value={view.review} /></div>}
    {action?.kind === 'input' && inputIdentity && <InputAction key={inputIdentity}
      action={action} disabled={disabled} edit={edit}
      retained={!action.protected && retained?.identity === inputIdentity ? retained.value : undefined}
      remember={value => inputMemory.set(key, { identity: inputIdentity, value })} />}
    {action?.kind === 'confirmation' && <div className="management-review">
      <h3>{action.action}</h3><Review value={action.target} /><Review value={action.consequences} />
    </div>}
    {action?.kind === 'open_url' && /^https?:\/\//i.test(action.url) &&
      <a href={action.url} target="_blank" rel="noopener noreferrer">{t('project.openLink')}</a>}
    <ul className="management-entries">{view.entries.map(entry => <Row key={entry.id}
      entry={entry} view={view} disabled={disabled || view.busy} edit={edit} />)}</ul>
    {!view.closed && !view.busy && <div className="management-buttons">
      {(view.path.length > 0 || action?.kind === 'input') &&
        <button disabled={disabled} onClick={() => edit('settings.back')}>{t('menu.back')}</button>}
      {canReview && <button disabled={disabled} onClick={() => edit('settings.review')}>{t('project.review')}</button>}
      {!view.entries.some(entry => entry.id === 'discard') &&
        <button disabled={disabled} onClick={() => edit('settings.discard')}>{t('project.discard')}</button>}
    </div>}
  </section>;
}
