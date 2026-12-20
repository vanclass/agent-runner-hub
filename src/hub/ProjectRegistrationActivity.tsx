import { useHubTranslation } from './i18n';
import type { Operation } from './projectManagement';
import { operationPresentationDiagnostics, outcomeLabel } from './ProjectOperationDetails';
import { projectFailure } from './projectManagementResults';
import type { RegistrationRequestActivity } from './useProjectRegistration';

export function ProjectRegistrationActivity({ operation, request, processing, uncertain, summarized, checkResult, openLog, cancel }: {
  operation?: Operation; processing: boolean; uncertain: boolean;
  summarized: boolean;
  request?: RegistrationRequestActivity;
  checkResult?: () => void; openLog?: () => void; cancel?: () => void;
}) {
  const { t } = useHubTranslation();
  const outcome = request?.outcome ?? (uncertain ? 'unverified' : operation?.outcome ?? operation?.state);
  const failed = !!outcome && (outcome === 'unsent' || projectFailure(outcome));
  const cancelled = outcome === 'cancelled';
  const hasPresentationIssue = operation && operationPresentationDiagnostics(operation).length > 0;
  const successWithDiagnostic = operation?.terminal && outcome === 'success' && hasPresentationIssue;
  return <div className="project-registration-activity" data-request-id={request?.id} data-operation-id={operation?.request_id}
    data-operation-terminal={operation?.terminal} data-operation-outcome={outcome}>
    {(!summarized || request) && (failed || cancelled || processing || successWithDiagnostic) && <p role="status">
      {outcome && (failed || cancelled || operation?.terminal) ? outcomeLabel(outcome, t) : t('project.working')}
    </p>}
    {(failed || hasPresentationIssue) && checkResult &&
      <button type="button" onClick={checkResult}>{t('project.checkResult')}</button>}
    {failed && openLog && <button type="button" onClick={openLog}>{t('project.openLog')}</button>}
    {!failed && processing && cancel && operation?.cancellable && !operation.terminal &&
      <button type="button" onClick={cancel}>{t('project.cancelOperation')}</button>}
  </div>;
}
