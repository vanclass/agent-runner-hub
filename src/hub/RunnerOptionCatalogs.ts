import { same, type ConfigAccount, type ConfigInspect, type ConfigOptions, type ProviderCatalog, type ProviderOption } from './runnerConfigContract';
import type { SubagentRole } from './runnerConfigContract';
import { i18n, errorText, type HubText } from './i18n';

export type OptionCatalog = { options: ConfigOptions; accountsAvailable?: boolean; inspection: {
  effective: { agent_id?: string }; model_options_account: ConfigAccount; model_catalog_status: string;
} };

type ModelOptions = { account: ConfigAccount; models: ConfigOptions['models']; status: string };
type Read = { pending?: Promise<void>; error?: HubText };

export function roleSelector(agent_id?: string) {
  return { catalog: 'subagent_roles', locale: i18n.language === 'ko' ? 'ko' : 'en',
    ...(agent_id && agent_id !== 'none' ? { agent_id } : {}) } as const;
}

export type EntryCatalog = Readonly<{
  startupControl?: import('./startupDefaults').DefaultControl;
  roles?: SubagentRole[];
  roleStatus?: HubText;
  providers: readonly Readonly<Pick<ProviderOption, 'agent_id' | 'label'>>[];
  accounts: readonly Readonly<ConfigAccount>[];
  models: readonly Readonly<ConfigOptions['models'][number] & { account: Readonly<ConfigAccount> }>[];
  modes: readonly string[];
  targets: readonly Readonly<ConfigOptions['targets'][number]>[];
}>;

export function optionLabel(option: EntryCatalog['models'][number], fallback = option.id) {
  return option.display_name?.trim() || fallback;
}

function modelMatches(models: EntryCatalog['models'], id: string, provider?: string, account?: ConfigAccount | null) {
  const inventory = models.filter(choice => (!provider || choice.account.agent_id === provider)
    && (!account || same(choice.account, account)));
  const exact = inventory.filter(choice => choice.id === id);
  return exact.length ? exact : inventory.filter(choice => choice.selection_aliases?.includes(id));
}

export function modelSelectionId(models: EntryCatalog['models'], id: string | null | undefined,
  provider?: string, account?: ConfigAccount | null) {
  if (!id || !provider) return;
  const matches = modelMatches(models, id, provider, account);
  const candidate = matches[0]?.id;
  if (candidate === id) return id;
  if (id === 'Latest' || id === 'default' || candidate === 'Latest' || candidate === 'default') return;
  if (matches.every(choice => choice.id === candidate)) return candidate;
}

export function modelLabel(models: EntryCatalog['models'], id: string | null | undefined,
  provider?: string, account?: ConfigAccount | null) {
  if (!id || !provider && !account) return id;
  const matches = modelMatches(models, id, provider, account);
  const name = matches.length ? optionLabel(matches[0], id) : id;
  return matches.every(choice => optionLabel(choice, id) === name) ? name : id;
}

export function modelCapabilities(models: EntryCatalog['models'], id: string, nextId?: string) {
  const exact = models.filter(choice => choice.id === id);
  if (exact.length || id !== 'opus') return exact;

  const claude = models.filter(choice => choice.account.agent_id === 'claude');
  if (nextId) return claude.filter(choice => choice.id === nextId);
  // Claude Latest identifies Opus within each account, even when the alias is deduplicated.
  return claude.filter(choice => choice.id === 'Latest' && choice.effective_id).map(latest =>
    claude.find(choice => choice.id === latest.effective_id && same(choice.account, latest.account)) ?? latest);
}

type ProviderOptions = { choices: Omit<ProviderOption, 'selected'>[]; immediateAvailable?: boolean | null };
type CompletedOptions = { providers: ProviderOptions } | { targets: ConfigOptions['targets'] }
  | { roleKey: string; roles: SubagentRole[] }
  | { modes: string[] } | { provider: string; accounts: ConfigAccount[] } | ModelOptions;

class CatalogInventory {
  private readonly completed = new Map<string, number>();
  providers?: ProviderOptions;
  targets?: ConfigOptions['targets'];
  modes?: ConfigOptions['run_modes'];
  readonly roles = new Map<string, SubagentRole[]>();
  readonly accounts = new Map<string, ConfigAccount[]>();
  readonly models = new Map<string, ModelOptions>();

