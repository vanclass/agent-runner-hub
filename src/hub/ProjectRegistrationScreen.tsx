import { useLayoutEffect, useRef, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { ProjectRegistrationView } from './ProjectRegistrationView';
import type { RegistrationView } from './projectManagement';
import type { RegistrationEdit, RegistrationEntryPoint } from './useProjectRegistration';
import { registrationDestination, useRegistrationInformation } from './useRegistrationInformation';
import { asRecord, registrationCompletion, registrationEffect } from './projectManagementResults';
import type { ProjectOperationAttempt } from './ProjectOperationObservation';

export function ProjectRegistrationScreen({ kind, view, attempt, active, disabled, navigate, fieldEdit, edit, isCurrent,
  refresh, returnToManagement, retry, windowGeneration }: {
  kind: RegistrationEntryPoint; view: RegistrationView;
  attempt?: ProjectOperationAttempt;
  active: boolean; disabled: boolean; navigate: boolean; fieldEdit: boolean;
  edit: RegistrationEdit; isCurrent: (view: RegistrationView) => boolean;
  refresh?: () => void; returnToManagement: (closedSelector?: RegistrationView) => void; retry: () => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t } = useHubTranslation();
  const completion = registrationCompletion(attempt?.operation);
  const settled = registrationEffect(attempt?.operation);
  const locked = disabled || view.busy || view.closed || !!view.unavailable || !!settled;
  const information = useRegistrationInformation(view, edit, locked, fieldEdit);
  const page = information.presentation;
  const lastNavigation = useRef(page.navigation);
  useLayoutEffect(() => {
    if (page.navigation && !page.busy && !page.unavailable) lastNavigation.current = page.navigation;
  }, [page]);
  const phases = (page.navigation ?? lastNavigation.current)?.phases ?? [];
  const currentPhase = phases.find(phase => completion ? phase.id === completion.phase_id : phase.current);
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
      <ol>{phases.map((phase, index) => {
        const complete = phase.id === phases.at(-1)?.id ? phase.id === completion?.phase_id : phase.complete;
        return (
        <li key={phase.id}><button type="button" data-step={index + 1} data-phase={phase.id}
          data-completed={complete} data-visited={phase.visited}
          aria-description={complete ? t('project.stepDone') : phase.visited ? t('project.stepVisited') : undefined}
          data-available={!settled && !!page.navigation && phase.available}
          aria-current={currentPhase?.id === phase.id ? 'step' : undefined}
          disabled={!navigate || locked || information.formLocked || !registrationDestination(view, phase.id)}
          onClick={() => void information.submitInformation(phase.id)}>
          <span className="project-step-number" aria-hidden="true">{complete ? '✓' : index + 1}</span>
          <span>{phase.label}</span>
        </button></li>
        );
      })}</ol>
    </nav>}
    <div className="management-content project-registration-content">
      <ProjectRegistrationView view={page} entryPoint={kind} attempt={attempt}
        title={page.title ?? currentPhase?.label} active={active} information={information}
        bindPathDestination={bindPathDestination} isCurrent={isCurrent}
        disabled={locked} edit={edit} fieldEdit={fieldEdit} returnToManagement={returnToManagement}>
        {kind === 'unlink' && <button className="project-return" onClick={() => returnToManagement()}>
          ← {t('project.title')}
        </button>}
        {view.unavailable && <p role="alert">{t('project.registrationUnavailable')}</p>}
        {wizard && page.entries.some(entry => entry.id === 'project.metadata.product_name') &&
          <small>{t('quick.productUnavailable')}</small>}
        {asRecord(page.review).recovered_pending === true && <p role="status">{t('project.pendingLinkReview')}</p>}
        {page.restoredEntry && <p role="status">{t('project.recovery')} · {page.restoredEntry.label}</p>}
        {refresh && (page.refresh_available || page.recovery_projection_unavailable) && !view.unavailable &&
          <button type="button" data-registration-refresh disabled={locked}
          onClick={refresh}>{t('project.refreshActivity')}</button>}
        {view.unavailable && !page.closed && <button type="button" disabled={disabled}
          onClick={retry}>{t('project.reconnect')}</button>}
      </ProjectRegistrationView>
    </div>
  </div>;
}
