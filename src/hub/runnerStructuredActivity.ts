type ActivityVersion = 1 | 2;
export type ActivityCapability = {
  version: number; supported_versions?: readonly number[]; max_nodes: number; readiness_seconds: number;
};
export function activityVersion(cap: ActivityCapability): ActivityVersion {
  return Array.isArray(cap.supported_versions) && cap.supported_versions.includes(2) ? 2 : 1;
}
export type ActivityWake = { kind: 'activityChanged'; generation: number; stream: string; subscription: string; sequence: number };
type Associations = Partial<Record<'task_number' | 'workload_id' | 'operation_id' | 'operation_category' |
  'run_mode' | 'run_id' | 'execution_id' | 'generation_id' | 'invocation_id' | 'work_group_id' |
  'candidate_generation_id' | 'thread_id' | 'turn_id', string> & { operation_generation: number; task_generation: number }>;
export type ActivityRecord = Readonly<{
  activity_id: string; parent_id: string | null; parentage: 'known' | 'root' | 'unknown';
  kind: string; status: string; name: string; detail: string; order: number;
  invocation_ordinal?: number;
  associations: Readonly<Associations>; settlement?: 'settled' | 'unsettled';
  elapsed: Readonly<{ active_seconds: number; running: boolean }> | null;
}>;
export type ActivitySample = ActivityRecord & { readonly received: number };
export function elapsedSeconds({ elapsed, received }: ActivitySample, now = performance.now()) {
  return elapsed && elapsed.active_seconds + (elapsed.running ? Math.max(0, now - received) / 1000 : 0);
}
export function activityOrder(a: ActivityRecord, b: ActivityRecord) {
  return a.order - b.order || (a.activity_id < b.activity_id ? -1 : a.activity_id > b.activity_id ? 1 : 0);
}

type Coverage = { coverage: 'complete' | 'incomplete'; reasons: readonly string[] };
type Page = Coverage & { version: ActivityVersion; sync_id: string; snapshot_sequence: number; records: ActivityRecord[];
  total_records: number; offset: number; next_offset?: number | null };
export type ActivityProgress = { sync_id: string; resync_required: boolean; coverage: string; ready: boolean };
export type Delta = { type: 'structured_activity'; sequence: number; commit_sequence: number } &
  ({ action: 'upsert'; record: ActivityRecord } | { action: 'retire'; activity_id: string } | { action: 'coverage' } & Coverage);
export type Binding = { stream_id: string; subscription_id: string };
export type ActivityReply = Binding & { structured_activity?: Page; ready?: boolean; presenting?: boolean };
type Snapshot = Readonly<Coverage & { version: ActivityVersion; stream: string; records: ReadonlyMap<string, ActivitySample>;
  presenting?: boolean }>;

// Retain a stable subscription surface across stream replacement. Only ActivitySync writes.
export class ActivityStore {
  private panel: 'selected' | 'background' | 'unavailable' = 'unavailable';
  onDemand?: () => void;
  mount() {
    this.panel = 'selected';
    this.onDemand?.();
    return () => {
      if (this.panel === 'selected') this.panel = 'background';
    };
  }
  unavailable() {
    if (this.panel === 'unavailable') return;
    this.panel = 'unavailable';
    this.onDemand?.();
  }
  canPresent(granted: boolean) {
    return this.panel === 'selected' || granted && this.panel === 'background';
  }
  private listeners = new Set<() => void>();
  private current?: Snapshot;
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  publish(value?: Snapshot) {
    if (value === this.current) return;
    this.current = value;
    this.listeners.forEach(listener => listener());
  }
  dispose() {
    this.publish();
    this.listeners.clear();
  }
}

function equalFields(a: object, b: object) {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Reflect.get(b, key) === value);
}
function unchanged(a: ActivitySample | undefined, b: ActivityRecord) {
  return a && !b.elapsed?.running && a.elapsed?.running === b.elapsed?.running &&
    a.elapsed?.active_seconds === b.elapsed?.active_seconds && a.order === b.order &&
    a.parentage === b.parentage && a.parent_id === b.parent_id && a.name === b.name && a.detail === b.detail &&
    a.invocation_ordinal === b.invocation_ordinal &&
    a.kind === b.kind && a.status === b.status && a.settlement === b.settlement && equalFields(a.associations, b.associations);
}

const finished = new Set(['completed', 'failed', 'cancelled', 'aborted', 'stopped', 'exited', 'settled']);

export function needsActivityPresentation(item: ActivityRecord) {
  if (item.status === 'retained' || item.status === 'retired') return false;
  if (item.settlement === 'unsettled' || item.status === 'waiting_result') return true;
  if (item.settlement === 'settled') return false;
  // A specialist outcome alone proves neither terminal execution nor resource settlement.
  if (item.kind === 'specialist') return true;
  if (item.status === 'failed' && (item.kind === 'issue' || item.kind === 'work_group' ||
      item.associations.operation_category === 'auto_resume')) return true;
  return !finished.has(item.status);
}

