import { invoke } from '@tauri-apps/api/core';
import type { HubOperation, UpdateHubOperations } from './HubOperations';
import { errorText, msg, type HubText } from './i18n';
import { projectManagementAvailable } from './projectManagement';
import type { RestartScope } from './RunnerRestarts';

export type WorkerRestart = {
  requestId: number; workerId: number; replacementId: number | null; revision: number;
} & (
  | { state: 'waiting_for_work' | 'waiting_for_handles' | 'restarting' | 'restarted' }
  | { state: 'failed'; stage: string; failure: { kind: string; detail: string }; cleanup: string | null }
  | { state: 'unconfirmed'; stage: string; detail: string }
);
type Receipt = { requestId: number; targets: WorkerRestart[] };
const identity = (target: WorkerRestart) => `restart:worker:${target.requestId}:${target.workerId}`;
const settled = ({ state }: WorkerRestart) => state === 'restarted' || state === 'failed' || state === 'unconfirmed';

export const restartName = (scope: RestartScope) => msg(scope === 'all' ? 'restart.action' : 'restart.standbyAction');

function project(target: WorkerRestart, unavailable?: HubText): HubOperation {
  const { workerId, replacementId, state } = target;
  const ids = replacementId == null ? '#' + workerId : `#${workerId} → #${replacementId}`;
  const row = { id: identity(target), name: msg('restart.worker'), target: ids, inlineOutcome: true,
    fullTarget: `requestId ${target.requestId} · workerId ${workerId}`,
    label: msg(`restart.workerStatus.${state}`) };
  const diagnostic = (detail: HubText) => msg('restart.workerDiagnostic', { ids, detail });
  if (state === 'failed') {
    const { stage, failure, cleanup } = target;
    const detail = [stage, failure.kind, failure.detail, cleanup && 'cleanup: ' + cleanup].filter(Boolean).join('\n');
    return { ...row, status: 'problem', detail: diagnostic(detail) };
  }
  if (state === 'unconfirmed') return { ...row, status: 'problem', uncertain: true,
    detail: diagnostic(target.stage + '\n' + target.detail) };
  if (state === 'restarted') return { ...row, status: 'success' };
  if (unavailable) return { ...row, status: 'problem', uncertain: true,
    label: msg('restart.workerStatus.unconfirmed'), detail: diagnostic(unavailable) };
  return { ...row, status: state === 'restarting' ? 'running' : 'pending' };
}

// Receipts determine group membership. Observations can lead the receipt, even to completion.
export class ExternalWorkerRestarts {
  private readonly latest = new Map<string, WorkerRestart>();
  private readonly presented = new Set<string>();
  private accepting = 0;
  private through = 0;
  private unavailable?: HubText;

  constructor(private readonly update: UpdateHubOperations) {}

  private merge(targets: WorkerRestart[]) {
    const changes: HubOperation[] = [];
    for (const target of targets) {
      const key = identity(target);
      const previous = this.latest.get(key);
      if (previous ? settled(previous) || previous.revision >= target.revision : target.requestId <= this.through) continue;
      this.latest.set(key, target);
      if (this.presented.has(key)) changes.push(project(target, this.unavailable));
    }
    if (changes.length) this.update(changes);
  }

  observe(targets: WorkerRestart[]) {
    this.merge(targets);
    this.flush();
  }

  disconnected(error: unknown) {
    this.unavailable = msg('restart.observationFailed', { detail: errorText(error) });
    const active = Array.from(this.latest.values()).filter(t => this.presented.has(identity(t)) && !settled(t));
    if (active.length) this.update(active.map(t => project(t, this.unavailable)));
    this.flush();
  }

  async request(scope: RestartScope, local?: number) {
    if (!projectManagementAvailable()) return;
    const name = restartName(scope);
    const id = local === undefined ? 'restart:external:' + crypto.randomUUID() : 'restart:global:' + local;
    this.accepting++;
    if (local !== undefined) this.update([], [{ id, name, children: [], collecting: true }]);
    try {
      const receipt = await invoke<Receipt>('external_work_restart');
      this.merge(receipt.targets);
      const children = this.claim(receipt.requestId);
      this.update([], [{ id, name, children, collecting: false }]);
    } catch (error) {
      // Acceptance may have crossed IPC. Keep the command diagnostic outside the target counts.
      this.update([{ id: id + ':command', name, target: msg('restart.workerCommand'),
        status: 'problem', uncertain: true, label: msg('restart.workerStatus.unconfirmed'),
        detail: msg('restart.requestFailed', { detail: errorText(error) }) }],
      [{ id, name, children: [], collecting: false }]);
    } finally {
      this.accepting--;
      this.flush();
    }
  }

  private claim(request: number) {
    const rows: HubOperation[] = [];
    for (const [key, target] of this.latest) {
      if (target.requestId !== request || this.presented.has(key)) continue;
      this.presented.add(key);
      rows.push(project(target, this.unavailable));
    }
    return rows;
  }

  private flush() {
    if (this.accepting) return;
    // A new view can subscribe mid-request. No local command scope survives the old view.
    for (const [key, target] of this.latest) {
      const request = target.requestId;
      if (!this.presented.has(key)) this.update([], [{ id: 'restart:observed:' + request,
        name: msg('restart.workerCommand'), children: this.claim(request) }]);
      if (settled(target) || this.unavailable) {
        this.through = Math.max(this.through, request);
        this.latest.delete(key);
        this.presented.delete(key);
      }
    }
  }
}
