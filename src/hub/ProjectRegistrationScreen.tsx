import { useLayoutEffect, useRef, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { ProjectRegistrationView } from './ProjectRegistrationView';
import type { RegistrationView } from './projectManagement';
import type { RegistrationEdit, RegistrationEntryPoint } from './useProjectRegistration';
import { registrationDestination, useRegistrationInformation } from './useRegistrationInformation';
import { asRecord } from './projectManagementResults';

export function ProjectRegistrationScreen({ kind, view, active, disabled, navigate, fieldEdit, edit, isCurrent,
  refresh, openLog, returnToManagement, startAnother, windowGeneration }: {
  kind: RegistrationEntryPoint; view: RegistrationView;
  active: boolean; disabled: boolean; navigate: boolean; fieldEdit: boolean;
  edit: RegistrationEdit; isCurrent: (view: RegistrationView) => boolean;
  refresh?: () => void; openLog?: () => void; returnToManagement?: () => void; startAnother: () => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t } = useHubTranslation();
  const locked = disabled || view.busy || view.closed || !!view.unavailable;
  const information = useRegistrationInformation(view, edit, locked);
  const page = information.presentation;
  const lastNavigation = useRef(page.navigation);
  useLayoutEffect(() => {
    if (page.navigation && !page.busy && !page.unavailable) lastNavigation.current = page.navigation;
  }, [page]);
  const phases = (page.navigation ?? lastNavigation.current)?.phases ?? [];
  const currentPhase = page.navigation?.phases.find(phase => phase.current);
  const routeGeneration = useRef(0);
  useLayoutEffect(() => { ++routeGeneration.current; return () => { ++routeGeneration.current; }; }, [active]);

  function bindPathDestination() {
    const route = routeGeneration.current;
    const window = windowGeneration.current;
    return () => active && routeGeneration.current === route && windowGeneration.current === window;
  }

  const wizard = kind !== 'unlink';
  return <div className={wizard ? 'project-wizard' : 'project-connection-screen'} hidden={!active}>
    {wizard && <nav className="project-steps" aria-label={t('project.wizardSteps')}>
      <ol>{phases.map((phase, index) => (
        <li key={phase.id}><button type="button" data-step={index + 1} data-phase={phase.id}
          data-completed={phase.complete} data-visited={phase.visited} data-available={!!page.navigation && phase.available}
          aria-current={currentPhase?.id === phase.id ? 'step' : undefined}
          disabled={!navigate || locked || information.formLocked || !registrationDestination(view, phase.id)}
          onClick={() => void information.submitInformation(phase.id)}>
          <span className="project-step-number" aria-hidden="true">{phase.complete ? '✓' : index + 1}</span>
          <span>{phase.label}</span>
        </button></li>
      ))}</ol>
    </nav>}
    <div className="management-content project-registration-content">
      {returnToManagement && <button className="project-return" onClick={returnToManagement}>
        ← {t('project.title')}
      </button>}
      {view.unavailable && <p role="alert">{t('project.registrationUnavailable')}</p>}
      {page.intent === 'reconnect' && page.operation === 'reconnect' && !page.closed && !page.review &&
        (page.diagnostic || page.guidance) && <p role="status">{t('project.reconnectTargetGuidance')}</p>}
      {asRecord(page.review).recovered_pending === true && <p role="status">{t('project.pendingLinkReview')}</p>}
      {refresh && page.refresh_available && <button type="button" disabled={locked}
        onClick={refresh}>{t('project.refreshActivity')}</button>}
      <ProjectRegistrationView view={page} entryPoint={kind}
        title={currentPhase?.label} active={active} information={information}
        bindPathDestination={bindPathDestination} isCurrent={isCurrent}
        disabled={locked} edit={edit} fieldEdit={fieldEdit} openLog={openLog} />
      {page.closed && <button onClick={startAnother} disabled={disabled}>{t('project.startAnother')}</button>}
    </div>
  </div>;
}
