import type { HubText } from './i18n';

type Notice = {
  title?: HubText;
  summary?: HubText;
  text: HubText;
  status?: HubText;
  tone: 'error' | 'previous' | 'result' | 'warning';
  kind?: 'termination' | 'truncation' | 'replacement' | 'recovery';
  output?: string;
  recoveryTarget?: string;
  uncertainty?: 'detach' | 'manual' | 'adoption' | 'current';
  workloadTarget?: string;
  historyTarget?: string;
  resumeTarget?: string;
  superseded?: boolean;
};

export type StatusIncident = Notice & { id: string };
type Entry = StatusIncident & { expanded: boolean; transient?: true; redundant?: () => boolean };

function hubText(value: unknown, depth = 0): value is HubText {
  if (typeof value === 'string') return true;
  if (!value || typeof value !== 'object' || depth >= 8) return false;
  const { key, values } = value as { key?: unknown; values?: unknown };
  return typeof key === 'string' && (values === undefined || !!values && typeof values === 'object'
    && !Array.isArray(values) && Object.values(values).every(item =>
      item === undefined || typeof item === 'number' || hubText(item, depth + 1)));
}

export function statusIncidents(value: unknown): StatusIncident[] | undefined {
  if (!Array.isArray(value)) return;
  const incidents = new Map<string, StatusIncident>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { id, text, title, status, tone, kind, output, recoveryTarget } = candidate;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || incidents.has(id) || !hubText(text)) continue;
    incidents.set(id, { id, text,
      ...(hubText(candidate.summary) ? { summary: candidate.summary } : {}),
      ...(hubText(title) ? { title } : {}), ...(hubText(status) ? { status } : {}),
      tone: kind === 'truncation' || candidate.uncertainty ? 'warning'
        : ['error', 'previous', 'result', 'warning'].includes(tone) ? tone : 'error',
      ...(['termination', 'replacement', 'truncation', 'recovery'].includes(kind) ? { kind } : {}),
      ...(kind === 'termination' && typeof output === 'string' ? { output: output.slice(-64 * 1024) } : {}),
      ...(kind === 'recovery' && typeof recoveryTarget === 'string' ? { recoveryTarget } : {}),
      ...(['detach', 'manual', 'adoption', 'current'].includes(candidate.uncertainty)
        && typeof candidate.workloadTarget === 'string'
        ? { uncertainty: candidate.uncertainty, workloadTarget: candidate.workloadTarget } : {}),
      ...(typeof candidate.historyTarget === 'string' ? { historyTarget: candidate.historyTarget } : {}),
      ...(typeof candidate.resumeTarget === 'string' ? { resumeTarget: candidate.resumeTarget,
        superseded: candidate.superseded === true } : {}),
    });
  }
  return [...incidents.values()];
}

// Each logical tab and the Single Entry log carry independent stores.
export class RunnerStatusNotifications {
  private readonly incidents = new Map<string, Entry>();
  private readonly sources = new WeakMap<object, string>();
  private dismissing?: string;
  private saveDismissal?: (incident: StatusIncident) => boolean;

  get entries() { return [...this.incidents.values()].filter(entry => entry.id !== this.dismissing && !entry.superseded); }
  get retained(): StatusIncident[] {
    return [...this.incidents.values()].filter(entry => !entry.transient && entry.id !== this.dismissing)
      .map(({ expanded, transient, redundant, ...incident }) => incident);
  }

  restore(incidents: readonly StatusIncident[]) {
    for (const incident of incidents) this.incidents.set(incident.id, { ...incident, expanded: false });
  }

  bindDismissal(save: (incident: StatusIncident) => boolean) { this.saveDismissal = save; }

  publish(source: object, notice: Notice, transient?: true, redundant?: () => boolean) {
    if (!transient && typeof notice.text !== 'string' && notice.text.key === 'runtime.entry.observeTimeout') return;
    const known = this.sources.get(source);
    const prior = notice.historyTarget && !known
      ? this.entries.find(entry => entry.historyTarget === notice.historyTarget) : undefined;
    const id = known ?? prior?.id ?? crypto.randomUUID();
    if (!known) this.sources.set(source, id);
    const current = this.incidents.get(id);
    if (!known || current && (!current.kind || notice.kind)) this.write(id, notice, transient, redundant);
    return id;
  }

  update(id: string, notice: Notice) {
    if (this.incidents.has(id)) this.write(id, notice);
  }

  private write(id: string, notice: Notice, transient?: true, redundant?: () => boolean) {
    this.incidents.set(id, { ...notice, id, expanded: this.incidents.get(id)?.expanded ?? false, transient, redundant });
  }

  supersedeResume(target: string) {
    for (const entry of this.incidents.values())
      if (entry.resumeTarget === target) entry.superseded = true;
  }

  reconcilePresentation(resolved?: (incident: StatusIncident) => boolean) {
    for (const [id, entry] of this.incidents)
      if (entry.redundant?.() || resolved?.(entry)) this.incidents.delete(id);
  }

  toggle(id: string) {
    const entry = this.incidents.get(id);
    if (entry) entry.expanded = !entry.expanded;
  }

  collapse(id: string) {
    const entry = this.incidents.get(id);
    if (entry) entry.expanded = false;
  }

  remove(source: object) {
    const id = this.sources.get(source);
    if (id) this.incidents.delete(id);
    this.sources.delete(source);
  }

  dismiss(id: string) {
    const entry = this.incidents.get(id);
    if (!entry) return;
    this.dismissing = id;
    try {
      if (entry.transient || this.saveDismissal?.(entry)) this.incidents.delete(id);
    } finally {
      this.dismissing = undefined;
    }
  }
}
