import { type HubAccountUsage, type TrackedAccount, usageKey } from './HubAccountUsage';
import { AccountQuotaResets, type UsageQuota } from './AccountQuotaResets';
import type { RunnerAccountUsage } from './RunnerAccountUsage';
import { record } from './runnerConfigContract';
import {
  consumeResetCredit, listResetCredits, refreshUsage,
  type AccountIdentity, type CreditResult, type ResetCreditList, type UsageOperation,
} from './accountUsageContract';

function creditExpiry({ observations: o }: TrackedAccount) {
  const expiry = o.nearest_reset_credit_expires_at;
  const count = o.available_reset_credits?.value;
  if (typeof count === 'number' && count > 0 && typeof expiry?.value === 'number'
    && expiry.observed_at_unix_us < expiry.value * 1_000_000)
    return expiry.value * 1000;
}

function identity({ agent_id, profile_name }: TrackedAccount): AccountIdentity {
  return { agent_id, profile_name };
}

type Connections = (root: string, account: AccountIdentity, ...operations: UsageOperation[]) => RunnerAccountUsage[];
type Subscribe = (listener: () => void) => () => void;
type RefreshState = {
  quotas: AccountQuotaResets;
  attemptedCreditExpiries: Set<number>;
  connection?: RunnerAccountUsage;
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
  private presented?: string;

  constructor(private readonly store: HubAccountUsage, private readonly connections: Connections) {}

  readonly getSnapshot = () => this.revision;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  start(subscribeConnections: Subscribe) {
    const stopObserving = this.store.subscribe(this.observe);
    const stopConnections = subscribeConnections(this.schedule);
    this.running = true;
    this.observe();
    return () => {
      this.running = false;
      stopObserving();
      stopConnections();
      clearTimeout(this.timer);
    };
  }

  private readonly observe = () => {
    const accounts = this.store.getSnapshot();
    const keys = new Set(accounts.map(usageKey));
    for (const [key, state] of this.refreshes) {
      if (!keys.has(key) && !state.pending) this.refreshes.delete(key);
    }
    for (const account of accounts) this.entry(usageKey(account)).quotas.observe(account.observations);
    this.schedule();
  };

  private readonly schedule = () => {
    if (!this.running || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.running) return;
      this.scheduleDeadlines();
      this.presentAvailability();
    });
  };

  // Connections belong to Runner sessions, so their changes do not reach the usage store.
  private presentAvailability() {
    const now = Date.now();
    const current = JSON.stringify(this.store.getSnapshot().map(account =>
      [usageKey(account), this.canRefresh(account), this.canUseCredit(account), this.refreshStatus(account, now)]));
    if (current === this.presented) return;
    this.presented = current;
    this.changed();
  }

  private scheduleDeadlines() {
    clearTimeout(this.timer);
    const now = Date.now();
    const active = new Set([...this.refreshes.values()].map(state => state.connection));
    let next = Infinity;
    for (const account of this.store.getSnapshot()) {
      const key = usageKey(account);
      const state = this.entry(key);
      if (state.pending || this.consuming.has(key)) continue;
      const expiry = creditExpiry(account);
      const due = Math.min(state.quotas.nextAttempt(),
        expiry !== undefined && !state.attemptedCreditExpiries.has(expiry) ? expiry : Infinity);
      if (due > now) {
        next = Math.min(next, due);
      } else {
        const connection = this.available(account, refreshUsage).find(candidate => !active.has(candidate));
        if (connection) {
          active.add(connection);
          void this.refresh(account, connection);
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
    if (state?.quotas.failed()) return 'refreshFailed';
    if (state?.quotas.needsRefresh(now)) return 'refreshNeeded';
    if (state?.failedAt === account) return 'refreshFailed';
    const expiry = creditExpiry(account);
    if (expiry !== undefined && expiry <= now) return 'refreshNeeded';
  }

  quotaResetTime(account: TrackedAccount, quota: UsageQuota) {
    const resets = this.refreshes.get(usageKey(account))?.quotas;
    const value = account.observations[quota.reset]?.value;
    return typeof value === 'number' && !resets?.recovered(quota) ? value : undefined;
  }

  private entry(key: string) {
    const existing = this.refreshes.get(key);
    if (existing) return existing;
    const state: RefreshState = { quotas: new AccountQuotaResets(), attemptedCreditExpiries: new Set() };
    this.refreshes.set(key, state);
    return state;
  }

  refresh(account: TrackedAccount, eligible?: RunnerAccountUsage): Promise<boolean> {
    const key = usageKey(account);
    const existing = this.refreshes.get(key)?.pending;
    if (existing) return existing;
    const connection = eligible ?? this.available(account, refreshUsage)[0];
    if (!connection) return Promise.resolve(false);
    const state = this.entry(key);
    const currentAtStart = this.store.getSnapshot().find(candidate => usageKey(candidate) === key) ?? account;
    const startedAt = Date.now();
    const quotaWasDue = state.quotas.needsRefresh(startedAt);
    const finishQuotaRefresh = state.quotas.startRefresh(startedAt);
    const expiry = creditExpiry(currentAtStart);
    if (expiry !== undefined && expiry <= startedAt) state.attemptedCreditExpiries.add(expiry);
    state.connection = connection;
    const pending = connection.accountUsage({ operation: refreshUsage, account: identity(account) }, account.installationRoot)
      .then(result => {
        const observation = result.reply?.observation;
        const success = result.state === 'accepted' && this.store.receive(observation, account.installationRoot);
        const completedAt = Date.now();
        const observedAt = success && record(observation) && typeof observation.observed_at_unix_us === 'number'
          ? observation.observed_at_unix_us / 1000 : undefined;
        if (expiry !== undefined && expiry <= (observedAt ?? completedAt)) state.attemptedCreditExpiries.add(expiry);
        const fields = record(observation) && record(observation.observations) ? observation.observations : undefined;
        finishQuotaRefresh(completedAt, success, observedAt, fields);
        const current = this.store.getSnapshot().find(candidate => usageKey(candidate) === key);
        const quotaReconciled = quotaWasDue && !state.quotas.needsRefresh(completedAt);
        state.failedAt = success || quotaReconciled ? undefined : current;
        return success;
      }).finally(() => {
        state.pending = undefined;
        state.connection = undefined;
        if (!this.store.getSnapshot().some(candidate => usageKey(candidate) === key)) this.refreshes.delete(key);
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
        const expiry = current && creditExpiry(current);
        if (expiry !== undefined && expiry <= Date.now()) this.entry(key).attemptedCreditExpiries.add(expiry);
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
