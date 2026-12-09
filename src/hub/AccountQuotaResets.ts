import type { TrackedAccount } from './HubAccountUsage';

export const usageQuotas = [
  { percent: 'five_hour_remaining_percent', reset: 'five_hour_resets_at', label: 'accountUsage.fiveHour' },
  { percent: 'weekly_remaining_percent', reset: 'weekly_resets_at', label: 'accountUsage.weekly' },
] as const;

export type UsageQuota = typeof usageQuotas[number];
type Observations = TrackedAccount['observations'];
const initialDelay = 5_000;
const retryDelays = [10_000, 30_000, 60_000];

type Progress =
  | { state: 'scheduled'; at: number; attempts: number }
  | { state: 'exhausted'; failed: boolean }
  | { state: 'recovered' };

class QuotaResetCycle {
  readonly deadlineMs: number;
  private readonly deadlineUs: number;
  private baseline?: number;
  private progress: Progress;

  constructor(readonly deadline: number, baseline?: number) {
    this.deadlineMs = deadline * 1000;
    this.deadlineUs = deadline * 1_000_000;
    this.baseline = baseline;
    this.progress = { state: 'scheduled', at: this.deadlineMs + initialDelay, attempts: 0 };
  }

  get nextAttempt() { return this.progress.state === 'scheduled' ? this.progress.at : Infinity; }
  get recovered() { return this.progress.state === 'recovered'; }
  get failed() { return this.progress.state === 'exhausted' && this.progress.failed; }

  observe(percent: number, observedAt: number, hasResetForSample: boolean) {
    if (this.recovered) return;
    if (observedAt < this.deadlineUs || this.baseline === undefined) {
      this.baseline = percent;
    } else if (!hasResetForSample && percent > this.baseline) {
      this.progress = { state: 'recovered' };
    }
  }

  refreshFinished(now: number, success: boolean, attemptedAt: number) {
    const progress = this.progress;
    if (progress.state === 'exhausted') {
      this.progress = { state: 'exhausted', failed: !success };
    } else if (progress.state === 'scheduled' && now >= progress.at && attemptedAt >= progress.at) {
      const delay = retryDelays[progress.attempts];
      this.progress = delay === undefined ? { state: 'exhausted', failed: !success }
        : { state: 'scheduled', at: now + delay, attempts: progress.attempts + 1 };
    }
  }
}

export class AccountQuotaResets {
  private readonly cycles = new Map<UsageQuota, QuotaResetCycle>();

  observe(observations: Observations) {
    for (const quota of usageQuotas) {
      const reset = observations[quota.reset];
      const measurement = observations[quota.percent];
      const percent = typeof measurement?.value === 'string' ? Number(measurement.value) : undefined;
      const deadline = typeof reset?.value === 'number' ? reset.value : undefined;
      let cycle = this.cycles.get(quota);
      if (deadline !== undefined && deadline !== cycle?.deadline) {
        cycle = new QuotaResetCycle(deadline, percent);
        this.cycles.set(quota, cycle);
      }
      if (cycle && measurement && percent !== undefined) {
        // A retained reset predating the percentage sample was omitted from that sample.
        const hasResetForSample = typeof reset?.value === 'number'
          && reset.observed_at_unix_us >= measurement.observed_at_unix_us;
        cycle.observe(percent, measurement.observed_at_unix_us, hasResetForSample);
      }
    }
  }

  nextAttempt() {
    return Math.min(...[...this.cycles.values()].map(cycle => cycle.nextAttempt));
  }

  startRefresh(startedAt: number) {
    const cyclesAtDispatch = [...this.cycles];
    return (completedAt: number, success: boolean, observedAt?: number, fields?: Record<string, unknown>) => {
      for (const [quota, cycle] of cyclesAtDispatch) {
        if (this.cycles.get(quota) !== cycle) continue;
        const hasEvidence = typeof fields?.[quota.percent] === 'string' || typeof fields?.[quota.reset] === 'number';
        const evidenceAt = hasEvidence ? observedAt : undefined;
        cycle.refreshFinished(completedAt, success, Math.max(startedAt, evidenceAt ?? startedAt));
      }
    };
  }

  needsRefresh(now: number) {
    return [...this.cycles.values()].some(cycle => !cycle.recovered && cycle.deadlineMs <= now);
  }

  failed() { return [...this.cycles.values()].some(cycle => cycle.failed); }

  recovered(quota: UsageQuota) { return this.cycles.get(quota)?.recovered; }
}
