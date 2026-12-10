import { HubSelections } from './HubSelections';
import type { EntryDefaults } from './singleEntry';
import type { RunnerNavigation } from './RunnerNavigation';
import type { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import type { RunnerSession } from './RunnerSession';

export class RunnerSelectionBindings {
  private readonly savedSelections: Record<string, EntryDefaults>;
  private restorationScheduled = false;

  constructor(savedSelections: Record<string, EntryDefaults>,
    private readonly saveSelections: (id: string, value: EntryDefaults) => void,
    private readonly forgetSelection: (id: string) => void,
    private readonly sessions: Pick<ReadonlyMap<string, RunnerSession>, 'get' | 'values'>,
    private readonly disposed: () => boolean,
    private readonly catalogs: Pick<RunnerOptionCatalogs, 'prepare'>,
    private readonly navigation: Pick<RunnerNavigation, 'confirmMode'>,
  ) {
    this.savedSelections = { ...savedSelections };
  }

  private prepareSavedOptions(root: string, defaults: EntryDefaults) {
    this.catalogs.prepare(root, [defaults.accountIdentity, defaults.providerPreferences?.codex?.accountIdentity,
      defaults.providerPreferences?.claude?.accountIdentity]);
  }
  bind(session: RunnerSession, retained?: EntryDefaults, restore = false) {
    const id = session.view.id, saved = this.savedSelections[id];
    if (saved) this.prepareSavedOptions(session.tab.installationRoot, saved);
    const selections = new HubSelections(retained ?? saved ?? {}, value => {
      if (this.sessions.get(id) !== session) return;
      this.saveSelections(id, value);
      this.savedSelections[id] = value;
    }, mode => {
      if (this.sessions.get(id) === session) this.navigation.confirmMode(id, session.control.work, mode);
    }, restore && !!saved && !session.tab.recovery?.reference);
    session.hubSelections = selections;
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

  scheduleRestoration() {
    if (this.restorationScheduled || ![...this.sessions.values()].some(session => session.quick.restorationPending)) return;
    this.restorationScheduled = true;
    queueMicrotask(() => {
      this.restorationScheduled = false;
      if (this.disposed()) return;
      for (const session of this.sessions.values()) {
        if (session.quick.restorationPending) void session.quick.restoreSaved();
      }
    });
  }
}
