import { useLayoutEffect } from 'react';
import type { HubOperation, HubOperationGroup, UpdateHubOperations } from './HubOperations';
import { msg } from './i18n';
import type { RunnerRestarts } from './RunnerRestarts';

type RestartSnapshot = RunnerRestarts['snapshot'];
type RestartItem = RestartSnapshot['items'][number];
type Subscribe = (listener: () => void) => () => void;

const labels = {
  pending: msg('operations.status.pending'),
  running: msg('operations.status.running'),
  failed: msg('restart.status.failed'),
  unconfirmed: msg('restart.status.unconfirmed'),
  'restoration-failed': msg('restart.status.restoration-failed'),
  'restoration-uncertain': msg('restart.status.restoration-uncertain'),
};

function projectRestart(id: string, { name, status, detail }: RestartItem): HubOperation {
  const operation = { id, name: msg('restart.title'), target: name };
  switch (status) {
    case 'pending':
    case 'running':
      return { ...operation, status, label: labels[status] };
    case 'failed':
    case 'unconfirmed':
    case 'restoration-failed':
    case 'restoration-uncertain':
      return { ...operation, status: 'problem', label: labels[status], detail,
        uncertain: status === 'unconfirmed' || status === 'restoration-uncertain' };
    case 'restarted':
    case 'context-restored':
      return { ...operation, status: 'success', label: msg(status === 'restarted'
        ? 'restart.status.restarted' : 'restart.status.context-restored') };
    case 'removed':
    case 'cancelled':
      return { ...operation, status: 'cancelled', label: msg(status === 'removed'
        ? 'restart.status.removed' : 'workloads.cancelled') };
  }
}

export function useRunnerRestartOperations(
  restarts: Pick<RunnerRestarts, 'snapshot'>, subscribe: Subscribe,
  update: UpdateHubOperations,
) {
  useLayoutEffect(() => {
    let previous: RestartSnapshot | undefined;
    const receive = () => {
      const current = restarts.snapshot;
      const last = previous?.batch === current.batch ? previous.items : [];
      // The owner appends items within a batch. The slot remains stable even when targets repeat.
      const submissions = new Map<number, HubOperation[]>();
      const changes = current.items.flatMap((item, index) => {
        if (last[index]?.status === item.status) return [];
        const row = projectRestart(`restart:${current.batch}:${index}`, item);
        if (last[index] || item.globalRequest === undefined) return [row];
        const children = submissions.get(item.globalRequest) ?? [];
        children.push(row);
        submissions.set(item.globalRequest, children);
        return [];
      });
      const groups: HubOperationGroup[] = Array.from(submissions, ([request, children]) => ({
        id: `restart:global:${request}`, name: msg('restart.action'), children,
      }));
      previous = current;
      if (changes.length || groups.length) update(changes, groups);
    };
    const unsubscribe = subscribe(receive);
    receive();
    return unsubscribe;
  }, [restarts, subscribe, update]);
}
