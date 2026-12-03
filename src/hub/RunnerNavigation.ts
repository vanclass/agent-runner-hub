import type { RunnerView } from './model';
import { runModes, type RunnerWork } from './runnerWork';

export type RunMode = typeof runModes[number];
export type DomainDisplay = 'unified' | 'run-mode';
export type NavigationPresentation = {
  executedModes: string[];
  order: string[];
  affinities: Record<string, string>;
  requestedPlacements?: Record<string, RunMode>;
};
export type RunnerDomain = { id: 'runner' | RunMode; runners: readonly RunnerView[] };
export type DomainCapture = { domain: RunnerDomain['id']; ids: readonly string[] };
export type RunnerDrop = {
  id: string;
  source: DomainCapture;
  destination: DomainCapture;
  before: string | null;
};
export const emptyPresentation = (): NavigationPresentation => ({ executedModes: [], order: [], affinities: {} });

/** Presentation only: work/process identities and settings remain with their existing owners. */
export class RunnerNavigation {
  private value = emptyPresentation();
  private readonly provisionalModes = new Map<string, RunMode>();
  private readonly latest = new WeakMap<RunnerWork, Map<string, number>>();
  constructor(private readonly changed: () => void) {}
  get snapshot(): NavigationPresentation { return structuredClone(this.value); }
  restore(value: NavigationPresentation) { this.value = structuredClone(value); }
  forget(id: string, work: RunnerWork) {
    this.provisionalModes.delete(id);
    delete this.value.requestedPlacements?.[id];
    delete this.value.affinities[id];
    this.value.order = this.value.order.filter(candidate => candidate !== id);
    this.latest.get(work)?.delete(id);
  }
  beginPlacement(id: string, mode: RunMode) { this.provisionalModes.set(id, mode); }
  requestPlacement(id: string, mode: RunMode) {
    (this.value.requestedPlacements ??= {})[id] = mode;
  }
  settlePlacement(id: string, work: RunnerWork, verifiedMode?: string) {
    if (!this.provisionalModes.delete(id)) return;
    const mode = runModes.find(candidate => candidate === verifiedMode);
    if (mode) this.confirmMode(id, work, mode);
  }
  observe(id: string | undefined, work: RunnerWork, context?: string) {
    for (const attempt of work.attempts) {
      if (!work.hasConfirmedStart(attempt)) continue;
      const mode = attempt.work!.run_mode as RunMode;
      if (!this.value.executedModes.includes(mode)) this.value.executedModes.push(mode);
    }
    if (!id) return;
    const started = work.presentedAttempts.filter(a => work.hasConfirmedStart(a));
    const newest = started.reduce<typeof started[number] | undefined>((a, b) =>
      !a || b.work!.started_event_id > a.work!.started_event_id ? b : a, undefined);
    const seen = this.latest.get(work) ?? new Map<string, number>();
    this.latest.set(work, seen);
    if (newest && newest.work!.started_event_id > (seen.get(id) ?? 0)) {
      seen.set(id, newest.work!.started_event_id);
      this.value.affinities[id] = newest.work!.run_mode as RunMode;
      delete this.value.requestedPlacements?.[id];
      return newest.work!.run_mode as RunMode;
    } else if (!newest && !this.value.affinities[id] && runModes.includes(context as RunMode)) {
      this.value.affinities[id] = context as RunMode;
    }
  }
  confirmMode(id: string, work: RunnerWork, mode: RunMode) {
    this.observe(id, work);
    this.value.affinities[id] = mode;
    delete this.value.requestedPlacements?.[id];
  }
  project(runners: readonly RunnerView[], display: DomainDisplay): RunnerDomain[] {
    const ordered = [...runners].sort((a, b) => {
      const rank = (id: string) => { const n = this.value.order.indexOf(id); return n < 0 ? Infinity : n; };
      return rank(a.id) - rank(b.id) || a.createdOrder - b.createdOrder;
    });
    if (display === 'unified') return [{ id: 'runner', runners: ordered }];
    const placement = (runner: RunnerView) => {
      const mode = this.value.requestedPlacements?.[runner.id]
        ?? this.provisionalModes.get(runner.id) ?? this.value.affinities[runner.id];
      return runModes.includes(mode as RunMode) ? mode : 'task-run';
    };
    return runModes.map(mode => ({ id: mode, runners: ordered.filter(runner => placement(runner) === mode) }))
      .filter(domain => domain.runners.length > 0);
  }
  reorder(runners: readonly RunnerView[], display: DomainDisplay, drop: RunnerDrop) {
    if (drop.source.domain !== drop.destination.domain) return;
    const commit = this.prepareDropOrder(runners, display, drop);
    if (!commit) return;
    commit();
    this.changed();
  }
  prepareDropOrder(runners: readonly RunnerView[], display: DomainDisplay, { id, source, destination, before }: RunnerDrop) {
    const domains = this.project(runners, display);
    const matches = (capture: DomainCapture) => {
      const rows = domains.find(domain => domain.id === capture.domain)?.runners;
      return rows?.length === capture.ids.length && rows.every((row, index) => row.id === capture.ids[index]);
    };
    if (!matches(source) || !matches(destination) || !source.ids.includes(id)
      || before === id || (before !== null && !destination.ids.includes(before))) return;
    return (latest = runners) => {
      const current = this.project(latest, display);
      const order = current.flatMap(domain => domain.runners.map(row => row.id)).filter(candidate => candidate !== id);
      const peers = current.find(domain => domain.id === destination.domain)?.runners.filter(row => row.id !== id) ?? [];
      const anchor = peers.find(row => row.id === before);
      const tail = peers.at(-1);
      const index = anchor ? order.indexOf(anchor.id) : tail ? order.indexOf(tail.id) + 1 : order.length;
      order.splice(index, 0, id);
      this.value.order = order;
    };
  }
}
