import { type UsageOrder, validUsageOrder } from './accountUsageOrder';
import type { EntryDefaults, SingleEntryDefaults } from './singleEntry';
import { isWorkCompletionTrigger, restoreWorkCompletionUrl, type WorkCompletionTrigger, type WorkCompletionUrl } from './workCompletionUrl';
import { hubStorage } from './hubStorage';
import { isSessionProvider, type SessionProvider } from './runnerConfigContract';
import type { DomainDisplay } from './RunnerNavigation';
import { domainOptions } from './applicationChoices';
import { defaultRetentionDays, validRetentionDays } from './HubLog';
import { msg, errorText, type HubText } from './i18n';
import { projectShortcuts, restoreShortcuts, type ShortcutMap } from './shortcuts';
import { terminalThemeChoices, type TerminalThemePreference } from './terminalTheme';
import { isAccountAvatarKey, projectAccountAvatar, type AccountAvatarAppearance } from './accountAvatars';
import { restoreNotificationSounds, validNotificationSound, type NotificationCategory,
  type NotificationSound, type NotificationSoundSelections } from './notificationSounds';

export type HubLanguage = 'en' | 'ko';
export type HubTheme = 'light' | 'black';
export type HubCloseBehavior = 'exit' | 'tray';
export type HubPreferencesValue = { version: 1; language: HubLanguage; theme: HubTheme; terminalTheme?: TerminalThemePreference; singleEntry: SingleEntryDefaults;
  accountUsageOrder?: UsageOrder;
  sidebarWidth?: number;
  processView?: ProcessView;
  closeBehavior?: HubCloseBehavior; externalRunnerCount?: number;
  runnerSelections?: Record<string, EntryDefaults>; confirmRunnerRemoval: boolean; shortcuts?: ShortcutMap; domainDisplay?: DomainDisplay;
  hubLogRetentionDays?: number; notificationSounds?: NotificationSoundSelections;
  notificationSoundsEnabled?: boolean;
  runnerPageRetentionCount?: number;
  accountAvatars?: Record<string, AccountAvatarAppearance>;
  desktopWorkPopups?: boolean; desktopWorkDisplay?: number | null; desktopWorkDisplayName?: string | null;
  desktopWorkCopyRevision?: boolean; desktopWorkActivateHub?: boolean;
  workCompletionUrlEnabled?: boolean; workCompletionLastTrigger?: WorkCompletionTrigger;
  singleEntryCompletionUrl?: WorkCompletionUrl };
export const hubPreferencesKey = 'agent-runner-hub.preferences.v1';
export const defaultHubPreferences = (): HubPreferencesValue => ({ version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true });
// 외부 관리 작업을 실행할 Runner의 기본 개수다. 늘리면 동시에 실행할 수 있는 작업과 메모리 사용량이 늘고, 줄이면 둘 다 줄어든다.
const defaultExternalRunnerCount = 2;
// Runner 탭별 기본 페이지 보관 수다. 늘리면 더 많은 작업을 보관하고 줄이면 오래된 완료 작업부터 더 빨리 비운다.
const defaultRunnerPageRetentionCount = 10;
export const validRunnerPageRetentionCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const validSidebarWidth = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
export const maxExternalRunnerCount = 0xff;
export const validExternalRunnerCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxExternalRunnerCount;
const validTerminalTheme = (value: unknown): value is TerminalThemePreference =>
  terminalThemeChoices.some(choice => choice === value);
const validCloseBehavior = (value: unknown): value is HubCloseBehavior => value === 'exit' || value === 'tray';
const validDesktopWorkDisplay = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffffffff);
const validDesktopWorkDisplayName = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && /^DISPLAY[1-9]\d{0,9}$/.test(value));
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 256
  && !!value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));

// 새로 고침 간격(ms)을 늘리면 수집 부하가 줄고 줄이면 변화를 더 빨리 표시한다.
export const processIntervals = [500, 1000, 2000, 5000] as const;
export type ProcessView = {
  interval: typeof processIntervals[number];
  metric?: 'cpu' | 'memory';
  direction?: 'ascending' | 'descending';
};
// 기본 수집 간격을 늘리면 갱신이 느려지고 줄이면 수집 빈도가 높아진다.
export const defaultProcessView: ProcessView = { interval: 1000 };
export function validProcessView(value: unknown): value is ProcessView {
  return object(value) && keys(value, ['interval', 'metric', 'direction'])
    && processIntervals.some(interval => interval === value.interval)
    && ((value.metric === undefined && value.direction === undefined)
      || ((value.metric === 'cpu' || value.metric === 'memory')
        && (value.direction === 'ascending' || value.direction === 'descending')));
}

