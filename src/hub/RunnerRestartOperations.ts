import { useLayoutEffect } from 'react';
import type { HubOperationUpdate } from './HubOperations';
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

function projectRestart(id: string, { name, status, detail }: RestartItem): HubOperationUpdate {
  const operation = { id, name: msg('restart.title'), target: name };
  switch (status) {
    case 'pending':
    case 'running':
      return { ...operation, status, label: labels[status] };
    case 'failed':
    case 'unconfirmed':
    case 'restoration-failed':
    case 'restoration-uncertain':
      return { ...operation, status: 'problem', label: labels[status], detail };
    default:
      return { id, status: 'settled' };
  }
}

export function useRunnerRestartOperations(
  restarts: Pick<RunnerRestarts, 'snapshot'>, subscribe: Subscribe,
  update: (changes: readonly HubOperationUpdate[]) => void,
) {
  useLayoutEffect(() => {
    let previous: RestartSnapshot | undefined;
    const receive = () => {
      const current = restarts.snapshot;
      const last = previous?.batch === current.batch ? previous.items : [];
      // The owner appends items within a batch. The slot remains stable even when targets repeat.
      const changes = current.items.flatMap((item, index) =>
        last[index]?.status === item.status ? [] : [projectRestart(`restart:${current.batch}:${index}`, item)]);
      previous = current;
      if (changes.length) update(changes);
    };
    const unsubscribe = subscribe(receive);
    receive();
    return unsubscribe;
  }, [restarts, subscribe, update]);
}
