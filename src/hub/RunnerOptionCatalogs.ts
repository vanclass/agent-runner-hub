import { same, type ConfigAccount, type ConfigInspect, type ConfigOptions, type ProviderCatalog, type ProviderOption } from './runnerConfigContract';
import { errorText, type HubText } from './i18n';

export type OptionCatalog = { options: ConfigOptions; accountsAvailable?: boolean; inspection: {
  effective: { agent_id?: string }; model_options_account: ConfigAccount; model_catalog_status: string;
} };

type ModelOptions = { models: ConfigOptions['models']; status: string };
type Read = { pending?: Promise<void>; error?: HubText };

class InstallationCatalogs {
  observationVersion = 0;
  providers?: { choices: Omit<ProviderOption, 'selected'>[]; immediateAvailable?: boolean | null };
  targets?: ConfigOptions['targets'];
  modes?: ConfigOptions['run_modes'];
  readonly accounts = new Map<string, ConfigAccount[]>();
  readonly models = new Map<string, ModelOptions>();
  readonly reads = new Map<string, Read>();
  readonly views = new Map<string, OptionCatalog>();
}

/** Reusable option data for one Hub lifetime. Requests still run through an authenticated session. */
export class RunnerOptionCatalogs {
  private readonly installations = new Map<string, InstallationCatalogs>();
  private readonly startup = new Map<string, Map<string, ConfigAccount>>();
  private notificationPending = false;

  constructor(private readonly changed: () => void = () => {}) {}

  private notify() {
    if (this.notificationPending) return;
    this.notificationPending = true;
    queueMicrotask(() => { this.notificationPending = false; this.changed(); });
  }

  private installation(scope: string) {
    let catalogs = this.installations.get(scope);
    if (!catalogs) this.installations.set(scope, catalogs = new InstallationCatalogs());
    return catalogs;
  }

  static rootKey(root: string) {
    const normalized = root.replace(/\\/g, '/').replace(/\/+$/, '');
    return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
  }

  static accountKey(account: ConfigAccount) {
    return JSON.stringify([account.agent_id, account.profile_name]);
  }

  prepare(root: string, accounts: readonly (ConfigAccount | null | undefined)[]) {
    const key = RunnerOptionCatalogs.rootKey(root);
    let saved = this.startup.get(key);
    if (!saved) this.startup.set(key, saved = new Map());
    for (const account of accounts) {
      if (account) saved.set(RunnerOptionCatalogs.accountKey(account), account);
    }
  }

  preparedAccounts(root: string, provider: string) {
    return [...(this.startup.get(RunnerOptionCatalogs.rootKey(root))?.values() ?? [])]
      .filter(account => account.agent_id === provider);
  }

  providers(scope: string) { return this.installation(scope).providers; }
  accountsFor(scope: string, provider: string) { return this.installation(scope).accounts.get(provider); }
  modelsFor(scope: string, account: ConfigAccount) {
    const entry = this.installation(scope).models.get(RunnerOptionCatalogs.accountKey(account));
    return entry?.status === 'available' ? entry.models : undefined;
  }

  publishDestination(scope: string, provider: string, version: number,
    rows: { accounts: ConfigAccount[] } | { account: ConfigAccount; models: ConfigOptions['models'] }) {
    const catalogs = this.installation(scope);
    if (catalogs.observationVersion !== version) return;
    if ('accounts' in rows) catalogs.accounts.set(provider, rows.accounts);
    else catalogs.models.set(RunnerOptionCatalogs.accountKey(rows.account), { status: 'available', models: rows.models });
    this.notify();
  }

  publishProviders(scope: string, catalog: ProviderCatalog) {
    this.installation(scope).providers = {
      choices: catalog.providers.map(({ selected, ...option }) => option),
      immediateAvailable: catalog.provider_immediate_available,
    };
    this.notify();
  }

  options(scope: string, account: ConfigAccount, partial = false): OptionCatalog | undefined {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    const model = catalogs.models.get(key), accounts = catalogs.accounts.get(account.agent_id);
    const { targets, modes } = catalogs;
    if (!targets || !modes || !partial && (!accounts || !model)) return;
    const previous = catalogs.views.get(key);
    const { options, inspection } = previous ?? {};
    if (options?.targets === targets && options.run_modes === modes
      && (accounts ? options.accounts === accounts : previous?.accountsAvailable === false)
      && (model ? options.models === model.models && inspection?.model_catalog_status === model.status
        : inspection?.model_catalog_status === 'missing')) return previous;
    const view = { options: { targets, run_modes: modes, accounts: accounts ?? [], models: model?.models ?? [] },
      accountsAvailable: !!accounts,
      inspection: { effective: { agent_id: account.agent_id }, model_options_account: account,
        model_catalog_status: model?.status ?? 'missing' } };
    catalogs.views.set(key, view);
    return view;
  }

