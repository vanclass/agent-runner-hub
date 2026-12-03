import { useHubTranslation, type MessageKey } from './i18n';
import type { RegistrationView } from './projectManagement';
import { InputAction } from './ProjectSettingsView';
import { DiagnosticDetails, ResultEvidence, Review } from './ProjectDiagnostic';
import { readableLabel } from './ProjectOperationDetails';
import type { RegistrationEntryPoint } from './useProjectRegistration';

export const registrationLabels: Record<RegistrationEntryPoint, MessageKey> = {
  new: 'project.newProject', link: 'project.linkProject', reconnect: 'project.reconnectProject', unlink: 'project.unlinkProject',
};

export function ProjectRegistrationView({ view, entryPoint, disabled, edit, openLog }: {
  view: RegistrationView; entryPoint: RegistrationEntryPoint; disabled: boolean;
  edit: (method: string, params?: Record<string, unknown>) => void;
  openLog?: () => void;
}) {
  const { t } = useHubTranslation();
  const action = view.user_action;
  const locked = disabled || view.busy || view.closed;
  const choices = action?.kind === 'confirmation' || action?.kind === 'ssh_readiness' ? action.choices : undefined;
  return <section className="management-registration" aria-busy={view.busy}
    data-registration-screen={view.screen} data-registration-draft={view.draft_id}
    data-registration-interaction={view.interaction_id} data-registration-review={view.review_id}>
    <h2>{t(registrationLabels[entryPoint])}</h2>
    <p className="management-path">{readableLabel(view.screen)}{view.phase && ' · ' + readableLabel(view.phase)}</p>
    {view.directory && <p className="management-directory">{t('project.directory')}: {view.directory}</p>}
    {view.guidance && <p role="status">{view.guidance}</p>}
    {view.diagnostic && <DiagnosticDetails diagnostic={view.diagnostic} openLog={openLog} />}
    {(view.busy || (disabled && !view.closed)) && <p role="status">{t('project.working')}</p>}
      {action?.kind === 'input' && <div hidden={view.busy}>
        <InputAction key={view.inputIdentity ?? view.interaction_id} inputId="project-registration-input"
          action={action} disabled={locked} edit={edit} />
      </div>}
    {!view.busy && <>
      {view.review != null && <div className="management-review"><h3>{t('project.review')}</h3>
        <Review value={view.review} /></div>}
      {!!view.consequences?.length && <div className="management-review" role="note">
        <h3>{t(view.selection_executes ? 'project.selectionExecutes' : 'project.consequences')}</h3>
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
      <ul className="management-entries">{view.entries.map(entry => <li key={entry.id}
        className="management-entry" data-entry-id={entry.id} data-child={!!entry.parent_id}>
        <div>
          {entry.state_text && <small>{entry.state_text}</small>}
          {!entry.state_text && entry.field?.value != null && <Review value={entry.field.value} />}
          {entry.description && <small>{entry.description}</small>}
        </div>
        <button type="button" disabled={locked || !entry.enabled || (choices != null && !choices.includes(entry.id))}
          aria-pressed={entry.selected ?? undefined}
          onClick={() => edit('registration.invoke', { action_id: entry.id })}>{entry.label}</button>
      </li>)}</ul>
      {view.result != null && <div className="management-review"><h3>{t('project.result')}</h3>
        <ResultEvidence value={view.result} /></div>}
      {view.recovery != null && <div className="management-review"><h3>{t('project.recovery')}</h3>
        <ResultEvidence value={view.recovery} /></div>}
      {view.back_available && <button disabled={locked} onClick={() => edit('registration.back')}>{t('menu.back')}</button>}
    </>}
  </section>;
}