  replace(key: string, order: number, rows: CompletedOptions) {
    if ((this.completed.get(key) ?? 0) >= order) return false;
    this.completed.set(key, order);
    if ('providers' in rows) this.providers = rows.providers;
    else if ('roles' in rows) this.roles.set(key, rows.roles);
    else if ('targets' in rows) {
      if (!same(this.targets, rows.targets)) this.targets = rows.targets;
    } else if ('modes' in rows) {
      if (!same(this.modes, rows.modes)) this.modes = rows.modes;
    } else if ('accounts' in rows) {
      if (!same(this.accounts.get(rows.provider), rows.accounts)) this.accounts.set(rows.provider, rows.accounts);
    } else if (!same(this.models.get(key), rows)) this.models.set(key, rows);
    return true;
  }
}

class InstallationCatalogs extends CatalogInventory {
  readonly stale = new Set<string>();
  readonly accountTotals = new Map<string, number>();
  readonly reads = new Map<string, Read>();
  readonly views = new Map<string, OptionCatalog>();
}

function quickSettings(catalogs?: CatalogInventory): EntryCatalog {
  const accounts = [...(catalogs?.accounts.values() ?? [])].flat();
  const models = [...(catalogs?.models.values() ?? [])]
    .filter(entry => entry.status === 'available' && accounts.some(account => same(account, entry.account)))
    .flatMap(entry => entry.models.map(model => ({ ...model, account: entry.account })));
  return { providers: catalogs?.providers?.choices ?? [], accounts, models,
    modes: catalogs?.modes ?? [], targets: catalogs?.targets ?? [] };
}

/** Only completed choices outlive the authenticated sessions that collected them. */
export class SingleEntryCatalogs {
  private readonly installations = new Map<string, CatalogInventory>();
  private order = 0;

  beginCollection() { return ++this.order; }

  publish(scope: string, key: string, order: number, rows: CompletedOptions) {
    let inventory = this.installations.get(scope);
    if (!inventory) this.installations.set(scope, inventory = new CatalogInventory());
    inventory.replace(key, order, structuredClone(rows));
    if ('roles' in rows) {
      // A provider's definition status is not part of the registered metadata.
      const { catalog, locale, agent_id } = JSON.parse(rows.roleKey);
      if (agent_id) {
        const roleKey = JSON.stringify({ catalog, locale });
        const roles = rows.roles.map(({ enabled, disabled_reason, ...role }) => role);
        inventory.replace(roleKey, order, { roleKey, roles });
      }
    }
  }

  quickSettings(root?: string, provider?: string) {
    const inventory = root ? this.installations.get(RunnerOptionCatalogs.rootKey(root)) : undefined;
    return { ...quickSettings(inventory), roles: inventory?.roles.get(JSON.stringify(roleSelector(provider))) };
  }
}

export type CatalogDestination = Pick<SingleEntryCatalogs, 'beginCollection' | 'publish'>;

export class RunnerOptionCatalogs {
  private readonly installations = new Map<string, InstallationCatalogs>();
  private readonly startup = new Map<string, Map<string, ConfigAccount>>();
  private notificationPending = false;

  constructor(private readonly changed: () => void, private readonly entry?: CatalogDestination) {}

  private order = 0;
  beginCollection() { return this.entry?.beginCollection() ?? ++this.order; }

  clear() {
    this.installations.clear();
    this.startup.clear();
  }

  refresh(scope: string) {
    const catalogs = this.installation(scope);
    for (const key of catalogs.models.keys()) catalogs.stale.add(key);
    for (const key of catalogs.accounts.keys()) catalogs.stale.add(key);
    catalogs.stale.add('providers');
    for (const [key, read] of catalogs.reads) if (read.error) catalogs.reads.delete(key);
  }

  needsProviders(scope: string) {
    return this.installation(scope).stale.has('providers');
  }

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

  quickSettings(scope?: string) {
    return quickSettings(scope ? this.installations.get(scope) : undefined);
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

  rolesFor(scope: string, key: string) { return this.installation(scope).roles.get(key); }
  publishRoles(scope: string, roleKey: string, order: number, roles: SubagentRole[]) {
    this.replace(scope, order, { roleKey, roles });
  }
  providers(scope: string) { return this.installation(scope).providers; }
  accountsFor(scope: string, provider: string) {
    const catalogs = this.installation(scope);
    return catalogs.stale.has(provider) ? undefined : catalogs.accounts.get(provider);
  }
  hasModelResult(scope: string, account: ConfigAccount) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    return catalogs.models.has(key) && !catalogs.stale.has(key);
  }

