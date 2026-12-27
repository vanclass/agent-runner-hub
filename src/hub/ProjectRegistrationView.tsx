import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import { ProductEngine } from './GodotManagement';
import type { RegistrationView, SettingsEntry } from './projectManagement';
import { ChoiceInput, hierarchyDepth, InputAction, ScalarInput, SettingDependencies } from './ProjectSettingsView';
import { DiagnosticDetails, distinctDiagnostics, PresentationDiagnostics, ResultEvidence, Review } from './ProjectDiagnostic';
import { operationDiagnostic, operationPresentationDiagnostics, ProjectResultSummary } from './ProjectOperationDetails';
import type { ProjectOperationAttempt } from './ProjectOperationObservation';
import { registrationExecutionResult } from './projectManagementResults';
import { RegistrationReview } from './RegistrationReview';
import type { RegistrationEdit, RegistrationEntryPoint } from './useProjectRegistration';
import type { useRegistrationInformation } from './useRegistrationInformation';
import { useNativePathPicker } from './useNativePathPicker';
import { submitRegistrationPath, supportsRegistrationPath } from './registrationPath';
import { actionableValidation, disclosure, entryLabel, ProjectDisclosure, ProjectSelection,
  useProjectPresentation } from './ProjectEntryPresentation';

export const registrationLabels: Record<RegistrationEntryPoint, MessageKey> = {
  new: 'project.newProject', link: 'project.linkProject', unlink: 'project.unlinkProject',
};

const scalarControl = '.management-input :is(input, textarea, select, button[type="submit"]):enabled';
const inlineControl = '.project-field input:enabled';
const entryControl = (id: string) => `[data-entry-id="${CSS.escape(id)}"] :is(input, button, select):enabled`;

function RegistrationEntry({ entry, disabled, invoke, set, directPath }: {
  entry: SettingsEntry; disabled: boolean; invoke: () => void;
  set?: (value: NonNullable<SettingsEntry['field']>['value']) => void; directPath?: () => void;
}) {
  const { t } = useHubTranslation();
  const path = entry.id === '__folder_path__';
  const value = entry.boolean_value ?? entry.field?.value;
  const radio = entry.selected != null;
  const toggle = (entry.kind === 'toggle' || entry.kind === 'disabled') && typeof value === 'boolean';
  const label = path ? t('project.folderStep') : entryLabel(entry);
  const choices = entry.kind === 'choice' && set ? entry.field?.choices : undefined;
  return <>
    {radio || toggle ? <label className="project-choice">
      <ChoiceInput type={radio ? 'radio' : 'checkbox'} checked={radio ? !!entry.selected : value === true}
        name={entry.structure ? 'structure' : entry.parent_id ?? undefined}
        disabled={disabled}
        onSelect={checked => toggle && set ? set(checked) : invoke()} />{label}
    </label> : choices?.length ? <label className="project-choice">{label}
      <select disabled={disabled} value={choices.findIndex(choice => JSON.stringify(choice) === JSON.stringify(value))}
        onChange={event => set?.(choices[Number(event.target.value)])}>
        <option value={-1} disabled>{entry.state_text || '—'}</option>
        {choices.map((choice, index) => <option key={index} value={index}>{String(choice)}</option>)}
      </select>
    </label> : entry.interaction === 'information' ? <strong>{label}</strong>
      : <button type="button" disabled={disabled} onClick={invoke}>{label}</button>}
    {entry.structure === 'multi' && <small data-repository-id={entry.repository_id}>
      {t(entry.repository_id ? 'project.addSibling' : 'project.createRepository')}
    </small>}
    {directPath && <button type="button" disabled={disabled} onClick={directPath}>{t('project.enterPath')}</button>}
  </>;
}

