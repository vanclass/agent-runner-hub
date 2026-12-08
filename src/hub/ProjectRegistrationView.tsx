import { useEffect, useId, useRef, useState } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import type { RegistrationView, SettingsEntry } from './projectManagement';
import { InputAction } from './ProjectSettingsView';
import { DiagnosticDetails, ResultEvidence, Review } from './ProjectDiagnostic';
import type { RegistrationEdit, RegistrationEntryPoint } from './useProjectRegistration';
import type { useRegistrationInformation } from './useRegistrationInformation';
import { useNativePathPicker } from './useNativePathPicker';
import { submitRegistrationPath, supportsRegistrationPath } from './registrationPath';

export const registrationLabels: Record<RegistrationEntryPoint, MessageKey> = {
  new: 'project.newProject', link: 'project.linkProject', reconnect: 'project.reconnectProject', unlink: 'project.unlinkProject',
};

const scalarControl = '.management-input :is(input, textarea, select, button[type="submit"]):enabled';
const inlineControl = '.project-field input:enabled';
const entryControl = (id: string) => `[data-entry-id="${CSS.escape(id)}"] :is(input, button):enabled`;
const reviewFields: Record<string, MessageKey> = {
  project_id: 'project.reviewFields.project_id',
  project_folder: 'project.reviewFields.project_folder',
  organization_name: 'project.reviewFields.organization_name',
  product_name: 'project.reviewFields.product_name',
  project_type: 'project.reviewFields.project_type',
  scm: 'project.reviewFields.scm',
  repository: 'project.reviewFields.repository',
  versioning: 'project.reviewFields.versioning',
  build_release: 'project.reviewFields.build_release',
  feature_access: 'project.reviewFields.feature_access',
  recovered_pending: 'project.reviewFields.recovered_pending',
  operation: 'project.reviewFields.operation',
  missing_configuration: 'project.reviewFields.missing_configuration',
  id: 'project.reviewFields.id',
  path: 'project.reviewFields.path',
  branch: 'project.reviewFields.branch',
  revision: 'project.reviewFields.revision',
  origin: 'project.reviewFields.origin',
  repository_uuid: 'project.reviewFields.repository_uuid',
  sections: 'project.reviewFields.sections',
  title: 'project.reviewFields.title',
  rows: 'project.reviewFields.rows',
  label: 'project.reviewFields.label',
  value: 'project.reviewFields.value',
};

function RegistrationEntry({ entry, disabled, invoke, directPath }: {
  entry: SettingsEntry; disabled: boolean; invoke: () => void; directPath?: () => void;
}) {
  const { t } = useHubTranslation();
  const path = entry.id === '__folder_path__';
  const value = entry.field?.value;
  const radio = entry.selected != null;
  const toggle = entry.kind === 'toggle' && typeof value === 'boolean';
  const expanded = entry.expanded ?? (entry.kind === 'expand' ? entry.label.startsWith('▾') : undefined);
  return <li className="management-entry project-registration-entry" data-entry-id={entry.id}
    data-child={!!entry.parent_id} data-kind={entry.kind}>
    {radio || toggle ? <label className="project-choice">
      <input type={radio ? 'radio' : 'checkbox'} checked={radio ? !!entry.selected : value === true}
        name={radio ? entry.field?.id ?? entry.parent_id ?? undefined : undefined}
        disabled={disabled} readOnly onClick={invoke} />{entry.label}
    </label> : <button type="button" disabled={disabled} aria-expanded={expanded} onClick={invoke}>
      {path ? t('project.folderStep') : entry.label}</button>}
    {directPath && <button type="button" disabled={disabled} onClick={directPath}>{t('project.enterPath')}</button>}
    {entry.state_text && <small>{entry.state_text}</small>}
    {entry.description && <small>{entry.description}</small>}
  </li>;
}