// Only the nonsecret selection projection crosses the preferences boundary.
export function projectEntryDefaults(value: unknown, runnerTab = false): EntryDefaults | undefined {
  if (!object(value) || !keys(value, ['target', 'model', 'account', 'runMode', 'accountIdentity', 'root', 'allocationPolicy', 'initialized', 'provider', 'providerPreferences'])) return;
  const result: EntryDefaults = {};
  if (value.provider !== undefined) {
    if (!isSessionProvider(value.provider)) return;
    result.provider = value.provider;
  }
  if (value.initialized !== undefined) {
    if (value.initialized !== true) return;
    result.initialized = true;
  }
  if (value.allocationPolicy !== undefined) {
    if (value.allocationPolicy !== 'always-new' && value.allocationPolicy !== 'reuse-idle'
      && value.allocationPolicy !== 'reuse-same-mode') return;
    result.allocationPolicy = value.allocationPolicy;
  }
  if (value.accountIdentity !== undefined) {
    const account = value.accountIdentity;
    if (!object(account) || !keys(account, ['agent_id', 'profile_name']) || !text(account.agent_id) || !text(account.profile_name)) return;
    result.accountIdentity = { agent_id: account.agent_id, profile_name: account.profile_name };
  }
  if (value.root !== undefined) {
    if (typeof value.root !== 'string' || !value.root.trim() && !(runnerTab && value.root === '')
      || value.root.length > 4096 || /[\u0000-\u001f\u007f]/.test(value.root)) return;
    result.root = value.root;
  }
  if (value.target !== undefined) {
    const target = value.target;
    if (!object(target) || !keys(target, ['binding_state', 'owner', 'project'])
      || !text(target.binding_state) || typeof target.owner !== 'string' || typeof target.project !== 'string'
      || (target.owner !== '' && !text(target.owner)) || (target.project !== '' && !text(target.project))) return;
    result.target = { binding_state: target.binding_state, owner: target.owner, project: target.project };
  }
  if (value.model !== undefined) {
    const model = value.model;
    if (!object(model) || !keys(model, ['model', 'reasoning_effort', 'service_tier', 'agent_id'])
      || !text(model.model) || !text(model.reasoning_effort) || !text(model.service_tier)
      || (model.agent_id !== undefined && !text(model.agent_id))) return;
    result.model = { model: model.model, reasoning_effort: model.reasoning_effort, service_tier: model.service_tier,
      ...(model.agent_id !== undefined ? { agent_id: model.agent_id } : {}) };
  }
  for (const key of ['runMode'] as const) {
    if (value[key] !== undefined) { if (!text(value[key])) return; result[key] = value[key]; }
  }
  if (value.providerPreferences !== undefined) {
    if (!object(value.providerPreferences)) return;
    result.providerPreferences = {};
    for (const [provider, choices] of Object.entries(value.providerPreferences)) {
      if (!isSessionProvider(provider) || !object(choices) || !keys(choices, ['accountIdentity', 'model'])) return;
      const projected = projectEntryDefaults({
        accountIdentity: choices.accountIdentity ?? undefined, model: choices.model ?? undefined,
      });
      if (!projected || (projected.accountIdentity && projected.accountIdentity.agent_id !== provider)
        || (projected.model && projected.model.agent_id !== provider)) return;
      result.providerPreferences[provider] = {
        accountIdentity: choices.accountIdentity === null ? null : projected.accountIdentity,
        model: choices.model === null ? null : projected.model,
      };
    }
  }
  // A previously populated saved selection must not become a fresh auto-initialization.
  if (Object.keys(value).length > 0 && (Object.keys(result).length === 0
    || Object.hasOwn(value, 'account') && Object.keys(result).every(key => ['allocationPolicy', 'root'].includes(key))))
    result.initialized = true;
  return result;
}

