import { projectEntryDefaults } from './preferences';
import type { EntryDefaults } from './singleEntry';
import { reportMarks, type ReportMark } from './RunnerReports';
import { msg, errorText, HubError, type HubText } from './i18n';
import { productRun, type ProductRun } from './productRun';
import { hubStorage, transientHub } from './hubStorage';
import { emptyPresentation, type CustomDomain, type DomainDisplay, type NavigationPresentation } from './RunnerNavigation';
import { selector, type PageSelector, type RetainedWorkPage } from './runnerPageStream';
import { retainedPageImages, type RetainedPageImages } from './runnerPageImages';
import { detachedRecovery, recoveryRecord, type DetachedRecovery, type RecoveryRecord } from './RunnerRecovery';
import { statusIncidents, type StatusIncident } from './RunnerStatusNotifications';
import { failureRecord, type RunnerFailure } from './RunnerTabRestoration';
import { restoreWorkCompletionUrl, type WorkCompletionUrl } from './workCompletionUrl';
export type VerifiedContext = {
  target: { binding_state: string; owner: string; project: string };
  runMode: string;
  workflowKind: string;
};

export type RunnerTabRecord = {
  lastPage?: PageSelector;
  workPages?: RetainedWorkPage[];
  pageImages?: RetainedPageImages[];
  reportMarks?: ReportMark[];
  id: string;
  name: string;
  createdOrder: number;
  installationRoot: string;
  launchOnOpen: boolean;
  stopped?: { defaults: EntryDefaults; target?: string };
  initializingMode?: string;
  productRun?: ProductRun;
  manualRecoveryRequired?: true;
  lastVerified?: VerifiedContext;
  recoveryHint?: VerifiedContext;
  recovery?: RecoveryRecord;
  detachedRecovery?: DetachedRecovery;
  failure?: RunnerFailure;
  incidents?: StatusIncident[];
  retiredRecoveryTargets?: string[];
  workCompletionUrl?: WorkCompletionUrl;
};
export const runnerWorkspaceKey = 'agent-runner-hub.workspace.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown): value is string => typeof value === 'string'
  && !/[\u0000-\u001f\u007f]/.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function context(value: unknown): VerifiedContext | undefined {
  if (!object(value) || !object(value.target)) return;
  const { binding_state, owner, project } = value.target;
  if (![binding_state, owner, project, value.runMode, value.workflowKind].every(text)) return;
  return { target: { binding_state, owner, project }, runMode: value.runMode, workflowKind: value.workflowKind } as VerifiedContext;
}
function record(value: unknown): RunnerTabRecord | undefined {
  if (!object(value) || !text(value.id) || !uuid.test(value.id) || !text(value.name) || !value.name.trim()
    || !Number.isSafeInteger(value.createdOrder) || (value.createdOrder as number) < 1
    || !text(value.installationRoot) || !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(value.installationRoot)
    || typeof value.launchOnOpen !== 'boolean') return;
  const lastVerified = value.lastVerified === undefined ? undefined : context(value.lastVerified);
  const { initializingMode } = value;
  const pending = productRun(value.productRun);
  if (value.productRun !== undefined && (!pending || pending.mode !== initializingMode)) return;
  if (initializingMode !== undefined && (!text(initializingMode) || !initializingMode)) return;
  if (value.lastVerified !== undefined && !lastVerified) return;
  const recoveryHint = value.recoveryHint === undefined ? undefined : context(value.recoveryHint);
  if (value.recoveryHint !== undefined && !recoveryHint) return;
  // Explicit projection: process/control identities, drafts and instructions never cross this boundary.
  // Recovery validates the committed mode and reference as one record, independently of presentation metadata.
  const incidents = statusIncidents(value.incidents);
  const failure = incidents === undefined ? failureRecord(value.failure) : undefined;
  const workCompletionUrl = restoreWorkCompletionUrl(value.workCompletionUrl);
  const lastPage = selector(value.lastPage as PageSelector);
  const workPages = Array.isArray(value.workPages) ? value.workPages.flatMap(row => {
    const page = selector(row?.selector);
    return page && typeof row.completed === 'boolean' ? [{ selector: page, completed: row.completed }] : [];
  }) : undefined;
  const pageImages = retainedPageImages(value.pageImages);
  const detached = detachedRecovery(value.detachedRecovery);
  const stopped = !value.launchOnOpen && object(value.stopped) ? value.stopped : undefined;
  const defaults = stopped && projectEntryDefaults(stopped.defaults, true);
  const target = typeof stopped?.target === 'string' ? stopped.target : undefined;
  const retiredRecoveryTargets = Array.isArray(value.retiredRecoveryTargets)
    ? [...new Set(value.retiredRecoveryTargets.filter((key): key is string => typeof key === 'string'))] : [];
  return { id: value.id, name: value.name, createdOrder: value.createdOrder as number,
    installationRoot: value.installationRoot, launchOnOpen: value.launchOnOpen,
    ...(stopped ? { stopped: { defaults: defaults ?? {}, target } } : {}),
    ...(lastPage ? { lastPage } : {}),
    ...(workPages?.length ? { workPages } : {}),
    ...(pageImages ? { pageImages } : {}),
    reportMarks: reportMarks(value.reportMarks),
    ...(failure ? { failure } : {}),
    ...(initializingMode ? { initializingMode } : {}),
    ...(pending ? { productRun: pending } : {}),
    ...(incidents ? { incidents } : {}),
    ...(retiredRecoveryTargets.length ? { retiredRecoveryTargets } : {}),
    ...(workCompletionUrl ? { workCompletionUrl } : {}),
    ...(detached ? { detachedRecovery: detached } : {}),
    ...(value.manualRecoveryRequired === true ? { manualRecoveryRequired: true as const } : {}),
    ...(lastVerified ? { lastVerified } : {}), ...(recoveryHint ? { recoveryHint } : {}),
    ...(value.recovery !== undefined ? { recovery: recoveryRecord(value.recovery) ?? { state: 'unverified' as const } } : {}) };
}

