import { same, type ConfigAccount, type ConfigInspect, type ConfigOptions, type ProviderCatalog, type ProviderOption } from './runnerConfigContract';
import { errorText, type HubText } from './i18n';

export type OptionCatalog = { options: ConfigOptions; accountsAvailable?: boolean; inspection: {
  effective: { agent_id?: string }; model_options_account: ConfigAccount; model_catalog_status: string;
} };

type ModelOptions = { account: ConfigAccount; models: ConfigOptions['models']; status: string };
type Read = { pending?: Promise<void>; error?: HubText };

export type EntryCatalog = Readonly<{
  providers: readonly Readonly<Pick<ProviderOption, 'agent_id' | 'label'>>[];
  accounts: readonly Readonly<ConfigAccount>[];
  models: readonly Readonly<{ account: Readonly<ConfigAccount>; id: string;
    reasoning_efforts: readonly string[]; service_tiers: readonly string[] }>[];
  modes: readonly string[];
  targets: readonly Readonly<ConfigOptions['targets'][number]>[];
}>;

class InstallationCatalogs {
  observationVersion = 0;
  readonly observations = new Map<string, number>();
  targetsIncomplete = false;
  readonly accountsIncomplete = new Set<string>();
  readonly accountTotals = new Map<string, number>();
  readonly modelsIncomplete = new Set<string>();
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

  entryReader(root: () => string | undefined): () => EntryCatalog {
    return () => {
      const selected = root();
      const catalogs = selected ? this.installations.get(RunnerOptionCatalogs.rootKey(selected)) : undefined;
      const accounts = [...(catalogs?.accounts.values() ?? [])].flat();
      const models = [...(catalogs?.models.values() ?? [])]
        .filter(entry => entry.status === 'available' && accounts.some(account => same(account, entry.account)))
        .flatMap(entry => entry.models.map(model => ({ ...model, account: entry.account })));
      const providers = catalogs?.providers?.choices.map(({ agent_id, label }) => ({ agent_id, label })) ?? [];
      return { providers, accounts, models,
        modes: catalogs?.modes ?? [], targets: catalogs?.targets ?? [] };
    };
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
  accountsFor(scope: string, provider: string) {
    const catalogs = this.installation(scope);
    return catalogs.accountsIncomplete.has(provider) ? undefined : catalogs.accounts.get(provider);
  }
  hasModelResult(scope: string, account: ConfigAccount) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    return catalogs.models.has(key) && !catalogs.modelsIncomplete.has(key);
  }

  private isCurrent(catalogs: InstallationCatalogs, key: string, version: number) {
    return (catalogs.observations.get(key) ?? 0) <= version;
  }