  observationVersion(scope?: string) {
    return scope ? this.installation(scope).observationVersion : 0;
  }

  publish(scope: string, account: ConfigAccount, options: ConfigOptions, status: string, version: number,
    accountsProvider = account.agent_id) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    if (catalogs.observationVersion !== version) return;
    if (!same(catalogs.targets, options.targets)) catalogs.targets = options.targets;
    if (!same(catalogs.modes, options.run_modes)) catalogs.modes = options.run_modes;
    if (!same(catalogs.accounts.get(accountsProvider), options.accounts)) catalogs.accounts.set(accountsProvider, options.accounts);
    const model = catalogs.models.get(key);
    if ((!model || model.status !== 'available' || status === 'available')
      && (model?.status !== status || !same(model.models, options.models)))
      catalogs.models.set(key, { status, models: options.models });
    this.notify();
  }

  setupCompleted(scope: string, account: ConfigAccount) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    if (catalogs.models.get(key)?.status === 'unavailable') {
      catalogs.models.delete(key);
      catalogs.observationVersion++;
      this.notify();
    }
    this.retry(scope, key);
  }

  retry(scope: string, key: string) {
    const { reads } = this.installation(scope);
    if (reads.get(key)?.error) reads.delete(key);
  }

  /** A verification page can replace complete lists and invalidate conflicting partial lists. */
  observePage(scope: string, inspection: ConfigInspect, optionsChanged: boolean) {
    const account = inspection.model_options_account;
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    const { options, options_page: { totals }, model_catalog_status: status } = inspection;
    const priorTargets = catalogs.targets, priorModes = catalogs.modes;
    const reconcile = <T>(previous: T[] | undefined, page: T[], total: number) => {
      if (page.length === total) return same(previous, page) ? previous : page;
      return !optionsChanged && previous?.length === total && same(previous.slice(0, page.length), page) ? previous : undefined;
    };
    catalogs.targets = reconcile(catalogs.targets, options.targets, totals.targets);
    if (!same(catalogs.modes, options.run_modes)) catalogs.modes = options.run_modes;
    const accountsProvider = inspection.reserved_provider ?? account.agent_id;
    const priorAccounts = catalogs.accounts.get(accountsProvider);
    const providerAccounts = options.accounts.filter(candidate => candidate.agent_id === accountsProvider);
    const accounts = options.accounts.length === totals.accounts
      ? (same(priorAccounts, providerAccounts) ? priorAccounts : providerAccounts)
      : !optionsChanged && same(priorAccounts?.slice(0, providerAccounts.length), providerAccounts)
        ? priorAccounts : undefined;
    if (accounts) catalogs.accounts.set(accountsProvider, accounts);
    else catalogs.accounts.delete(accountsProvider);
    const previous = catalogs.models.get(key);
    if (status === 'available' || previous?.status !== 'available') {
      const models = reconcile(previous?.models, options.models, totals.models);
      if (!models) catalogs.models.delete(key);
      else if (previous?.models !== models || previous.status !== status) catalogs.models.set(key, { status, models });
    }
    if (priorTargets !== catalogs.targets || priorModes !== catalogs.modes
      || priorAccounts !== accounts || previous !== catalogs.models.get(key)) {
      catalogs.observationVersion++;
      this.notify();
    }
  }

  pending(scope: string, key: string) { return this.installation(scope).reads.get(key)?.pending; }
  error(scope: string, key: string) { return this.installation(scope).reads.get(key)?.error ?? ''; }

  load(scope: string, key: string, fetch: () => Promise<void>, retry = false) {
    const { reads } = this.installation(scope);
    const previous = reads.get(key);
    if (previous?.pending) return previous.pending;
    if (previous?.error && !retry) return;
    const read: Read = {};
    let start!: (result: Promise<void>) => void;
    const completion = new Promise<void>(resolve => { start = resolve; });
    read.pending = completion.catch(reason => { read.error = errorText(reason); })
      .finally(() => {
        read.pending = undefined;
        if (!read.error && reads.get(key) === read) reads.delete(key);
        this.notify();
      });
    reads.set(key, read);
    start(fetch());
    return read.pending;
  }
}