export function projectSingleEntryDefaults(value: unknown): SingleEntryDefaults | undefined {
  if (!object(value)) return;
  const { execution, roleId, ...legacy } = value;
  if (roleId !== undefined && !text(roleId)) return;
  const base = projectEntryDefaults(legacy);
  const defaults = base && { ...base, roleId: roleId as string | undefined };
  if (!defaults || execution === undefined) return defaults;
  if (!object(execution) || !keys(execution, ['account', 'modelAccount', 'model', 'modelImplied', 'modelProvider',
    'reasoning', 'tier', 'root', 'target'])) return;
  const { account, modelAccount, model, modelImplied, modelProvider, reasoning, tier, root, target } = execution;
  if (modelImplied !== undefined && modelImplied !== true || model !== undefined && !text(model)
    || reasoning !== undefined && !text(reasoning) || tier !== undefined && !text(tier)
    || target != null && !text(target) || modelProvider !== undefined && !isSessionProvider(modelProvider)) return;
  // Older explicit model rows bound an exact Account. Implied model rows represented only tuning.
  const projected = projectEntryDefaults({ accountIdentity: account ?? (!modelImplied && model ? modelAccount : undefined), root });
  if (!projected) return;
  const selectedAccount = projected.accountIdentity;
  const selectedModel = modelImplied ? undefined : model as string | undefined;
  const selectedProvider = selectedModel ? modelProvider ?? selectedAccount?.agent_id ?? defaults.provider : undefined;
  if (selectedAccount && !isSessionProvider(selectedAccount.agent_id)
    || defaults.provider && selectedAccount && selectedAccount.agent_id !== defaults.provider
    || selectedModel && (!isSessionProvider(selectedProvider)
      || (defaults.provider ?? selectedAccount?.agent_id ?? selectedProvider) !== selectedProvider)) return;
  const picks = { account: selectedAccount, model: selectedModel, modelProvider: selectedProvider as SessionProvider | undefined,
    reasoning: reasoning as string | undefined, tier: tier as string | undefined,
    root: projected.root, target: target as string | null | undefined };
  return { ...defaults, execution: picks };
}

function projectRunnerSelections(value: unknown): Record<string, EntryDefaults> | undefined {
  if (!object(value)) return;
  const entries: [string, EntryDefaults][] = [];
  for (const [id, candidate] of Object.entries(value)) {
    const selections = projectEntryDefaults(candidate, true);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !selections) return;
    entries.push([id, selections]);
  }
  return Object.fromEntries(entries);
}

function projectAccountAvatars(value: unknown): Record<string, AccountAvatarAppearance> | undefined {
  if (!object(value)) return;
  const entries: [string, AccountAvatarAppearance][] = [];
  for (const [key, candidate] of Object.entries(value)) {
    if (!isAccountAvatarKey(key)) return;
    const appearance = projectAccountAvatar(candidate);
    if (!appearance) return;
    entries.push([key, appearance]);
  }
  return Object.fromEntries(entries);
}

