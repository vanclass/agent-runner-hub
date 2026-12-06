import { type HubAccountUsage, type TrackedAccount, usageKey } from './HubAccountUsage';
import type { RunnerControl } from './runnerControl';
import { record } from './runnerConfigContract';
import {
  consumeResetCredit, listResetCredits, refreshUsage,
  type AccountIdentity, type CreditResult, type ResetCreditList, type UsageOperation,
} from './accountUsageContract';

export const usageQuotas = [
  { percent: 'five_hour_remaining_percent', reset: 'five_hour_resets_at', label: 'accountUsage.fiveHour' },
  { percent: 'weekly_remaining_percent', reset: 'weekly_resets_at', label: 'accountUsage.weekly' },
] as const;

function deadlines({ observations: o }: TrackedAccount) {
  const candidates: { id: string; time: number }[] = [];
  for (const quota of usageQuotas) {
    const value = o[quota.reset]?.value;
    if (typeof value === 'number' && (o[quota.percent]?.observed_at_unix_us ?? -Infinity) < value * 1_000_000)
      candidates.push({ id: `${quota.reset}:${value}`, time: value * 1000 });
  }
  const expiry = o.nearest_reset_credit_expires_at;
  const count = o.available_reset_credits?.value;
  if (typeof count === 'number' && count > 0 && typeof expiry?.value === 'number'
    && expiry.observed_at_unix_us < expiry.value * 1_000_000)
    candidates.push({ id: `credit:${expiry.value}`, time: expiry.value * 1000 });
  return candidates;
}

function identity({ agent_id, profile_name }: TrackedAccount): AccountIdentity {
  return { agent_id, profile_name };
}

type Connections = (root: string, account: AccountIdentity, ...operations: UsageOperation[]) => RunnerControl[];
type Subscribe = (listener: () => void) => () => void;
type RefreshState = {
  attempted: Set<string>;
  connection?: RunnerControl;
  pending?: Promise<boolean>;
  failedAt?: TrackedAccount;
};

export class AccountUsageOperations {
  private readonly refreshes = new Map<string, RefreshState>();
  private readonly consuming = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private scheduled = false;
  private running = false;

  constructor(private readonly store: HubAccountUsage, private readonly connections: Connections) {}

  readonly getSnapshot = () => this.revision;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  start(subscribeConnections: Subscribe) {
    const stopObserving = this.store.subscribe(this.schedule);
    const stopConnections = subscribeConnections(this.schedule);
    this.running = true;
    this.schedule();
    return () => {
      this.running = false;
      stopObserving();
      stopConnections();
      clearTimeout(this.timer);
    };
  }

