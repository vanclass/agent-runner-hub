import { useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import type { Diagnostic } from './projectManagement';
import type { Candidates, Inventory } from './workloadManagement';

export function WorkloadDiagnostics({ inventory, candidates, issue, folderIssue, requesting }: {
  inventory?: Inventory; candidates?: Candidates; issue?: Diagnostic; folderIssue?: Diagnostic; requesting: boolean;
}) {
  const { t } = useHubTranslation();
  const observation = inventory ?? candidates;
  const incomplete = observation?.complete === false;
  const diagnostics = candidates?.diagnostics;
  const hasDiagnostics = Array.isArray(diagnostics) ? diagnostics.length > 0 : !!diagnostics;
  return <>
    {(incomplete || hasDiagnostics || candidates?.code) && <details className="workload-incomplete">
      <summary>{t(incomplete ? 'workloads.incomplete' : 'project.diagnostics')}</summary>
      <div className="workload-diagnostic-body" tabIndex={0}>
        {!!inventory?.omitted_failures && <p>{t('workloads.omitted', { count: inventory.omitted_failures })}</p>}
        {candidates?.code && <p>{candidates.code}</p>}
        <Review value={inventory?.failures ?? diagnostics ?? null} />
        {incomplete && <p>{t('workloads.incompleteHelp')}</p>}
      </div>
    </details>}
    {folderIssue && <div className="workload-problem"><DiagnosticDetails diagnostic={folderIssue} /></div>}
    {requesting && <div className="workload-progress" role="status">{t('workloads.requesting')}</div>}
    {issue && <div className="workload-problem"><DiagnosticDetails diagnostic={issue} /></div>}
  </>;
}

export function WorkloadUnavailable({ issue }: { issue?: Diagnostic }) {
  const { t } = useHubTranslation();
  return <div className="workload-empty"><strong>{t('workloads.unavailable')}</strong>
    {issue && <DiagnosticDetails diagnostic={issue} />}
  </div>;
}