  publishDestination(scope: string, provider: string, version: number,
    rows: { accounts: ConfigAccount[] } | { account: ConfigAccount; models: ConfigOptions['models'] }) {
    const catalogs = this.installation(scope);
    if ('accounts' in rows) {
      if (!this.isCurrent(catalogs, provider, version)) return;
      catalogs.accounts.set(provider, rows.accounts);
      catalogs.accountsIncomplete.delete(provider);
      catalogs.accountTotals.set(provider, rows.accounts.length);
    } else {
      const key = RunnerOptionCatalogs.accountKey(rows.account);
      if (!this.isCurrent(catalogs, key, version)) return;
      catalogs.models.set(key, { account: rows.account, status: 'available', models: rows.models });
      catalogs.modelsIncomplete.delete(key);
    }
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
    const model = catalogs.modelsIncomplete.has(key) ? undefined : catalogs.models.get(key);
    const accounts = this.accountsFor(scope, account.agent_id);
    const { targets, modes } = catalogs;
    if (!targets || catalogs.targetsIncomplete || !modes || !partial && (!accounts || !model)) return;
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
    accountsProvider = account.agent_id, accountTotal = options.accounts.length) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    if (this.isCurrent(catalogs, 'targets', version)) {
      if (!same(catalogs.targets, options.targets)) catalogs.targets = options.targets;
      catalogs.targetsIncomplete = false;
    }
    if (this.isCurrent(catalogs, 'modes', version) && !same(catalogs.modes, options.run_modes)) catalogs.modes = options.run_modes;
    if (this.isCurrent(catalogs, accountsProvider, version)) {
      if (!same(catalogs.accounts.get(accountsProvider), options.accounts)) catalogs.accounts.set(accountsProvider, options.accounts);
      catalogs.accountsIncomplete.delete(accountsProvider);
      catalogs.accountTotals.set(accountsProvider, accountTotal);
    }
    const model = catalogs.models.get(key);
    if (this.isCurrent(catalogs, key, version) && (!model || model.status !== 'available' || status === 'available')) {
      if (model?.status !== status || !same(model.models, options.models))
        catalogs.models.set(key, { account, status, models: options.models });
      catalogs.modelsIncomplete.delete(key);
    }
    this.notify();
  }

  setupCompleted(scope: string, account: ConfigAccount) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    if (catalogs.models.get(key)?.status === 'unavailable') {
      catalogs.models.delete(key);
      catalogs.modelsIncomplete.delete(key);
      catalogs.observations.set(key, ++catalogs.observationVersion);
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
    if (!account) return;
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    const { options, options_page: { totals }, model_catalog_status: status } = inspection;
    const version = catalogs.observationVersion;
    const note = (name: string) => catalogs.observations.set(name, ++catalogs.observationVersion);
    const reconcile = <T>(previous: T[] | undefined, page: T[], complete: boolean,
      wasIncomplete: boolean, total: number, id: (row: T) => string, name: string) => {
      const incomplete = !complete && (wasIncomplete || optionsChanged
        || previous?.length !== total || !same(previous.slice(0, page.length), page));
      const rows = incomplete
        ? [...new Map([...(previous ?? []), ...page].map(row => [id(row), row])).values()]
        : complete ? page : previous!;
      const changed = !same(previous, rows);
      if (changed || incomplete !== wasIncomplete) note(name);
      return { rows: changed ? rows : previous!, incomplete };
    };
    const targets = reconcile(catalogs.targets, options.targets, options.targets.length === totals.targets,
      catalogs.targetsIncomplete, totals.targets, target => target.id, 'targets');
    catalogs.targets = targets.rows;
    catalogs.targetsIncomplete = targets.incomplete;
    if (!same(catalogs.modes, options.run_modes)) {
      catalogs.modes = options.run_modes;
      note('modes');
    }
    const accountsProvider = inspection.reserved_provider ?? account.agent_id;
    const priorAccounts = catalogs.accounts.get(accountsProvider);
    const providerAccounts = options.accounts.filter(candidate => candidate.agent_id === accountsProvider);
    const completeAccounts = options.accounts.length === totals.accounts;
    const expected = catalogs.accountTotals.get(accountsProvider) === totals.accounts ? priorAccounts?.length : totals.accounts;
    const accounts = reconcile(priorAccounts, providerAccounts, completeAccounts,
      catalogs.accountsIncomplete.has(accountsProvider), expected ?? totals.accounts, RunnerOptionCatalogs.accountKey, accountsProvider);
    catalogs.accounts.set(accountsProvider, accounts.rows);
    if (completeAccounts) catalogs.accountTotals.set(accountsProvider, totals.accounts);
    if (accounts.incomplete) catalogs.accountsIncomplete.add(accountsProvider);
    else catalogs.accountsIncomplete.delete(accountsProvider);
    const previous = catalogs.models.get(key);
    if (status === 'available' || previous?.status !== 'available') {
      const models = reconcile(previous?.models, options.models, options.models.length === totals.models,
        catalogs.modelsIncomplete.has(key), totals.models, model => model.id, key);
      if (models.incomplete) catalogs.modelsIncomplete.add(key);
      else catalogs.modelsIncomplete.delete(key);
      if (previous?.models !== models.rows || previous.status !== status) {
        if (previous?.status !== status) note(key);
        catalogs.models.set(key, { account, status, models: models.rows });
      }
    }
    if (version !== catalogs.observationVersion) this.notify();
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
