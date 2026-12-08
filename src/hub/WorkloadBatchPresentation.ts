import { useEffect, useRef, useState } from 'react';
import { msg } from './i18n';
import { activeActivity, type Activity } from './useWorkloadOperations';
import { workloadActivityRetires, workloadStatus, workloadTarget, type WorkloadRow } from './WorkloadOperationPresentation';
import { methodLabels, type Selector } from './workloadManagement';

type Member = { requestId: string; label: string; target: Selector };
// History selections resolve candidates first. Closing the decision or finding no deliverable
// candidate settles that member without an execution request.
type Resolution = 'dismissed' | 'unavailable';
type BatchMember = Member & { activity?: Activity; terminal?: boolean; resolution?: Resolution };
export type WorkloadBatch = { id: string; method: string; members: readonly BatchMember[] };

const resolving = (activity?: Activity) => activity?.method === 'actions.resolve';

export function batchMemberStatus({ activity, resolution }: BatchMember) {
  if (resolution) return resolution;
  if (!activity) return 'queued';
  if (!resolving(activity)) return activity.outcome;
  return activeActivity(activity) ? 'resolving' : activity.outcome === 'success' ? 'decision_required' : activity.outcome;
}

const memberRetires = ({ activity, resolution }: BatchMember) =>
  resolution ? resolution === 'dismissed' : !!activity && workloadActivityRetires(activity);

export function batchProgress(batch: WorkloadBatch) {
  let completed = 0, active = 0, waiting = 0;
  let problem = false;
  for (const member of batch.members) {
    if (member.terminal) {
      completed++;
      problem ||= !memberRetires(member);
    } else if (member.activity?.outcome === 'running' && !resolving(member.activity)) active++;
    else waiting++;
  }
  return { completed, total: batch.members.length, active, waiting, problem };
}

function projectBatch(batch: WorkloadBatch): WorkloadRow | undefined {
  const { completed, total, active, waiting, problem } = batchProgress(batch);
  const settled = completed === total;
  if (settled && !problem) return;
  return {
    id: batch.id,
    name: msg('workloads.batchAction', { action: msg(methodLabels[batch.method]) }),
    target: msg('workloads.batchSettled', { completed, total }),
    label: msg('workloads.batchCounts', { active, waiting }),
    status: settled ? 'problem' : active ? 'running'
      : batch.members.some(member => batchMemberStatus(member) === 'decision_required') ? 'decision' : 'pending',
    progress: { completed, total },
    facts: batch.members.flatMap(member => {
      const archive = member.activity?.operation?.result?.archive;
      const fact = msg('workloads.resultStatus', {
        item: workloadTarget(member.target) || member.label, status: workloadStatus(batchMemberStatus(member)),
      });
      return archive ? [fact, archive] : [fact];
    }),
  };
}

export function useWorkloadBatchPresentation(send: (id: string, row?: WorkloadRow) => void) {
  const [batches, setBatches] = useState<WorkloadBatch[]>([]);
  const published = useRef<readonly WorkloadBatch[]>([]);
  useEffect(() => {
    for (const [index, batch] of batches.entries()) {
      if (published.current[index] !== batch) send(batch.id, projectBatch(batch));
    }
    published.current = batches;
  }, [batches, send]);

  function register(method: string, members: readonly Member[]) {
    if (members.length < 2) return;
    const batch = { id: crypto.randomUUID(), method, members };
    setBatches(previous => [...previous, batch]);
  }

  function update(method: string | undefined, requestId: string,
    revise: (member: BatchMember) => BatchMember | undefined) {
    setBatches(previous => {
      const batch = previous.find(batch => batch.method === method &&
        batch.members.some(member => member.requestId === requestId));
      if (!batch) return previous;
      let changed = false;
      const members = batch.members.map(member => {
        const next = member.requestId === requestId && revise(member);
        if (!next) return member;
        changed = true;
        return next;
      });
      return changed ? previous.map(entry => entry === batch ? { ...batch, members } : entry) : previous;
    });
  }

  function observe(item: Activity, terminal: boolean) {
    const { requestId } = item;
    if (!requestId) return;
    if (resolving(item)) {
      // Resolution success awaits the user's decision; a failed resolution settles the member.
      update(item.presentationMethod, requestId, member => member.terminal ? undefined
        : { ...member, activity: item, terminal: !activeActivity(item) && item.outcome !== 'success' });
      return;
    }
    if (item.presentationMethod || (!terminal && !activeActivity(item) && item.outcome !== 'decision_required')) return;
    update(item.method, requestId, member => ({ ...member, activity: item, terminal, resolution: undefined }));
  }

  function settleResolution(method: string, requestId: string, resolution: Resolution) {
    update(method, requestId, member => member.terminal || !resolving(member.activity) ? undefined
      : { ...member, resolution, terminal: true });
  }

  return { batches, register, observe, settleResolution };
}
