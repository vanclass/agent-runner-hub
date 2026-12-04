import type { Terminal } from '@xterm/xterm';
import { msg, tr, type HubText } from './i18n';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { RunnerRecovery } from './RunnerRecovery';
import type { RunnerHeaderMessage } from './RunnerHeaderMessages';

export type RunnerFailure = { exitCode: number | null; diagnostic: string; output: string; truncated: boolean;
  replacementDiagnostic?: string };

const originalMessages = new WeakMap<RunnerFailure, RunnerHeaderMessage>();
const replacementMessages = new WeakMap<RunnerFailure, RunnerHeaderMessage>();
const truncatedOutputMessages = new WeakMap<object, RunnerHeaderMessage>();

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
    const historicalModes = [tab?.recoveryHint?.runMode, tab?.lastVerified?.runMode]
      .filter((mode): mode is string => !!mode);
    recovery.restore(tab?.recovery, restore, historicalModes);
    if (restore && !tab?.recovery && tab?.recoveryHint) recovery.legacy();
  }

  failed(tab: RunnerTabRecord, recoveryPending: boolean, connected: boolean) {
    // An interrupted restoration remains eligible on the next Hub start.
    const retryOnOpen = tab.launchOnOpen && (recoveryPending || this.restored && !connected);
    return { ...tab, launchOnOpen: retryOnOpen, manualRecoveryRequired: true as const };
  }

  capture(terminal: Terminal, exitCode: number | null, diagnostic: RunnerHeaderMessage, start = 0): RunnerFailure {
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
    originalMessages.set(failure, diagnostic);
    return failure;
  }

  launchFailed(tab: RunnerTabRecord, detail: HubText, source: object): RunnerFailure {
    const previous = tab.failure;
    const diagnostic = { source, text: detail };
    if (!previous) {
      const failure = { exitCode: null, diagnostic: tr(detail), output: '', truncated: false };
      originalMessages.set(failure, diagnostic);
      return failure;
    }
    const failure = { ...previous, replacementDiagnostic: tr(detail) };
    originalMessages.set(failure, failureDiagnostic(previous));
    replacementMessages.set(failure, diagnostic);
    return failure;
  }
}

export function failureDiagnostic(failure: RunnerFailure): RunnerHeaderMessage {
  return originalMessages.get(failure) ?? { source: failure, text: failure.diagnostic
    || (failure.exitCode === null ? msg('lifecycle.failureDetailsUnavailable')
      : msg('lifecycle.exit', { code: failure.exitCode, diagnostic: '' })) };
}

export function replacementDiagnostic(failure: RunnerFailure): RunnerHeaderMessage | undefined {
  if (!failure.replacementDiagnostic) return;
  let message = replacementMessages.get(failure);
  if (!message) {
    message = { source: {}, text: failure.replacementDiagnostic };
    replacementMessages.set(failure, message);
  }
  return message;
}

export function truncatedOutputNotice(failure: RunnerFailure): RunnerHeaderMessage | undefined {
  if (!failure.truncated) return;
  const incident = failureDiagnostic(failure).source;
  let message = truncatedOutputMessages.get(incident);
  if (!message) {
    message = { source: {}, text: msg('lifecycle.crashOutputTruncated'), result: true };
    truncatedOutputMessages.set(incident, message);
  }
  return message;
}
