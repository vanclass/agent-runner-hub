import { ActivitySync, activityVersion, subscriptionReplaced, type ActivityCapability, type ActivityReply, type ActivityProgress,
  type ActivityStore, type ActivityWake } from './runnerStructuredActivity';
import { sessionInvoke } from './hubAttachment';
import { referenceContexts } from './referenceContext';
import { RunnerContent, type ContentFragment } from './runnerContent';

// Resource limit for unmatched stream evidence and retained physical links.
export const boundaryLimit = 2048;
export type PageSelector = Readonly<Record<string, string>>;
export type RetainedWorkPage = { selector: PageSelector; completed: boolean };
export type Binding = { page: PageSelector; sequence: number; after: number };
const fields: Record<string, string> = {
  'task-run': 'repository_namespace task_number task_workload_id',
  'direct-run': 'session_id direct_generation_id direct_turn_id',
  'pure-direct-run': 'session_id direct_generation_id direct_turn_id',
  'issue-run': 'issue_run_id',
  'subagent-run': 'workload_name role_id subagent_run_id original_session_id invocation_id',
  'art-run': 'workload_name role_id subagent_run_id original_session_id invocation_id',
};

export function selector(page: PageSelector) {
  const names = fields[page?.run_mode];
  if (typeof names !== 'string') return;
  const keys = ['run_mode', ...names.split(' ')];
  if (keys.length === Object.keys(page).length && keys.every(k => typeof page[k] === 'string' && page[k]))
    return Object.fromEntries(keys.map(k => [k, page[k]]));
}

type Event = { type: string; sequence: number; page: PageSelector; boundary_id: string; after_sequence: number;
  boundary: string; presentation_id: string; record_id: number; start_offset: number; end_offset: number; final_fragment: boolean };
type Reply = { reference_contexts?: unknown; stream_id: string; subscription_id: string; events: Event[]; coverage: string;
  next_sequence: number; caught_up: boolean; missing_range?: [number, number] | null;
  structured_activity?: ActivityProgress };
type Selection = { store: ActivityStore; capability: ActivityCapability; seconds?: number };

export class RunnerPageStream {
  private subscription?: ActivityReply;
  private activity?: ActivitySync;
  private hint = 0;
  private ordinary = false;
  private drained?: Promise<void>;
  private inFlight = false;
  get reading() { return this.inFlight; }
  private requested = false;
  private stopped = false;
  private cursor = 0;
  private floor = 0;
  private fragment?: Event;
  readonly bindings = new Map<string, Binding>();
  readonly dividers = new Map<string, number>();
  get stream() { return this.subscription?.stream_id; }

  readonly content = new RunnerContent();

  constructor(readonly id: string, readonly generation: number, private readonly changed: () => void,
    readonly supportsContent = false, private readonly selection?: Selection, private readonly references = false) {}

  private request<T = Reply>(operation: string, fields: object) {
    return sessionInvoke<T>('runner_presentation', { id: this.id, generation: this.generation,
      request: { operation: 'presentation.' + operation, api_version: 1, ...fields } });
  }

  // No clock owner in the stream. Only explicit consumer demand can renew a quiet lease.
  renewActivity() {
    if (!this.stopped && !this.reading && (this.activity?.demand || this.activity?.renewalDue))
      this.drained = this.drain(true);
  }

  activityChanged(event: ActivityWake) {
    if (this.stopped || !this.activity || event.generation !== this.generation ||
      event.stream !== this.stream || event.subscription !== this.subscription?.subscription_id ||
      event.sequence <= Math.max(this.cursor, this.hint)) return;
    this.hint = event.sequence;
    if (!this.reading) this.drained = this.drain();
  }

  wake(stream?: string, through = 0, ordinary = true) {
    if (this.stopped || stream && this.stream && stream !== this.stream || through && through <= this.cursor) return;
    this.ordinary ||= ordinary;
    this.requested = true;
    if (!this.reading) this.drained = this.drain();
  }

  // Work is published before its OSC cut. Join an outstanding read and
  // request the uncovered tail before deciding a replacement boundary.
  async opening(boundary: string) {
    if (!this.bindings.has(boundary)) {
      this.wake();
      await this.drained;
    }
    if (!this.stopped) return this.bindings.get(boundary)?.page;
  }

  private async drain(renew = false) {
    this.inFlight = true;
    try {
      await this.read(renew, true);
    } finally {
      this.inFlight = false;
      if (this.stopped) this.release();
      else if (this.requested || this.hint > this.cursor) this.drained = this.drain();
      else if (this.activity?.demand) this.renewActivity();
    }
  }

