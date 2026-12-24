import type { RunnerView } from './model';
import { runModes, type RunnerWork } from './runnerWork';

export type RunMode = typeof runModes[number];
export type DomainDisplay = 'unified' | 'run-mode' | 'custom';
export type RunnerPlacement =
  | { kind: 'manual'; mode: RunMode; productRun?: import('./productRun').ProductRun }
  | { kind: 'provisional'; mode: RunMode }
  | { kind: 'custom'; domainId: string }
  | { kind: 'duplicate'; source: string };
export type CustomDomain = { id: string; name: string; tabs: string[] };
export type DomainMove = { edge: 'top' | 'bottom' } | { below: string };
export type NavigationPresentation = {
  executedModes: string[];
  order: string[];
  runModeOrder?: string[];
  customDomains?: CustomDomain[];
  affinities: Record<string, string>;
  requestedPlacements?: Record<string, string>;
};
export type RunnerDomain = (
  | { kind: 'unified'; id: 'runner' }
  | { kind: 'run-mode'; id: RunMode }
  | { kind: 'custom'; id: string; name: string }
) & { runners: readonly RunnerView[] };
export type DomainCapture = { domain: RunnerDomain['id']; ids: readonly string[] };
export type RunnerDrop = {
  id: string;
  source: DomainCapture;
  destination: DomainCapture;
  before: string | null;
};
export const emptyPresentation = (): NavigationPresentation => ({ executedModes: [], order: [], affinities: {} });

function insertTab(order: string[], id: string, peers: readonly string[], before: string | null) {
  const remaining = order.filter(candidate => candidate !== id);
  const tail = peers.at(-1);
  const index = before !== null ? remaining.indexOf(before)
    : tail === undefined ? remaining.length : remaining.indexOf(tail) + 1;
  remaining.splice(index, 0, id);
  return remaining;
}

