import { HubSelections } from './HubSelections';
import type { EntryDefaults } from './singleEntry';
import type { RunnerNavigation } from './RunnerNavigation';
import type { RunnerSession } from './RunnerSession';
import { recoveryTarget } from './RunnerRecovery';
import { captureSelections, applySelections } from './RunnerSelectionCopy';

export class RunnerSelectionBindings {
  private readonly savedSelections: Record<string, EntryDefaults>;
  private readonly restorationQueue = new Set<RunnerSession>();

  constructor(savedSelections: Record<string, EntryDefaults>,
    private readonly saveSelections: (id: string, value: EntryDefaults) => void,
    private readonly forgetSelection: (id: string) => void,
    private readonly sessions: Pick<ReadonlyMap<string, RunnerSession>, 'get' | 'values'>,
    private readonly disposed: () => boolean,
    private readonly navigation: Pick<RunnerNavigation, 'confirmMode'>,
  ) {
    this.savedSelections = { ...savedSelections };
  }

  bind(session: RunnerSession, retained?: EntryDefaults, restore = false, resume?: RunnerSession['tab']['stopped']) {
    const id = session.view.id, saved = this.savedSelections[id];
    if (session.initializingMode && recoveryTarget(session.tab.recovery)) session.finishModeInitialization();
    const defaults = resume?.defaults ?? session.tab.stopped?.defaults ?? retained ?? saved;
    if (defaults) session.control.config.prepareSavedOptions(session.tab.installationRoot, [
      defaults.accountIdentity, defaults.providerPreferences?.codex?.accountIdentity,
      defaults.providerPreferences?.claude?.accountIdentity,
    ]);
    const selections = new HubSelections(defaults ?? {}, value => {
      if (this.sessions.get(id) !== session) return;
      this.saveSelections(id, value);
      this.savedSelections[id] = value;
    }, mode => {
      if (this.sessions.get(id) !== session || session.view.closing) return;
      session.finishModeInitialization();
      this.navigation.confirmMode(id, session.control.work, mode);
    }, restore && !!defaults && !recoveryTarget(session.tab.recovery) && !session.tab.initializingMode, !!resume);
    session.hubSelections = selections;
  }

  capture(session: RunnerSession) {
    return captureSelections(session.hubSelections, session.control, session.initializingMode);
  }

  async applyCopy(session: RunnerSession, settings: ReturnType<typeof captureSelections>, token: symbol, launched: Promise<void>) {
    try {
      session.hubSelections!.initializeCopy(settings.defaults);
      await applySelections(session, settings, token, launched);
    } finally {
      session.release(token);
    }
  }

  forget(id: string) {
    delete this.savedSelections[id];
    this.forgetSelection(id);
  }

  forgetMissing(tabs: readonly { id: string }[]) {
    const ids = new Set(tabs.map(tab => tab.id));
    for (const id of Object.keys(this.savedSelections)) {
      if (!ids.has(id)) this.forget(id);
    }
  }

  scheduleRestoration(session?: RunnerSession) {
    const scheduled = this.restorationQueue.size > 0;
    const candidates = session ? [session] : this.sessions.values();
    for (const candidate of candidates) {
      if (candidate.initializingMode || candidate.quick.restoration.pending) this.restorationQueue.add(candidate);
    }
    if (scheduled || !this.restorationQueue.size) return;
    queueMicrotask(() => {
      const queued = [...this.restorationQueue].sort((a, b) => a.view.createdOrder - b.view.createdOrder);
      this.restorationQueue.clear();
      if (this.disposed()) return;
      for (const candidate of queued) {
        const id = candidate.view.id, mode = candidate.initializingMode;
        const owns = () => !this.disposed() && this.sessions.get(id) === candidate && !candidate.view.closing;
        if (!owns()) continue;
        if (mode) candidate.quick.initializeMode(mode, () => owns() && candidate.initializingMode === mode,
          candidate.tab.productRun && { request: candidate.tab.productRun, control: candidate.control });
        else if (candidate.quick.restoration.pending) void candidate.quick.restoration.restore();
      }
    });
  }
}
