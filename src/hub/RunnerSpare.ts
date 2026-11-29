import { errorText, HubError, msg, type HubText } from './i18n';
import type { RunnerSession } from './RunnerSessions';
import { idleReason } from './singleEntry';
import type { RunnerInstallation } from './runnerInstallation';
import type { RestartTarget } from './RunnerRestarts';
import type { ConfigAccount } from './runnerConfigContract';

type SpareSnapshot = Readonly<{
  state: 'unavailable' | 'preparing' | 'ready' | 'disposed';
  detail: HubText;
  installation: Readonly<RunnerInstallation> | null;
}>;
export type SpareEvent = { operation: 'spare-prepared' | 'spare-failed'; detail?: HubText };
type Slot = { session: RunnerSession; generation: number; launched: boolean; prepared?: boolean; restarting?: boolean;
  settleRestart?: () => void; catalogProviderChanged?: boolean;
  timer?: ReturnType<typeof setTimeout> };

// Owns only speculative session lifetime. RunnerSession and the native registry still own all PTY resources.
export class RunnerSpare {
  private current: SpareSnapshot = { state: 'unavailable', detail: msg('spare.verify'), installation: null };
  private generation = 0;
  private slot?: Slot;
  private work: Promise<void> = Promise.resolve();
  private cleanupFailure?: { session: RunnerSession; detail: HubText };

  constructor(private readonly create: (root: string, changed: () => void) => RunnerSession,
    private readonly changed: () => void,
    private readonly retainFailure: (session: RunnerSession, root: string) => void,
    private readonly event: (event: SpareEvent) => void = () => {}) {}

