import { errorText, msg, type HubText } from './i18n';
import { applySelections, restartSelections } from './RunnerSelectionCopy';
import { copy, same } from './runnerConfigContract';
import type { ProductRun } from './productRun';
import { recoveryDetail, recoveryTarget } from './RunnerRecovery';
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
  private waitForReplacement(owns: () => boolean, assess: () => RestartOutcome | undefined) {
    return new Promise<RestartOutcome>(resolve => {
      const check = () => {
        const outcome = owns() ? assess() : 'removed';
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
  // Language owns its plan. Binding restores the Product, and explicit recovery then resumes the same discussion.
  private async resumeLanguage(session: RunnerSession, { discussion }: ProductRun, owns: () => boolean): Promise<RestartOutcome> {
    const { language } = session.control;
    const failed = (code: string): RestartOutcome => ({ state: 'restoration-failed',
      detail: msg('restart.restorationFailed', { detail: msg('lifecycle.recovery', {
        cause: msg('lifecycle.recoveryOutcome.blocked'), code }) }) });
    const bound = await this.waitForReplacement(owns, () => session.replacementProblem
      ?? (session.quick.initializationFailed ? failed(language.error || 'LANGUAGE_PRODUCT_UNAVAILABLE')
        : !session.initializingMode && language.view && !language.busy ? 'restarted' : undefined));
    if (bound !== 'restarted' || !discussion) return bound;
    const problem = await language.resumeDiscussion(discussion);
    return !owns() ? 'removed' : problem ? failed(problem) : 'context-restored';
  }
  private owns(session: RunnerSession) {
    return !this.disposed() && this.get(session.view.id) === session;
  }
  private capture(session: RunnerSession) {
    const defaults = copy(session.hubSelections?.defaults ?? {});
    const staged = session.references.checkpoint().filter(item => item.phase === 'staged' && item.requestId === undefined)
      .map(item => ({ ...item, sessionId: undefined }));
    const stopped = session.tab.stopped;
    const selections = stopped ? { ...stopped, initialize: undefined } : restartSelections(session);
    return { defaults, staged, selections };
  }
  private async stopProcess(session: RunnerSession) {
    const settled = await session.closeTab();
    if (!this.owns(session)) return 'removed' as const;
    if (!settled) return session.restartCleanupProblem;
    await session.presentation.drained();
    if (!this.owns(session)) return 'removed' as const;
  }
  async replace(id: string, session: RunnerSession, manual = false): Promise<RestartOutcome> {
    if (id !== session.view.id || !this.owns(session)) return 'removed';
    const saved = this.capture(session);
    const problem = await this.stopProcess(session);
    if (problem === 'removed' || !this.owns(session)) return 'removed';
    if (problem) {
      if (manual) {
        session.recoveringCrash = false;
        if (!session.terminationIssue) session.showCrashRecoveryFailure(problem.detail);
        else this.changed(session);
      }
      this.reportReplacement(session, problem, manual);
      return problem;
    }
    const { replacement, outcome } = await this.startProcess(session, saved, manual);
    if (!this.owns(replacement)) return 'removed';
    this.finishReplacement(replacement, outcome, manual);
    return outcome;
  }
  private async rebind(session: RunnerSession, tab: RunnerTabRecord,
    { defaults, staged }: ReturnType<RunnerReplacement['capture']>, manual: boolean) {
    const replacement = this.swap(session, tab, defaults, manual);
    replacement.references.restore(staged);
    await session.dispose();
    this.changed(replacement, session);
    return replacement;
  }
  private async startProcess(session: RunnerSession, saved: ReturnType<RunnerReplacement['capture']>, manual: boolean) {
    const { stopped, ...record } = session.tab;
    const initialize = !manual && !recoveryTarget(record.recovery)
      ? saved.selections.initialize : undefined;
    const tab = { ...record, ...initialize, launchOnOpen: true };
    const replacement = await this.rebind(session, tab, saved, manual);
    const replacementOwned = () => this.owns(replacement);
    if (!replacementOwned()) return { replacement, outcome: 'removed' as const };
    const restore = !!recoveryTarget(replacement.tab.recovery);
    const token = !manual && !restore ? replacement.reserveRestoration() : undefined;
    let outcome: RestartOutcome;
    try {
      await replacement.open(tab.installationRoot);
      // A restart ends once its Runner asks for confirmation. Only the user can answer.
      outcome = await this.waitForReplacement(replacementOwned, () =>
        !manual && replacement.control.recovery.pendingInteraction !== undefined ? 'restarted'
          : this.assessReplacement(replacement, restore));
      if (manual && outcome === 'restarted' && tab.productRun?.mode === 'language-run') {
        replacement.recoveringCrash = false;
        this.changed(replacement);
        outcome = await this.resumeLanguage(replacement, tab.productRun, replacementOwned);
      }
      if (token && outcome === 'restarted' && replacementOwned()) {
        const problem = await applySelections(replacement, saved.selections, token);
        if (problem) outcome = problem;
      }
    } catch (reason) {
      outcome = replacement.replacementProblem ?? { state: 'unconfirmed', detail: errorText(reason) };
    } finally {
      if (token) replacement.release(token);
    }
    return { replacement, outcome };
  }
  async stop(session: RunnerSession) {
    const connection = session.control.authenticatedConnection;
    await session.refreshExecutionEvidence();
    if (!this.owns(session) || !session.canStop || !same(connection, session.control.authenticatedConnection)) return;
    const saved = this.capture(session);
    const { defaults, target } = saved.selections;
    if (await this.stopProcess(session) || !this.owns(session)) return;
    await this.rebind(session, { ...session.tab, launchOnOpen: false, stopped: { defaults, target } }, saved, false);
  }
  async start(session: RunnerSession) {
    if (!session.stopped || !this.owns(session)) return;
    const { replacement, outcome } = await this.startProcess(session, this.capture(session), false);
    if (!this.owns(replacement)) return;
    if (typeof outcome === 'object' && !outcome.state.startsWith('restoration-')
      && !replacement.replacementProblem && !replacement.recoveryFailureDetail)
      replacement.showDiagnostic(outcome.detail, outcome.state === 'unconfirmed' ? 'warning' : 'error');
  }
  private finishReplacement(replacement: RunnerSession, outcome: RestartOutcome, manual: boolean) {
    if (manual) {
      replacement.recoveringCrash = false;
      if (typeof outcome === 'object') {
        replacement.quick.restoration.finish();
        // A ready Runner retires its launch notice. An unrestored context stays actionable.
        if (replacement.view.status === 'running' && !replacement.recoveryFailureDetail)
          if (outcome.state.startsWith('restoration-'))
            replacement.showDiagnostic(outcome.detail, outcome.state === 'restoration-uncertain' ? 'warning' : 'error');
          else replacement.showCrashRecoveryFailure(outcome.detail, outcome.state === 'unconfirmed');
      } else replacement.confirmCrashRecovery();
      this.changed(replacement);
    } else if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired
      && replacement.control.recovery.pendingInteraction === undefined) {
      replacement.confirmCrashRecovery();
      this.changed(replacement);
    }
    this.reportReplacement(replacement, outcome, manual);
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
