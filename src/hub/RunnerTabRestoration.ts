import type { Terminal } from '@xterm/xterm';
import { msg, type HubText } from './i18n';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { RunnerRecovery } from './RunnerRecovery';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { publishTermination } from './RunnerTerminationNotice';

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

export class RunnerTabRestoration {
  constructor(private readonly restored: boolean) {}

  request(tab: RunnerTabRecord): RunnerTabRecord {
    return { ...tab, launchOnOpen: true, manualRecoveryRequired: true };
  }

  initialize(recovery: RunnerRecovery, tab?: RunnerTabRecord) {
    const restore = this.restored && tab?.launchOnOpen === true;
    recovery.restore(tab?.recovery, restore, tab?.retiredRecoveryTargets, tab?.detachedRecovery);
    if (restore && !tab?.recovery && !tab?.detachedRecovery && tab?.recoveryHint?.workflowKind
      && !recovery.retiredTargets.has('legacy')) recovery.legacy();
  }

  failed(tab: RunnerTabRecord, recoveryPending: boolean, connected: boolean) {
    // An interrupted restoration remains eligible on the next Hub start.
    const retryOnOpen = tab.launchOnOpen && (recoveryPending || this.restored && !connected);
    return { ...tab, launchOnOpen: retryOnOpen, manualRecoveryRequired: true as const };
  }

  capture(notifications: RunnerStatusNotifications, terminal: Terminal, exitCode: number | null,
    diagnostic: { source: object; text: HubText }, start = 0, truncation = {}) {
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
    const failure = { exitCode, output: lines.reverse().join('\n'), truncated };
    return this.present(notifications, diagnostic.source, failure, diagnostic.text, truncation);
  }

  launchFailed(notifications: RunnerStatusNotifications, detail: HubText) {
    notifications.publish({}, { kind: 'replacement', text: detail });
  }

  private present(notifications: RunnerStatusNotifications, source: object, failure: Pick<RunnerFailure, 'exitCode' | 'output' | 'truncated'>,
    text: HubText, truncation = {}) {
    const id = publishTermination(notifications, source, failure, text);
    if (failure.truncated && notifications.entries.some(entry => entry.id === id)) notifications.publish(truncation, {
      kind: 'truncation', text: msg('lifecycle.crashOutputTruncated'), tone: 'result',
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