  get snapshot(): SpareSnapshot {
    if (this.current.state === 'ready' && this.slot) {
      const reason = this.readinessReason(this.slot.session);
      if (reason) return { ...this.current, state: 'unavailable', detail: msg('spare.unavailable', { reason }) };
    }
    return this.current;
  }
  get optionsSource() {
    const slot = this.slot;
    // Read-only catalog ownership survives inspection's temporary assignment lock.
    return slot?.launched && !slot.restarting && slot.session.control.snapshot.state === 'ready'
      ? slot.session : undefined;
  }
  loadCatalog(provider: string, account?: ConfigAccount) {
    const session = this.optionsSource, slot = this.slot;
    if (!session || !slot || !session.control.observationFresh || !session.control.config.providers
      || this.snapshot.state !== 'ready' && !this.catalogOnly(slot) || session.control.busy) return;
    if (session.control.config.observedAgentId !== provider) slot.catalogProviderChanged = true;
    return this.inspectCatalog(session, provider, account);
  }
  private catalogOnly(slot: Slot) {
    return slot.catalogProviderChanged || slot.session.control.config.observedAgentId === 'none'
      && slot.session.control.config.supports('select_provider');
  }
  private async inspectCatalog(session: RunnerSession, provider: string, account?: ConfigAccount) {
    const token = Symbol('Single Entry catalog');
    if (!session.reserve(token)) throw new HubError(msg('config.notReady'));
    try {
      const { control } = session, { config } = control;
      if (config.observedAgentId !== provider) {
        const result = await config.selectProvider(provider);
        if (!result?.confirmed) throw new HubError(result?.reason || config.error
          || msg('config.requestFailed', { code: result?.code ?? 'CONFIG_PROVIDER_REJECTED' }));
        const snapshot = await control.fresh(config.observedAgentId === provider);
        if (snapshot.observation?.selection.agent_id !== provider || config.observedAgentId !== provider)
          throw new HubError(msg('config.identityChanged'));
      }
      if (this.optionsSource !== session) throw new HubError(msg('config.identityChanged'));
      const current = await config.inspect(undefined, true);
      if (!current?.catalog) throw new HubError(current?.error || msg('config.incomplete'));
      if (account && !config.optionsFor(account) && current.catalog.options.accounts.some(choice =>
        choice.agent_id === account.agent_id && choice.profile_name === account.profile_name)) {
        const destination = await config.inspect(account, true);
        if (!destination?.catalog) throw new HubError(destination?.error || msg('config.incomplete'));
      }
    } finally { session.release(token); }
  }
  setInstallation(installation: RunnerInstallation | null) {
    if (this.current.state === 'disposed') return;
    if (installation && this.current.installation?.root === installation.root
      && this.current.installation.python === installation.python && this.slot) return;
    this.prepare(installation);
  }
  private prepare(installation: RunnerInstallation | null) {
    const generation = ++this.generation;
    const cleanup = this.retire();
    this.current = { installation, state: installation ? 'preparing' : 'unavailable',
      detail: msg(installation ? 'spare.preparing' : 'spare.verify') };
    this.changed();
    // Join the previous launch and its exact cleanup before admitting a new hidden process.
    this.work = Promise.all([this.work, cleanup]).then(async () => {
      if (!this.active(generation)) return;
      if (this.cleanupFailure && !this.cleanupFailure.session.terminationSettled)
        throw new HubError(this.cleanupFailure.detail);
      this.cleanupFailure = undefined;
      const verified = installation;
      if (!this.active(generation) || !verified) return;
      this.current = { ...this.current, installation: verified };
      await this.launch(verified.root, generation);
    }).catch(reason => {
      if (this.active(generation)) this.fail(errorText(reason));
    });
  }
  private active(generation: number) {
    return this.current.state !== 'disposed' && this.generation === generation;
  }
  private owns(slot: Slot) { return this.slot === slot && this.active(slot.generation); }
  private async launch(root: string, generation: number, restarting = false) {
    const session = this.create(root, () => { if (this.slot?.session === session) this.observe(this.slot); });
    const slot: Slot = { session, generation, launched: false, restarting };
    this.slot = slot;
    slot.timer = setTimeout(() => {
      if (this.owns(slot) && !slot.restarting) this.fail(msg('spare.timeout'));
    }, 40000);
    await session.open(root);
    if (!this.owns(slot)) return;
    slot.launched = true;
    if (restarting && (session.view.detail || session.view.status !== 'running')) return;
    if (!restarting) slot.restarting = false;
    this.observe(slot);
  }
  private readinessReason(session: RunnerSession): HubText {
    return session.view.detail || this.canonicalReason(session) || (!session.assignmentAvailable || session.control.busy
      || session.control.config.uncertain ? msg('spare.inputUnavailable') : '');
  }
  private canonicalReason(session: RunnerSession): HubText {
    const observation = session.control.snapshot.observation;
    return idleReason(session) || (!observation?.selection.account || !observation.selection.model
      || !observation.selection.source || !observation.run_mode ? msg('runtime.entry.settingsIncomplete') : '');
  }
  private observe(slot: Slot) {
    slot.settleRestart?.();
    if (!this.owns(slot)) return;
    if (slot.restarting) { this.changed(); return; }
    const session = slot.session;
    if (session.view.detail || session.view.status === 'failed' || session.view.status === 'exited') {
      this.fail(session.view.detail || msg('spare.exited'));
      return;
    }
    if (session.control.snapshot.state === 'disconnected') {
      this.fail(session.control.snapshot.detail || msg('spare.controlUnavailable'));
      return;
    }
    if (slot.launched && session.control.observationFresh && session.control.snapshot.observation) {
      const reason = this.canonicalReason(session);
      if (reason) {
        if (this.catalogOnly(slot)) {
          clearTimeout(slot.timer);
          this.current = { ...this.current, state: 'unavailable', detail: msg('spare.unavailable', { reason }) };
          this.changed();
          return;
        }
        this.fail(reason); return;
      }
      if (!this.readinessReason(session)) {
        clearTimeout(slot.timer);
        this.current = { ...this.current, state: 'ready', detail: msg('spare.ready') };
        if (!slot.prepared) {
          slot.prepared = true;
          this.event({ operation: 'spare-prepared' });
        }
      } else {
        this.current = { ...this.current, state: 'preparing', detail: msg('spare.preparing') };
      }
    }
    this.changed();
  }
  private retire() {
    const slot = this.slot;
    this.slot = undefined;
    slot?.settleRestart?.();
    clearTimeout(slot?.timer);
    if (!slot) return Promise.resolve();
    const { session } = slot;
    const root = this.current.installation?.root ?? '';
    return (async () => {
      if (await session.closeTab()) await session.dispose();
      else {
        const detail = session.diagnostics.at(-1) || msg('restart.cleanupFailed');
        this.cleanupFailure = { session, detail };
        this.retainFailure(session, root);
      }
    })();
  }
  private fail(reason: HubText) {
    this.event({ operation: 'spare-failed', detail: reason });
    const generation = ++this.generation;
    const cleanup = this.retire();
    this.current = { ...this.current, state: 'unavailable', detail: this.cleanupFailure
      ? msg('spare.cleanupFailed', { reason: this.cleanupFailure.detail }) : msg('spare.unavailable', { reason }) };
    this.changed();
    this.work = Promise.all([this.work, cleanup]).then(() => {
      if (this.active(generation) && this.cleanupFailure) {
        this.current = { ...this.current, detail: msg('spare.cleanupFailed', { reason: this.cleanupFailure.detail }) };
        this.changed();
      }
    });
    // Keep cleanup failure observable without an unhandled rejection or an automatic retry.
    void this.work.catch(() => {});
  }
  take() {
    const slot = this.slot;
    const snapshot = this.snapshot;
    if (!slot || snapshot.state !== 'ready' || this.readinessReason(slot.session))
      throw new HubError(snapshot.detail);
    this.slot = undefined;
    clearTimeout(slot.timer);
    this.current = { ...this.current, state: 'unavailable', detail: msg('spare.preparing') };
    return slot.session;
  }
  restartTarget(): RestartTarget | undefined {
    const slot = this.slot, root = this.current.installation?.root;
    if (!slot || !root) return;
    return { name: 'Runner', ready: () => !this.owns(slot) || slot.session.restartReady && slot.session.reusableIdle,
      revalidation: () => JSON.stringify([this.owns(slot), slot.session.restartObservation]),
      restart: async () => {
        if (!this.owns(slot)) return 'removed';
        try { if (!await slot.session.verifyReusable() || !slot.session.reusableIdle) return 'pending'; }
        catch { return 'pending'; }
        if (!this.owns(slot)) return 'removed';
        slot.restarting = true;
        clearTimeout(slot.timer);
        this.current = { ...this.current, state: 'preparing', detail: msg('spare.preparing') };
        this.changed();
        return this.replaceForRestart(slot, root);
      } };
  }
  replenish() {
    if (this.current.state !== 'disposed' && !this.slot && this.current.installation)
      this.prepare(this.current.installation);
  }
  private async replaceForRestart(slot: Slot, root: string) {
    try {
      if (!await slot.session.closeTab()) throw new HubError(msg('restart.cleanupFailed'));
      if (!this.owns(slot)) { await slot.session.dispose(); return 'removed' as const; }
      this.slot = undefined;
      await this.launch(root, slot.generation, true);
      if (!this.active(slot.generation)) { await slot.session.dispose(); return 'removed' as const; }
      const replacement = this.slot as Slot | undefined;
      if (!replacement) throw new HubError(msg('restart.launchFailed'));
      await this.waitForReplacement(replacement);
      await slot.session.dispose();
      if (!this.owns(replacement)) return 'removed' as const;
      replacement.restarting = false;
      this.observe(replacement);
      return 'restarted' as const;
    } catch (reason) {
      if (!this.active(slot.generation)) {
        if (slot.session.terminationSettled) await slot.session.dispose();
        return 'removed' as const;
      }
      this.event({ operation: 'spare-failed', detail: errorText(reason) });
      const failed = this.slot;
      if (failed && this.owns(failed)) {
        clearTimeout(failed.timer);
        this.slot = undefined;
        this.current = { ...this.current, state: 'unavailable', detail: errorText(reason) };
        if (!failed.session.terminationSettled) this.cleanupFailure = { session: failed.session, detail: errorText(reason) };
        if (failed !== slot) this.retainFailure(failed.session, root);
      }
      this.retainFailure(slot.session, root);
      throw reason;
    }
  }
  private waitForReplacement(slot: Slot) {
    return new Promise<void>((resolve, reject) => {
      const finish = (reason?: HubText) => {
        slot.settleRestart = undefined;
        if (reason) reject(new HubError(reason)); else resolve();
      };
      slot.settleRestart = () => {
        if (!this.owns(slot)) { finish(); return; }
        const session = slot.session;
        if (session.view.detail || ['failed', 'exited'].includes(session.view.status)
          || session.control.snapshot.state === 'disconnected')
          finish(session.view.detail || session.control.snapshot.detail || msg('restart.launchFailed'));
        else if (slot.launched && session.restartReady && !this.readinessReason(session)) finish();
      };
      slot.settleRestart();
    });
  }
  dispose() {
    if (this.current.state === 'disposed') return this.work;
    ++this.generation;
    this.current = { state: 'disposed', detail: msg('spare.closed'), installation: null };
    const slot = this.slot;
    this.slot = undefined;
    slot?.settleRestart?.();
    clearTimeout(slot?.timer);
    this.work = Promise.all([this.work, slot?.session.dispose()]).then(() => {});
    return this.work;
  }
}