// Use the same replacement boundary for reads, synchronization and visual grants.
export function subscriptionReplaced(error: unknown) {
  return /Presentation subscription changed|PRESENTATION_SUBSCRIPTION_MISMATCH|INVALID_PRESENTATION_CURSOR/.test(String(error));
}

export class ActivitySync {
  private stopped = false;
  private readonly version: ActivityVersion;

  private sync?: string;
  private watermark = -1;
  private commit = 0;
  private staged = new Map<string, ActivitySample | null>();
  private pendingAck = false;
  private renewAfter = Infinity;
  private expires = 0;
  private timer?: number;
  private visualPending = false;
  private claiming = false;
  private through = 0;
  private get current() { return this.store.getSnapshot(); }

  constructor(private readonly store: ActivityStore, private readonly cap: ActivityCapability,
    private readonly binding: Binding, private readonly request: (operation: string, args: object) => Promise<ActivityReply>,
    private readonly seconds?: number, private readonly schedule?: () => void) {
    this.version = activityVersion(cap);
    if (seconds) store.onDemand = () => {
      if (!this.current || this.desired === (this.claiming || !!this.current.presenting)) return;
      this.visualPending = true;
      schedule?.();
    };
  }

  private validOrdinal(record: ActivityRecord) {
    const ordinal = record.invocation_ordinal;
    return ordinal === undefined || this.version === 2 && record.kind === 'issue_role' &&
      Number.isSafeInteger(ordinal) && ordinal > 0;
  }

  private get desired() {
    if (!this.seconds || this.current?.coverage !== 'complete' ||
      !this.store.canPresent(!!this.current.presenting && this.expires > performance.now())) return false;
    for (const item of this.current.records.values()) {
      if (needsActivityPresentation(item)) return true;
    }
    return false;
  }

  private grant(expires = 0) {
    this.expires = expires;
    window.clearTimeout(this.timer);
    const current = this.current;
    if (current && this.seconds && current.presenting !== !!expires)
      this.store.publish({ ...current, presenting: !!expires });
  }

  private async invoke(operation: string, args: object = {}) {
    const reply = await this.request(operation, { ...this.binding, ...args });
    if (this.stopped || reply.stream_id !== this.binding.stream_id || reply.subscription_id !== this.binding.subscription_id)
      throw Error('Obsolete Activity reply');
    return reply;
  }

  async attach(first: ActivityReply) {
    try { await this.install(first.structured_activity); }
    catch { await this.recover(); }
  }

  private async install(first?: Page) {
    const received = performance.now();
    if (!first || !first.sync_id || first.sync_id === this.sync || !Number.isSafeInteger(first.snapshot_sequence)
      || first.snapshot_sequence < this.through || first.total_records > this.cap.max_nodes)
      throw Error('Invalid Activity snapshot');
    const records = new Map<string, ActivitySample>();
    let page = first;
    for (;;) {
      if (page.version !== this.version || page.sync_id !== first.sync_id || page.snapshot_sequence !== first.snapshot_sequence ||
        page.coverage !== first.coverage || page.total_records !== first.total_records || page.offset !== records.size ||
        !equalFields(page.reasons, first.reasons)) throw Error('Activity snapshot changed');
      for (const record of page.records) {
        if (!this.validOrdinal(record)) throw Error('Invalid Activity ordinal');
        if (records.has(record.activity_id)) throw Error('Duplicate Activity');
        records.set(record.activity_id, { ...record, received });
      }
      if (page.next_offset == null) break;
      if (page.next_offset !== records.size || !page.records.length || records.size >= first.total_records)
        throw Error('Invalid Activity continuation');
      page = (await this.invoke('activity_page', { sync_id: first.sync_id, offset: page.next_offset })).structured_activity!;
    }
    if (records.size !== first.total_records || this.stopped) throw Error('Unfinished Activity snapshot');
    this.sync = first.sync_id;
    this.watermark = this.through = first.snapshot_sequence;
    this.pendingAck = first.coverage === 'complete';
    this.store.publish({ version: this.version, stream: this.binding.stream_id, records, coverage: first.coverage, reasons: first.reasons,
      presenting: this.seconds ? false : undefined });
    if (!this.pendingAck) await this.ack(false);
  }

  async recover(minimum = 0) {
    if (this.stopped) return;
    this.staged.clear();
    this.commit = 0;
    this.pendingAck = false;
    this.renewAfter = Infinity;
    const invalidate = this.sync && this.current?.coverage === 'complete';
    this.visualPending = false;
    this.grant();
    this.store.publish();
    try {
      if (invalidate) await this.ack(false);
      if (!this.stopped) {
        const page = (await this.invoke('activity_sync')).structured_activity;
        if (page && page.snapshot_sequence >= minimum) await this.install(page);
      }
    } catch (error) {
      if (subscriptionReplaced(error)) throw error;
      // Other optional synchronization failures wait for another presentation read.
    }
  }

