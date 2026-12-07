import type { Terminal } from '@xterm/xterm';
import { msg, tr, type HubText } from './i18n';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { RunnerRecovery } from './RunnerRecovery';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { publishTermination } from './RunnerTerminationNotice';

type FailureEvidence = { source: object; text: HubText; launch?: boolean };

export type RunnerFailure = { exitCode: number | null; diagnostic: string; output: string; truncated: boolean;
  replacementDiagnostic?: string };

const originalEvidence = new WeakMap<RunnerFailure, FailureEvidence>();
const replacementEvidence = new WeakMap<RunnerFailure, FailureEvidence>();
const truncationSources = new WeakMap<object, object>();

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

export class RunnerTabRestoration {
  constructor(private readonly restored: boolean) {}

  request(tab: RunnerTabRecord): RunnerTabRecord {
    return { ...tab, launchOnOpen: true, manualRecoveryRequired: true };
  }

  initialize(recovery: RunnerRecovery, tab?: RunnerTabRecord) {
    const restore = this.restored && tab?.launchOnOpen === true;
    recovery.restore(tab?.recovery, restore);
    if (restore && !tab?.recovery && tab?.recoveryHint?.workflowKind) recovery.legacy();
  }

  failed(tab: RunnerTabRecord, recoveryPending: boolean, connected: boolean) {
    // An interrupted restoration remains eligible on the next Hub start.
    const retryOnOpen = tab.launchOnOpen && (recoveryPending || this.restored && !connected);
    return { ...tab, launchOnOpen: retryOnOpen, manualRecoveryRequired: true as const };
  }

  capture(terminal: Terminal, exitCode: number | null, diagnostic: FailureEvidence, start = 0): RunnerFailure {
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
    const failure = { exitCode, diagnostic: tr(diagnostic.text), output: lines.reverse().join('\n'), truncated };
    originalEvidence.set(failure, diagnostic);
    return failure;
  }

  launchFailed(tab: RunnerTabRecord, detail: HubText, source: object): RunnerFailure {
    const previous = tab.failure;
    const diagnostic = { source, text: detail, launch: true };
    if (!previous) {
      const failure = { exitCode: null, diagnostic: tr(detail), output: '', truncated: false };
      originalEvidence.set(failure, diagnostic);
      return failure;
    }
    const failure = { ...previous, replacementDiagnostic: tr(detail) };
    originalEvidence.set(failure, failureDiagnostic(previous));
    replacementEvidence.set(failure, { ...diagnostic, source: source === failureDiagnostic(previous).source ? {} : source });
    return failure;
  }

  present(notifications: RunnerStatusNotifications, failure: RunnerFailure, previous: boolean) {
    const { source, text, launch } = failureDiagnostic(failure);
    publishTermination(notifications, source, failure, text, previous, !!launch);
    if (failure.truncated) {
      let truncation = truncationSources.get(source);
      if (!truncation) truncationSources.set(source, truncation = {});
      notifications.publish(truncation, { text: msg('lifecycle.crashOutputTruncated'), tone: 'result' });
    }
    const replacement = replacementDiagnostic(failure);
    if (replacement) notifications.publish(replacement.source, { text: replacement.text });
  }

  collapse(notifications: RunnerStatusNotifications, failure: RunnerFailure) {
    notifications.collapse(failureDiagnostic(failure).source);
  }
}

function failureDiagnostic(failure: RunnerFailure): FailureEvidence {
  return originalEvidence.get(failure) ?? { source: failure, text: failure.diagnostic
    || (failure.exitCode === null ? msg('lifecycle.failureDetailsUnavailable')
      : msg('lifecycle.exit', { code: failure.exitCode, diagnostic: '' })) };
}

function replacementDiagnostic(failure: RunnerFailure): FailureEvidence | undefined {
  if (!failure.replacementDiagnostic) return;
  let evidence = replacementEvidence.get(failure);
  if (!evidence) {
    evidence = { source: {}, text: failure.replacementDiagnostic };
    replacementEvidence.set(failure, evidence);
  }
  return evidence;
}
