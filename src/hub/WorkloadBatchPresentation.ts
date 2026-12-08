import { useEffect, useRef, useState } from 'react';
import { msg } from './i18n';
import { activeActivity, type Activity } from './useWorkloadOperations';
import { workloadActivityRetires, workloadStatus, workloadTarget, type WorkloadRow } from './WorkloadOperationPresentation';
import { methodLabels, type Selector } from './workloadManagement';

type Member = { requestId: string; label: string; target: Selector };
export type WorkloadBatch = {
  id: string; method: string;
  members: readonly (Member & { activity?: Activity; terminal?: boolean })[];
};

export function batchProgress(batch: WorkloadBatch) {
  let completed = 0, active = 0, waiting = 0;
  let problem = false;
  for (const { activity, terminal } of batch.members) {
    if (terminal && activity) {
      completed++;
      problem ||= !workloadActivityRetires(activity);
    } else if (activity?.outcome === 'running') active++;
    else waiting++;
  }
  return { completed, total: batch.members.length, active, waiting, problem };
}

export function batchMemberStatus(member: WorkloadBatch['members'][number]) {
  return member.activity?.outcome ?? 'queued';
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
      : batch.members.some(member => member.activity?.outcome === 'decision_required') ? 'decision' : 'pending',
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

  function observe(item: Activity, terminal: boolean) {
    if (!item.requestId || item.presentationMethod ||
        (!terminal && !activeActivity(item) && item.outcome !== 'decision_required')) return;
    setBatches(previous => {
      const batch = previous.find(batch => batch.method === item.method &&
        batch.members.some(member => member.requestId === item.requestId));
      if (!batch) return previous;
      const members = batch.members.map(member => member.requestId === item.requestId
        ? { ...member, activity: item, terminal } : member);
      return previous.map(entry => entry === batch ? { ...batch, members } : entry);
    });
  }

  return { batches, register, observe };
}
