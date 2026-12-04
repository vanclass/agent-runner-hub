import { useEffect, useState } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import { operationDiagnostic, outcomeLabel, progressLabel } from './ProjectOperationDetails';
import { DiagnosticDetails } from './ProjectDiagnostic';
import { ProjectRegistrationView } from './ProjectRegistrationView';
import type { RegistrationView } from './projectManagement';
import type { useProjectManagement } from './useProjectManagement';
import type { RegistrationEntryPoint } from './useProjectRegistration';

const newPhases: [string, MessageKey][] = [
  ['new_project_information', 'project.informationStep'],
  ['new_project_type', 'project.typeStep'],
  ['new_project_scm', 'project.scmStep'],
  ['new_project_components', 'project.addonsStep'],
  ['new_project_review', 'project.review'],
  ['new_project_execution', 'project.createStep'],
];
const linkPhases: [string, MessageKey][] = [
  ['link_existing_project_information', 'project.informationStep'],
  ['link_existing_project_folder', 'project.folderStep'],
  ['link_existing_scm', 'project.scmStep'],
  ['link_existing_versioning', 'project.versionStep'],
  ['link_existing_review', 'project.review'],
  ['link_existing_execution', 'project.linkStep'],
];

function phaseIndex(view: RegistrationView, phases: typeof newPhases, executing: boolean) {
  if (executing || ['new_project_complete', 'new_project_failure'].includes(view.screen)) return phases.length - 1;
  if (view.phase === 'new_project_pending') return 0;
  if (view.phase === 'new_project_ssh_readiness') return 4;
  return phases.findIndex(([phase]) => phase === view.phase);
}

type BackRoute = { target: number; from: number; previous: number; visited: Set<string>; operationId?: string };
const signature = (view: RegistrationView) => JSON.stringify([view.phase, view.screen, view.directory,
  view.user_action?.kind, view.entries.map(entry => [entry.id, entry.enabled, entry.selected])]);

export function ProjectRegistrationScreen({ kind, view, model, active, disabled, openDetails, returnToManagement }: {
  kind: RegistrationEntryPoint; view: RegistrationView; model: ReturnType<typeof useProjectManagement>;
  active: boolean; disabled: boolean; openDetails: (id: string) => void; returnToManagement?: () => void;
}) {
  const { t } = useHubTranslation();
  const attempt = view.operation_id ? model.observer.attempts.get(view.operation_id) : undefined;
  const phases = kind === 'unlink' ? [] : kind === 'new' ? newPhases : linkPhases;
  const phase = phaseIndex(view, phases, view.busy && !!attempt?.binding?.effect);
  const [reached, setReached] = useState<Set<number>>(() => new Set());
  const [route, setRoute] = useState<BackRoute>();
  const [stopped, setStopped] = useState(false);
  const edit = (method: string, params?: Record<string, unknown>) => model.editRegistration(kind, method, params);
  const locked = disabled || view.busy || view.closed || view.unavailable;
  const operation = attempt?.operation;
  const outcome = operation?.outcome ?? operation?.state;
  const progress = attempt && (attempt.operation.last_progress ??
    [...attempt.events].reverse().find(event => event.event === 'progress' || event.event === 'guidance'));
  const diagnostic = attempt && operationDiagnostic(attempt.operation, attempt.events);
  const canInspect = !!operation && model.canInspect(operation.request_id);

  useEffect(() => {
    if (!view.busy && phase >= 0 && !reached.has(phase)) setReached(new Set([...reached, phase]));
  }, [phase, view.busy, reached]);

  function back(target: number, visited: Set<string>) {
    const previous = Math.max(...[...reached].filter(index => index < phase));
    const next = { target, from: phase, previous, visited: new Set([...visited, signature(view)]) };
    setRoute(next);
    void edit('registration.back').then(operationId => {
      if (operationId) setRoute(current => current === next ? { ...next, operationId } : current);
      else { setRoute(current => current === next ? undefined : current); setStopped(true); }
    });
  }

  useEffect(() => {
    if (!active) { if (route) setRoute(undefined); return; }
    if (!route?.operationId) return;
    if (view.unavailable || (outcome === 'unverified' && operation?.request_id === route.operationId)) {
      setRoute(undefined);
      setStopped(true);
      return;
    }
    if (view.busy || model.pending) return;
    const valid = operation?.request_id === route.operationId && operation.terminal && operation.outcome === 'success' &&
      !view.closed && phase >= route.target && (phase === route.from || phase === route.previous) &&
      !view.diagnostic && !view.guidance;
    if (valid && phase === route.target) { setRoute(undefined); return; }
    if (!valid || disabled || !view.back_available || view.user_action || route.visited.has(signature(view))) {
      setRoute(undefined);
      setStopped(true);
      return;
    }
    back(route.target, route.visited);
  });

  return <div className={phases.length ? 'project-wizard' : 'project-connection-screen'} hidden={!active}>
    {!!phases.length && <nav className="project-steps" aria-label={t('project.wizardSteps')}>
      <ol>{phases.map(([id, label], index) => {
        const previous = index < phase && reached.has(index);
        return <li key={id}><button type="button" data-step={index + 1} data-completed={previous}
          aria-current={phase === index ? 'step' : undefined}
          disabled={!previous || locked || !!route || !view.back_available}
          onClick={() => { setStopped(false); back(index, new Set()); }}>
          <span className="project-step-number" aria-hidden="true">{previous ? '✓' : index + 1}</span>
          <span>{t(label)}</span>
        </button></li>;
      })}</ol>
    </nav>}
    <div className="management-content project-registration-content">
      {returnToManagement && <button className="project-return" onClick={returnToManagement}>
        ← {t('project.title')}
      </button>}
      {stopped && <p role="status">{t('project.backStopped')}</p>}
      {view.unavailable && <p role="alert">{t('project.registrationUnavailable')}</p>}
      <ProjectRegistrationView view={view} entryPoint={kind} title={phases[phase]?.[1]}
        disabled={disabled || !!route || !!view.unavailable} edit={(method, params) => {
          setStopped(false);
          void edit(method, params);
        }} openLog={operation ? () => openDetails(operation.request_id) : undefined} />
      {operation && (view.busy || attempt?.binding?.effect ||
        (outcome && !['success', 'unchanged', 'completed'].includes(outcome))) && (
        <div className="project-workflow-status" data-operation-id={operation.request_id}
          data-operation-terminal={operation.terminal} data-operation-outcome={outcome}>
          <p className="project-outcome" data-outcome={outcome} role="status">{outcomeLabel(outcome!, t)}</p>
          {view.busy && progress && <p>{progressLabel(progress, t)}</p>}
          {diagnostic && !view.diagnostic && <DiagnosticDetails diagnostic={diagnostic}
            openLog={() => openDetails(operation.request_id)} />}
          {operation.cancellable && !operation.terminal && <button disabled={disabled || !canInspect}
            onClick={() => void model.cancel(operation.request_id)}>{t('project.cancelOperation')}</button>}
          {!operation.terminal && <button disabled={disabled || !canInspect}
            onClick={() => void model.inspect(operation.request_id)}>{t('project.checkResult')}</button>}
          <button onClick={() => openDetails(operation.request_id)}>{t('project.openLog')}</button>
        </div>
      )}
      {view.closed && <button onClick={() => model.openRegistration(kind)} disabled={disabled}>{t('project.startAnother')}</button>}
    </div>
  </div>;
}