  async apply(progress: ActivityProgress | undefined, events: readonly { type: string; sequence: number }[],
    after: number, next: number, caughtUp: boolean, hint: number) {
    const current = this.current;
    // A partial snapshot stays inspectable until new evidence warrants another sync.
    if (current?.coverage === 'incomplete' && progress?.sync_id === this.sync && hint <= this.watermark &&
      !events.some(e => e.type === 'structured_activity' && e.sequence > this.watermark)) return;
    if (!current || current.coverage !== 'complete' || !progress || progress.sync_id !== this.sync ||
      progress.resync_required || progress.coverage !== 'complete') return this.recover(next);
    let changed: Map<string, ActivitySample> | undefined;
    const received = performance.now();
    let previous = after;
    for (const event of events) {
      if (event.type !== 'structured_activity') continue;
      const delta = event as Delta;
      if (delta.sequence <= this.watermark) continue;
      if (!Number.isSafeInteger(delta.sequence) || delta.sequence <= previous || delta.sequence > next ||
        !Number.isSafeInteger(delta.commit_sequence) || delta.commit_sequence < delta.sequence ||
        this.commit && (this.commit !== delta.commit_sequence || delta.sequence !== previous + 1)) return this.recover(next);
      previous = delta.sequence;
      this.commit = delta.commit_sequence;
      if (delta.action === 'upsert') {
        if (!this.validOrdinal(delta.record)) return this.recover(next);
        this.staged.set(delta.record.activity_id, { ...delta.record, received });
      } else if (delta.action === 'retire') this.staged.set(delta.activity_id, null);
      else return this.recover(next); // Coverage transitions require a new baseline.
      if (this.staged.size > 2 * this.cap.max_nodes) return this.recover(next);
      if (delta.sequence !== this.commit) continue;
      for (const [id, sample] of this.staged) {
        const before = (changed ?? current.records).get(id);
        if (sample ? unchanged(before, sample) : !before) continue;
        changed ??= new Map(current.records);
        if (sample) changed.set(id, sample);
        else changed.delete(id);
      }
      if ((changed?.size ?? 0) > this.cap.max_nodes) return this.recover(next);
      this.commit = 0;
      this.staged.clear();
      this.pendingAck = true;
    }
    if (this.commit && (caughtUp || next >= this.commit || previous !== next)) return this.recover(next);
    if (!this.commit) this.through = Math.max(this.through, next);
    if (changed) this.store.publish({ ...current, records: changed });
  }

  // One grant timer per presenting session. Keep the original expiry armed while
  // the serialized reader is busy, including while a renewal is outstanding.
  private arm() {
    window.clearTimeout(this.timer);
    if (!this.expires || this.stopped) return;
    const due = Math.min(this.renewAfter, this.expires);
    this.timer = window.setTimeout(() => {
      if (this.stopped) return;
      if (performance.now() >= this.expires) {
        this.grant();
        this.visualPending = this.desired;
      } else if (performance.now() >= this.renewAfter) {
        this.visualPending = true;
        this.renewAfter = Infinity;
        this.arm();
      } else return this.arm();
      if (this.visualPending) this.schedule?.();
    }, Math.ceil(due - performance.now()));
  }

  get demand() {
    return !this.commit && this.current?.coverage === 'complete' && this.visualPending;
  }

  get renewalDue() {
    return !this.commit && this.current?.coverage === 'complete' && performance.now() >= this.renewAfter;
  }

  async acknowledge(renew = false) {
    if (this.stopped || this.commit || this.current?.coverage !== 'complete' ||
      !(this.pendingAck || this.visualPending || renew && this.renewalDue)) return;
    this.visualPending = false;
    this.renewAfter = Infinity;
    this.pendingAck = false;
    return this.ack(true);
  }

  private async ack(synchronized: boolean) {
    if (this.stopped) return;
    const started = performance.now();
    const visual = synchronized && this.desired;
    this.claiming = visual;
    const flag = this.seconds && (visual || this.expires) ? { presentation_ready: visual } : {};
    try {
      const reply = await this.invoke('activity_ack', {
        sync_id: this.sync, through_sequence: this.through, synchronized, ...flag });
      if (this.stopped || !synchronized) return;
      this.pendingAck = !reply.ready;
      const duration = (this.seconds ?? this.cap.readiness_seconds) * 1000;
      if (reply.ready) this.renewAfter = started + duration * 0.75;
      if (!this.seconds) return;
      const deadline = reply.ready ? started + duration : this.expires;
      if (visual && reply.presenting && deadline > performance.now()) {
        // The panel can disappear while the initial request is outstanding.
        // Return a late grant on this binding before publishing anything.
        if (!this.desired) {
          this.expires = deadline;
          this.visualPending = true;
          return;
        }
        this.grant(deadline);
        this.arm();
      } else this.grant();
      return visual && !reply.ready;
    } catch (error) {
      if (this.stopped) return;
      if (subscriptionReplaced(error)) throw error;
      this.pendingAck = synchronized;
      this.arm();
    } finally {
      this.claiming = false;
    }
  }

  dispose() {
    this.stopped = true;
    this.store.onDemand = undefined;
    window.clearTimeout(this.timer);
    this.staged.clear();
    this.store.publish();
  }
}