  private readonly schedule = () => {
    if (!this.running || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.running) this.scheduleDeadlines();
    });
  };

  private scheduleDeadlines() {
    clearTimeout(this.timer);
    const accounts = this.store.getSnapshot();
    const keys = new Set(accounts.map(usageKey));
    for (const [key, state] of this.refreshes) {
      if (!keys.has(key) && !state.pending) this.refreshes.delete(key);
    }
    const now = Date.now();
    const active = new Set([...this.refreshes.values()].map(state => state.connection));
    let next = Infinity;
    for (const account of accounts) {
      const key = usageKey(account);
      const state = this.refreshes.get(key);
      if (state?.pending || this.consuming.has(key)) continue;
      for (const deadline of deadlines(account)) {
        if (state?.attempted.has(deadline.id)) continue;
        if (deadline.time > now) {
          next = Math.min(next, deadline.time);
          continue;
        }
        const connection = this.available(account, refreshUsage).find(candidate => !active.has(candidate));
        if (connection) {
          active.add(connection);
          void this.refresh(account, connection);
          break;
        }
      }
    }
    if (Number.isFinite(next))
      this.timer = setTimeout(this.schedule, Math.min(2 ** 31 - 1, Math.max(0, Math.ceil(next - Date.now()))));
  }

  private available(account: TrackedAccount, ...operations: UsageOperation[]) {
    return this.connections(account.installationRoot, identity(account), ...operations);
  }

  canRefresh(account: TrackedAccount) { return this.available(account, refreshUsage).length > 0; }
  canUseCredit(account: TrackedAccount) { return this.available(account, listResetCredits, consumeResetCredit).length > 0; }

  refreshStatus(account: TrackedAccount, now: number) {
    const state = this.refreshes.get(usageKey(account));
    if (state?.pending) return 'refreshing';
    if (state?.failedAt === account) return 'refreshFailed';
    if (deadlines(account).some(deadline => deadline.time <= now)) return 'refreshNeeded';
  }

  private entry(key: string) {
    const state = this.refreshes.get(key) ?? { attempted: new Set<string>() };
    this.refreshes.set(key, state);
    return state;
  }

  refresh(account: TrackedAccount, eligible?: RunnerControl): Promise<boolean> {
    const key = usageKey(account);
    const existing = this.refreshes.get(key)?.pending;
    if (existing) return existing;
    const connection = eligible ?? this.available(account, refreshUsage)[0];
    if (!connection) return Promise.resolve(false);
    const state = this.entry(key);
    const currentAtStart = this.store.getSnapshot().find(candidate => usageKey(candidate) === key) ?? account;
    for (const deadline of deadlines(currentAtStart)) {
      if (deadline.time <= Date.now()) state.attempted.add(deadline.id);
    }
    state.connection = connection;
    const pending = connection.accountUsage({ operation: refreshUsage, account: identity(account) }, account.installationRoot)
      .then(result => {
        const observation = result.reply?.observation;
        const success = result.state === 'accepted' && this.store.receive(observation, account.installationRoot);
        const observedAt = success && record(observation) && typeof observation.observed_at_unix_us === 'number'
          ? observation.observed_at_unix_us / 1000 : Date.now();
        for (const deadline of deadlines(currentAtStart)) {
          // A read that spans a deadline covers it only if its evidence was sampled after it became due.
          // A failed read already in flight covers the automatic attempt, while manual retry remains available.
          if (deadline.time <= observedAt) state.attempted.add(deadline.id);
        }
        const current = this.store.getSnapshot().find(candidate => usageKey(candidate) === key);
        state.failedAt = success ? undefined : current;
        return success;
      }).finally(() => {
        state.pending = undefined;
        state.connection = undefined;
        this.changed();
        this.schedule();
      });
    state.pending = pending;
    this.changed();
    return pending;
  }

  async list(account: TrackedAccount) {
    const connection = this.available(account, listResetCredits, consumeResetCredit)[0];
    const result = await connection?.accountUsage({ operation: listResetCredits, account: identity(account) }, account.installationRoot);
    return result?.state === 'accepted' ? result.reply?.reset_credits ?? undefined : undefined;
  }

  async consume(account: TrackedAccount, credit_id: string): Promise<{
    outcome: CreditResult; postRefresh?: ResetCreditList | null;
  }> {
    const key = usageKey(account);
    if (this.consuming.has(key)) return { outcome: 'unknown' };
    const connection = this.available(account, consumeResetCredit)[0];
    if (!connection) return { outcome: 'failure' };
    this.consuming.add(key);
    try {
      const receipt = await connection.accountUsage({ operation: consumeResetCredit, account: identity(account), credit_id },
        account.installationRoot);
      const consume = receipt.reply?.consume;
      const post = receipt.reply?.post_refresh;
      if (post) {
        const current = this.store.getSnapshot().find(candidate => usageKey(candidate) === key);
        if (current) {
          const state = this.entry(key);
          for (const deadline of deadlines(current)) {
            if (deadline.time <= Date.now()) state.attempted.add(deadline.id);
          }
        }
      }
      let outcome: CreditResult = 'failure';
      if (receipt.state === 'outcome-unknown' || consume?.outcome_unknown) outcome = 'unknown';
      else if (receipt.state === 'rejected') outcome = 'rejected';
      else if (consume?.sent) {
        outcome = receipt.state === 'accepted' && consume.available && consume.outcome ? consume.outcome : 'unknown';
      } else if (receipt.state === 'accepted') outcome = 'unknown';
      return { outcome, postRefresh: post?.reset_credits };
    } finally {
      this.consuming.delete(key);
      this.schedule();
    }
  }

  private changed() {
    this.revision++;
    this.listeners.forEach(listener => listener());
  }
}
