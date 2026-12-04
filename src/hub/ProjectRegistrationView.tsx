import { useId } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import type { RegistrationView, SettingsEntry } from './projectManagement';
import { InputAction } from './ProjectSettingsView';
import { DiagnosticDetails, ResultEvidence, Review } from './ProjectDiagnostic';
import type { RegistrationEntryPoint } from './useProjectRegistration';

export const registrationLabels: Record<RegistrationEntryPoint, MessageKey> = {
  new: 'project.newProject', link: 'project.linkProject', reconnect: 'project.reconnectProject', unlink: 'project.unlinkProject',
};

function RegistrationEntry({ entry, disabled, invoke }: { entry: SettingsEntry; disabled: boolean; invoke: () => void }) {
  const { t } = useHubTranslation();
  const id = useId();
  const field = informationFields[entry.id];
  const value = entry.field?.value;
  const radio = entry.selected != null;
  const toggle = entry.kind === 'toggle' && typeof value === 'boolean';
  const expanded = entry.kind === 'expand' ? entry.label.startsWith('▾') : undefined;
  return <li className="management-entry project-registration-entry" data-entry-id={entry.id}
    data-child={!!entry.parent_id} data-kind={entry.kind}>
    {field && entry.field ? <div className="project-field">
      <label htmlFor={id}>{t(field)}</label>
      <div><input id={id} readOnly title={typeof value === 'string' ? value : undefined}
        value={typeof value === 'string' ? value : ''} />
        <button disabled={disabled} onClick={invoke}>{t(entry.id === '__project_folder__' ? 'project.browseFolder' : 'project.editField')}</button></div>
    </div> : radio || toggle ? <label className="project-choice">
      <input type={radio ? 'radio' : 'checkbox'} checked={radio ? !!entry.selected : value === true}
        name={radio ? entry.field?.id ?? entry.parent_id ?? undefined : undefined}
        disabled={disabled} readOnly onClick={invoke} />{entry.label}
    </label> : <button type="button" disabled={disabled} aria-expanded={expanded} onClick={invoke}>
      {field ? t(field) : entry.label}</button>}
    {entry.state_text && !field && <small>{entry.state_text}</small>}
    {entry.description && <small>{entry.description}</small>}
  </li>;
}

const informationFields: Record<string, MessageKey> = {
  __project_id__: 'project.nameField', __link_project_id__: 'project.nameField',
  'project.metadata.product_name': 'project.productField',
  'project.metadata.company_name': 'project.organizationField',
  __project_folder__: 'project.folderStep', __folder_path__: 'project.folderStep',
};

export function ProjectRegistrationView({ view, entryPoint, title, disabled, edit, openLog }: {
  view: RegistrationView; entryPoint: RegistrationEntryPoint; disabled: boolean; title?: MessageKey;
  edit: (method: string, params?: Record<string, unknown>) => void;
  openLog?: () => void;
}) {
  const { t } = useHubTranslation();
  const action = view.user_action;
  const inputId = useId();
  const locked = disabled || view.busy || view.closed;
  const choices = action?.kind === 'confirmation' || action?.kind === 'ssh_readiness' ? action.choices : undefined;
  return <section className="management-registration" aria-busy={view.busy}
    data-registration-screen={view.screen} data-registration-draft={view.draft_id}
    data-registration-interaction={view.interaction_id} data-registration-review={view.review_id}>
    <h2>{t(title ?? (entryPoint === 'unlink' ? 'project.eligibleProjects' : 'project.registration'))}</h2>
    {view.directory && <p className="management-directory">{t('project.directory')}: {view.directory}</p>}
    {view.guidance && <p role="status">{view.guidance}</p>}
    {view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {!view.unavailable && (view.busy || (disabled && !view.closed)) && <p role="status">{t('project.working')}</p>}
      {action?.kind === 'input' && <div hidden={view.busy}>
        <InputAction key={view.inputIdentity ?? view.interaction_id} inputId={inputId}
          action={informationFields[action.setting_id] ? { ...action, prompt: t(informationFields[action.setting_id]) }
            : action} disabled={locked} edit={edit} />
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
      <ul className="management-entries">{view.entries.map(entry => <RegistrationEntry key={entry.id}
        entry={entry} disabled={locked || !entry.enabled || (choices != null && !choices.includes(entry.id))}
        invoke={() => edit('registration.invoke', { action_id: entry.id })} />)}</ul>
      {view.result != null && <div className="management-review"><h3>{t('project.result')}</h3>
        <ResultEvidence value={view.result} /></div>}
      {view.recovery != null && <div className="management-review"><h3>{t('project.recovery')}</h3>
        <ResultEvidence value={view.recovery} /></div>}
      {view.back_available && entryPoint !== 'unlink' && <button disabled={locked} onClick={() => edit('registration.back')}>{t('menu.back')}</button>}
    </>}
  </section>;
}
