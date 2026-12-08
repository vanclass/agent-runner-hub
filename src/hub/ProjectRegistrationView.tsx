import { useEffect, useId, useRef } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import type { RegistrationView, SettingsEntry } from './projectManagement';
import { InputAction } from './ProjectSettingsView';
import { DiagnosticDetails, ResultEvidence, Review } from './ProjectDiagnostic';
import type { RegistrationEntryPoint } from './useProjectRegistration';
import type { useRegistrationInformation } from './useRegistrationInformation';

export const registrationLabels: Record<RegistrationEntryPoint, MessageKey> = {
  new: 'project.newProject', link: 'project.linkProject', reconnect: 'project.reconnectProject', unlink: 'project.unlinkProject',
};

function RegistrationEntry({ entry, disabled, invoke }: { entry: SettingsEntry; disabled: boolean; invoke: () => void }) {
  const { t } = useHubTranslation();
  const path = entry.id === '__folder_path__';
  const value = entry.field?.value;
  const radio = entry.selected != null;
  const toggle = entry.kind === 'toggle' && typeof value === 'boolean';
  const expanded = entry.kind === 'expand' ? entry.label.startsWith('▾') : undefined;
  return <li className="management-entry project-registration-entry" data-entry-id={entry.id}
    data-child={!!entry.parent_id} data-kind={entry.kind}>
    {radio || toggle ? <label className="project-choice">
      <input type={radio ? 'radio' : 'checkbox'} checked={radio ? !!entry.selected : value === true}
        name={radio ? entry.field?.id ?? entry.parent_id ?? undefined : undefined}
        disabled={disabled} readOnly onClick={invoke} />{entry.label}
    </label> : <button type="button" disabled={disabled} aria-expanded={expanded} onClick={invoke}>
      {path ? t('project.folderStep') : entry.label}</button>}
    {entry.state_text && <small>{entry.state_text}</small>}
    {entry.description && <small>{entry.description}</small>}
  </li>;
}

function InlineField({ field, information, active, openLog }: {
  field: ReturnType<typeof useRegistrationInformation>['fields'][number];
  information: ReturnType<typeof useRegistrationInformation>; active: boolean; openLog?: () => void;
}) {
  const { t } = useHubTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const { issue } = field;
  const disabled = information.formLocked || !field.editable;
  useEffect(() => {
    if (active && issue && !disabled) input.current?.focus();
  }, [active, issue, disabled]);
  return <li className="management-entry project-registration-entry" data-entry-id={field.id}>
    <div className="project-field">
      <label htmlFor={id}>{t(field.label)}</label>
      <div><input ref={input} id={id} value={field.value} disabled={disabled}
        placeholder={field.id === information.productId ? information.projectName : undefined}
        aria-invalid={issue && !issue.unverified ? true : undefined} aria-describedby={issue ? id + '-issue' : undefined}
        onChange={event => information.change(field.id, event.target.value)} />
        {field.id === information.folderId && <button type="button" disabled={disabled}
          onClick={() => void information.browse()}>{t('project.browseFolder')}</button>}</div>
      {issue && <section id={id + '-issue'}>
        {issue.diagnostic ? <DiagnosticDetails diagnostic={issue.diagnostic} openLog={openLog} />
          : <small role="alert">{issue.guidance || t(issue.unverified ? 'project.registrationUncertain' : 'project.correctRegistrationField')}</small>}
      </section>}
    </div>
  </li>;
}

export function ProjectRegistrationView({ view, entryPoint, title, active, disabled, information, edit, openLog }: {
  view: RegistrationView; entryPoint: RegistrationEntryPoint; disabled: boolean; title?: MessageKey;
  active: boolean; information: ReturnType<typeof useRegistrationInformation>;
  edit: (method: string, params?: Record<string, unknown>) => void;
  openLog?: () => void;
}) {
  const { t } = useHubTranslation();
  const action = view.user_action;
  const inputId = useId();
  const locked = disabled || information.working || view.busy || view.closed;
  const fieldFeedback = information.fields.some(field => !!field.issue);
  const choices = action?.kind === 'confirmation' || action?.kind === 'ssh_readiness' ? action.choices : undefined;
  return <section className="management-registration" aria-busy={view.busy || information.working}
    data-registration-screen={view.screen} data-registration-draft={view.draft_id}
    data-registration-interaction={view.interaction_id} data-registration-review={view.review_id}>
    <h2>{t(title ?? (entryPoint === 'unlink' ? 'project.eligibleProjects' : 'project.registration'))}</h2>
    {view.directory && <p className="management-directory">{t('project.directory')}: {view.directory}</p>}
    {!fieldFeedback && view.guidance && <p role="status">{view.guidance}</p>}
    {!fieldFeedback && view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {!view.unavailable && (view.busy || information.working || (disabled && !view.closed)) && <p role="status">{t('project.working')}</p>}
      {action?.kind === 'input' && !information.pendingInline && <div hidden={view.busy || information.working}>
        <InputAction key={view.inputIdentity ?? view.interaction_id} inputId={inputId}
          action={action} disabled={locked} edit={edit} />
      </div>}
    {!view.busy && <>
      {view.review != null && <div className="management-review"><h3>{t('project.review')}</h3>
        <Review value={view.review} /></div>}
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
        key={field.id} field={field} information={information} active={active} openLog={openLog} />)}</ul>
      {information.advanceIssue && <p role="status">{t('project.completeRegistrationInformation')}</p>}
      {information.showContinue && <div data-entry-id="continue"><button type="submit" disabled={!information.canContinue}>
        {information.continueLabel ?? t('project.continueRegistration')}
      </button></div>}
    </form>}
    {!view.busy && <>
      {!!information.visibleEntries.length && <ul className="management-entries">{information.visibleEntries.map(entry => <RegistrationEntry key={entry.id}
        entry={entry} disabled={locked || !entry.enabled || (choices != null && !choices.includes(entry.id))}
        invoke={() => entry.kind === 'path_choice' && information.chooseFolder ? void information.chooseFolder(entry)
          : edit('registration.invoke', { action_id: entry.id })} />)}</ul>}
      {view.result != null && <div className="management-review"><h3>{t('project.result')}</h3>
        <ResultEvidence value={view.result} /></div>}
      {view.recovery != null && <div className="management-review"><h3>{t('project.recovery')}</h3>
        <ResultEvidence value={view.recovery} /></div>}
      {view.back_available && entryPoint !== 'unlink' && <button disabled={locked} onClick={() => edit('registration.back')}>{t('menu.back')}</button>}
    </>}
  </section>;
}
