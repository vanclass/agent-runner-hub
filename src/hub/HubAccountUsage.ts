import { sameInstallation } from './runnerConfigContract';

const fields = [
  'five_hour_remaining_percent',
  'weekly_remaining_percent',
  'five_hour_resets_at',
  'weekly_resets_at',
  'available_reset_credits',
  'nearest_reset_credit_expires_at',
  'reset_credit_expiry_unavailable',
  'account_credit_balance',
] as const;

type Field = typeof fields[number];
type Measurement = Readonly<{ value: string | number | boolean | null; observed_at_unix_us: number }>;
type Measurements = Partial<Record<Field, Measurement>>;
export type TrackedAccount = Readonly<{
  agent_id: string;
  profile_name: string;
  installationRoot: string;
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
    case 'five_hour_resets_at': case 'weekly_resets_at': case 'nearest_reset_credit_expires_at':
      return typeof value === 'number' && Number.isFinite(value) && value > 0;
    case 'reset_credit_expiry_unavailable':
      return typeof value === 'boolean';
    case 'available_reset_credits':
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    default:
      return typeof value === 'string' && validDecimal(value, field !== 'account_credit_balance');
  }
}

function readObservation(value: unknown, installationRoot: string): TrackedAccount | undefined {
  if (!record(value)) return;
  const { agent_id, profile_name, account_label, observed_at_unix_us: observedAt, observations: source } = value;
  if (!text(agent_id) || !text(profile_name) || !text(account_label) || !record(source)) return;
  if (typeof observedAt !== 'number' || !Number.isSafeInteger(observedAt)) return;
  const observations: Measurements = {};
  for (const field of fields) {
    if (!Object.hasOwn(source, field)) continue;
    const measurement = source[field];
    if (!validValue(field, measurement)) return;
    observations[field] = Object.freeze({ value: measurement, observed_at_unix_us: observedAt });
  }
  if (Object.keys(observations).length)
    return Object.freeze({ agent_id, profile_name, installationRoot, account_label, observations: Object.freeze(observations) });
}

export function usageKey(account: TrackedAccount) {
  return JSON.stringify([account.installationRoot, account.agent_id, account.profile_name]);
}

export class HubAccountUsage {
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly TrackedAccount[] = Object.freeze([]);

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly getSnapshot = () => this.snapshot;

  readonly receive = (payload: unknown, installationRoot: string) => {
    const sample = readObservation(payload, installationRoot);
    if (!sample) return false;
    const index = this.indexOf(sample);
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
      if (!changed) return true;
      accounts[index] = Object.freeze({ ...previous, account_label: label, observations: Object.freeze(observations) });
    }
    this.publish(accounts);
    return true;
  };

  remove(account: TrackedAccount): boolean {
    const index = this.indexOf(account);
    if (index < 0) return false;
    this.publish(this.snapshot.filter((_, position) => position !== index));
    return true;
  }

  private indexOf(sample: TrackedAccount) {
    return this.snapshot.findIndex(account => account.agent_id === sample.agent_id && account.profile_name === sample.profile_name
      && sameInstallation(account.installationRoot, sample.installationRoot));
  }

  private publish(accounts: TrackedAccount[]) {
    this.snapshot = Object.freeze(accounts);
    for (const listener of this.listeners) listener();
  }
}