export class HubPreferences {
  value = defaultHubPreferences();
  issue: HubText = '';
  private writable = true;
  private committed: string | null = null;
  constructor() {
    try {
      const raw = hubStorage.getItem(hubPreferencesKey);
      this.committed = raw;
      if (raw === null) return;
      const value: unknown = JSON.parse(raw);
      if (!object(value) || !keys(value, ['version', 'language', 'theme', 'terminalTheme', 'singleEntry', 'runnerSelections', 'confirmRunnerRemoval', 'shortcuts', 'domainDisplay', 'hubLogRetentionDays', 'notificationSounds',
        'notificationSoundsEnabled',
        'desktopWorkPopups', 'desktopWorkDisplay', 'desktopWorkDisplayName', 'desktopWorkCopyRevision', 'desktopWorkActivateHub',
        'workCompletionUrlEnabled', 'workCompletionLastTrigger', 'singleEntryCompletionUrl', 'accountAvatars', 'accountUsageOrder', 'closeBehavior',
        'externalRunnerCount', 'runnerPageRetentionCount', 'sidebarWidth', 'processView']) || value.version !== 1
        || (value.processView !== undefined && !validProcessView(value.processView))
        || (value.sidebarWidth !== undefined && !validSidebarWidth(value.sidebarWidth))
        || (value.workCompletionUrlEnabled !== undefined && typeof value.workCompletionUrlEnabled !== 'boolean')
        || (value.workCompletionLastTrigger !== undefined && !isWorkCompletionTrigger(value.workCompletionLastTrigger))
        || (value.closeBehavior !== undefined && !validCloseBehavior(value.closeBehavior))
        || (value.externalRunnerCount !== undefined && !validExternalRunnerCount(value.externalRunnerCount))
        || (value.runnerPageRetentionCount !== undefined && !validRunnerPageRetentionCount(value.runnerPageRetentionCount))
        || (value.notificationSoundsEnabled !== undefined && typeof value.notificationSoundsEnabled !== 'boolean')
        || (value.desktopWorkPopups !== undefined && typeof value.desktopWorkPopups !== 'boolean')
        || (value.desktopWorkCopyRevision !== undefined && typeof value.desktopWorkCopyRevision !== 'boolean')
        || (value.desktopWorkActivateHub !== undefined && typeof value.desktopWorkActivateHub !== 'boolean')
        || (value.desktopWorkDisplay !== undefined && !validDesktopWorkDisplay(value.desktopWorkDisplay))
        || (value.desktopWorkDisplayName !== undefined && !validDesktopWorkDisplayName(value.desktopWorkDisplayName))
        || (value.terminalTheme !== undefined && !validTerminalTheme(value.terminalTheme))
        || (value.hubLogRetentionDays !== undefined && !validRetentionDays(value.hubLogRetentionDays))
        || (value.domainDisplay !== undefined && !domainOptions.some(option => option.value === value.domainDisplay))
        || (value.confirmRunnerRemoval !== undefined && typeof value.confirmRunnerRemoval !== 'boolean')
        || (value.language !== 'en' && value.language !== 'ko') || (value.theme !== 'light' && value.theme !== 'black')) {
        this.retainOriginal(); return;
      }
      const singleEntry = projectSingleEntryDefaults(value.singleEntry);
      if (!singleEntry) { this.retainOriginal(); return; }
      const runnerSelections = value.runnerSelections === undefined ? undefined : projectRunnerSelections(value.runnerSelections);
      if (value.runnerSelections !== undefined && !runnerSelections) { this.retainOriginal(); return; }
      const accountUsageOrder = value.accountUsageOrder;
      if (accountUsageOrder !== undefined && !validUsageOrder(accountUsageOrder)) { this.retainOriginal(); return; }
      const accountAvatars = value.accountAvatars === undefined ? undefined : projectAccountAvatars(value.accountAvatars);
      if (value.accountAvatars !== undefined && !accountAvatars) { this.retainOriginal(); return; }
      const shortcuts = value.shortcuts === undefined ? undefined : restoreShortcuts(value.shortcuts);
      const singleEntryCompletionUrl = restoreWorkCompletionUrl(value.singleEntryCompletionUrl);
      this.value = { version: 1, language: value.language as HubLanguage, theme: value.theme as HubTheme, singleEntry,
        ...(accountUsageOrder ? { accountUsageOrder } : {}),
        ...(value.sidebarWidth !== undefined ? { sidebarWidth: value.sidebarWidth } : {}),
        ...(value.processView !== undefined ? { processView: value.processView } : {}),
        ...(value.externalRunnerCount !== undefined ? { externalRunnerCount: value.externalRunnerCount as number } : {}),
        ...(value.runnerPageRetentionCount !== undefined ? { runnerPageRetentionCount: value.runnerPageRetentionCount as number } : {}),
        ...(value.closeBehavior !== undefined ? { closeBehavior: value.closeBehavior } : {}),
        ...(value.terminalTheme !== undefined ? { terminalTheme: value.terminalTheme } : {}),
        ...(value.hubLogRetentionDays !== undefined ? { hubLogRetentionDays: value.hubLogRetentionDays as number } : {}),
        notificationSounds: restoreNotificationSounds(value.notificationSounds),
        ...(typeof value.notificationSoundsEnabled === 'boolean' ? { notificationSoundsEnabled: value.notificationSoundsEnabled } : {}),
        ...(typeof value.desktopWorkPopups === 'boolean' ? { desktopWorkPopups: value.desktopWorkPopups } : {}),
        ...(validDesktopWorkDisplay(value.desktopWorkDisplay) ? { desktopWorkDisplay: value.desktopWorkDisplay } : {}),
        ...(validDesktopWorkDisplayName(value.desktopWorkDisplayName) ? { desktopWorkDisplayName: value.desktopWorkDisplayName } : {}),
        ...(typeof value.desktopWorkCopyRevision === 'boolean' ? { desktopWorkCopyRevision: value.desktopWorkCopyRevision } : {}),
        ...(typeof value.desktopWorkActivateHub === 'boolean' ? { desktopWorkActivateHub: value.desktopWorkActivateHub } : {}),
        ...(typeof value.workCompletionUrlEnabled === 'boolean' ? { workCompletionUrlEnabled: value.workCompletionUrlEnabled } : {}),
        ...(isWorkCompletionTrigger(value.workCompletionLastTrigger) ? { workCompletionLastTrigger: value.workCompletionLastTrigger } : {}),
        ...(singleEntryCompletionUrl ? { singleEntryCompletionUrl } : {}),
        ...(value.domainDisplay ? { domainDisplay: value.domainDisplay as DomainDisplay } : {}),
        confirmRunnerRemoval: value.confirmRunnerRemoval !== false,
        ...(accountAvatars ? { accountAvatars } : {}),
        ...(runnerSelections ? { runnerSelections } : {}), ...(shortcuts ? { shortcuts } : {}) };
    } catch (reason) {
      this.writable = false;
      this.issue = msg('preferences.loadFailed', { diagnostic: errorText(reason) });
    }
  }
  get closeBehavior(): HubCloseBehavior { return this.value.closeBehavior ?? 'exit'; }
  private retainOriginal() { this.writable = false; this.issue = msg('preferences.invalid'); }
  saveRunner(id: string, value: EntryDefaults) {
    this.update({ runnerSelections: { ...this.value.runnerSelections, [id]: value } });
  }
  forgetRunner(id: string) {
    if (!Object.hasOwn(this.value.runnerSelections ?? {}, id)) return;
    const runnerSelections = { ...this.value.runnerSelections };
    delete runnerSelections[id];
    this.update({ runnerSelections });
  }
  saveAccountAvatar(key: string, appearance: AccountAvatarAppearance) {
    return this.commitAccountAvatars({ ...this.value.accountAvatars, [key]: appearance });
  }
  resetAccountAvatar(key: string) {
    if (!Object.hasOwn(this.value.accountAvatars ?? {}, key)) return this.writable && !this.issue;
    const accountAvatars = { ...this.value.accountAvatars };
    delete accountAvatars[key];
    return this.commitAccountAvatars(accountAvatars);
  }
  private commitAccountAvatars(accountAvatars: NonNullable<HubPreferencesValue['accountAvatars']>) {
    const previous = this.value;
    if (this.update({ accountAvatars })) return true;
    this.value = previous;
    return false;
  }
  get logRetentionDays() { return this.value.hubLogRetentionDays ?? defaultRetentionDays; }
  get runnerPageRetentionCount() { return this.value.runnerPageRetentionCount ?? defaultRunnerPageRetentionCount; }
  get externalRunnerCount() { return this.value.externalRunnerCount ?? defaultExternalRunnerCount; }
  get terminalTheme() { return this.value.terminalTheme ?? 'follow'; }
  get notificationSounds() { return this.value.notificationSounds ?? restoreNotificationSounds(undefined); }
  get notificationSoundsEnabled() { return this.value.notificationSoundsEnabled ?? true; }
  get desktopNotificationPopups() { return this.value.desktopWorkPopups ?? false; }
  get desktopNotificationDisplay() { return this.value.desktopWorkDisplay ?? null; }
  get desktopNotificationDisplayName() { return this.value.desktopWorkDisplayName ?? null; }
  // Version 1 keeps the original storage keys for all popup and display settings.
  setDesktopNotificationPopups(enabled: boolean) { this.update({ desktopWorkPopups: enabled }); }
  setDesktopNotificationDisplay(number: number | null, name: string | null) {
    this.update({ desktopWorkDisplay: number, desktopWorkDisplayName: name });
  }
  get desktopWorkCopyRevision() { return this.value.desktopWorkCopyRevision ?? false; }
  get desktopWorkActivateHub() { return this.value.desktopWorkActivateHub ?? true; }
  get workCompletionUrlEnabled() { return this.value.workCompletionUrlEnabled ?? false; }
  get workCompletionLastTrigger() { return this.value.workCompletionLastTrigger ?? 'none'; }
  saveNotificationSound(category: NotificationCategory, sound: NotificationSound) {
    if (!validNotificationSound(sound)) return;
    this.update({ notificationSounds: { ...this.notificationSounds, [category]: sound } });
  }
  update(change: Partial<Omit<HubPreferencesValue, 'version'>>) {
    if ('externalRunnerCount' in change && !validExternalRunnerCount(change.externalRunnerCount)) return;
    if ('runnerPageRetentionCount' in change && !validRunnerPageRetentionCount(change.runnerPageRetentionCount)) return;
    if ('closeBehavior' in change && !validCloseBehavior(change.closeBehavior)) return;
    if ('notificationSoundsEnabled' in change && typeof change.notificationSoundsEnabled !== 'boolean') return;
    if ('desktopWorkPopups' in change && typeof change.desktopWorkPopups !== 'boolean') return;
    if ('desktopWorkDisplay' in change && !validDesktopWorkDisplay(change.desktopWorkDisplay)) return;
    if ('desktopWorkDisplayName' in change && !validDesktopWorkDisplayName(change.desktopWorkDisplayName)) return;
    if ('desktopWorkCopyRevision' in change && typeof change.desktopWorkCopyRevision !== 'boolean') return;
    if ('desktopWorkActivateHub' in change && typeof change.desktopWorkActivateHub !== 'boolean') return;
    if ('workCompletionUrlEnabled' in change && typeof change.workCompletionUrlEnabled !== 'boolean') return;
    if ('workCompletionLastTrigger' in change && !isWorkCompletionTrigger(change.workCompletionLastTrigger)) return;
    if ('singleEntryCompletionUrl' in change && !restoreWorkCompletionUrl(change.singleEntryCompletionUrl)) return;
    if ('terminalTheme' in change && !validTerminalTheme(change.terminalTheme)) return;
    if (change.hubLogRetentionDays !== undefined && !validRetentionDays(change.hubLogRetentionDays)) return;
    if (change.domainDisplay !== undefined && !domainOptions.some(option => option.value === change.domainDisplay)) return;
    if (change.accountUsageOrder !== undefined && !validUsageOrder(change.accountUsageOrder)) return;
    if (change.sidebarWidth !== undefined && !validSidebarWidth(change.sidebarWidth)) return;
    if ('processView' in change && !validProcessView(change.processView)) return;
    const singleEntry = projectSingleEntryDefaults(change.singleEntry ?? this.value.singleEntry);
    if (!singleEntry) return;
    const runnerSelections = change.runnerSelections === undefined ? undefined : projectRunnerSelections(change.runnerSelections);
    if (change.runnerSelections !== undefined && !runnerSelections) return;
    const accountAvatars = change.accountAvatars === undefined ? undefined : projectAccountAvatars(change.accountAvatars);
    if (change.accountAvatars !== undefined && !accountAvatars) return;
    const shortcuts = change.shortcuts === undefined ? this.value.shortcuts : projectShortcuts(change.shortcuts, this.value.shortcuts);
    if (change.shortcuts !== undefined && !shortcuts) return;
    const next = { ...this.value, ...change, singleEntry, ...(runnerSelections ? { runnerSelections } : {}),
      ...(shortcuts ? { shortcuts } : {}), ...(accountAvatars ? { accountAvatars } : {}) };
    // Other preferences retain their session-only fallback when storage is unavailable.
    if (change.shortcuts === undefined) this.value = next;
    if (!this.writable) return;
    const raw = JSON.stringify(next);
    if (raw === this.committed && change.shortcuts === undefined) return true;
    try {
      // Do not replace data modified by another window after this store loaded it.
      if (hubStorage.getItem(hubPreferencesKey) !== this.committed) { this.retainOriginal(); return; }
      if (raw !== this.committed) hubStorage.setItem(hubPreferencesKey, raw);
      this.value = next;
      this.committed = raw;
      this.issue = '';
      return true;
    } catch (reason) {
      this.issue = msg(change.shortcuts === undefined ? 'preferences.saveFailed' : 'shortcuts.saveFailed',
        { diagnostic: errorText(reason) });
    }
  }
}
