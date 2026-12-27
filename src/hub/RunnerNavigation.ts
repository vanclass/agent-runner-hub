import type { RunnerView } from './model';
import { runModes, type RunnerWork } from './runnerWork';

export type RunMode = typeof runModes[number];
export type DomainDisplay = 'unified' | 'run-mode' | 'custom';
export type RunnerPlacement =
  | { kind: 'manual'; mode: RunMode; productRun?: import('./productRun').ProductRun }
  | { kind: 'provisional'; mode: RunMode }
  | { kind: 'custom'; domainId: string }
  | { kind: 'duplicate'; source: string; retained?: ReturnType<RunnerNavigation['placement']> };
export type CustomDomain = { id: string; name: string; tabs: string[]; names: string[] };
export type DomainMove = { edge: 'top' | 'bottom' } | { below: string };
export type NavigationPresentation = {
  executedModes: string[];
  order: string[];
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
export type RunnerMove = RunnerDrop | { id: string; source: DomainCapture; newDomain: string };
export const emptyPresentation = (): NavigationPresentation => ({ executedModes: [], order: [], affinities: {} });

function createDomain(name: string): CustomDomain {
  return { id: crypto.randomUUID(), name, tabs: [], names: [] };
}

function insertTab(order: string[], id: string, peers: readonly string[], before: string | null) {
  const remaining = order.filter(candidate => candidate !== id);
  const tail = peers.at(-1);
  const index = before !== null ? remaining.indexOf(before)
    : tail === undefined ? remaining.length : remaining.indexOf(tail) + 1;
  remaining.splice(index, 0, id);
  return remaining;
}

export function visibleRunners(domains: readonly RunnerDomain[]) {
  return domains.flatMap(domain => domain.runners);
}

function restoreByName(domains: CustomDomain[], incoming: readonly RunnerView[]) {
  const slots = new Map<string, string[][]>();
  const layout = domains.map(domain => domain.names.map(name => {
    const slot: string[] = [];
    const matches = slots.get(name) ?? [];
    matches.push(slot);
    slots.set(name, matches);
    return slot;
  }));
  // Fill remembered occurrences in order, keeping the last slot open for excess copies.
  for (const matches of slots.values()) matches.reverse();
  const unknown: string[] = [];
  for (const { name, id } of incoming) {
    const matches = slots.get(name);
    if (!matches) unknown.push(id);
    else if (matches.length === 1) matches[0].push(id);
    else matches.pop()!.push(id);
  }
  domains.forEach((domain, index) => { domain.tabs = layout[index].flat(); });
  domains[0].tabs.push(...unknown);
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
  placement(id: string, runners: readonly RunnerView[]) {
    const domain = this.value.customDomains?.find(item => item.tabs.includes(id));
    return { index: this.ordered(runners, this.value.order).findIndex(row => row.id === id),
      mode: this.groupFor(id), affinity: this.value.affinities[id], requested: this.value.requestedPlacements?.[id],
      custom: domain && { id: domain.id, name: domain.name, index: domain.tabs.indexOf(id) } };
  }
  forget(id: string, work: RunnerWork) {
    this.revise();
    this.provisionalModes.delete(id);
    delete this.value.requestedPlacements?.[id];
    delete this.value.affinities[id];
    this.value.order = this.value.order.filter(candidate => candidate !== id);
    for (const domain of this.value.customDomains ?? []) {
      domain.tabs = domain.tabs.filter(candidate => candidate !== id);
    }
    this.latest.get(work)?.delete(id);
  }
  placeNewTab(id: string, placement?: RunnerPlacement, existing: readonly RunnerView[] = []) {
    this.revise();
    if (placement?.kind === 'duplicate') {
      const { source, retained } = placement;
      const insert = (order: string[], index = order.indexOf(source) + 1) => {
        order.splice(Math.max(0, index), 0, id);
        return order;
      };
      this.requestPlacement(id, retained?.mode ?? this.groupFor(source));
      this.value.order = insert(this.ordered(existing, this.value.order).map(row => row.id), retained?.index);
      const domains = this.value.customDomains;
      const domain = domains?.find(item => retained ? item.id === retained.custom?.id : item.tabs.includes(source));
      if (domain) insert(domain.tabs, retained?.custom?.index);
      else if (retained) domains?.[0]?.tabs.push(id);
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
  private active: DomainDisplay = 'unified';
  get display() { return this.active; }
  restoreDisplay(display: DomainDisplay) { this.active = display; }

  transition(display: DomainDisplay, incoming: readonly RunnerView[], defaultName: string) {
    if (display === this.active && (display !== 'custom' || this.value.customDomains)) return;
    if (this.active === 'custom') this.rememberCustom(incoming);
    this.active = display;
    const order = incoming.map(row => row.id);
    if (display === 'custom') {
      const domains = this.value.customDomains ??= [createDomain(defaultName)];
      if (domains.length === 1) domains[0].tabs = order;
      else restoreByName(domains, incoming);
      this.rememberCustom(incoming);
    } else this.value.order = order;
    this.changed();
  }
  rememberCustom(tabs: readonly Pick<RunnerView, 'id' | 'name'>[]) {
    if (this.active !== 'custom' || !this.value.customDomains) return;
    const names = new Map(tabs.map(tab => [tab.id, tab.name]));
    for (const domain of this.value.customDomains) {
      const next = domain.tabs.flatMap(id => names.get(id) ?? []);
      if (next.length === domain.names.length && next.every((name, i) => name === domain.names[i])) continue;
      domain.names = next;
      this.revise();
    }
  }
  addDomain(after: string, name: string) {
    const domain = this.insertDomain(after, createDomain(name));
    if (domain) this.changed();
    return domain?.id;
  }
  private insertDomain(after: string, domain: CustomDomain) {
    const domains = this.value.customDomains;
    const index = domains?.findIndex(domain => domain.id === after) ?? -1;
    if (!domains || index < 0) return;
    domains.splice(index + 1, 0, domain);
    return domain;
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
    const ordered = this.ordered(runners, this.value.order);
    if (display === 'unified') return [{ kind: 'unified', id: 'runner', runners: ordered }];
    return runModes.map(mode => ({ kind: 'run-mode' as const, id: mode, runners: ordered.filter(runner => this.groupFor(runner.id) === mode) }))
      .filter(domain => domain.runners.length > 0);
  }
  canDrop(display: DomainDisplay, source: string, destination: string, liveTab: boolean) {
    return source === destination || display === 'custom' || (display === 'run-mode' && liveTab);
  }
  drop(runners: readonly RunnerView[], display: DomainDisplay, move: RunnerMove, liveTab: boolean) {
    const { id, source } = move;
    let pending: CustomDomain | undefined;
    let destination: DomainCapture;
    let before: string | null = null;
    if ('newDomain' in move) {
      if (display !== 'custom' || this.active !== 'custom') return;
      pending = createDomain(move.newDomain);
      destination = { domain: pending.id, ids: [] };
    } else {
      ({ destination, before } = move);
    }
    if (!this.canDrop(display, source.domain, destination.domain, liveTab)) return;
    const domains = this.project(runners, display);
    const matches = (capture: DomainCapture) => {
      const rows = domains.find(domain => domain.id === capture.domain)?.runners;
      return rows?.length === capture.ids.length && rows.every((row, index) => row.id === capture.ids[index]);
    };
    if (!matches(source) || (!pending && !matches(destination)) || !source.ids.includes(id)
      || before === id || (before !== null && !destination.ids.includes(before))) return;
    if (display === 'custom') {
      const domains = this.value.customDomains!;
      const from = domains.find(domain => domain.id === source.domain)!;
      const to = pending ? this.insertDomain(from.id, pending)
        : domains.find(domain => domain.id === destination.domain);
      if (!to) return;
      from.tabs = from.tabs.filter(tab => tab !== id);
      to.tabs = insertTab(to.tabs, id, destination.ids.filter(tab => tab !== id), before);
    } else {
      const target = domains.find(domain => domain.id === destination.domain);
      if (target?.kind === 'run-mode' && source.domain !== destination.domain) this.requestPlacement(id, target.id);
      const projected = this.project(runners, display);
      const order = visibleRunners(projected).map(row => row.id);
      const peers = projected.find(domain => domain.id === destination.domain)?.runners
        .filter(row => row.id !== id).map(row => row.id) ?? [];
      this.value.order = insertTab(order, id, peers, before);
    }
    this.changed();
    return pending?.id;
  }
}
