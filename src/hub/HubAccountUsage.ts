import { hubStorage } from './hubStorage';

export const hubAccountUsageKey = 'agent-runner-hub.account-usage.v1';

const fields = [
  'five_hour_remaining_percent',
  'weekly_remaining_percent',
  'five_hour_resets_at',
  'weekly_resets_at',
  'available_reset_credits',
  'account_credit_balance',
] as const;

type Field = typeof fields[number];
type Measurement = Readonly<{ value: string | number | null; observed_at_unix_us: number }>;
type Measurements = Partial<Record<Field, Measurement>>;
export type TrackedAccount = Readonly<{
  agent_id: string;
  profile_name: string;
  account_label: string;
  observations: Readonly<Measurements>;
}>;

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function validDecimal(value: string, percentage: boolean) {
  // Runner serializes Python Decimal values, including scientific notation.
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!parts || parts[0] !== value) return false;
  const [, sign, whole, fraction = '', exponent = '0'] = parts;
  const digits = whole + fraction;
  const significant = digits.replace(/^0+/, '');
  if (!significant) return true;
  if (sign === '-') return false;
  if (!percentage) return true;
  // Compare the exact decimal against 100 without rounding a percentage just above 100.
  const places = whole.length - (digits.length - significant.length) + Number(exponent);
  return places < 3 || (places === 3 && /^10*$/.test(significant));
}

function validValue(field: Field, value: unknown): value is Measurement['value'] {
  if (value === null) return true;
  switch (field) {
    case 'five_hour_resets_at': case 'weekly_resets_at':
      return typeof value === 'number' && Number.isFinite(value) && value > 0;
    case 'available_reset_credits':
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    default:
      return typeof value === 'string' && validDecimal(value, field !== 'account_credit_balance');
  }
}

function readAccount(value: unknown, stored: boolean): TrackedAccount | undefined {
  if (!record(value)) return;
  const { agent_id, profile_name, account_label, observations: source } = value;
  if (!text(agent_id) || !text(profile_name) || !text(account_label) || !record(source)) return;
  const observations: Measurements = {};
  for (const field of fields) {
    if (!Object.hasOwn(source, field)) continue;
    const entry = stored ? source[field] : { value: source[field], observed_at_unix_us: value.observed_at_unix_us };
    if (!record(entry)) return;
    const { observed_at_unix_us: observedAt, value: measurement } = entry;
    if (typeof observedAt !== 'number' || !Number.isSafeInteger(observedAt) || !validValue(field, measurement)) return;
    observations[field] = Object.freeze({ value: measurement, observed_at_unix_us: observedAt });
  }
  if (Object.keys(observations).length)
    return Object.freeze({ agent_id, profile_name, account_label, observations: Object.freeze(observations) });
}

export class HubAccountUsage {
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly TrackedAccount[] = this.restore();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly getSnapshot = () => this.snapshot;

  readonly receive = (payload: unknown) => {
    const sample = readAccount(payload, false);
    if (!sample) return;
    const index = this.indexOf(sample.agent_id, sample.profile_name);
    const previous = this.snapshot[index];
    const accounts = [...this.snapshot];
    if (!previous) {
      accounts.push(sample);
    } else {
      const observations = { ...previous.observations };
      let changed = false;
      let latest = -Infinity;
      let label = previous.account_label;
      for (const field of fields) {
        const retained = observations[field];
        if (retained) latest = Math.max(latest, retained.observed_at_unix_us);
      }
      for (const field of fields) {
        const next = sample.observations[field];
        const retained = observations[field];
        // Retain the first value on a timestamp tie.
        if (!next || (retained && next.observed_at_unix_us <= retained.observed_at_unix_us)) continue;
        observations[field] = next;
        changed = true;
        if (next.observed_at_unix_us > latest) label = sample.account_label;
      }
      if (!changed) return;
      accounts[index] = Object.freeze({ ...previous, account_label: label, observations: Object.freeze(observations) });
    }
    this.persist(accounts);
    this.publish(accounts);
  };

  remove(agentId: string, profileName: string): boolean {
    const index = this.indexOf(agentId, profileName);
    if (index < 0) return false;
    const accounts = this.snapshot.filter((_, position) => position !== index);
    if (!this.persist(accounts)) return false;
    this.publish(accounts);
    return true;
  }

  private indexOf(agentId: string, profileName: string) {
    return this.snapshot.findIndex(account => account.agent_id === agentId && account.profile_name === profileName);
  }

  private restore(): readonly TrackedAccount[] {
    const accounts: TrackedAccount[] = [];
    try {
      const raw = hubStorage.getItem(hubAccountUsageKey);
      const value: unknown = raw === null ? [] : JSON.parse(raw);
      if (Array.isArray(value)) {
        for (const candidate of value) {
          const account = readAccount(candidate, true);
          if (account && !accounts.some(item => item.agent_id === account.agent_id
            && item.profile_name === account.profile_name)) accounts.push(account);
        }
      }
    } catch { /* Live observations remain available when storage cannot be read. */ }
    return Object.freeze(accounts);
  }

  private persist(accounts: readonly TrackedAccount[]) {
    try {
      hubStorage.setItem(hubAccountUsageKey, JSON.stringify(accounts));
      return true;
    } catch {
      return false;
    }
  }

  private publish(accounts: TrackedAccount[]) {
    this.snapshot = Object.freeze(accounts);
    for (const listener of this.listeners) listener();
  }
}