function InlineField({ field, information, active, browse, pickerPending, onChange, onSubmit }: {
  field: ReturnType<typeof useRegistrationInformation>['fields'][number];
  information: ReturnType<typeof useRegistrationInformation>; active: boolean; browse?: () => void;
  pickerPending: boolean; onChange: (value: string) => void; onSubmit: () => void;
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
    if (active) {
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [active, issue, disabled]);
  const label = field.label ? t(field.label) : field.entry.semantic_label || field.entry.label;
  const canSubmit = !disabled && (!information.pendingInline || information.pendingId === field.id);
  return <div className="project-field">
      <label htmlFor={id}>{label}</label>
      <div><ScalarInput inputRef={input} id={id} type={field.type} value={field.value} disabled={disabled}
        aria-invalid={issue && !issue.unverified ? true : undefined} aria-describedby={issue ? id + '-issue' : undefined}
        onValue={onChange}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || field.label) return;
          event.preventDefault();
          if (canSubmit && field.changed) onSubmit();
        }} />
        {browse && <button type="button" disabled={disabled || pickerPending} aria-busy={pickerPending}
          onClick={browse}>{t(field.id === information.folderId ? 'project.browseFolder' : 'directory.browse')}</button>}
        {!field.label && field.changed && <button type="button" disabled={!canSubmit}
          onClick={onSubmit}>{t('project.submit')}</button>}
      </div>
      {issue && <small id={id + '-issue'} role="alert">{t(issue.invalid ? 'project.invalidValue'
        : issue.unverified ? 'project.registrationUncertain' : 'project.correctRegistrationField')}</small>}
    </div>;
}