const uuidList = (value: unknown): value is string[] => Array.isArray(value)
  && value.every(id => typeof id === 'string' && uuid.test(id)) && new Set(value).size === value.length;

function customDomains(value: unknown, retained: ReadonlyMap<string, string>): CustomDomain[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const ids = new Set<string>(), assigned = new Set<string>();
  const domains: CustomDomain[] = [];
  for (const domain of value) {
    if (!object(domain) || typeof domain.id !== 'string' || !uuid.test(domain.id) || ids.has(domain.id.toLowerCase())
      || typeof domain.name !== 'string' || !domain.name.trim() || !uuidList(domain.tabs)) return;
    ids.add(domain.id.toLowerCase());
    const tabs = domain.tabs.filter(id => retained.has(id));
    for (const id of tabs) {
      if (assigned.has(id)) return;
      assigned.add(id);
    }
    // Older v1 records only retained membership. Capture those names before new allocations.
    const names = Array.isArray(domain.names) && domain.names.every(name => typeof name === 'string')
      ? [...domain.names] : tabs.map(id => retained.get(id)!);
    domains.push({ id: domain.id, name: domain.name, tabs, names });
  }
  return domains;
}

function presentation(value: unknown, tabs: readonly RunnerTabRecord[], display?: DomainDisplay): NavigationPresentation | undefined {
  if (!object(value) || Object.keys(value).some(k =>
    !['executedModes', 'order', 'runModeOrder', 'affinities', 'requestedPlacements', 'customDomains'].includes(k))
    || !Array.isArray(value.executedModes) || !uuidList(value.order) || !object(value.affinities)
    || value.executedModes.some(m => !text(m) || !m)
    || new Set(value.executedModes).size !== value.executedModes.length
    || (value.runModeOrder !== undefined && !uuidList(value.runModeOrder))) return;
  const ids = new Map(tabs.map(tab => [tab.id, tab.name]));
  const domains = customDomains(value.customDomains, ids);
  if (value.customDomains !== undefined && !domains) return;
  const affinities: NavigationPresentation['affinities'] = {};
  for (const [id, mode] of Object.entries(value.affinities)) {
    if (!uuid.test(id) || !text(mode) || !mode) return;
    if (ids.has(id)) affinities[id] = mode;
  }
  const requestedPlacements: Record<string, string> = {};
  if (value.requestedPlacements !== undefined) {
    if (!object(value.requestedPlacements)) return;
    for (const [id, mode] of Object.entries(value.requestedPlacements)) {
      if (!uuid.test(id) || !text(mode) || !mode) return;
      if (ids.has(id)) requestedPlacements[id] = mode;
    }
  }
  const order = display === 'run-mode' && value.runModeOrder ? value.runModeOrder : value.order;
  return { executedModes: [...value.executedModes], order: order.filter(id => ids.has(id)), affinities,
    ...(domains ? { customDomains: domains } : {}),
    ...(Object.keys(requestedPlacements).length ? { requestedPlacements } : {}) };
}

