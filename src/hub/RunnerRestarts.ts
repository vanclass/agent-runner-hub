import { errorText, type HubText } from './i18n';

type RestorationSuccess = 'context-restored' | 'mode-restored';
type RestorationProblem = 'restoration-failed' | 'restoration-uncertain';
export type RestartOutcome = 'pending' | 'restarted' | 'removed' | RestorationSuccess
  | { state: RestorationProblem; detail: HubText };
export type RestartTarget = Readonly<{
  id: string;
  name: string;
  ready: () => boolean;
  revalidation?: () => string;
  restart: () => Promise<RestartOutcome>;
}>;
type RestartItem = { id: string; name: string; target?: RestartTarget;
  state: Exclude<RestartOutcome, object> | RestorationProblem | 'running' | 'failed' | 'cancelled'; detail?: HubText;
  waiting?: { key?: string }; wasReady?: boolean };
const replacementLimit = 2;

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
  constructor(private readonly changed: () => void) {}
  get pending() { return this.items.some(item => item.state === 'pending' || item.state === 'running'); }
  private outstanding(id: string) { return this.items.find(item => item.id === id && item.target); }
  state(id: string) { return this.outstanding(id)?.state; }
  private get capacity() { return replacementLimit - this.items.filter(item => item.state === 'running').length; }
  get hasCapacity() { return this.capacity > 0; }
  get snapshot() {
    const count = (state: RestartItem['state']) => this.items.filter(item => item.state === state).length;
    return { batch: this.batch, requested: this.requested, total: this.items.length, pending: count('pending'), running: count('running'),
      restarted: count('restarted'), removed: count('removed'), failed: count('failed'),
      contextRestored: count('context-restored'), modeRestored: count('mode-restored'),
      restorationFailed: count('restoration-failed'), restorationUncertain: count('restoration-uncertain'),
      failures: this.items.filter(item => item.detail !== undefined).map(item => ({ name: item.name, detail: item.detail! })),
      items: Object.freeze(this.items.map(({ name, state, detail }) => Object.freeze({
        name, status: state, ...(detail !== undefined && { detail }),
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
    // Native launches share host resources; at most two independent owners settle at once.
    let capacity = this.capacity;
    for (const item of this.items) {
      if (!capacity) break;
      const target = item.target;
      if (item.state !== 'pending' || !target) continue;
      const ready = target.ready(), observation = target.revalidation?.();
      const becameReady = !observation && item.wasReady === false && ready;
      item.wasReady = ready;
      if (!ready || item.waiting && !becameReady && observation === item.waiting.key) continue;
      --capacity;
      item.state = 'running';
      void this.run(item, target);
    }
  }
  private async run(item: RestartItem, target: RestartTarget) {
    this.changed();
    try {
      const outcome = await target.restart();
      if (typeof outcome === 'string') item.state = outcome;
      else { item.state = outcome.state; item.detail = immutableDetail(outcome.detail); }
    }
    catch (reason) { item.state = 'failed'; item.detail = immutableDetail(errorText(reason)); }
    if (item.state === 'pending') {
      // Verification's own receipts must not re-admit the same unchanged context.
      item.waiting = { key: target.revalidation?.() };
      item.wasReady = target.ready();
    } else item.target = undefined;
    if (!this.disposed) { this.changed(); this.observe(); }
  }
  dispose() { this.disposed = true; this.items.forEach(item => { item.target = undefined; }); }
}