  private async read(renew: boolean, retry: boolean): Promise<void> {
    this.requested = false;
    let ordinary = this.ordinary;
    try {
      let retriedLag = false;
      if (renew) {
        retriedLag = !!await this.activity?.acknowledge(true);
        if (!retriedLag && !this.requested && this.hint <= this.cursor) return;
      }
      const types = this.supportsContent ? ['log', 'work', 'content'] : ['log', 'work'];
      if (!this.subscription) {
        const selected = this.selection?.capability.version === 1 ? this.selection : undefined;
        this.subscription = await this.request<ActivityReply>('subscribe',
          selected ? { types, structured_activity_version: activityVersion(selected.capability) } : { types });
        if (this.stopped) return;
        if (selected) {
          const { stream_id, subscription_id } = this.subscription;
          this.activity = new ActivitySync(selected.store, selected.capability, { stream_id, subscription_id },
            (operation, fields) => this.request<ActivityReply>(operation, fields),
            selected.seconds, () => this.renewActivity());
          await this.activity.attach(this.subscription);
          // Don't retain the first page alongside the installed records.
          this.subscription = { stream_id, subscription_id };
        }
      }
      const { subscription_id, stream_id } = this.subscription;
      this.requested = true;
      while (!this.stopped && this.requested) {
        this.requested = false;
        ordinary = this.ordinary;
        this.ordinary = false;
        const reply = await this.request('read', { subscription_id, after_sequence: this.cursor,
          ...this.references && { reference_context_version: 1 } });
        if (this.stopped) return;
        if (reply.stream_id !== stream_id || reply.subscription_id !== subscription_id)
          throw Error('Presentation subscription changed');
        if (!Number.isSafeInteger(reply.next_sequence) || reply.next_sequence < this.cursor ||
          (!reply.caught_up && reply.next_sequence === this.cursor)) throw Error('Invalid presentation cursor');
        let pages = ordinary || reply.coverage !== 'complete';
        if (reply.coverage !== 'complete') {
          this.floor = reply.missing_range?.[1] ?? reply.next_sequence;
          this.content.clear();
          this.fragment = undefined;
        }
        const contexts = this.references && referenceContexts(reply.reference_contexts);
        for (const event of reply.events) {
          if (event.type === 'structured_activity') continue;
          pages = true;
          if (!Number.isSafeInteger(event.sequence) || event.sequence > reply.next_sequence) continue;
          if (event.type === 'gap') {
            this.floor = Math.max(this.floor, event.sequence);
            this.content.clear();
          } else if (event.sequence > this.floor && event.sequence > this.cursor) {
            if (event.type === 'content' && this.supportsContent)
              this.content.accept(event as Event & ContentFragment, contexts && event.start_offset === 0
                ? contexts.get(event.sequence) : undefined);
            else this.accept(event);
          }
        }
        const after = this.cursor;
        this.cursor = reply.next_sequence;
        if (pages) this.changed();
        if (this.activity && !this.stopped) {
          await this.activity.apply(reply.structured_activity, reply.events, after, this.cursor,
            reply.caught_up, this.hint);
          if (reply.caught_up && this.hint <= this.cursor) {
            const lagging = await this.activity.acknowledge();
            // A commit can race the ack before its coalesced wake arrives.
            if (lagging && !retriedLag) {
              retriedLag = true;
              this.requested = true;
            }
          }
        }
        if (this.hint > this.cursor) {
          this.hint = 0;
          this.requested = true;
        }
        this.requested ||= !reply.caught_up && !this.stopped;
      }
    } catch (error) {
      if (this.stopped) return;
      let replaced = subscriptionReplaced(error);
      if (!retry && !replaced && this.activity && this.hint > this.cursor) {
        try { await this.activity.recover(this.cursor); }
        catch (failure) { replaced = subscriptionReplaced(failure); }
        if (this.stopped) return;
      }
      if (replaced) {
        this.activity?.dispose();
        this.activity = undefined;
        this.subscription = undefined;
        this.bindings.clear();
        this.dividers.clear();
        this.fragment = undefined;
        this.hint = this.floor = this.cursor = 0;
        this.content.clear();
      }
      // A quiet wake may be the last one. Retry once, never poll a failed connection.
      if (retry && (replaced || this.activity && this.hint > this.cursor)) {
        this.ordinary ||= ordinary;
        return this.read(false, false);
      }
      this.hint = 0;
      // A failed optional read leaves the live terminal authoritative.
      if (!this.activity || ordinary) {
        this.content.clear();
        this.changed();
      }
    }
  }

  private accept(event: Event) {
    if (event.type === 'work') {
      const page = selector(event.page);
      const { after_sequence: after, sequence, boundary_id } = event;
      // The marker still owns its page when earlier presentation ranges were evicted.
      if (page && boundary_id && Number.isSafeInteger(after) && after >= 0 && after < sequence)
        this.bindings.set(boundary_id, { page, sequence, after });
    } else if (event.type === 'log' && event.boundary === 'work_completion') {
      const prior = this.fragment;
      this.fragment = undefined;
      if (event.start_offset !== 0 && (!prior || prior.record_id !== event.record_id ||
        prior.presentation_id !== event.presentation_id || prior.end_offset !== event.start_offset)) return;
      if (event.final_fragment) this.dividers.set(event.presentation_id, event.sequence);
      else this.fragment = event;
    }
    for (const map of [this.bindings, this.dividers])
      if (map.size > boundaryLimit) map.delete(map.keys().next().value!);
  }

  complete(binding: Binding, divider: string) {
    return binding.after >= this.floor && (this.dividers.get(divider) ?? 0) > binding.after;
  }

  private release() {
    if (this.subscription) void this.request('unsubscribe', { subscription_id: this.subscription.subscription_id }).catch(() => {});
  }

  dispose() {
    if (this.stopped) return;
    this.stopped = true;
    this.activity?.dispose();
    if (!this.reading) this.release();
  }
}