  private replace(scope: string, order: number, rows: CompletedOptions, accountTotal?: number) {
    const catalogs = this.installation(scope);
    const key = 'providers' in rows ? 'providers' : 'targets' in rows ? 'targets' : 'modes' in rows ? 'modes'
      : 'roles' in rows ? rows.roleKey
      : 'accounts' in rows ? rows.provider : RunnerOptionCatalogs.accountKey(rows.account);
    const unavailable = 'status' in rows && rows.status !== 'available';
    if (unavailable && catalogs.models.get(key)?.status === 'available') {
      catalogs.stale.delete(key);
      return;
    }
    if (!catalogs.replace(key, order, rows)) return;
    catalogs.stale.delete(key);
    if ('accounts' in rows) catalogs.accountTotals.set(key, accountTotal ?? rows.accounts.length);
    if (!unavailable) this.entry?.publish(scope, key, order, rows);
    this.notify();
  }

  publishDestination(scope: string, provider: string, order: number,
    rows: { accounts: ConfigAccount[] } | { account: ConfigAccount; models: ConfigOptions['models'] }) {
    this.replace(scope, order, 'accounts' in rows ? { provider, accounts: rows.accounts }
      : { ...rows, status: 'available' });
  }

  publishProviders(scope: string, catalog: ProviderCatalog, order: number) {
    this.replace(scope, order, { providers: {
      choices: catalog.providers.map(({ selected, reservation_consent, ...option }) => option),
      immediateAvailable: catalog.provider_immediate_available,
    } });
  }

  options(scope: string, account: ConfigAccount, partial = false): OptionCatalog | undefined {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    const model = catalogs.models.get(key);
    const accounts = catalogs.accounts.get(account.agent_id);
    const { targets, modes, stale } = catalogs;
    if (!targets || !modes || !partial && (!accounts || !model
      || stale.has('targets') || stale.has(account.agent_id) || stale.has(key))) return;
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

  publish(scope: string, account: ConfigAccount, options: ConfigOptions, status: string | undefined, order: number,
    accountsProvider: string, accountTotal: number) {
    this.replace(scope, order, { targets: options.targets });
    this.replace(scope, order, { modes: options.run_modes });
    this.replace(scope, order, { provider: accountsProvider, accounts: options.accounts }, accountTotal);
    if (status) this.replace(scope, order, { account, status, models: options.models });
  }

  setupCompleted(scope: string, account: ConfigAccount) {
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    if (catalogs.models.get(key)?.status === 'unavailable') {
      catalogs.models.delete(key);
      catalogs.stale.delete(key);
      this.notify();
    }
    this.retry(scope, key);
  }

  retry(scope: string, key: string) {
    const { reads } = this.installation(scope);
    if (reads.get(key)?.error) reads.delete(key);
  }

  /** A verification page can replace complete lists and invalidate conflicting partial lists. */
  observePage(scope: string, inspection: ConfigInspect, optionsChanged: boolean, order: number) {
    const account = inspection.model_options_account;
    if (!account) return;
    const catalogs = this.installation(scope), key = RunnerOptionCatalogs.accountKey(account);
    const { options, options_page: { totals }, model_catalog_status: status } = inspection;
    const provider = inspection.reserved_provider ?? account.agent_id;
    const accounts = options.accounts.filter(candidate => candidate.agent_id === provider);
    const check = <T>(name: string, previous: T[] | undefined, page: T[], total: number, rows: CompletedOptions) => {
      if (page.length === total) this.replace(scope, order, rows);
      else if (optionsChanged || previous?.length !== total || !same(previous.slice(0, page.length), page))
        catalogs.stale.add(name);
    };
    this.replace(scope, order, { modes: options.run_modes });
    check('targets', catalogs.targets, options.targets, totals.targets, { targets: options.targets });
    if (options.accounts.length === totals.accounts)
      this.replace(scope, order, { provider, accounts }, totals.accounts);
    else if (optionsChanged || catalogs.accountTotals.get(provider) !== totals.accounts
      || !same(catalogs.accounts.get(provider)?.slice(0, accounts.length), accounts))
      catalogs.stale.add(provider);
    check(key, catalogs.models.get(key)?.models, options.models, totals.models,
      { account, status, models: options.models });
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
