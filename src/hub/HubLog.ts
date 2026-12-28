import { invoke } from '@tauri-apps/api/core';
import { i18n, msg, t, type MessageKey } from './i18n';
import { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { modeAssignmentCode, modeAssignmentMessages, type ModeAssignmentFailure } from './RunnerQuickConfig';
import { runModes } from './runnerWork';
import { runModeLabel } from './runModeLabel';
import { projectFailure, projectResultText } from './projectManagementResults';
import { methodLabels, statusLabels } from './workloadManagement';

export type HubEvent = { component: string; operation: string; runner: string; target: string;
  expected: string; actual: string; code: string; nextAction: string };
export type HubLogRecord = HubEvent & { sequence: number; timestamp: number };
const eventLabels: Record<string, MessageKey> = {
  'spare-prepared': 'hubLog.events.sparePrepared', 'spare-promoted': 'hubLog.events.sparePromoted',
  'spare-failed': 'hubLog.events.spareFailed', 'runner-restarted': 'hubLog.events.restarted',
  'runner-shutdown': 'hubLog.events.shutdown', 'runner-restart-failed': 'hubLog.events.restartFailed',
  'runner-recovered': 'hubLog.recovered', 'runner-recovery-failed': 'hubLog.recoveryFailed',
  'runner-restart-unconfirmed': 'hubLog.restartUnconfirmed', 'runner-recovery-unconfirmed': 'hubLog.recoveryUnconfirmed',
  'runner-lifecycle': 'hubLog.events.lifecycle', connection: 'hubLog.events.connection',
  'work-admitted': 'hubLog.events.admitted', 'work-started': 'hubLog.events.started',
  'work-outcome': 'hubLog.events.work', 'work-completion': 'hubLog.events.work',
  'work-submission': 'hubLog.events.submission',
  'configuration-apply': 'hubLog.events.settings',
};
const viewRecoveryLabels = new Map<string, MessageKey>([
  ['HUB_VIEW_REQUEST', 'hubLog.view.HUB_VIEW_REQUEST'],
  ['HUB_VIEW_RESPONSIVE', 'hubLog.view.HUB_VIEW_RESPONSIVE'],
  ['HUB_VIEW_ATTEMPT', 'hubLog.view.HUB_VIEW_ATTEMPT'],
  ['HUB_VIEW_RETRY', 'hubLog.view.HUB_VIEW_RETRY'],
  ['HUB_VIEW_RESTORED', 'hubLog.view.HUB_VIEW_RESTORED'],
  ['HUB_VIEW_UNRESOLVED', 'hubLog.view.HUB_VIEW_UNRESOLVED'],
  ['HUB_VIEW_HANDLER_FAILED', 'hubLog.view.HUB_VIEW_HANDLER_FAILED'],
  ['HUB_VIEW_AUXILIARY_FAILED', 'hubLog.view.HUB_VIEW_AUXILIARY_FAILED'],
]);
const outcomeLabels: Record<string, MessageKey> = {
  succeeded: 'hubLog.outcomes.succeeded', failed: 'hubLog.outcomes.failed',
  applied: 'hubLog.outcomes.applied', partial: 'hubLog.outcomes.partial',
  unknown: 'hubLog.outcomes.unknown', incomplete: 'hubLog.outcomes.incomplete',
  interrupted: 'hubLog.outcomes.interrupted', rejected: 'hubLog.outcomes.rejected',
  failure: 'hubLog.outcomes.failure', 'outcome-unknown': 'hubLog.outcomes.unknown',
  'not-sent': 'hubLog.outcomes.notSent', ready: 'hubLog.outcomes.ready',
  disconnected: 'hubLog.outcomes.disconnected', running: 'hubLog.outcomes.running', exited: 'hubLog.outcomes.exited',
};
type History = { records: HubLogRecord[]; issue: string | null };
export const validRetentionDays = (value: unknown): value is number => Number.isInteger(value)
  && Number(value) >= 1 && Number(value) <= 0xffffffff;
export const defaultRetentionDays = 30;
export function formatHubTimestamp(timestamp: number) {
  const date = new Date(timestamp), pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatHubRecord(record: HubEvent) {
  if (record.component === 'control') {
    const tone = record.actual === 'ready' ? 'success' : 'warning';
    return { category: t('hubLog.categories.system'), tone, message: [record.runner, t('hubLog.events.connection'),
      record.operation, record.expected, record.code, t(outcomeLabels[record.actual] ?? 'hubLog.outcomes.unknown'),
      record.nextAction === 'none' ? '' : record.nextAction].filter(Boolean).join(' · ') };
  }
  if (record.component === 'system' && record.operation === 'view-recovery') {
    const key = viewRecoveryLabels.get(record.code);
    const label = key && i18n.exists(key) ? t(key) : t('hubLog.events.other');
    const tone = /FAILED$|UNRESOLVED$/.test(record.code) ? 'failure'
      : /RESPONSIVE$|RESTORED$/.test(record.code) ? 'success' : 'warning';
    return { category: t('hubLog.categories.system'), tone, message: [label, record.actual].join(' · ') };
  }
  if (record.component === 'workload') {
    const operation = Object.hasOwn(methodLabels, record.operation) ? t(methodLabels[record.operation]) : t('workloads.title');
    const status = Object.hasOwn(statusLabels, record.actual) ? t(statusLabels[record.actual]) : record.actual;
    return { category: t('workloads.menu'), message: [operation, status, record.code].filter(Boolean).join(' · '),
      tone: ['success', 'settled', 'removed', 'already_absent'].includes(record.actual) ? 'success'
        : ['failed', 'failure', 'rejected'].includes(record.actual) ? 'failure' : 'warning' };
  }
  if (record.component === 'system' && record.operation === 'project-management-shutdown') {
    return { category: t('hubLog.categories.system'), tone: 'warning',
      message: [t('project.title'), t('project.shutdownUnverified')].join(' · ') };
  }
  if (record.component === 'project') {
    if (record.operation === 'watch-project-updates') {
      return { category: t('hubLog.categories.project'), tone: 'failure',
        message: [t('project.effectUpdate'), t('hubLog.events.connection'), t('project.failed'), record.actual]
          .filter(Boolean).join(' · ') };
    }
    const project = /^[\p{L}\p{N}_. /-]{1,256}$/u.test(record.target) ? record.target : '';
    return { category: t('hubLog.categories.project'), message: projectResultText(record.operation, project, record.actual),
      tone: record.actual === 'success' ? 'success' : ['unverified', 'partial'].includes(record.actual) ? 'warning'
        : projectFailure(record.actual) ? 'failure' : 'normal' };
  }
  const runner = /^[\p{L}\p{N}_. -]{1,256}$/u.test(record.runner) ? record.runner : '';
  const browserTone = record.code === 'WORK_POPUP_BROWSER_INTERRUPTED' ? 'warning' : 'failure';
  if (record.component === 'system' && record.operation === 'work-completion-url/open-page') {
    return { category: t('hubLog.categories.settings'), tone: browserTone,
      message: [t('completionUrl.openPage'), record.actual, record.code].join(' · ') };
  }
  if (record.component === 'system' && record.operation.startsWith('desktop-work-popup/')) {
    const operation = record.operation.slice('desktop-work-popup/'.length);
    if (operation === 'lifecycle') {
      return { category: t('hubLog.categories.system'), tone: 'normal',
        message: [record.code, record.target, record.actual].join(' · ') };
    }
    if (operation === 'completion-url' &&
        (record.code === 'WORK_POPUP_BROWSER_INVOKED' || record.code === 'WORK_POPUP_BROWSER_OBSERVED')) {
      return { category: t('hubLog.categories.system'), tone: 'normal',
        message: [operation, record.actual, record.code, record.target, runner].filter(Boolean).join(' · ') };
    }
    const heading = t('hubLog.popupFailure');
    return { category: t('hubLog.categories.system'), tone: browserTone,
      message: [heading, operation, record.actual, record.code, record.target, runner].filter(Boolean).join(' · ') };
  }
  const target = record.target === 'Workspace/' ? t('hub.workspace')
    : /^(Project|Workspace)\/[\p{L}\p{N}_. /-]{1,256}$/u.test(record.target) ? record.target : '';
  if (record.operation === 'runner-mode-assignment') {
    const mode = runModes.find(mode => mode === record.expected);
    const status = record.actual as ModeAssignmentFailure['status'];
    if (mode && Object.hasOwn(modeAssignmentMessages, status)) {
      const detail = t('assignment.result', { mode: runModeLabel(mode), status: t(modeAssignmentMessages[status]),
        code: modeAssignmentCode(status) });
      const tone = ['rejected', 'failed', 'mismatch'].includes(status) ? 'failure' : 'warning';
      return { category: t('hubLog.categories.settings'), message: [runner, detail, target].filter(Boolean).join(' · '), tone };
    }
  }
  const modern = ['system', 'task', 'settings'].includes(record.component) && record.expected === 'confirmed-outcome';
  const category = record.component === 'settings' || record.component === 'configuration' ? 'settings'
    : record.component === 'task' || record.component === 'work' ? 'task' : 'system';
  const label = eventLabels[record.operation];
  const cancelledApply = record.operation === 'configuration-apply' && record.actual === 'cancelled';
  const outcome = cancelledApply ? 'quick.cancelled' : outcomeLabels[record.actual] ?? 'hubLog.outcomes.unknown';
  const contextual = ['runner-lifecycle', 'connection', 'work-outcome', 'work-submission', 'configuration-apply'].includes(record.operation);
  let message = modern && label ? t(label) : t('hubLog.events.other');
  if (modern && contextual) message += ` · ${t(outcome)}`;
  if (modern && record.operation === 'work-completion' && /^WORK_SUCCESS_[A-Z]+$/.test(record.code))
    message += ` · ${record.code}`;
  if (!modern) {
    const component = ['assignment', 'allocation', 'restoration', 'runner', 'connection', 'configuration', 'work', 'delivery',
      'system', 'task', 'settings'].includes(record.component) ? record.component : '';
    const identity = record.operation.split('/')[0];
    const operation = ['observe', 'command', 'apply', 'session_config.inspect', 'session_config.plan', 'session_config.apply'].includes(identity)
      || Object.hasOwn(eventLabels, identity)
      || (/^(entry|spare|workspace|runner|control|work)\.[a-zA-Z.]+$/.test(identity) && i18n.exists(identity)) ? identity : '';
    const context = [component, operation].filter(Boolean).join(' / ');
    const description: Record<string, MessageKey> = { connection: 'hubLog.events.connection', runner: 'hubLog.events.lifecycle',
      configuration: 'hubLog.events.settings', work: 'hubLog.events.work', delivery: 'hubLog.events.submission' };
    if (context) message += ` · ${Object.hasOwn(description, component) ? t(description[component]) + ' · ' : ''}${context}`;
    message += ` · ${t('hubLog.historical')}`;
  }
  if (runner) message = modern && record.operation === 'spare-promoted' ? t('hubLog.promoted', { runner }) : `${runner} · ${message}`;
  if (target) message += ` · ${target}`;
  const applyFailed = record.operation === 'configuration-apply' && ['rejected', 'partial', 'not-sent'].includes(record.actual);
  const tone = !modern ? 'normal' : ['failed', 'failure'].includes(record.actual) || applyFailed || record.operation === 'runner-recovery-failed' ? 'failure'
    : ['succeeded', 'applied'].includes(record.actual) ? 'success'
    : (contextual && !outcomeLabels[record.actual]) || ['unknown', 'outcome-unknown', 'partial', 'incomplete', 'interrupted', 'rejected', 'not-sent', 'disconnected'].includes(record.actual) ? 'warning' : 'normal';
  const categoryKey = category === 'system' ? 'hubLog.categories.system'
    : category === 'task' ? 'hubLog.categories.task' : 'hubLog.categories.settings';
  return { category: t(categoryKey), message, tone };
}

/** One queue owns restore/append/prune; subscribers are presentation only. */
export class HubLog {
  private listeners = new Set<() => void>();
  private records: readonly HubLogRecord[] = [];
  private queue: Promise<void> = Promise.resolve();
  private started = false;
  private revision = 0;
  private storageIssue = '';
  readonly notifications = new RunnerStatusNotifications();
  private rejection?: { code: string; operation: 'append' | 'restore/prune' };
  get issue() { return this.storageIssue || this.rejection?.code || ''; }
  pending: readonly HubEvent[] = [];
  loading = true;
  constructor(private days: number) {}
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly getSnapshot = () => this.revision;
  get history() { return this.records; }
  private changed() { this.revision++; this.listeners.forEach(listener => listener()); }
  private schedule(event?: HubEvent) {
    this.queue = this.queue.then(async () => {
      if (this.storageIssue) return;
      try {
        const history = await invoke<History>('hub_log', { request: { retentionDays: this.days, event: event ?? null } });
        this.records = history.records;
        this.storageIssue = history.issue ?? '';
      } catch (reason) {
        if (typeof reason === 'string' && /^HUB_LOG_INVALID_REQUEST(:(shape|retentionDays|component|operation|runner|target|expected|actual|code|nextAction))?$/.test(reason)) {
          if (this.rejection) this.notifications.remove(this.rejection);
          this.rejection = { code: reason, operation: event ? 'append' : 'restore/prune' };
          this.notifications.publish(this.rejection, {
            tone: 'warning', title: msg('hubLog.rejectedTitle'),
            summary: msg('hubLog.loggingContinues'),
            text: msg('hubLog.requestRejected', { operation: this.rejection.operation, code: reason }),
          }, true);
        } else {
          this.storageIssue = typeof reason === 'string' && /^HUB_LOG_[A-Z_]+$/.test(reason) ? reason
            : event ? 'HUB_LOG_UNCONFIRMED' : 'HUB_LOG_UNAVAILABLE';
        }
      }
      // Each serialized append owns exactly one FIFO slot, even for repeated object references.
      if (event && !this.storageIssue) this.pending = this.pending.slice(1);
      if (this.storageIssue) {
        if (this.rejection) this.notifications.remove(this.rejection);
        const uncertain = ['HUB_LOG_UNCONFIRMED', 'HUB_LOG_WORKER_FAILED'].includes(this.storageIssue);
        this.notifications.publish(this, {
          tone: uncertain ? 'warning' : 'error',
          summary: msg(uncertain ? 'hubLog.loggingPaused' : 'hubLog.loggingStopped'),
          title: msg(uncertain ? 'hubLog.unconfirmedTitle' : 'hubLog.storageTitle'),
          text: msg(uncertain ? 'hubLog.unconfirmed' : 'hubLog.storageFailed', { code: this.storageIssue }),
        }, true);
      }
      this.loading = false;
      this.changed();
    });
    return this.queue;
  }
  start() { if (!this.started) { this.started = true; void this.schedule(); } return this.queue; }
  record(event: HubEvent) {
    this.start();
    this.pending = [...this.pending, event]; this.changed();
    return this.schedule(event);
  }
  retention(days: number) { if (!validRetentionDays(days)) return; this.days = days; this.start(); return this.schedule(); }
  prune() { this.start(); return this.schedule(); }
  settled() { return this.queue; }
}
