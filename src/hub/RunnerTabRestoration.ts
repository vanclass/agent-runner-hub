import type { Terminal } from '@xterm/xterm';
import { msg, tr, type HubText } from './i18n';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { RunnerRecovery } from './RunnerRecovery';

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

  capture(terminal: Terminal, exitCode: number | null, diagnostic: HubText, start = 0): RunnerFailure {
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
    return { exitCode, diagnostic: tr(diagnostic), output: lines.reverse().join('\n'), truncated };
  }

  launchFailed(tab: RunnerTabRecord, detail: HubText): RunnerFailure {
    return tab.failure ? { ...tab.failure, replacementDiagnostic: tr(detail) }
      : { exitCode: null, diagnostic: tr(detail), output: '', truncated: false };
  }
}

export function failureDiagnostic(failure: RunnerFailure): HubText {
  return failure.diagnostic || msg('lifecycle.exit', {
    code: failure.exitCode ?? msg('lifecycle.exitUnknown'), diagnostic: '',
  });
}
