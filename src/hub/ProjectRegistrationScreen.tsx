import { useLayoutEffect, useRef, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { ProjectRegistrationView } from './ProjectRegistrationView';
import type { RegistrationView } from './projectManagement';
import type { RegistrationEdit, RegistrationEntryPoint } from './useProjectRegistration';
import { registrationDestination, useRegistrationInformation } from './useRegistrationInformation';
import { asRecord } from './projectManagementResults';
import { actionableValidation } from './ProjectEntryPresentation';

export function ProjectRegistrationScreen({ kind, view, active, disabled, navigate, fieldEdit, edit, isCurrent,
  refresh, returnToManagement, startAnother, windowGeneration }: {
  kind: RegistrationEntryPoint; view: RegistrationView;
  active: boolean; disabled: boolean; navigate: boolean; fieldEdit: boolean;
  edit: RegistrationEdit; isCurrent: (view: RegistrationView) => boolean;
  refresh?: () => void; returnToManagement: (closedSelector?: RegistrationView) => void; startAnother: () => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t } = useHubTranslation();
  const locked = disabled || view.busy || view.closed || !!view.unavailable;
  const information = useRegistrationInformation(view, edit, locked, fieldEdit);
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
    {wizard && page.screen !== 'registration_recovery' && <nav className="project-steps" aria-label={t('project.wizardSteps')}>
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
      {kind === 'unlink' && <button className="project-return" onClick={() => returnToManagement()}>
        ← {t('project.title')}
      </button>}
      {view.unavailable && <p role="alert">{t('project.registrationUnavailable')}</p>}
      {page.intent === 'reconnect' && page.operation === 'reconnect' && !page.closed && !page.review &&
        (page.diagnostic || page.guidance && actionableValidation(page.validation)) &&
        <p role="status">{t('project.reconnectTargetGuidance')}</p>}
      {asRecord(page.review).recovered_pending === true && <p role="status">{t('project.pendingLinkReview')}</p>}
      {page.restoredEntry && <p role="status">{t('project.recovery')} · {page.restoredEntry.label}</p>}
      {refresh && (page.refresh_available || page.recovery_projection_unavailable) && !view.unavailable &&
        <button type="button" data-registration-refresh disabled={locked}
        onClick={refresh}>{t('project.refreshActivity')}</button>}
      <ProjectRegistrationView view={page} entryPoint={kind}
        title={page.title ?? currentPhase?.label} active={active} information={information}
        bindPathDestination={bindPathDestination} isCurrent={isCurrent}
        disabled={locked} edit={edit} fieldEdit={fieldEdit} returnToManagement={returnToManagement} />
      {page.closed && <button onClick={startAnother} disabled={disabled}>{t('project.startAnother')}</button>}
      {view.unavailable && !page.closed && <button type="button" disabled={disabled}
        onClick={startAnother}>{t('project.reconnect')}</button>}
    </div>
  </div>;
}