function InlineField({ field, information, active, browse, pickerPending, onChange, openLog }: {
  field: ReturnType<typeof useRegistrationInformation>['fields'][number];
  information: ReturnType<typeof useRegistrationInformation>; active: boolean; browse?: () => void;
  pickerPending: boolean; onChange: (value: string) => void; openLog?: () => void;
}) {
  const { t } = useHubTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const { issue } = field;
  const focusedIssue = useRef<typeof issue>();
  const disabled = information.formLocked || !field.editable;
  useEffect(() => {
    if (!issue || disabled || focusedIssue.current === issue) return;
    focusedIssue.current = issue;
    if (active) input.current?.focus();
  }, [active, issue, disabled]);
  return <li className="management-entry project-registration-entry" data-entry-id={field.id}>
    <div className="project-field">
      <label htmlFor={id}>{t(field.label)}</label>
      <div><input ref={input} id={id} value={field.value} disabled={disabled}
        placeholder={field.id === information.productId ? information.projectName : undefined}
        aria-invalid={issue && !issue.unverified ? true : undefined} aria-describedby={issue ? id + '-issue' : undefined}
        onChange={event => onChange(event.target.value)} />
        {browse && <button type="button" disabled={disabled || pickerPending} aria-busy={pickerPending}
          onClick={browse}>{t('project.browseFolder')}</button>}</div>
      {issue && <section id={id + '-issue'}>
        {issue.diagnostic ? <DiagnosticDetails diagnostic={issue.diagnostic} openLog={openLog} />
          : <small role="alert">{issue.guidance || t(issue.unverified ? 'project.registrationUncertain' : 'project.correctRegistrationField')}</small>}
      </section>}
    </div>
  </li>;
}

