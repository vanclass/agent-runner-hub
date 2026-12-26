import { summarizeOperationGroup } from './HubOperations';
import { t, type MessageKey } from './i18n';
import type { Activity } from './useWorkloadOperations';
import { workloadRow, type WorkloadGroup } from './WorkloadManagementPresentation';
import { projectWorkloadActivity } from './WorkloadOperationPresentation';

function projection(item: Activity) {
  const base = workloadRow(item.requestId ?? '', item.method, item.identity, item.target) ?? {
    id: String(item.id), name: item.method, target: item.identity, status: 'pending', label: '',
  };
  return projectWorkloadActivity(base, item);
}

export function attention(item: Activity) {
  if (item.outcome === 'dismissed') return;
  if (item.awaitingReceipt || projection(item).status === 'problem')
    return item.outcome + (item.awaitingReceipt ? ':awaiting' : '');
}

function submission(group: WorkloadGroup, byRequest: Map<string, Activity[]>) {
  const members = group.members.map(member => {
    const activity = byRequest.get(member.requestId) ?? [];
    const current = activity.find(item => !(item.presentationMethod && item.method.endsWith('.cancel')));
    const decision = current ? ['export.prepare', 'actions.resolve'].includes(current.method) && current.outcome === 'success'
      : group.decision;
    const row = current ? projection(current) : workloadRow(member.requestId, group.method, member.label, member.target)!;
    const uncertain = row.uncertain || current?.outcome === 'unavailable' || current?.outcome === 'not_evaluated';
    return { member, activity, current, row: { ...row, uncertain, cancel: undefined,
      status: decision ? 'decision' as const : row.status } };
  });
  const summary = summarizeOperationGroup({ ...group, children: members.map(m => m.row) });
  const partial = members.filter(m => m.current?.outcome === 'partial' && !m.row.awaitingReceipt).length;
  const time = members.reduce<number | undefined>((latest, m) =>
    m.activity.length ? Math.max(latest ?? 0, m.activity[0].time) : latest, undefined);
  return { group, members, time, partial, ...summary };
}

export type Submission = ReturnType<typeof submission>;

export function groupText({ counts, completed, total, partial }: Submission) {
  if (counts.success === total) return { result: t('workloads.allSucceeded', { count: total }), details: '' };
  const states: [MessageKey, number][] = [
    ['operations.status.running', counts.running], ['operations.status.pending', counts.pending],
    ['workloads.success', counts.success], ['workloads.failed', counts.problem - partial],
    ['workloads.partial', partial], ['workloads.deletionIncomplete', counts.deletionIncomplete],
    ['workloads.cancelled', counts.cancelled], ['workloads.decisionRequired', counts.decision],
    ['workloads.unresolvedResult', counts.uncertain],
  ];
  return {
    result: completed === total ? t('workloads.processed', { count: completed }) : t('workloads.progress', { completed, total }),
    details: states.filter(([, count]) => count > 0).map(([key, count]) => t(key) + ' ' + count).join(' · '),
  };
}

export function historyRows(log: Activity[], groups: readonly WorkloadGroup[]) {
  const byRequest = new Map<string, Activity[]>();
  for (const group of groups) for (const member of group.members) byRequest.set(member.requestId, []);
  const singles = log.filter(entry => {
    const records = entry.requestId && byRequest.get(entry.requestId);
    if (!records) return true;
    records.push(entry);
    return false;
  });
  const batches = groups.map(group => submission(group, byRequest));
  const membership = new Map<string, Submission>();
  for (const batch of batches) for (const { member } of batch.members) membership.set(member.requestId, batch);
  const rows = [...batches, ...singles].sort((a, b) => (b.time ?? Infinity) - (a.time ?? Infinity));
  return { rows, membership };
}
