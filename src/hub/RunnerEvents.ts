import type { ActivityWake } from './runnerStructuredActivity';
import { record } from './runnerConfigContract';
import type { ControlSnapshot, RunnerActivity } from './runnerControl';

function activity(value: unknown): RunnerActivity {
  switch (value) {
    case 'idle': case 'running': case 'attention': case 'suspended': case 'mixed': return value;
    default: return 'unknown';
  }
}

export type RunnerNotification = { topic: string; payload: Record<string, unknown> };
export type ControlUpdate = { kind: 'snapshot'; snapshot: ControlSnapshot }
  | ActivityWake
  | { kind: 'notification'; notification: RunnerNotification };

// Native verifies wire identity and delivery sequence. Validate the IPC update shape here.
export function controlUpdate(value: unknown): ControlUpdate | undefined {
  if (!record(value)) return;
  if (value.kind === 'activityChanged' && Number.isSafeInteger(value.generation)
    && Number.isSafeInteger(value.sequence) && typeof value.stream === 'string'
    && typeof value.subscription === 'string') return value as ActivityWake;
  if (value.kind === 'snapshot' && record(value.snapshot) && Array.isArray(value.snapshot.results)
    && ['connecting', 'ready', 'disconnected'].includes(String(value.snapshot.state))) {
    const snapshot = value.snapshot as ControlSnapshot;
    return { kind: 'snapshot', snapshot: { ...snapshot, activity: activity(snapshot.activity) } };
  }
  if (value.kind === 'notification' && record(value.notification)
    && typeof value.notification.topic === 'string' && record(value.notification.payload))
    return value as ControlUpdate;
}
