import { sessionInvoke as invoke } from './hubAttachment';
import type { FeatureAdmission, FeatureResult } from './runnerConfigContract';
import type { ControlSnapshot } from './runnerControl';

// Hub observation and delivery policy; native FIFO deadlines remain native-owned.
export const controlTiming = Object.freeze({ refreshMs: 5000, completionMs: 65000 });

export type AuthenticatedRunnerConnection = Readonly<{
  id: string; generation: number; runnerSessionId: string; connectionGeneration: number;
}>;

export interface RunnerControlConnection {
  readonly snapshot: ControlSnapshot;
  readonly sessionId?: string;
  readonly availableSession?: string;
  readonly authenticated?: AuthenticatedRunnerConnection;
  readonly stopped: boolean;
  readonly tabClosing: boolean;
  readonly assignmentLocked: boolean;
  subscribe(listener: () => void): () => void;
  when<T>(read: () => T | undefined, timeout?: number): Promise<T | undefined>;
}

export function submitRunnerFeature(id: string | undefined, feature: FeatureResult['feature'], request: object, ticket?: string) {
  return invoke<FeatureAdmission>('runner_feature', { id, ticket, request: { feature, request } });
}