/** Presentation only: work/process identities and settings remain with their existing owners. */
export class RunnerNavigation {
  private value = emptyPresentation();
  private readonly provisionalModes = new Map<string, RunMode>();
  private readonly latest = new WeakMap<RunnerWork, Map<string, number>>();
  private copy?: NavigationPresentation;
  constructor(private readonly notify: () => void) {}
  /** The same object until an order, domain or placement changes. Callers must not modify it. */
  get snapshot(): NavigationPresentation { return this.copy ??= structuredClone(this.value); }
  private revise() { this.copy = undefined; }
  private changed() {
    this.revise();
    this.notify();
  }
  restore(value: NavigationPresentation, retained: readonly { id: string }[] = []) {
    this.revise();
    this.value = structuredClone(value);
    const domains = this.value.customDomains;
    if (!domains) return;
    const assigned = new Set(domains.flatMap(domain => domain.tabs));
    for (const { id } of retained) {
      if (!assigned.has(id)) domains[0].tabs.push(id);
    }
  }
  forget(id: string, work: RunnerWork) {
    this.revise();
    this.provisionalModes.delete(id);
    delete this.value.requestedPlacements?.[id];
    delete this.value.affinities[id];
    this.value.order = this.value.order.filter(candidate => candidate !== id);
    if (this.value.runModeOrder) this.value.runModeOrder = this.value.runModeOrder.filter(candidate => candidate !== id);
    for (const domain of this.value.customDomains ?? []) {
      domain.tabs = domain.tabs.filter(candidate => candidate !== id);
    }
    this.latest.get(work)?.delete(id);
  }
  placeNewTab(id: string, placement?: RunnerPlacement, existing: readonly RunnerView[] = []) {
    this.revise();
    if (placement?.kind === 'duplicate') {
      const { source } = placement;
      const insert = (order: string[]) => {
        order.splice(order.indexOf(source) + 1, 0, id);
        return order;
      };
      this.requestPlacement(id, this.groupFor(source));
      this.value.order = insert(this.ordered(existing, this.value.order).map(row => row.id));
      if (this.value.runModeOrder)
        this.value.runModeOrder = insert(this.ordered(existing, this.value.runModeOrder).map(row => row.id));
      const domain = this.value.customDomains?.find(domain => domain.tabs.includes(source));
      if (domain) insert(domain.tabs);
      return;
    }
    if (placement?.kind === 'provisional') this.provisionalModes.set(id, placement.mode);
    if (placement?.kind === 'manual') this.requestPlacement(id, placement.mode);
    const domains = this.value.customDomains;
    if (!domains) return;
    const target = placement?.kind === 'custom' ? domains.find(domain => domain.id === placement.domainId) : undefined;
    (target ?? domains[0]).tabs.push(id);
  }
  private requestPlacement(id: string, mode: RunMode) {
    (this.value.requestedPlacements ??= {})[id] = mode;
  }
  settlePlacement(id: string, work: RunnerWork, verifiedMode?: string) {
    if (!this.provisionalModes.delete(id)) return;
    this.revise();
    const mode = runModes.find(candidate => candidate === verifiedMode);
    if (mode) this.confirmMode(id, work, mode);
  }
  observe(id: string | undefined, work: RunnerWork, context?: string) {
    for (const attempt of work.attempts) {
      if (!work.hasConfirmedStart(attempt)) continue;
      const mode = attempt.work!.run_mode as RunMode;
      if (this.value.executedModes.includes(mode)) continue;
      this.value.executedModes.push(mode);
      this.revise();
    }
    if (!id) return;
    const started = work.presentedAttempts.filter(a => work.hasConfirmedStart(a));
    const newest = started.reduce<typeof started[number] | undefined>((a, b) =>
      !a || b.work!.started_event_id > a.work!.started_event_id ? b : a, undefined);
    const seen = this.latest.get(work) ?? new Map<string, number>();
    this.latest.set(work, seen);
    if (newest && newest.work!.started_event_id > (seen.get(id) ?? 0)) {
      seen.set(id, newest.work!.started_event_id);
      this.revise();
      this.value.affinities[id] = newest.work!.run_mode as RunMode;
      delete this.value.requestedPlacements?.[id];
      return newest.work!.run_mode as RunMode;
    } else if (!newest && !this.value.affinities[id] && runModes.includes(context as RunMode)) {
      this.value.affinities[id] = context as RunMode;
      this.revise();
    }
  }
  confirmMode(id: string, work: RunnerWork, mode: RunMode) {
    this.observe(id, work);
    this.revise();
    this.value.affinities[id] = mode;
    delete this.value.requestedPlacements?.[id];
  }
  initializeCustom(name: string, previousOrder: readonly RunnerView[]) {
    if (this.value.customDomains) return;
    this.value.customDomains = [{ id: crypto.randomUUID(), name, tabs: previousOrder.map(runner => runner.id) }];
    this.changed();
  }
  addDomain(after: string, name: string) {
    const domains = this.value.customDomains;
    const index = domains?.findIndex(domain => domain.id === after) ?? -1;
    if (!domains || index < 0) return;
    const id = crypto.randomUUID();
    domains.splice(index + 1, 0, { id, name, tabs: [] });
    this.changed();
    return id;
  }
  renameDomain(id: string, draft: string) {
    const domain = this.value.customDomains?.find(domain => domain.id === id);
    const name = draft.trim();
    if (!domain || !name || domain.name === name) return;
    domain.name = name;
    this.changed();
  }
  moveDomain(id: string, position: DomainMove) {
    const domains = this.value.customDomains;
    if (!domains) return;
    const current = domains.findIndex(domain => domain.id === id);
    if (current < 0) return;
    const remaining = domains.filter(domain => domain.id !== id);
    const index = 'below' in position ? remaining.findIndex(domain => domain.id === position.below) + 1
      : position.edge === 'top' ? 0 : remaining.length;
    if (index === current || ('below' in position && index === 0)) return;
    remaining.splice(index, 0, domains[current]);
    this.value.customDomains = remaining;
    this.changed();
  }
  mergeDomain(sourceId: string, destinationId: string) {
    const domains = this.value.customDomains;
    if (!domains || sourceId === destinationId) return;
    const source = domains.find(domain => domain.id === sourceId);
    const destination = domains.find(domain => domain.id === destinationId);
    if (!source || !destination) return;
    destination.tabs = destination.tabs.concat(source.tabs);
    this.value.customDomains = domains.filter(domain => domain !== source);
    this.changed();
  }
  deletableDomainTabs(id: string): readonly string[] | undefined {
    const domains = this.value.customDomains;
    if (domains && domains.length > 1) return domains.find(domain => domain.id === id)?.tabs;
  }
  deleteEmptyDomain(id: string) {
    if (this.deletableDomainTabs(id)?.length !== 0) return;
    this.value.customDomains = this.value.customDomains!.filter(domain => domain.id !== id);
    this.changed();
  }
  private ordered(runners: readonly RunnerView[], order: readonly string[]) {
    const ranks = new Map(order.map((id, index) => [id, index]));
    return [...runners].sort((a, b) =>
      (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) || a.createdOrder - b.createdOrder);
  }
  private groupFor(id: string): RunMode {
    const mode = this.value.requestedPlacements?.[id] ?? this.provisionalModes.get(id) ?? this.value.affinities[id];
    return runModes.find(candidate => candidate === mode) ?? 'task-run';
  }
  project(runners: readonly RunnerView[], display: DomainDisplay): RunnerDomain[] {
    if (display === 'custom') {
      const byId = new Map(runners.map(runner => [runner.id, runner]));
      return (this.value.customDomains ?? []).map(({ id, name, tabs }) => ({
        kind: 'custom', id, name, runners: tabs.flatMap(tab => byId.get(tab) ?? []),
      }));
    }
    const order = display === 'run-mode' ? this.value.runModeOrder ?? this.value.order : this.value.order;
    const ordered = this.ordered(runners, order);
    if (display === 'unified') return [{ kind: 'unified', id: 'runner', runners: ordered }];
    return runModes.map(mode => ({ kind: 'run-mode' as const, id: mode, runners: ordered.filter(runner => this.groupFor(runner.id) === mode) }))
      .filter(domain => domain.runners.length > 0);
  }
  canDrop(display: DomainDisplay, source: string, destination: string, liveTab: boolean) {
    return source === destination || display === 'custom' || (display === 'run-mode' && liveTab);
  }
  drop(runners: readonly RunnerView[], display: DomainDisplay, { id, source, destination, before }: RunnerDrop, liveTab: boolean) {
    if (!this.canDrop(display, source.domain, destination.domain, liveTab)) return;
    const domains = this.project(runners, display);
    const matches = (capture: DomainCapture) => {
      const rows = domains.find(domain => domain.id === capture.domain)?.runners;
      return rows?.length === capture.ids.length && rows.every((row, index) => row.id === capture.ids[index]);
    };
    if (!matches(source) || !matches(destination) || !source.ids.includes(id)
      || before === id || (before !== null && !destination.ids.includes(before))) return;
    if (display === 'custom') {
      const domains = this.value.customDomains!;
      const from = domains.find(domain => domain.id === source.domain)!;
      const to = domains.find(domain => domain.id === destination.domain)!;
      from.tabs = from.tabs.filter(tab => tab !== id);
      to.tabs = insertTab(to.tabs, id, destination.ids.filter(tab => tab !== id), before);
    } else {
      const target = domains.find(domain => domain.id === destination.domain);
      if (target?.kind === 'run-mode' && source.domain !== destination.domain) this.requestPlacement(id, target.id);
      const projected = this.project(runners, display);
      const order = projected.flatMap(domain => domain.runners.map(row => row.id));
      const peers = projected.find(domain => domain.id === destination.domain)?.runners
        .filter(row => row.id !== id).map(row => row.id) ?? [];
      const updated = insertTab(order, id, peers, before);
      if (display === 'run-mode') this.value.runModeOrder = updated;
      else {
        this.value.runModeOrder ??= this.value.order;
        this.value.order = updated;
      }
    }
    this.changed();
  }
}
