import { errorText, msg, type HubText } from './i18n';
import { copy } from './runnerConfigContract';
import { recoveryDetail } from './RunnerRecovery';
import type { RestartOutcome } from './RunnerRestarts';
import type { RunnerSession } from './RunnerSession';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { EntryDefaults } from './singleEntry';

export type RunnerReplacementEvent = {
  operation: 'runner-restarted' | 'runner-restart-failed' | 'runner-recovery-failed' | 'runner-recovered'
    | 'runner-restart-unconfirmed' | 'runner-recovery-unconfirmed';
  actual?: 'failed' | 'unknown';
  runner: string;
  detail?: HubText;
};

export class RunnerReplacement {
  constructor(
    private readonly get: (id: string) => RunnerSession | undefined,
    private readonly disposed: () => boolean,
    private readonly swap: (session: RunnerSession, tab: RunnerTabRecord, defaults: EntryDefaults, manual: boolean) => RunnerSession,
    private readonly subscribe: (listener: () => void) => () => void,
    private readonly changed: (session: RunnerSession, retired?: RunnerSession) => void,
    private readonly lifecycle: (event: RunnerReplacementEvent) => void,
  ) {}

  recover(id: string, restartRunning: () => boolean) {
    const session = this.get(id);
    if (this.disposed() || !session?.canRecover || restartRunning()) return;
    if (!session.beginCrashRecovery()) return;
    void this.replace(id, session, true).catch(reason => {
      if (this.get(id) !== session) return;
      session.recoveringCrash = false;
      session.showCrashRecoveryFailure(errorText(reason));
    });
  }
  private waitForReplacement(session: RunnerSession, owns: () => boolean, restore: boolean) {
    return new Promise<RestartOutcome>(resolve => {
      const check = () => {
        const outcome = owns() ? this.assessReplacement(session, restore) : 'removed';
        if (!outcome) return;
        unsubscribe();
        resolve(outcome);
      };
      const unsubscribe = this.subscribe(check);
      check();
    });
  }
  private assessReplacement(session: RunnerSession, restore: boolean): RestartOutcome | undefined {
    const problem = session.replacementProblem;
    if (problem) return problem;
    if (!session.replacementReady) return;
    if (!restore || session.control.recovery.restorationRetired) return 'restarted';
    const { busy, restorationResult } = session.control.recovery;
    if (busy) return;
    if (restorationResult === 'recovered') return 'context-restored';
    const uncertain = !restorationResult || ['partial', 'unverified'].includes(restorationResult.outcome);
    const detail = recoveryDetail(restorationResult) ?? msg('lifecycle.recovery', {
      cause: msg('lifecycle.recoveryOutcome.unverified'), code: 'RECOVERY_RECEIPT_UNVERIFIED',
    });
    return { state: uncertain ? 'restoration-uncertain' : 'restoration-failed',
      detail: msg(uncertain ? 'restart.restorationUncertain' : 'restart.restorationFailed', { detail }) };
  }
  async replace(id: string, session: RunnerSession, manual = false): Promise<RestartOutcome> {
    const root = session.installationRoot;
    const owns = () => !this.disposed() && this.get(id) === session;
    const defaults = copy(session.hubSelections?.defaults ?? {});
    const staged = session.references.checkpoint().filter(item => item.phase === 'staged' && item.requestId === undefined)
      .map(item => ({ ...item, sessionId: undefined }));
    if (!await session.closeTab()) {
      if (!owns()) return 'removed';
      const problem = session.restartCleanupProblem;
      if (manual) {
        session.recoveringCrash = false;
        if (!session.terminationIssue) session.showCrashRecoveryFailure(problem.detail);
        else this.changed(session);
      }
      this.reportReplacement(session, problem, manual);
      return problem;
    }
    if (!owns()) return 'removed';
    await session.presentation.drained();
    if (!owns()) return 'removed';
    const tab = { ...session.tab, launchOnOpen: true };
    const replacement = this.swap(session, tab, defaults, manual);
    replacement.references.restore(staged);
    await session.dispose();
    this.changed(replacement, session);
    const replacementOwned = () => !this.disposed() && this.get(id) === replacement;
    if (!replacementOwned()) return 'removed';
    let outcome: RestartOutcome;
    try {
      await replacement.open(root);
      outcome = await this.waitForReplacement(replacement, replacementOwned, !!tab.recovery?.reference);
    } catch (reason) {
      outcome = replacement.replacementProblem ?? { state: 'unconfirmed', detail: errorText(reason) };
    }
    if (!replacementOwned()) return 'removed';
    if (manual) {
      replacement.recoveringCrash = false;
      if (typeof outcome === 'object') {
        replacement.quick.restoration.finish();
        if (replacement.view.status === 'running' && !replacement.recoveryFailureDetail)
          replacement.showCrashRecoveryFailure(outcome.detail);
      } else replacement.confirmCrashRecovery();
      this.changed(replacement);
    } else if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired) {
      replacement.confirmCrashRecovery();
      this.changed(replacement);
    }
    this.reportReplacement(replacement, outcome, manual);
    return outcome;
  }
  private reportReplacement(session: RunnerSession, outcome: RestartOutcome, manual: boolean) {
    const runner = session.view.name;
    if (outcome === 'removed' || outcome === 'pending') return;
    if (typeof outcome === 'string' || outcome.state.startsWith('restoration-')) {
      if (!manual || typeof outcome === 'string')
        this.lifecycle({ operation: manual ? 'runner-recovered' : 'runner-restarted', runner });
      // RunnerRecovery publishes the context outcome through its existing log consumer.
      return;
    }
    const unknown = outcome.state === 'unconfirmed';
    const operation = manual ? (unknown ? 'runner-recovery-unconfirmed' : 'runner-recovery-failed')
      : (unknown ? 'runner-restart-unconfirmed' : 'runner-restart-failed');
    this.lifecycle({ operation, runner, actual: unknown ? 'unknown' : 'failed', detail: outcome.detail });
  }
}
