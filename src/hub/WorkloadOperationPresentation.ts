import type { HubOperation } from './HubOperations';
import { msg, type HubText } from './i18n';
import { evidenceText } from './ProjectDiagnostic';
import type { Json } from './projectManagement';
import { activeActivity, workloadCancelToken, type Activity } from './useWorkloadOperations';
import { statusLabels, type Effect, type Selector } from './workloadManagement';

export type WorkloadRow = Omit<HubOperation, 'cancel'> & { cancel?: { label: HubText; token: string } };

export function workloadTarget({ scope, workload }: Selector, identity = workload?.identity) {
  const folder = workload?.target_folder;
  const runId = workload?.run_id;
  return [scope.project?.project ?? scope.project?.owner, scope.role_id, identity, typeof runId === 'string' ? runId : undefined,
    typeof folder === 'string' ? folder : undefined].filter(Boolean).join(' · ');
}

export function workloadStatus(outcome: string) {
  return Object.hasOwn(statusLabels, outcome) ? msg(statusLabels[outcome]) : outcome;
}

export function workloadDiagnosticText(item: Activity) {
  const details = [item.diagnostic && evidenceText(item.diagnostic as Json)];
  const { result, results } = item.operation ?? {};
  for (const effect of result ? [result] : results ?? []) {
    if (!effect.failure_code && !effect.recommended_action && !effect.secondary_outcomes?.length) continue;
    details.push(evidenceText({
      identity: effect.workload?.identity,
      failure_code: effect.failure_code,
      recommended_next_action: effect.recommended_action,
      details: effect.diagnostic ?? effect.details,
      secondary_diagnostics: effect.secondary_outcomes?.map(source => ({
        operation: source.resource, status: source.status, code: source.code, details: source.details,
        recommended_next_action: source.recommended_action,
      })),
    } as Json));
  }
  return details.filter(Boolean).join('\n') || undefined;
}

function cleanupFacts(effects: readonly Effect[]) {
  const facts: HubText[] = [];
  for (const effect of effects) {
    if (normal.has(effect.status) && !effect.secondary_outcomes?.length) continue;
    if (effect.workload) facts.push(effect.workload.identity);
    if (effect.primary_removed || effect.category == null || effect.category === 'workload') {
      facts.push(msg('workloads.resultStatus', {
        item: msg('workloads.primaryWorkload'), status: workloadStatus(effect.primary_removed ? 'removed' : effect.status),
      }));
    }
    for (const source of effect.secondary_outcomes ?? []) {
      facts.push(msg('workloads.resultStatus', {
        item: msg(source.resource === 'discussion' ? 'workloads.discussionSource' : 'workloads.gitSource'),
        status: workloadStatus(source.status),
      }));
    }
  }
  return facts;
}

const normal = new Set(['success', 'cancelled', 'removed', 'already_absent', 'recovered', 'settled', 'allocated']);
export function projectWorkloadActivity(row: WorkloadRow, item: Activity): WorkloadRow {
  const { operation } = item;
  const outcome = item.method === 'cleanup.start' && operation?.result?.failure_code === 'reservation_cancelled'
    ? 'cancelled' : item.outcome;
  const active = activeActivity(item);
  const status = outcome === 'cancelled' ? 'cancelled'
    : normal.has(outcome) || item.method === 'cleanup.cancel' && outcome === 'skipped' ? 'success'
    : outcome === 'decision_required' ? 'decision'
    : !active ? 'problem' : outcome === 'running' ? 'running' : 'pending';
  const token = workloadCancelToken(item);
  const cancel = token && { token, label: msg(item.method.startsWith('export.') ? 'workloads.cancelExport'
    : item.method === 'cleanup.start' ? 'workloads.cancelWaiting' : 'workloads.cancel') };
  const facts: HubText[] = [];
  if (item.awaitingReceipt) facts.push(msg('workloads.awaitingFinalReceipt'));
  if (operation?.result?.archive) facts.push(operation.result.archive);
  if (item.method === 'cleanup.start' && active && operation?.position != null)
    facts.push(msg('workloads.position', { position: operation.position }));
  if (status === 'problem' && item.method.startsWith('cleanup.') && operation) {
    if (operation.discovery_complete === false) facts.push(msg('workloads.incomplete'));
    facts.push(...cleanupFacts(operation.result ? [operation.result] : operation.results ?? []));
  }
  return {
    ...row,
    fullTarget: (item.target && workloadTarget(item.target)) || row.fullTarget,
    label: item.method === 'actions.resolve' && active ? msg('workloads.resolving')
      : outcome === 'pending' && !operation ? msg('operations.preparing') : workloadStatus(outcome),
    status,
    awaitingReceipt: item.awaitingReceipt,
    uncertain: outcome === 'outcome_unknown' || outcome === 'unverified',
    domainProgress: !!operation || !item.jobId,
    progress: operation && { completed: operation.completed, total: operation.total },
    facts,
    cancel: cancel || (status === 'decision' && item.cancelInteraction
      ? { label: msg('workloads.cancel'), token: item.cancelInteraction } : undefined),
    detail: status === 'problem' ? workloadDiagnosticText(item) : undefined,
  };
}
