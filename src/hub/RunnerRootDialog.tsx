import { useEffect, useRef, useState } from 'react';
import { DirectRootForm } from './DirectoryInput';
import { HubDialog } from './HubDialog';
import { runModeLabel } from './runModeLabel';
import type { PickRunRoot } from './RunnerSessions';
import type { RunnerView } from './model';

type RootRequest = {
  runner: Parameters<PickRunRoot>[0];
  mode: Parameters<PickRunRoot>[1];
  root: string;
  resolve: (root?: string) => void;
};

export function useRunnerRootDialog(runners: readonly RunnerView[]) {
  const queue = useRef<RootRequest[]>([]);
  const [active, setActive] = useState<RootRequest>();
  useEffect(() => () => {
    for (const request of queue.current.splice(0)) request.resolve();
  }, []);
  useEffect(() => {
    const live = queue.current.filter(request => runners.some(runner => runner.id === request.runner.id
      && !runner.closing && runner.status === 'running' && runner.activity !== 'failed'));
    if (live.length === queue.current.length) return;
    const abandoned = queue.current.filter(request => !live.includes(request));
    queue.current = live;
    setActive(live[0]);
    for (const request of abandoned) request.resolve();
  }, [runners]);

  const pickRoot: PickRunRoot = (runner, mode, root) => new Promise(resolve => {
    const request = { runner, mode, root, resolve };
    queue.current.push(request);
    if (queue.current.length === 1) setActive(request);
  });
  function finish(request: RootRequest, root?: string) {
    if (queue.current[0] !== request) return;
    queue.current.shift();
    setActive(queue.current[0]);
    request.resolve(root);
  }
  return { pickRoot, dialog: active && <RunnerRootDialog key={active.runner.id} request={active}
    finish={root => finish(active, root)} /> };
}

function RunnerRootDialog({ request, finish }: { request: RootRequest; finish: (root?: string) => void }) {
  const [root, setRoot] = useState(request.root);
  return <HubDialog className="installation-dialog" title={runModeLabel(request.mode)}
    description={request.runner.name} onClose={() => finish()}>
    <DirectRootForm scope={request.runner.id} value={root} onApply={finish} onChange={setRoot} />
  </HubDialog>;
}
