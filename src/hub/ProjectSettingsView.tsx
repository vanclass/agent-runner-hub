
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { ProductEngine } from './GodotManagement';
import { draftKey, type Json, type PathSelection, type SettingsEntry, type SettingsView, type UserAction } from './projectManagement';
import { DiagnosticDetails, distinctDiagnostics, PresentationDiagnostics, ResultEvidence, Review, settingsReview } from './ProjectDiagnostic';
import { useNativePathPicker } from './useNativePathPicker';
import { StructureReview, StructureInput, type AccountRequest } from './ProjectStructure';
import { asRecord } from './projectManagementResults';
import { actionableValidation, disclosure, entryLabel, ProjectDisclosure, ProjectSelection, scalarType,
  useProjectPresentation } from './ProjectEntryPresentation';

type Edit = (method: string, params?: Record<string, unknown>) => void;
type SettingsEdit = (method: string, params?: Record<string, unknown>, input?: {
  selection: PathSelection; path: string; isCurrent: () => boolean;
}) => void;
type InputBuffer = { type: string; text: string; boolean: boolean };
export type SettingsInputMemory = Map<string, { identity: string; value: InputBuffer }>;
const display = (value: Json | undefined) => value == null ? '—'
  : typeof value === 'string' ? value : JSON.stringify(value);
const rowControl = (id: string) => `[data-entry-id="${CSS.escape(id)}"] :is(input, button, select):enabled`;
const actionControl = '.management-input :is(input, select, textarea, button):enabled';

export function hierarchyDepth(entry: SettingsEntry, entries: SettingsEntry[]) {
  const seen = new Set([entry.id]);
  let parent = entry.parent_id;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    parent = entries.find(row => row.id === parent)?.parent_id ?? null;
  }
  return seen.size - 1;
}

function inlineType(entry: SettingsEntry) {
  if (entry.id === 'structure') return;
  if (entry.kind === 'git_inline_group' && entry.selection) return;
  return scalarType(entry, 'settings.set', ['scalar', 'rename', 'browse']);
}

export function ScalarInput({ type, onValue, inputRef, ...props }: Omit<React.ComponentProps<'input'>, 'type' | 'onChange'> & {
  inputRef?: React.Ref<HTMLInputElement>;
  type: string; onValue: (value: string) => void;
}) {
  return <input {...props} ref={inputRef} type={type === 'string' ? 'text' : 'number'}
    step={type === 'integer' ? 1 : type === 'number' ? 'any' : undefined}
    onChange={event => onValue(event.target.value)} />;
}

export function ChoiceInput({ type, onSelect, ...props }: Omit<React.ComponentProps<'input'>, 'type' | 'onChange' | 'onSelect'> & {
  type: 'radio' | 'checkbox'; onSelect: (checked: boolean) => void;
}) {
  return <input {...props} type={type} onChange={event => onSelect(event.target.checked)} />;
}

