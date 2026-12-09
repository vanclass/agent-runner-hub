import { useHubTranslation } from './i18n';
import type { Operation } from './projectManagement';
import { outcomeLabel } from './ProjectOperationDetails';
import { projectFailure } from './projectManagementResults';

export function ProjectRegistrationActivity({ operation, processing, uncertain, checkResult, openLog, cancel }: {
  operation?: Operation; processing: boolean; uncertain: boolean;
  checkResult?: () => void; openLog?: () => void; cancel?: () => void;
}) {
  const { t } = useHubTranslation();
  const outcome = uncertain ? 'unverified' : operation?.outcome ?? operation?.state;
  const failed = !!outcome && projectFailure(outcome);
  const cancelled = outcome === 'cancelled';
  return <div className="project-registration-activity" data-operation-id={operation?.request_id}
    data-operation-terminal={operation?.terminal} data-operation-outcome={outcome}>
    {(failed || cancelled || processing) && <p role="status">
      {failed || cancelled ? outcomeLabel(outcome!, t) : t('project.working')}
    </p>}
    {failed && checkResult && <button type="button" onClick={checkResult}>{t('project.checkResult')}</button>}
    {failed && openLog && <button type="button" onClick={openLog}>{t('project.openLog')}</button>}
    {!failed && processing && cancel && operation?.cancellable && !operation.terminal &&
      <button type="button" onClick={cancel}>{t('project.cancelOperation')}</button>}
  </div>;
}