export function ProjectRegistrationView({ view: page, entryPoint, attempt, title, active, disabled, information, edit, fieldEdit,
  bindPathDestination, isCurrent, returnToManagement, children }: {
  children: React.ReactNode;
  view: RegistrationView; entryPoint: RegistrationEntryPoint; disabled: boolean; title?: string; fieldEdit: boolean;
  attempt?: ProjectOperationAttempt;
  active: boolean; information: ReturnType<typeof useRegistrationInformation>;
  edit: RegistrationEdit;
  bindPathDestination: () => () => boolean;
  isCurrent: (view: RegistrationView) => boolean;
  returnToManagement: (closedSelector: RegistrationView) => void;
}) {
  const { t, tr } = useHubTranslation();
  const picker = useNativePathPicker(page.interaction_id);
  const [pathPage, setPathPage] = useState<RegistrationView>();
  const view = pathPage ?? page;
  const action = view.user_action;
  const inputId = useId();
  const section = useRef<HTMLElement>(null);
  const focusedEntry = useRef<string>();
  const focusedControl = useRef<HTMLElement>();
  const scalarOrigin = useRef<string>();
  const previousPhase = useRef(view.phase);
  const [focusReturn, setFocusReturn] = useState<{ interaction: string; selector: string }>();
  const locked = disabled || information.working || !!pathPage || view.busy || view.closed;
  const fieldFeedback = information.fields.some(field => !!field.issue);
  const choices = action?.kind === 'confirmation' || action?.kind === 'ssh_readiness' ? action.choices : undefined;

  function restore(next: RegistrationView, selector = inlineControl) {
    setFocusReturn({ interaction: next.interaction_id, selector });
  }

  async function submitField(id: string) {
    const destination = bindPathDestination();
    const next = await information.submitInformation(undefined, id);
    if (next && !next.closed && destination() && next.phase === view.phase) restore(next, entryControl(id));
  }

  async function editAndRestore(method: string, params?: Record<string, unknown>) {
    if (locked) return;
    const destination = bindPathDestination();
    const admission = await edit(method, params, view);
    const result = await admission?.settled;
    const next = result?.view;
    if (!next || !result.operation?.terminal || !destination()) return;
    if (next.closed) {
      if (view.screen === 'registration_recovery' && method === 'registration.back' &&
          result.outcome === 'success') returnToManagement(next);
      return;
    }
    const returning = result.outcome === 'success' && (method === 'registration.back' || method === 'registration.submit');
    const origin = action?.kind === 'input' ? scalarOrigin.current : undefined;
    if (returning && origin && next.entries.some(entry => entry.id === origin && entry.enabled)) {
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
    setPathPage({ ...view, entries: information.visibleEntries });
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
    } finally { setPathPage(undefined); }
  }
  useEffect(() => {
    if (locked) return;
    const changedPhase = previousPhase.current !== view.phase;
    previousPhase.current = view.phase;
    if (focusReturn) setFocusReturn(undefined);
    if (!active || view.closed) return;
    const returning = focusReturn?.interaction === view.interaction_id;
    const recover = document.activeElement === document.body && focusedEntry.current;
    if (!changedPhase && !returning && !recover) return;
    if (!changedPhase && !returning && focusedControl.current?.isConnected && focusedControl.current.matches(':enabled')) {
      focusedControl.current.focus({ preventScroll: true });
      return;
    }
    const selector = returning ? focusReturn.selector : !changedPhase && recover ? entryControl(recover) : inlineControl;
    const target = section.current?.querySelector<HTMLElement>(selector)
      ?? section.current?.querySelector<HTMLElement>(inlineControl)
      ?? section.current?.querySelector<HTMLElement>('h2');
    if (changedPhase) section.current?.querySelector('.registration-scroll')?.scrollTo(0, 0);
    target?.focus({ preventScroll: true });
  }, [active, focusReturn, locked, view.closed, view.interaction_id, view.phase]);

  const parent = view.review != null || (view.navigation
    ? view.navigation.phases.some(phase => phase.id === view.screen)
    : view.screen === view.phase && view.recovery == null);
  const productPage = view.entries.some(entry => entry.id === 'product:information');
  const contextualBack = (productPage || view.screen === 'registration_recovery' || !!action || (!parent && !view.closed) ||
    (!!view.directory && !information.fields.length)) &&
    !view.entries.some(entry => entry.kind === 'back' && entry.enabled);
  const visibleEntries = pathPage?.entries ?? information.visibleEntries;
  const presentation = useProjectPresentation(information.pendingInline ? view.phase ?? view.screen : view.screen, visibleEntries);
  const acquire = (id: string) => void editAndRestore('registration.invoke', { action_id: id });
  const recovery = view.screen === 'registration_recovery' ? view.recovery_inventory : undefined;
  const result = registrationExecutionResult(attempt);
  const diagnostic = view.diagnostic ?? (result && result.outcome !== 'success'
    ? operationDiagnostic(result, attempt?.events ?? []) : undefined);
  const issues = distinctDiagnostics([view.presentation_diagnostic, ...(result ? operationPresentationDiagnostics(result) : [])]);
  const commands = presentation.rows.filter(({ entry, select }) => !select && !entry.field && !entry.selection &&
    (!view.selection_executes || !!action) && (entry.kind === 'back' || entry.kind === 'continue' ||
      ['continue', 'cancel'].includes(entry.id) || choices?.includes(entry.id) ||
      (view.review_id && entry.kind === 'execute')));
  const fields = presentation.rows.filter(row => !commands.includes(row));
  const scm = view.screen === 'link_existing_scm' && !view.entries.some(row => row.id === 'continue')
    ? fields.find(row => row.select?.group === 'scm')?.select : undefined;

  function applyEntry(method: string, params: Record<string, unknown>) {
    if (information.hasEdits && !action) {
      void information.submitInformation(undefined, undefined, { method, params });
    } else void editAndRestore(method, params);
  }

  return <section ref={section} className="management-registration" aria-busy={page.busy || information.working || !!pathPage}
    onFocusCapture={event => {
      const target = event.target as HTMLElement;
      focusedControl.current = target;
      focusedEntry.current = target.closest<HTMLElement>('[data-entry-id]')?.dataset.entryId;
    }}
    data-registration-screen={view.screen} data-registration-draft={view.draft_id}
    data-registration-interaction={view.interaction_id} data-registration-review={view.review_id}
    data-registration-intent={view.intent} data-registration-operation={view.operation}>
    <div className="registration-scroll">
    <h2 tabIndex={-1}>{title ?? t(entryPoint === 'unlink' ? 'project.eligibleProjects' : 'project.registration')}</h2>
    {children}
    <ProductEngine view={view} disabled={locked || information.pendingInline} active={active && !pathPage}
      selected={information.clearEdits} />
    {entryPoint === 'unlink' && !view.closed && !action && view.selection_executes &&
      <p role="note">{t('project.unlinkSelection')}</p>}
    {entryPoint === 'unlink' && !view.closed && (view.project_id || view.project_folder) &&
      <div className="unlink-identity"><strong>{view.project_id}</strong><small>{view.project_folder}</small></div>}
    {result && <ProjectResultSummary operation={result} reviewed={attempt?.binding?.reviewed} />}
    {picker.error && <p role="alert">{t('project.pickPathFailed', { reason: tr(picker.error) })}</p>}
    {entryPoint === 'new' && action?.kind === 'input' && view.directory &&
      <p>{t('project.directory')} · {view.directory}</p>}
    {!fieldFeedback && !diagnostic && view.guidance && actionableValidation(view.validation) &&
      <p role="status">{view.guidance}</p>}
    {diagnostic && <DiagnosticDetails diagnostic={diagnostic} />}
    <PresentationDiagnostics items={issues} />
    {recovery?.diagnostics.map(({ diagnostic }, index) =>
      diagnostic && <DiagnosticDetails key={index} diagnostic={diagnostic} />)}
    {recovery && [...(recovery.drafts ?? []), ...(recovery.attempts ?? [])].map(({ name, identity, diagnostic }, index) =>
      diagnostic && <div className="registration-recovery-diagnostic" key={index}>
        {(name || identity) && <strong>{name || identity}</strong>}
        <DiagnosticDetails diagnostic={diagnostic} />
      </div>)}
    {action?.kind === 'input' && !information.pendingInline && <div>
      <InputAction key={view.inputIdentity ?? view.interaction_id} inputId={inputId}
        formId={inputId + '-scalar'} action={action} disabled={locked} edit={(method, params) => void editAndRestore(method, params)} />
    </div>}
    {view.review != null && <RegistrationReview value={view.review} settingLabels={view.review_labels} />}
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
      <a href={locked ? undefined : action.url} aria-disabled={locked} target="_blank" rel="noopener noreferrer">{t('project.openLink')}</a>}
    {entryPoint === 'unlink' && !action && !view.closed && !view.entries.length && <p>{t('project.noEligibleProjects')}</p>}
    {information.folderIssue && <p role="status">{t('project.typedFolderUnavailable')}</p>}
    <form id={inputId + '-entries'} noValidate autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (information.canContinue) void information.submitInformation();
    }}>
    {!!fields.length && <ul className="management-entries">{fields.map(renderEntry)}</ul>}
      {information.advanceIssue && <p role="status">{t('project.completeRegistrationInformation')}</p>}
    </form>
    {view.recovery != null && <details className="management-review"><summary>{t('project.recovery')}</summary>
      <ResultEvidence value={view.recovery} /></details>}
    {information.destinationUnavailable && <p role="status">{t('project.destinationUnavailable')}</p>}
    </div>
    <footer className="registration-commands">
      {view.back_available && contextualBack && entryPoint !== 'unlink' &&
        <button className="registration-back" disabled={locked}
          onClick={() => productPage && !action ? applyEntry('registration.back', {}) :
            void editAndRestore('registration.back')}>{t('menu.back')}</button>}
      {!!commands.length && <ul>{commands.map(renderEntry)}</ul>}
      {action?.kind === 'input' && !information.pendingInline &&
        <button type="submit" form={inputId + '-scalar'} disabled={locked}>{t('project.submit')}</button>}
      {information.showContinue && <div data-entry-id="continue">
        <button type="submit" form={inputId + '-entries'} disabled={!information.canContinue}>
          {information.continueLabel ?? t('project.continueRegistration')}
        </button>
      </div>}
      {scm && <button type="button" disabled={locked || !scm.selected?.enabled}
        onClick={() => scm.selected && applyEntry('registration.invoke', { action_id: scm.selected.id })}>
        {t('project.continueRegistration')}
      </button>}
    </footer>
  </section>;

  function renderEntry({ entry, select }: typeof presentation.rows[number]) {
      const direct = entry.id === 'direct_file' && visibleEntries.some(row => row.id === 'browse_files' &&
        row.enabled && supportsRegistrationPath(row.selection));
      const selection = direct ? undefined : entry.selection;
      const field = entry.field;
      const scalar = information.fields.find(row => row.entry.id === entry.id);
      const canSet = fieldEdit && field?.continuation === 'registration.set';
      const set = canSet ? (value: typeof entry.choice) =>
        applyEntry('registration.set', { action_id: entry.id, value }) : undefined;
      const invoke = () => {
        if (set && entry.choice != null) { set(entry.choice); return; }
        const params = { action_id: entry.id };
        if (entry.selected != null || entry.kind === 'product' || entry.kind === 'product_new' ||
            entry.kind === 'draft_product') applyEntry('registration.invoke', params);
        else void editAndRestore('registration.invoke', params);
      };
      const needsTypes = entry.id === 'product:type' && !visibleEntries.some(child => child.parent_id === entry.id);
      const depth = hierarchyDepth(entry, visibleEntries);
      const id = scalar?.id ?? entry.id;
      const rowDisabled = locked || information.pendingInline || !entry.enabled ||
        (choices != null && !choices.includes(entry.id)) ||
        (field?.editable === false && (entry.kind === 'choice' || entry.kind === 'toggle' || entry.selected != null));
      const unlinkTarget = entryPoint === 'unlink' && view.selection_executes && !action &&
        !entry.field && !selection && !select && !disclosure(entry) && entry.kind !== 'back' &&
        entry.interaction !== 'information' && entry.selected == null;
      return <li key={entry.registration_id ? JSON.stringify([id, entry.registration_id]) : id}
        className="management-entry project-registration-entry" data-entry-id={id} data-kind={entry.kind}
        data-removal={unlinkTarget || (entryPoint === 'unlink' && choices?.includes(id) && id !== 'cancel' && entry.kind !== 'back')}
        data-primary={entryPoint !== 'unlink' && !!view.review_id && entry.kind !== 'back' && !['back', 'cancel'].includes(id)}
        data-depth={depth} style={{ '--settings-depth': depth } as CSSProperties}>
        {unlinkTarget ? <>
          <strong>{entryLabel(entry)}</strong>
          <button type="button" disabled={rowDisabled} onClick={invoke}
            aria-label={t('project.removeRegistration') + ' · ' + entryLabel(entry)}>
            {t('project.removeRegistration')}
          </button>
        </> : select ? <ProjectSelection select={select} disabled={locked || information.pendingInline}
            invoke={choice => applyEntry('registration.invoke', { action_id: choice.id })}
            set={fieldEdit ? (control, value) => applyEntry('registration.set', { action_id: control.id, value }) : undefined} />
          : scalar ? <InlineField field={scalar} information={information} active={active} pickerPending={picker.pending}
          browse={supportsRegistrationPath(selection) ? () => void browse(selection, id, true) : undefined}
          onSubmit={() => void submitField(id)}
          onChange={value => { picker.invalidate(); information.change(id, value); }} />
          : disclosure(entry) ? <ProjectDisclosure entry={entry} open={!needsTypes && presentation.opened(entry)}
            disabled={rowDisabled} toggle={() => {
              if (needsTypes) {
                applyEntry('registration.invoke', { action_id: entry.id });
                if (presentation.opened(entry)) return;
              }
              presentation.toggle(entry, acquire);
            }} acquire={acquire} />
          : <RegistrationEntry entry={entry}
            disabled={rowDisabled || (!!selection && (picker.pending || !supportsRegistrationPath(selection)))}
            set={set} invoke={selection ? () => void browse(selection, id) : invoke}
            directPath={entry.kind === 'data_sheet' && supportsRegistrationPath(selection) &&
              selection.invoke_actions.includes(entry.id) ? invoke : undefined} />}
        {!select && entry.state_text && (!scalar || !entry.enabled) && <small>{entry.state_text}</small>}
        {!select && entry.description && <small>{entry.description}</small>}
        {!select && !entry.enabled && !entry.state_text && !entry.description && entry.semantic_label &&
          entry.semantic_label !== entry.label && <small>{entry.label}</small>}
        {field?.dependencies && <SettingDependencies dependencies={field.dependencies} label={id => {
          const projected = visibleEntries.find(row => row.field?.id === id || row.id === id);
          return projected?.semantic_label || projected?.label || id;
        }} />}
      </li>;
  }
}