export function InputAction({ formId, action, disabled, edit, retained, remember, inputId = 'project-setting-input' }: {
  formId?: string;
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
  return <form id={formId} className="management-input" onSubmit={event => {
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
    {!formId && <button type="submit" disabled={disabled}>{t('project.submit')}</button>}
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

function InlineSetting({ type, label, value, staged, optional, disabled, set, onChange }: {
  type: string; label: string; value?: Json; optional?: boolean; disabled: boolean;
  staged?: string;
  set: (value: Json) => void; onChange: (text: string) => void;
}) {
  const { t } = useHubTranslation();
  const accepted = value == null ? '' : display(value);
  const text = staged ?? accepted;
  const [issue, setIssue] = useState(false);
  return <form className="settings-inline" onSubmit={event => {
    event.preventDefault();
    const value = type === 'string' ? text : text === '' ? null : Number(text);
    if (typeof value === 'number' && (!Number.isFinite(value) || (type === 'integer' && !Number.isSafeInteger(value)))) {
      setIssue(true);
    } else if (text !== accepted) set(value);
  }}>
    <ScalarInput aria-label={label} type={type} value={text}
      required={type !== 'string' && !optional} disabled={disabled}
      onValue={value => { setIssue(false); onChange(value); }} />
    {issue && <small role="alert">{t('project.invalidValue')}</small>}
    <button type="submit" disabled={disabled || text === accepted}>{t('project.submit')}</button>
  </form>;
}

export function SettingDependencies({ dependencies, label = id => id }: {
  dependencies: NonNullable<NonNullable<SettingsEntry['field']>['dependencies']>;
  label?: (id: string) => string;
}) {
  const { t } = useHubTranslation();
  return <ul className="management-dependencies">
    <li>{t('project.parentSetting')}: {label(dependencies.parent_setting)}</li>
    {dependencies.requires.length > 0 && <li>{t('project.requires')}: {dependencies.requires.map(label).join(', ')}</li>}
    {dependencies.conflicts.length > 0 && <li>{t('project.conflicts')}: {dependencies.conflicts.map(label).join(', ')}</li>}
    {dependencies.exclusive && <li>{t('project.exclusive')}</li>}
    {dependencies.creation_only && <li>{t('project.creationOnly')}</li>}
  </ul>;
}

type EntryPresentation = ReturnType<typeof useProjectPresentation>;
function Row({ entry, select, presentation, view, disabled, edit, browse, pickerPending, staged, stage }: {
  entry: SettingsEntry; view: SettingsView; disabled: boolean; edit: Edit;
  select?: EntryPresentation['rows'][number]['select']; presentation: EntryPresentation;
  browse: (selection: PathSelection, id: string) => void; pickerPending: boolean;
  staged?: string; stage: (entry: SettingsEntry, text: string) => void;
}) {
  const { t } = useHubTranslation();
  const field = entry.field;
  const dependencies = field?.dependencies;
  const type = inlineType(entry);
  const editsValue = type != null || ['toggle', 'choice', 'scalar'].includes(entry.kind);
  const locked = disabled || !entry.enabled || (editsValue && field?.editable === false);
  const set = (value: Json) => edit('settings.set', { field_id: entry.id, value });
  const label = entryLabel(entry);
  const boolean = entry.boolean_value ?? field?.value;
  const selection = entry.selection;
  const browseOnly = entry.id === 'browse_files' || entry.id === 'deployment:browse' ||
    (entry.kind === 'git_inline_child' && selection?.continuation === 'settings.set');
  const canBrowse = selection && ['file', 'directory'].includes(selection.kind) &&
    (selection.continuation === 'settings.set' || selection.continuation === 'settings.submit') &&
    Array.isArray(selection.invoke_actions);
  const depth = hierarchyDepth(entry, view.entries);
  const acquire = (id: string) => edit('settings.invoke', { action_id: id });
  return <li className="management-entry settings-entry" data-entry-id={entry.id} data-depth={depth}
    style={{ '--settings-depth': depth } as CSSProperties}>
    <div>
      {!select && (type || !disclosure(entry)) && <strong>{label}</strong>}
      {!select && entry.description && <small>{entry.description}</small>}
      {!select && entry.state_text && !type && entry.kind !== 'choice' && !label.includes(entry.state_text) &&
        <small>{entry.state_text}</small>}
      {!select && !type && !entry.state_text && disclosure(entry) && !field?.protected && field?.value != null &&
        <small>{display(field.value)}</small>}
      {!entry.state_text && entry.kind === 'status' && label !== entry.label && <small>{entry.label}</small>}
      {!field?.protected && entry.validation?.reason && actionableValidation(entry.validation) &&
        entry.validation.reason !== entry.state_text && entry.validation.reason !== entry.description &&
        <small role="alert">{entry.validation.reason}</small>}
      {dependencies && <SettingDependencies dependencies={dependencies} />}
    </div>
    <div className="settings-controls">
    {select ? <ProjectSelection select={select} disabled={disabled} invoke={row => entryAction(row, view, edit)}
      set={(control, value) => edit('settings.set', { field_id: control.id, value })} />
    : type ? <InlineSetting type={type} label={label} value={field?.value} staged={staged} optional={field?.optional}
      disabled={locked} set={set} onChange={text => stage(entry, text)} />
    : disclosure(entry) ? <ProjectDisclosure entry={entry} open={presentation.opened(entry)} disabled={locked}
        toggle={() => presentation.toggle(entry, acquire)} acquire={acquire} />
    : (entry.kind === 'toggle' || entry.kind === 'disabled') && typeof boolean === 'boolean'
      ? <ChoiceInput type="checkbox" aria-label={label} checked={boolean} disabled={locked} onSelect={set} />
      : entry.kind === 'choice' && !!field?.choices?.length
        ? <select aria-label={label} disabled={locked}
            value={field.choices.findIndex(value => JSON.stringify(value) === JSON.stringify(field.value))}
            onChange={event => set(field.choices![Number(event.target.value)])}>
            <option value="-1" disabled>{display(field.value)}</option>
            {field.choices.map((value, index) => <option key={index} value={index}>{display(value)}</option>)}
          </select>
        : typeof entry.selected === 'boolean' && entry.parent_id
          ? <ChoiceInput type="radio" name={entry.parent_id} aria-label={label} checked={entry.selected} disabled={locked}
              onSelect={() => entryAction(entry, view, edit)} />
        : !browseOnly && entry.interaction !== 'information' && entry.enabled
          ? <button type="button" className={entry.id === 'review' ? 'settings-review-trigger' : undefined}
              disabled={locked || (entry.id === 'apply' && !view.review_id)}
              aria-label={label} aria-pressed={entry.selected ?? undefined}
              onClick={() => entryAction(entry, view, edit)}>
              {label}</button>
          : null}
    {canBrowse && <button type="button" data-picker disabled={locked || pickerPending}
      aria-label={t('directory.browseFor', { field: label })} aria-busy={pickerPending}
      onClick={() => browse(selection, entry.id)}>{t('directory.browse')}</button>}
    {type && selection?.runner_create_directory && <button type="button" disabled={locked || pickerPending}
      onClick={() => edit('settings.invoke', { action_id: entry.id })}>{t('project.createFolder')}</button>}
    </div>
  </li>;
}

export function SettingsDiagnostics({ view, openLog }: { view: SettingsView; openLog?: () => void }) {
  const { t } = useHubTranslation();
  const currency = view.component_currency?.state === 'unavailable' ? view.component_currency.diagnostic : undefined;
  const status = view.entries.find(entry => entry.kind === 'status' && entry.id === 'component_currency');
  return <>
    {view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {currency && <div className="management-currency">
      <strong>{status ? entryLabel(status) : t('project.componentUnavailable')}</strong>
      {distinctDiagnostics([currency], [view.diagnostic]).map(item =>
        <DiagnosticDetails key="currency" diagnostic={item} openLog={openLog} />)}
    </div>}
    <PresentationDiagnostics items={distinctDiagnostics(view.presentation_diagnostics ?? [], [view.diagnostic, currency])}
      openLog={openLog} />
  </>;
}

export function ProjectSettingsView({ view, projectName, active, windowGeneration, disabled, edit, openLog, inputMemory,
  accounts, methods, promote }: {
  accounts: Map<string, AccountRequest>; methods: string[]; promote: boolean;
  view: SettingsView; projectName: string; active: boolean; windowGeneration: MutableRefObject<number>;
  disabled: boolean; edit: SettingsEdit; openLog?: () => void; inputMemory: SettingsInputMemory;
}) {
  const { t, tr } = useHubTranslation();
  const action = view.user_action;
  const conversion = !!asRecord(view.review).structure || !!view.execution;
  const structureInput = action?.kind === 'input' && action.setting_id === 'structure' &&
    action.types.includes('object') && action.required_fields?.includes('child') && action.continuation === 'settings.submit';
  const key = draftKey(view.workerId, view.draft_id);
  const path = JSON.stringify([view.screen, view.path]);
  const presentation = useProjectPresentation(path, view.entries);
  const picker = useNativePathPicker(JSON.stringify([key, active, view.screen, view.interaction_id, path]));
  const section = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const previousControls = useRef(new Map<string, string>());
  const lastRow = useRef<string>();
  const directValue = useRef<{ field: string; value: Json }>();
  const [staged, setStaged] = useState<Record<string, { accepted: string; text: string }>>({});
  const [focus, setFocus] = useState<{ selector?: string; path: string; back?: boolean }>();
  const busy = view.busy || disabled;
  const locked = busy || !!view.closed;
  const fieldKey = (entry: SettingsEntry) => JSON.stringify([path, entry.id]);
  function stage(entry: SettingsEntry, text: string) {
    picker.invalidate();
    setStaged(previous => ({
      ...previous, [fieldKey(entry)]: { accepted: display(entry.field?.value), text },
    }));
  }
  useEffect(() => {
    if (view.busy || view.user_action) return;
    const accepted = new Map(view.entries.map(entry =>
      [JSON.stringify([path, entry.id]), display(entry.field?.value)]));
    setStaged(previous => {
      const retained = Object.entries(previous).filter(([key, buffer]) =>
        JSON.parse(key)[0] !== path || accepted.get(key) === buffer.accepted);
      return retained.length === Object.keys(previous).length ? previous : Object.fromEntries(retained);
    });
  }, [path, view.busy, view.entries, view.user_action]);
  useLayoutEffect(() => {
    ++generation.current;
    return () => { ++generation.current; };
  }, [active, key]);

  function dispatch(method: string, params?: Record<string, unknown>) {
    picker.invalidate();
    const id = params?.action_id ?? params?.field_id;
    if (typeof id === 'string') lastRow.current = id;
    directValue.current = method === 'settings.set' && typeof id === 'string'
      ? { field: id, value: params!.value as Json } : undefined;
    const selector = method === 'settings.review' ? '.settings-review-trigger:enabled'
      : lastRow.current && rowControl(lastRow.current);
    setFocus({ selector, path, back: method === 'settings.back' || method === 'settings.submit' || id === 'return' });
    return edit(method, params);
  }
  const inputIdentity = action?.kind === 'input' && JSON.stringify([key, view.interaction_id, action.setting_id,
    action.continuation, action.types, action.protected ? undefined : action.accepted_value]);
  const retained = inputMemory.get(key);
  const attempted = action?.kind === 'input' && !action.protected &&
    directValue.current?.field === action.setting_id ? directValue.current : undefined;
  const attemptedBuffer = attempted ? {
    type: action?.kind === 'input' ? action.types[0] : '',
    text: attempted.value == null ? '' : display(attempted.value), boolean: attempted.value === true,
  } : undefined;
  async function browse(selection: PathSelection, id: string) {
    const route = generation.current;
    const window = windowGeneration.current;
    const isCurrent = () => active && route === generation.current && window === windowGeneration.current;
    const result = await picker.pick(selection, isCurrent);
    if (!result || !isCurrent()) return;
    lastRow.current = id;
    setFocus({ selector: rowControl(id), path });
    if (result.path != null) {
      directValue.current = selection.field_id ? { field: selection.field_id, value: result.path } : undefined;
      const field = view.entries.find(entry => entry.id === selection.field_id);
      if (selection.kind === 'directory' && field) stage(field, result.path);
      edit(selection.continuation, {}, { selection, path: result.path, isCurrent });
    }
  }
  useLayoutEffect(() => {
    if (!focus || locked || picker.pending || !active) return;
    setFocus(undefined);
    if (path !== focus.path && !focus.back && focus.selector) previousControls.current.set(focus.path, focus.selector);
    const selector = action?.kind === 'input' ? actionControl
      : path === focus.path ? focus.selector : focus.back ? previousControls.current.get(path) ?? focus.selector : undefined;
    const target = (selector && section.current?.querySelector<HTMLElement>(selector)) ||
      section.current?.querySelector<HTMLElement>('.management-path');
    target?.focus();
  }, [focus, locked, picker.pending, active, path, action]);
  useEffect(() => {
    if (!inputIdentity || action?.kind !== 'input' || action.protected) inputMemory.delete(key);
  }, [key, inputIdentity, action, inputMemory]);
  const canReview = view.screen === 'project_settings_root' && !view.path.length && !action
    && !view.entries.some(entry => entry.id === 'review');
  const showCommands = !view.closed && !view.busy;
  const commands = presentation.rows.filter(({ entry, select }) =>
    !select && !entry.field && !entry.selection && entry.enabled && entry.interaction === 'action' &&
    ['review', 'discard', 'apply'].includes(entry.id) && !(conversion && entry.id === 'apply'));
  function command(id: string) {
    const entry = commands.find(row => row.entry.id === id)?.entry;
    if (!entry) return null;
    return <div data-entry-id={id}>
      {entry.description && <small>{entry.description}</small>}
      {entry.state_text && <small>{entry.state_text}</small>}
      <button type="button" className={id === 'review' ? 'settings-review-trigger' : undefined}
        disabled={locked || (id === 'apply' && !view.review_id)} aria-pressed={entry.selected ?? undefined}
        onClick={() => entryAction(entry, view, dispatch)}>{entryLabel(entry)}</button>
    </div>;
  }
  return <section ref={section} className="management-settings" aria-label={t('project.settings')}
    aria-busy={view.busy} data-draft-id={view.draft_id} data-settings-screen={view.screen}>
    <h2 className="management-path" tabIndex={-1}>
      {(view.breadcrumb_labels?.length ? view.breadcrumb_labels : [t('menu.settings'), projectName, ...view.path]).join(' · ')}
    </h2>
    {picker.pending && <p role="status">{t('project.pickingPath')}</p>}
    {picker.error && <p role="alert">{t('project.pickPathFailed', { reason: tr(picker.error) })}</p>}
    {view.guidance && actionableValidation(view.validation) && <p role="status">{view.guidance}</p>}
    {view.unchanged && <p role="status">{t('project.unchanged')}</p>}
    <SettingsDiagnostics view={view} openLog={openLog} />
    <ProductEngine view={view} disabled={locked} active={active} selected={ids => setStaged(previous => {
      const remaining = { ...previous };
      for (const entry of view.entries) if (ids.includes(entry.id)) delete remaining[fieldKey(entry)];
      return remaining;
    })} />
    {view.recovery && <details className="management-review">
      <summary>{t('project.recovery')}</summary>
      <ResultEvidence value={view.recovery} />
    </details>}
    {view.busy && <p role="status">{t('project.working')}</p>}
    {conversion ? <StructureReview key={view.review_id} view={view} disabled={locked}
      methods={methods} accounts={accounts} edit={dispatch} />
      : view.review != null && <div className="management-review"><Review value={settingsReview(view.review)}
      settingLabels={view.review_labels} localizeFields /></div>}
    {action?.kind === 'input' && inputIdentity && (structureInput
      ? <StructureInput key={inputIdentity} action={action} disabled={locked || !methods.includes('settings.submit')}
          promote={promote} edit={dispatch} initial={retained?.identity === inputIdentity ? retained.value.text : undefined}
          remember={text => inputMemory.set(key, { identity: inputIdentity, value: { type: 'object', text, boolean: false } })} />
      : <InputAction key={inputIdentity}
      action={action} disabled={disabled} edit={dispatch}
      retained={!action.protected && retained?.identity === inputIdentity ? retained.value : attemptedBuffer}
      remember={value => inputMemory.set(key, { identity: inputIdentity, value })} />)}
    {action?.kind === 'confirmation' && <div className="management-review">
      <h3>{action.action}</h3><Review value={action.target} /><Review value={action.consequences} />
    </div>}
    {action?.kind === 'open_url' && /^https?:\/\//i.test(action.url) &&
      <a href={action.url} target="_blank" rel="noopener noreferrer">{t('project.openLink')}</a>}
    <ul className="management-entries">{presentation.rows.filter(({ entry }) => entry.kind !== 'path_choice' &&
      (!['project_settings_path_browser', 'project_settings_pr_document_browser'].includes(view.screen) ||
        entry.id === 'create_directory')).map(({ entry, select }) => {
      if ((conversion && entry.id === 'apply') || commands.some(row => row.entry === entry)) return null;
      if (entry.id === 'component_currency' && entry.kind === 'status' &&
          view.component_currency?.state === 'unavailable' && view.component_currency.diagnostic) return null;
      const buffer = staged[fieldKey(entry)];
      return <Row key={select?.group ?? entry.id}
      entry={entry} select={select} presentation={presentation} view={view} disabled={locked} edit={dispatch}
      browse={(selection, id) => void browse(selection, id)} pickerPending={picker.pending}
        staged={buffer?.accepted === display(entry.field?.value) ? buffer.text : undefined}
        stage={stage} />;
    })}</ul>
    {(showCommands || commands.length > 0) && <div className="management-buttons settings-commands">
      {showCommands &&
        (view.path.length > 0 || action?.kind === 'input' || view.screen !== 'project_settings_root' && !view.review_id) &&
        <button className="settings-back" disabled={disabled} onClick={() => dispatch('settings.back')}>{t('menu.back')}</button>}
      {command('discard')}
      {showCommands && !view.entries.some(entry => entry.id === 'discard') &&
        <button data-discard disabled={disabled} onClick={() => dispatch('settings.discard')}>{t('project.discard')}</button>}
      {command('review')}
      {command('apply')}
      {showCommands && canReview && <button className="settings-review-trigger" disabled={disabled}
        onClick={() => dispatch('settings.review')}>{t('project.review')}</button>}
    </div>}
  </section>;
}