export function ProjectRegistrationView({ view, entryPoint, title, active, disabled, information, edit, backInteraction,
  bindPathDestination, isCurrent, openLog }: {
  view: RegistrationView; entryPoint: RegistrationEntryPoint; disabled: boolean; title?: MessageKey;
  active: boolean; information: ReturnType<typeof useRegistrationInformation>;
  edit: RegistrationEdit; backInteraction?: string;
  bindPathDestination: () => () => boolean;
  isCurrent: (view: RegistrationView) => boolean;
  openLog?: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const picker = useNativePathPicker(view.interaction_id);
  const [applyingPath, setApplyingPath] = useState(false);
  const [creationFeedback, setCreationFeedback] = useState<{ interaction: string; text: string }>();
  const action = view.user_action;
  const inputId = useId();
  const section = useRef<HTMLElement>(null);
  const scalarOrigin = useRef<string>();
  const handledBack = useRef<string>();
  const [focusReturn, setFocusReturn] = useState<{ interaction: string; selector: string }>();
  const locked = disabled || information.working || applyingPath || view.busy || view.closed;
  const fieldFeedback = information.fields.some(field => !!field.issue);
  const choices = action?.kind === 'confirmation' || action?.kind === 'ssh_readiness' ? action.choices : undefined;

  function restore(next: RegistrationView, selector = inlineControl) {
    setFocusReturn({ interaction: next.interaction_id, selector });
  }

  async function successfulEdit(current: RegistrationView, method: string, params?: Record<string, unknown>) {
    const admission = await edit(method, params, current);
    const result = await admission?.settled;
    if (result?.operation?.terminal && result.outcome === 'success') return result.view;
  }

  async function leaveCreation(current: RegistrationView, destination = bindPathDestination()) {
    const returnAction = current.entries.find(row => row.id === '__folder_path__' && row.enabled && row.selection);
    if (!returnAction || !destination() || !isCurrent(current)) return;
    const input = await successfulEdit(current, 'registration.invoke', { action_id: returnAction.id });
    if (input?.user_action?.kind === 'input' && input.user_action.setting_id === information.folderId &&
        destination() && isCurrent(input)) {
      return successfulEdit(input, 'registration.back');
    }
  }

  async function createFolder() {
    if (locked || !supportsRegistrationPath(information.folderSelection)) return;
    const [id] = information.folderSelection.invoke_actions;
    if (id !== information.folderId) return;
    const destination = bindPathDestination();
    setApplyingPath(true);
    try {
      const browser = await successfulEdit(view, 'registration.invoke', { action_id: id });
      if (browser?.entries.some(row => row.id === 'create_directory' && row.enabled) &&
          destination() && isCurrent(browser)) {
        await editAndRestore('registration.invoke', { action_id: 'create_directory' }, browser);
      }
    } finally { setApplyingPath(false); }
  }

  async function editAndRestore(method: string, params?: Record<string, unknown>, expected = view) {
    const destination = bindPathDestination();
    const admission = await edit(method, params, expected);
    const result = await admission?.settled;
    const next = result?.view;
    if (!next || next.closed || !result.operation?.terminal) return;
    const returning = result.outcome === 'success' && (method === 'registration.back' || method === 'registration.submit');
    const origin = action?.kind === 'input' ? scalarOrigin.current : undefined;
    if (returning && origin === 'create_directory' && next.entries.some(row => row.id === '__folder_path__' && row.selection) &&
        destination()) {
      const returned = await leaveCreation(next, destination);
      if (returned && destination()) {
        scalarOrigin.current = undefined;
        if (next.guidance) setCreationFeedback({ interaction: returned.interaction_id, text: next.guidance });
        restore(returned, entryControl(information.folderId));
      }
    } else if (returning && origin && next.entries.some(entry => entry.id === origin && entry.enabled)) {
      scalarOrigin.current = undefined;
      restore(next, entryControl(origin));
    } else if (next.user_action?.kind === 'input') {
      if (result.outcome === 'success' && typeof params?.action_id === 'string') scalarOrigin.current = params.action_id;
      restore(next, scalarControl);
    } else if (returning) {
      scalarOrigin.current = undefined;
      restore(next);
    }
  }

  async function browse(selection: SettingsEntry['selection'], id: string, staged = false) {
    if (locked || !supportsRegistrationPath(selection)) return;
    const destination = bindPathDestination();
    const current = (candidate: RegistrationView) => destination() && isCurrent(candidate);
    const result = await picker.pick(selection, () => current(view));
    const target = entryControl(id);
    if (!result || !current(view)) return;
    if (result.path == null || staged) {
      if (result.path != null) information.change(id, result.path);
      restore(view, target);
      return;
    }
    setApplyingPath(true);
    try {
      const next = await submitRegistrationPath(view, selection, result.path, edit, current);
      if (next && current(next)) {
        if (next.user_action?.kind === 'input') {
          scalarOrigin.current = id;
          restore(next, scalarControl);
        } else {
          restore(next, target);
        }
      }
    } finally { setApplyingPath(false); }
  }
  useEffect(() => {
    if (locked) return;
    const fromBack = backInteraction === view.interaction_id && handledBack.current !== backInteraction;
    if (fromBack) handledBack.current = backInteraction;
    if (focusReturn) setFocusReturn(undefined);
    if (!active || view.closed || (!fromBack && focusReturn?.interaction !== view.interaction_id)) return;
    const selector = fromBack ? inlineControl : focusReturn?.selector ?? inlineControl;
    const target = section.current?.querySelector<HTMLElement>(selector)
      ?? section.current?.querySelector<HTMLElement>(inlineControl)
      ?? section.current?.querySelector<HTMLElement>('h2');
    target?.focus();
  }, [active, backInteraction, focusReturn, locked, view.closed, view.interaction_id]);

  return <section ref={section} className="management-registration" aria-busy={view.busy || information.working || applyingPath}
    data-registration-screen={view.screen} data-registration-draft={view.draft_id}
    data-registration-interaction={view.interaction_id} data-registration-review={view.review_id}
    data-registration-intent={view.intent} data-registration-operation={view.operation}>
    <h2 tabIndex={-1}>{t(title ?? (entryPoint === 'unlink' ? 'project.eligibleProjects' : 'project.registration'))}</h2>
    {picker.pending && <p role="status">{t('project.pickingPath')}</p>}
    {picker.error && <p role="alert">{t('project.pickPathFailed', { reason: tr(picker.error) })}</p>}
    {entryPoint === 'new' && action?.kind === 'input' && view.directory &&
      <p>{t('project.directory')} · {view.directory}</p>}
    {creationFeedback?.interaction === view.interaction_id && <p role="status">{creationFeedback.text}</p>}
    {!fieldFeedback && view.guidance && <p role="status">{view.guidance}</p>}
    {!fieldFeedback && view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {!view.unavailable && (view.busy || information.working || (disabled && !view.closed)) && <p role="status">{t('project.working')}</p>}
      {action?.kind === 'input' && !information.pendingInline && <div hidden={view.busy || information.working}>
        <InputAction key={view.inputIdentity ?? view.interaction_id} inputId={inputId}
          action={action} disabled={locked} edit={(method, params) => void editAndRestore(method, params)} />
      </div>}
    {!view.busy && <>
      {view.review != null && <div className="management-review"><h3>{t('project.review')}</h3>
        <Review value={view.review} settingLabels={view.review_labels}
          fieldLabels={Object.fromEntries(Object.entries(reviewFields).map(([field, key]) => [field, t(key)]))} /></div>}
      {!!view.consequences?.length && <div className="management-review" role="note">
        <h3>{t('project.consequences')}</h3>
        <Review value={view.consequences} />
      </div>}
      {action?.kind === 'confirmation' && <div className="management-review">
        <h3>{action.action}</h3><Review value={action.target} /><Review value={action.consequences} />
      </div>}
      {action?.kind === 'ssh_readiness' && <div className="management-review">
        <h3>{t('project.sshReadiness')}</h3><ResultEvidence value={action.evidence} />
        {action.public_key && <pre className="management-public-key">{action.public_key}</pre>}
      </div>}
      {action?.kind === 'open_url' && /^https?:\/\//i.test(action.url) &&
        <a href={action.url} target="_blank" rel="noopener noreferrer">{t('project.openLink')}</a>}
      {entryPoint === 'unlink' && !view.closed && !view.entries.length && <p>{t('project.noEligibleProjects')}</p>}
      {information.folderIssue && <p role="status">{t('project.typedFolderUnavailable')}</p>}
    </>}
    {!!information.fields.length && <form onSubmit={event => {
      event.preventDefault();
      if (information.canContinue) void information.continueRegistration();
    }}>
      <ul className="management-entries">{information.fields.map(field => <InlineField
        key={field.id} field={field} information={information} active={active} pickerPending={picker.pending}
        browse={field.id === information.folderId && information.folderSelection?.kind === 'directory'
          ? () => void browse(information.folderSelection, field.id, true) : undefined}
        onChange={value => { picker.invalidate(); information.change(field.id, value); }} openLog={openLog} />)}</ul>
      {information.advanceIssue && <p role="status">{t('project.completeRegistrationInformation')}</p>}
      {information.canCreateFolder && <button type="button" data-entry-id="create-folder"
        disabled={locked || picker.pending || information.formLocked} onClick={() => void createFolder()}>
        {t('project.createFolder')}</button>}
      {information.showContinue && <div data-entry-id="continue"><button type="submit" disabled={!information.canContinue}>
        {information.continueLabel ?? t('project.continueRegistration')}
      </button></div>}
    </form>}
    {!view.busy && <>
      {!!information.visibleEntries.length && <ul className="management-entries">{information.visibleEntries.map(entry => {
        const direct = entry.id === 'direct_file' && information.visibleEntries.some(row => row.id === 'browse_files' &&
          row.enabled && supportsRegistrationPath(row.selection));
        const selection = direct ? undefined : entry.selection;
        const invoke = () => void editAndRestore('registration.invoke', { action_id: entry.id });
        return <RegistrationEntry
        key={entry.registration_id ? JSON.stringify([entry.id, entry.registration_id]) : entry.id}
        entry={entry} disabled={locked || !entry.enabled || (choices != null && !choices.includes(entry.id)) ||
          (!!selection && (picker.pending || !supportsRegistrationPath(selection)))}
        invoke={selection ? () => void browse(selection, entry.id) : invoke}
        directPath={entry.kind === 'data_sheet' && supportsRegistrationPath(selection) &&
          selection.invoke_actions.includes(entry.id) ? invoke : undefined} />;
      })}</ul>}
      {view.result != null && <div className="management-review"><h3>{t('project.result')}</h3>
        <ResultEvidence value={view.result} /></div>}
      {view.recovery != null && <div className="management-review"><h3>{t('project.recovery')}</h3>
        <ResultEvidence value={view.recovery} /></div>}
      {view.back_available && entryPoint !== 'unlink' && <button disabled={locked} onClick={() => {
        if (entryPoint === 'new' && view.directory &&
            view.entries.some(entry => entry.id === '__folder_path__' && entry.selection)) {
          void leaveCreation(view).then(next => { if (next) restore(next, entryControl(information.folderId)); });
        } else void editAndRestore('registration.back');
      }}>{t('menu.back')}</button>}
    </>}
  </section>;
}
