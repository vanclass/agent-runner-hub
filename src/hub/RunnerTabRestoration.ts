import type { Terminal } from '@xterm/xterm';
import { msg, type HubText } from './i18n';
import type { RunnerTabRecord } from './RunnerWorkspace';
import { automaticRecovery, type RunnerRecovery } from './RunnerRecovery';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { publishTermination } from './RunnerTerminationNotice';
import type { RunnerControl } from './runnerControl';
import type { RunnerConfigRestoration } from './RunnerConfigRestoration';
import type { WorkAttempt } from './runnerWork';
import type { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { PtyExit } from '../../.project-config/managed/web-app-desktop/terminal/bridge';

type FailureDiagnostic = { source: object; text: HubText };

export type RunnerFailure = { exitCode: number | null; diagnostic: string; output: string; truncated: boolean;
  replacementDiagnostic?: string };

// Bound the retained display tail in the existing instance workspace store.
const maxOutputCharacters = 64 * 1024;

export function failureRecord(value: unknown): RunnerFailure | undefined {
  if (!value || typeof value !== 'object') return;
  const { exitCode, diagnostic, output, truncated, replacementDiagnostic } = value as Partial<RunnerFailure>;
  if ((exitCode !== null && (typeof exitCode !== 'number' || !Number.isSafeInteger(exitCode)))
    || typeof diagnostic !== 'string' || typeof output !== 'string' || typeof truncated !== 'boolean') return;
  return { exitCode, diagnostic, output: output.slice(-maxOutputCharacters),
    ...(typeof replacementDiagnostic === 'string' && { replacementDiagnostic }),
    truncated: truncated || output.length > maxOutputCharacters };
}

export function terminalTail(terminal: Terminal, start = 0) {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  let remaining = maxOutputCharacters;
  let truncated = false;
  const first = Math.max(0, start);
  for (let index = buffer.length - 1; index >= first; index--) {
    const line = buffer.getLine(index)?.translateToString(true) ?? '';
    if (!lines.length && !line) continue;
    if (line.length > remaining) {
      if (remaining) lines.push(line.slice(-remaining));
      truncated = true;
      break;
    }
    lines.push(line);
    remaining -= line.length + 1;
    if (remaining < 0) {
      truncated = index > first;
      break;
    }
  }
  return { output: lines.reverse().join('\n'), truncated };
}

export class RunnerTabRestoration {
  private readonly observedAdmissions = new WeakSet<WorkAttempt>();
  private subsequentWorkAdmitted = false;
  private failureCapture?: Promise<void>;
  get capturingFailure() { return !!this.failureCapture; }

  constructor(private readonly restored: boolean) {}

  request(tab: RunnerTabRecord): RunnerTabRecord {
    return { ...tab, launchOnOpen: true, manualRecoveryRequired: true };
  }

  initialize(recovery: RunnerRecovery, tab?: RunnerTabRecord) {
    const restore = this.restored && tab?.launchOnOpen === true;
    // Only a requested recovery asks the user to confirm a Product conversation at startup.
    recovery.restore(restore && !tab?.manualRecoveryRequired ? automaticRecovery(tab?.recovery) : tab?.recovery, restore, tab?.retiredRecoveryTargets, tab?.detachedRecovery);
    if (restore && !tab?.recovery && !tab?.detachedRecovery && tab?.recoveryHint?.workflowKind
      && !recovery.retiredTargets.has('legacy')) recovery.legacy();
  }

  confirmed(tab: RunnerTabRecord) {
    const { manualRecoveryRequired: _manual, ...metadata } = tab;
    return { ...metadata, launchOnOpen: true };
  }

  observe(control: Pick<RunnerControl, 'work' | 'recovery' | 'observationFresh'>, tab: RunnerTabRecord | undefined,
    canConfirm: boolean, recoveringCrash: boolean, save: (tab: RunnerTabRecord) => void,
    startupSelections: Pick<RunnerConfigRestoration, 'finish'>) {
    const { recovery, work } = control;
    let admitted = false;
    for (const attempt of work.attempts) {
      if (attempt.work?.admission !== 'admitted' || this.observedAdmissions.has(attempt)) continue;
      this.observedAdmissions.add(attempt);
      admitted ||= work.hasLiveObservation(attempt) || !!attempt.instruction;
    }
    if (recovery.busy || !canConfirm) return;
    if (recovery.outcome === 'recovered' && tab?.manualRecoveryRequired) {
      tab = this.confirmed(tab);
      save(tab);
    }
    if (recoveringCrash) return;
    if (admitted && !this.subsequentWorkAdmitted) {
      this.subsequentWorkAdmitted = true;
      startupSelections.finish();
    }
    if (tab?.manualRecoveryRequired && this.subsequentWorkAdmitted
      && control.observationFresh && recovery.contextReconciled
      && recovery.restoredTargetReplaced) save(this.confirmed(tab));
  }

  captureVerified(tab: RunnerTabRecord | undefined, control: Pick<RunnerControl, 'snapshot' | 'recovery' | 'observationFresh'>) {
    const { observation } = control.snapshot;
    const recovery = control.recovery;
    if (!tab || !observation || !control.observationFresh || recovery.busy
      || recovery.saved?.reference && !recovery.saved.runMode) return tab;
    // Fresh settings do not confirm historical work recovery or retire its retained hint.
    return { ...tab, lastVerified: {
      target: { ...observation.target }, runMode: observation.run_mode,
      workflowKind: observation.execution.workflow_kind,
    } };
  }

  failed(tab: RunnerTabRecord, recoveryPending: boolean, connected: boolean) {
    // An interrupted restoration remains eligible on the next Hub start.
    const retryOnOpen = tab.launchOnOpen && (recoveryPending || this.restored && !connected);
    return { ...tab, launchOnOpen: retryOnOpen, manualRecoveryRequired: true as const };
  }

  captureExit(presentation: Pick<RunnerTerminalPresentation, 'notifications' | 'terminal' | 'drained'>,
    event: PtyExit, diagnostic: FailureDiagnostic, startLine: () => number | undefined,
    stillOwned: () => boolean, changed: () => void) {
    const { notifications, terminal } = presentation;
    const { text } = diagnostic;
    const retained = !event.error && event.terminationError && typeof text === 'object'
      ? { ...diagnostic, text: { ...text, values: { ...text.values, diagnostic: event.terminationError } } }
      : diagnostic;
    const truncation = {};
    const capture = () => this.capture(notifications, terminal, event.code, retained, startLine(), truncation);
    capture();
    this.failureCapture = presentation.drained().then(() => {
      this.failureCapture = undefined;
      if (!stillOwned()) return;
      capture();
      changed();
    });
  }

  private capture(notifications: RunnerStatusNotifications, terminal: Terminal, exitCode: number | null,
    diagnostic: FailureDiagnostic, start = 0, truncation = {}) {
    const failure = { exitCode, ...terminalTail(terminal, start) };
    return this.present(notifications, diagnostic.source, failure, diagnostic.text, truncation);
  }

  launchFailed(notifications: RunnerStatusNotifications, detail: HubText, uncertain = false) {
    notifications.publish({}, { tone: uncertain ? 'warning' : 'error', kind: 'replacement', text: detail });
  }

  private present(notifications: RunnerStatusNotifications, source: object, failure: Pick<RunnerFailure, 'exitCode' | 'output' | 'truncated'>,
    text: HubText, truncation = {}) {
    const id = publishTermination(notifications, source, failure, text);
    if (failure.truncated && notifications.entries.some(entry => entry.id === id)) notifications.publish(truncation, {
      kind: 'truncation', text: msg('lifecycle.crashOutputTruncated'), tone: 'warning',
    });
    return id;
  }

  migrate(notifications: RunnerStatusNotifications, failure: RunnerFailure) {
    const diagnostic = failure.diagnostic || (failure.exitCode === null ? msg('lifecycle.failureDetailsUnavailable')
      : msg('lifecycle.exit', { code: failure.exitCode, diagnostic: '' }));
    this.present(notifications, failure, failure, diagnostic);
    if (failure.replacementDiagnostic) this.launchFailed(notifications, failure.replacementDiagnostic);
  }

  markPrevious(notifications: RunnerStatusNotifications) {
    for (const { expanded, transient, ...entry } of notifications.entries) {
      if (entry.kind !== 'termination' || !entry.title || entry.tone === 'previous') continue;
      notifications.update(entry.id, { ...entry, title: msg('lifecycle.previousTermination'), tone: 'previous' });
    }
  }
}
