import { record } from './runnerConfigContract';
import type { ControlSnapshot } from './runnerControl';

export type RunnerNotification = { topic: string; payload: Record<string, unknown> };
export type ControlUpdate = { kind: 'snapshot'; snapshot: ControlSnapshot }
  | { kind: 'notification'; notification: RunnerNotification };

// Native verifies wire identity and delivery sequence. Validate the IPC update shape here.
export function controlUpdate(value: unknown): ControlUpdate | undefined {
  if (!record(value)) return;
  if (value.kind === 'snapshot' && record(value.snapshot) && Array.isArray(value.snapshot.results)
    && ['connecting', 'ready', 'disconnected'].includes(String(value.snapshot.state)))
    return value as ControlUpdate;
  if (value.kind === 'notification' && record(value.notification)
    && typeof value.notification.topic === 'string' && record(value.notification.payload))
    return value as ControlUpdate;
}