export class RunnerWorkspace {
  presentation = emptyPresentation();
  issue: HubText = '';
  private saveFailed = false;
  get hasFailedSave() { return this.saveFailed; }
  get durable() { return !transientHub && this.writable && !this.saveFailed && !!this.committed; }
  private writable = true;
  private committed?: { raw: string; tabs: readonly string[]; navigation: NavigationPresentation };
  // A record passed to save() is immutable. Its owner supplies a new object for every change.
  private readonly prepared = new WeakMap<RunnerTabRecord, string>();
  private prepare(tab: RunnerTabRecord) {
    let text = this.prepared.get(tab);
    if (text !== undefined) return text;
    const projected = record(tab);
    if (!projected) return;
    text = JSON.stringify(projected);
    this.prepared.set(tab, text);
    return text;
  }
  load(display?: DomainDisplay): RunnerTabRecord[] {
    try {
      const raw = hubStorage.getItem(runnerWorkspaceKey);
      if (raw === null) return [];
      const value: unknown = JSON.parse(raw);
      if (!object(value) || value.version !== 1 || !Array.isArray(value.tabs)) throw new HubError(msg('runtime.workspace.unsupported'));
      const ids = new Set<string>(), orders = new Set<number>();
      const tabs: RunnerTabRecord[] = [];
      value.tabs.forEach((candidate, index) => {
        const tab = record(candidate);
        if (!tab || ids.has(tab.id.toLowerCase()) || orders.has(tab.createdOrder)) {
          this.issue = msg('runtime.workspace.skipped', { previous: this.issue, index: index + 1 });
          return;
        }
        // Keep legacy presentation metadata separate from authenticated restoration context.
        const recoveryHint = tab.recoveryHint ?? (tab.incidents === undefined ? tab.lastVerified : undefined);
        ids.add(tab.id.toLowerCase()); orders.add(tab.createdOrder);
        tabs.push({ ...tab, ...(recoveryHint ? { recoveryHint } : {}) });
      });
      if (value.presentation !== undefined) {
        const projected = presentation(value.presentation, tabs, display);
        if (projected) this.presentation = projected;
        else this.issue = msg('lifecycle.navigationInvalid', { previous: this.issue });
      }
      return tabs.sort((a, b) => a.createdOrder - b.createdOrder);
    } catch (reason) {
      this.writable = false;
      this.issue = msg('runtime.workspace.loadFailed', { diagnostic: errorText(reason) });
      return [];
    }
  }
  save(tabs: readonly RunnerTabRecord[], navigation = this.presentation) {
    if (!this.writable) return false;
    const projected: string[] = [];
    for (const tab of tabs) {
      const text = this.prepare(tab);
      if (text !== undefined) projected.push(text);
    }
    if (projected.length !== tabs.length) {
      this.saveFailed = true;
      this.issue = msg('runtime.workspace.invalidTabSave');
      return false;
    }
    const { committed } = this;
    if (committed && navigation === committed.navigation && projected.length === committed.tabs.length
      && projected.every((text, index) => text === committed.tabs[index])) return true;
    const metadata = presentation(navigation, tabs);
    if (!metadata) {
      this.saveFailed = true;
      this.issue = msg('lifecycle.navigationSaveFailed');
      return false;
    }
    const raw = `{"version":1,"tabs":[${projected.join(',')}],"presentation":${JSON.stringify(metadata)}}`;
    const next = { raw, tabs: projected, navigation };
    if (raw === committed?.raw) {
      this.committed = next;
      return true;
    }
    try {
      // One atomic storage replacement leaves the previous committed layout intact on failure.
      hubStorage.setItem(runnerWorkspaceKey, raw);
      this.presentation = metadata;
      this.committed = next;
      if (this.saveFailed) { this.issue = ''; this.saveFailed = false; }
      return true;
    } catch (reason) {
      this.saveFailed = true;
      this.issue = msg('runtime.workspace.saveFailed', { diagnostic: errorText(reason) });
      return false;
    }
  }
}
