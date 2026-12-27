import { useLayoutEffect, useRef } from 'react';
import type { ActivitySample } from './runnerStructuredActivity';

const message = 'M5 3h14q2 0 2 2v11q0 2-2 2H8l-5 4V5q0-2 2-2Z';
const shield = 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6';
const roles = new Map(Object.entries({
  task: 'M9 5H6q-2 0-2 2v13q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 2h6v5H9zM8 12h.1M12 12h4M8 17h.1M12 17h4',
  issue: 'M3 3h7v7H3zM14 14h7v7h-7zM6.5 10v5q0 2.5 2.5 2.5h5',
  direct: message,
  work_group: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  Interpreter: message + 'M7 8h10M7 13h6',
  Planner: 'M3 4h10M6 8v10h5M6 11h5M15 11h6M15 18h6',
  Worker: 'M8 6l-6 6 6 6M16 6l6 6-6 6',
  Reviewer: shield, 'Plan Reviewer': shield, 'Revision Reviewer': shield,
  Researcher: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  Artist: 'M12 2a10 10 0 1 0 0 20q3 0 2-3t3-3q5 0 5-5Q21 3 12 2ZM7 9h.3M12 6h.3M17 9h.3M6 14h.3',
  Reporter: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h5',
  'Merge Resolver': 'M8 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M5.5 8v14M6 8q2 10 10 10M21 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
}));

export function RoleIcon({ kind, subject }: { kind: string; subject: string }) {
  return <svg className="execution-icon" data-kind={kind} viewBox="0 0 24 24" aria-hidden="true">
    <path d={roles.get(subject) ?? 'M2 12h5l3-8 4 16 3-8h5'} />
  </svg>;
}

const circle = 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z';
const paths = {
  running: 'M12 2a10 10 0 1 1-10 10',
  starting: 'M12 2a10 10 0 0 1 10 10M12 22A10 10 0 0 1 2 12',
  recovery: 'M3 4v6h6M3 10a9 9 0 1 1 2 8',
  settling: 'M2 12a10 10 0 0 1 17-7l2 2m0-5v5h-5M22 12a10 10 0 0 1-17 7l-2-2m0 5v-5h5',
  input: 'M12 2 1 21h22ZM12 9v5m0 3v.1',
  paused: circle + 'M9 8v8m6-8v8',
  waiting: circle + 'M12 6v6l4 2',
  retry: 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 8v5l3 2',
  blocked: circle + 'M5 19 19 5',
  unverified: circle + 'M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.1',
  unsettled: circle + 'M12 6v7m0 4v.1',
  stopped: circle + 'M9 9h6v6H9z',
  cancelled: 'M5 5l14 14M5 19 19 5',
  failed: circle + 'M8 8l8 8m0-8-8 8',
  completed: circle + 'M7 12l3 3 7-7',
};

function indicator({ status, settlement }: ActivitySample, recovery: boolean): keyof typeof paths {
  switch (status) {
    case 'failed': case 'blocked': case 'cancelled': case 'unverified': return status;
    case 'waiting_for_input': return 'input';
    case 'paused': case 'suspended': return 'paused';
    case 'interrupt_pending': case 'interrupted': case 'stopping': case 'stopped': return 'stopped';
    case 'waiting_for_retry': return 'retry';
    case 'terminated': case 'unsettled': return 'unsettled';
  }
  if (settlement === 'unsettled' && status !== 'settling') return 'unsettled';
  if (status === 'completed') return 'completed';
  if (settlement === 'settled') return 'waiting';
  switch (status) {
    case 'running': case 'verified_live': return recovery ? 'recovery' : 'running';
    case 'starting': case 'preparing': return 'starting';
    case 'resuming': return 'recovery';
    case 'settling': return 'settling';
    case 'pending': case 'admitted': case 'waiting': case 'waiting_result': case 'checking': case 'sending':
    case 'resume_ready': case 'settled': case 'retired': return 'waiting';
    default: return 'unverified';
  }
}

const visible = new IntersectionObserver(entries => {
  for (const entry of entries) entry.target.toggleAttribute('data-spinning', entry.isIntersecting);
});

export function StatusIcon({ sample, recovery }: { sample: ActivitySample; recovery: boolean }) {
  const icon = useRef<SVGSVGElement>(null);
  const type = indicator(sample, recovery);
  const active = ['running', 'starting', 'recovery', 'settling'].includes(type);
  useLayoutEffect(() => {
    const element = icon.current!;
    if (!active) return;
    visible.observe(element);
    return () => {
      visible.unobserve(element);
      element.removeAttribute('data-spinning');
    };
  }, [active]);
  return <svg ref={icon} className="execution-status" data-indicator={type} viewBox="0 0 24 24" aria-hidden="true">
    <path d={paths[type]} />
  </svg>;
}
