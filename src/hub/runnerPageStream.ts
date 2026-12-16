import { sessionInvoke } from './hubAttachment';
import { RunnerContent, type ContentFragment } from './runnerContent';

// Resource limit for unmatched stream evidence and retained physical links.
export const boundaryLimit = 2048;
export type PageSelector = Readonly<Record<string, string>>;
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
type Reply = { stream_id: string; subscription_id: string; events: Event[]; coverage: string;
  next_sequence: number; caught_up: boolean; missing_range?: [number, number] | null };

export class RunnerPageStream {
  private subscription?: Reply;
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
    readonly supportsContent = false) {}

  private request(operation: string, fields: object) {
    return sessionInvoke<Reply>('runner_presentation', { id: this.id, generation: this.generation,
      request: { operation: 'presentation.' + operation, api_version: 1, ...fields } });
  }

  wake(stream?: string, through = 0) {
    if (this.stopped || stream && this.stream && stream !== this.stream || through && through <= this.cursor) return;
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

  private async drain() {
    this.inFlight = true;
    this.requested = false;
    try {
      const types = this.supportsContent ? ['log', 'work', 'content'] : ['log', 'work'];
      this.subscription ??= await this.request('subscribe', { types });
      const { subscription_id, stream_id } = this.subscription;
      this.requested = true;
      while (!this.stopped && this.requested) {
        this.requested = false;
        const reply = await this.request('read', { subscription_id, after_sequence: this.cursor });
        if (this.stopped) return;
        if (reply.stream_id !== stream_id || reply.subscription_id !== subscription_id ||
          !Number.isSafeInteger(reply.next_sequence) || reply.next_sequence < this.cursor ||
          (!reply.caught_up && reply.next_sequence === this.cursor)) throw Error('Invalid presentation cursor');
        if (reply.coverage !== 'complete') {
          this.floor = reply.missing_range?.[1] ?? reply.next_sequence;
          this.content.clear();
          this.fragment = undefined;
        }
        for (const event of reply.events) {
          if (!Number.isSafeInteger(event.sequence) || event.sequence > reply.next_sequence) continue;
          if (event.type === 'gap') {
            this.floor = Math.max(this.floor, event.sequence);
            this.content.clear();
          } else if (event.sequence > this.floor && event.sequence > this.cursor) {
            if (event.type === 'content' && this.supportsContent)
              this.content.accept(event as Event & ContentFragment);
            else this.accept(event);
          }
        }
        this.cursor = reply.next_sequence;
        this.requested ||= !reply.caught_up && !this.stopped;
        this.changed();
      }
    } catch {
      this.content.clear();
      if (this.stopped) return;
      // A failed optional read leaves the live terminal authoritative.
      this.changed();
    } finally {
      this.inFlight = false;
      if (this.stopped) this.release();
      else if (this.requested) this.wake();
    }
  }

  private accept(event: Event) {
    if (event.type === 'work') {
      const page = selector(event.page);
      const { after_sequence: after, sequence, boundary_id } = event;
      if (page && boundary_id && Number.isSafeInteger(after) && after >= this.floor && after < sequence)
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
    this.stopped = true;
    if (!this.reading) this.release();
  }
}
