import { errorText, type HubText } from './i18n';

type RestorationSuccess = 'context-restored';
export type RestartProblem = { state: 'failed' | 'unconfirmed' | 'restoration-failed' | 'restoration-uncertain'; detail: HubText };
export type RestartOutcome = 'pending' | 'restarted' | 'removed' | RestorationSuccess
  | RestartProblem;
export type RestartTarget = Readonly<{
  id: string;
  name: string;
  ready: () => boolean;
  revalidation?: () => string;
  restart: (blocked: () => void) => Promise<RestartOutcome>;
}>;
type RestartObservation = { ready: boolean; key?: string };
type RestartItem = { id: string; name: string; target?: RestartTarget;
  state: Exclude<RestartOutcome, object> | RestartProblem['state'] | 'running' | 'cancelled'; detail?: HubText;
  waiting?: { key?: string }; wasReady?: boolean; globalRequest?: number };

function immutableDetail(detail: HubText): HubText {
  if (typeof detail === 'string') return detail;
  const values = detail.values && Object.freeze(Object.fromEntries(Object.entries(detail.values)
    .map(([key, value]) => [key, typeof value === 'object' ? immutableDetail(value) : value])));
  return Object.freeze({ key: detail.key, ...(values && { values }) });
}

// Session owners alone decide safe release and replacement.
export class RunnerRestarts {
  private items: RestartItem[] = [];
  private disposed = false;
  private scheduled = false;
  private requested = false;
  private batch = 0;
  private globalRequest = 0;
  constructor(private readonly changed: () => void) {}
  get pending() { return this.items.some(item => item.state === 'pending' || item.state === 'running'); }
  private outstanding(id: string) { return this.items.find(item => item.id === id && item.target); }
  state(id: string) { return this.outstanding(id)?.state; }
  get snapshot() {
    const count = (state: RestartItem['state']) => this.items.filter(item => item.state === state).length;
    return { batch: this.batch, requested: this.requested, total: this.items.length, pending: count('pending'), running: count('running'),
      restarted: count('restarted'), removed: count('removed'), failed: count('failed'),
      unconfirmed: count('unconfirmed'),
      contextRestored: count('context-restored'),
      restorationFailed: count('restoration-failed'), restorationUncertain: count('restoration-uncertain'),
      failures: this.items.filter(item => item.detail !== undefined).map(item => ({ name: item.name, detail: item.detail! })),
      items: Object.freeze(this.items.map(({ name, state, detail, globalRequest }) => Object.freeze({
        name, status: state, ...(detail !== undefined && { detail }), ...(globalRequest !== undefined && { globalRequest }),
      }))) };
  }
  request(targets: readonly RestartTarget[], additionalOnly = false) {
    if (this.disposed || !targets.length) return false;
    const active = this.pending;
    const seen = new Set(active ? this.items.filter(item => item.target
      || additionalOnly && item.state !== 'cancelled').map(item => item.id) : []);
    const additions: RestartItem[] = [];
    for (const target of targets) {
      if (seen.has(target.id)) continue;
      seen.add(target.id);
      additions.push({ id: target.id, target, name: target.name, state: 'pending' });
    }
    if (!additions.length) return false;
    if (additionalOnly) {
      const request = ++this.globalRequest;
      for (const item of additions) item.globalRequest = request;
    }
    this.requested = true;
    if (!active) { this.batch += 1; this.items = []; }
    this.items.push(...additions);
    this.changed();
    this.observe();
    return true;
  }
  cancel(id: string) {
    const item = this.outstanding(id);
    if (this.disposed || item?.state !== 'pending') return false;
    item.target = undefined;
    item.state = 'cancelled';
    this.changed();
    return true;
  }
  retryPending() {
    if (this.disposed || !this.pending) return false;
    for (const item of this.items) {
      if (item.state === 'pending') item.waiting = undefined;
    }
    this.observe();
    return true;
  }
  observe() {
    if (this.disposed || this.scheduled || !this.pending) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; this.pump(); });
  }
  private pump() {
    if (this.disposed) return;
    for (const item of this.items) {
      const target = item.target;
      if (item.state !== 'pending' || !target) continue;
      const ready = target.ready(), observation = target.revalidation?.();
      const becameReady = item.wasReady === false && ready;
      item.wasReady = ready;
      if (!ready || item.waiting && !becameReady && observation === item.waiting.key) continue;
      item.state = 'running';
      void this.run(item, target, { ready, key: observation });
    }
  }
  private async run(item: RestartItem, target: RestartTarget, attempted: RestartObservation) {
    let blockedAt: RestartObservation | undefined;
    this.changed();
    try {
      const outcome = await target.restart(() => {
        blockedAt ??= { ready: target.ready(), key: target.revalidation?.() };
      });
      if (typeof outcome === 'string') item.state = outcome;
      else { item.state = outcome.state; item.detail = immutableDetail(outcome.detail); }
    }
    catch (reason) { item.state = 'failed'; item.detail = immutableDetail(errorText(reason)); }
    if (item.state === 'pending') {
      // Compare with the check that deferred, or the attempt's inputs if inspection failed.
      // Settlement can arrive before the pending outcome reaches the scheduler.
      const observed = blockedAt ?? attempted;
      item.waiting = { key: observed.key };
      item.wasReady = observed.ready;
    } else item.target = undefined;
    if (!this.disposed) { this.changed(); this.observe(); }
  }
  dispose() { this.disposed = true; this.items.forEach(item => { item.target = undefined; }); }
}
