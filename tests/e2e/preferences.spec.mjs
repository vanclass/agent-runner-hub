import { appTrigger, appItem, openAppMenu, openAppEntry, chooseAppPreference } from './application-menu.mjs';
import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { installRunnerTransport } from '../fixtures/runner-transport.mjs';

test.use({ locale: 'ko-KR', navigationTimeout: 60_000 });
test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.hubFixtureEvents = true; });
});
const key = 'agent-runner-hub.preferences.v1';
const addedKeys = { next: 'Ctrl+Tab', previous: 'Ctrl+Shift+Tab', duplicate: 'Ctrl+D', menu: 'Ctrl+Shift+M',
  bookmark: 'Ctrl+B', openUrl: 'Ctrl+Shift+B' };
const defaults = { version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true };
const defaultSounds = { projectCompleted: null, projectFailed: null, projectRequest: null, workloadCompleted: null, workloadFailed: null };

test('external Runner count starts after verification, resizes live, and restores after reload', async ({ page }) => {
  await seed(page, JSON.stringify(defaults));
  await page.addInitScript(installRunnerTransport, {});
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' }));
  await page.goto('/');
  const counts = () => page.evaluate(() => (window.externalWorkConfigurations ?? []).map(({ count }) => count));
  const location = page.getByRole('textbox', { name: 'AgentRunner location', exact: true });
  await expect(location).toBeVisible();
  expect(await counts()).toEqual([]);
  await location.fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect.poll(counts).toEqual([2]);
  await openAppMenu(page, 'runner');
  const external = appItem(page, 'external-runners');
  await external.click();
  const field = page.getByRole('spinbutton', { name: 'External Runner Count' });
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await expect(field).toHaveValue('2');
  await field.fill('3');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(external).toBeFocused();
  await external.press('ArrowDown');
  await expect(appItem(page, 'restart-standby')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(external).toBeFocused();
  await external.press('Enter');
  await expect(field).toHaveValue('2');
  await field.fill('0');
  await apply.click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(await counts()).toEqual([2]);
  await field.fill('1');
  await apply.click();
  await expect.poll(counts).toEqual([2, 1]);
  await expect(external).toBeFocused();
  await expect(external.locator('.menu-value')).toHaveText('1');
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).externalRunnerCount, key)).toBe(1);
  await page.reload();
  await expect.poll(counts).toEqual([1]);
});
for (const transient of [false, true]) test('account usage preference storage, transient=' + transient, async ({ page }) => {
  const legacy = JSON.stringify({ ...defaults, language: 'ko', theme: 'black' });
  await seed(page, legacy);
  if (transient) {
    await page.addInitScript(installRunnerTransport, {});
    await page.addInitScript(() => { window.__HUB_TRANSIENT__ = true; });
  }
  await page.goto('/');
  const result = await page.evaluate(async key => {
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    const store = new HubPreferences();
    const before = structuredClone({ ...store.value, notificationSounds: store.notificationSounds });
    const order = [{ provider: 'codex', accounts: [['/root', 'Exact']] }];
    const accepted = store.update({ accountUsageOrder: order, runnerPageRetentionCount: 7, sidebarWidth: 278,
      processView: { interval: 5000, metric: 'memory', direction: 'ascending' } });
    const restored = new HubPreferences();
    restored.update({ sidebarWidth: -1 });
    const rejected = restored.update({ accountUsageOrder: [{ ...order[0], observations: {} }] });
    return { accepted, rejected, before, after: restored.value, raw: localStorage.getItem(key) };
  }, key);
  expect(result.accepted).toBe(true);
  expect(result.rejected).toBeUndefined();
  expect(result.before.accountUsageOrder).toBeUndefined();
  expect(result.after).toEqual({ ...result.before,
    sidebarWidth: 278, runnerPageRetentionCount: 7,
    processView: { interval: 5000, metric: 'memory', direction: 'ascending' },
    accountUsageOrder: [{ provider: 'codex', accounts: [['/root', 'Exact']] }] });
  if (transient) expect(result.raw).toBe(legacy);
  else expect(JSON.parse(result.raw)).toEqual(result.after);
});

test('process view choices respect legacy records and concurrent writers', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async ({ key, defaults }) => {
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    const legacy = JSON.stringify({ ...defaults, theme: 'black' });
    localStorage.setItem(key, legacy);
    const first = new HubPreferences();
    const second = new HubPreferences();
    const processView = { interval: 500, metric: 'cpu', direction: 'descending' };
    const unchanged = localStorage.getItem(key) === legacy;
    first.update({ processView });
    second.update({ processView: { interval: 5000 } });
    const restored = new HubPreferences();
    const malformed = JSON.stringify({ ...defaults, processView: { interval: 700 } });
    localStorage.setItem(key, malformed);
    new HubPreferences().update({ theme: 'black' });
    return [unchanged, restored.value.theme, restored.value.processView, !!second.issue,
      localStorage.getItem(key) === malformed];
  }, { key, defaults });
  expect(result).toEqual([true, 'black', { interval: 500, metric: 'cpu', direction: 'descending' }, true, true]);
});

test('close behavior restores legacy v1 without rewriting and round-trips both choices', async ({ page }) => {
  const legacy = JSON.stringify(defaults, null, 2);
  await seed(page, legacy);
  await page.goto('/');
  const result = await page.evaluate(async key => {
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    const store = new HubPreferences();
    const initial = { behavior: store.closeBehavior, raw: localStorage.getItem(key), issue: store.issue };
    const choices = ['tray', 'exit'].map(closeBehavior => {
      const saved = store.update({ closeBehavior });
      return [saved, JSON.parse(localStorage.getItem(key)).closeBehavior, new HubPreferences().closeBehavior];
    });
    return { initial, choices };
  }, key);
  expect(result).toEqual({ initial: { behavior: 'exit', raw: legacy, issue: '' },
    choices: [[true, 'tray', 'tray'], [true, 'exit', 'exit']] });
});

test('invalid close behavior protects stored records and rejects invalid updates', async ({ page }) => {
  await page.goto('/');
  const protectedRecords = await page.evaluate(async ({ key, defaults }) => {
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    return ['hide', 'TRAY', null, true, 1].map(closeBehavior => {
      const raw = JSON.stringify({ ...defaults, closeBehavior }, null, 2);
      localStorage.setItem(key, raw);
      const invalid = new HubPreferences();
      const fallback = invalid.closeBehavior === 'exit' && invalid.issue?.key === 'preferences.invalid';
      invalid.update({ closeBehavior: 'tray' });
      const retained = localStorage.getItem(key) === raw;
      localStorage.setItem(key, JSON.stringify(defaults));
      const valid = new HubPreferences();
      const rejected = valid.update({ closeBehavior }) === undefined;
      return fallback && retained && rejected && localStorage.getItem(key) === JSON.stringify(defaults);
    });
  }, { key, defaults });
  expect(protectedRecords).toEqual([true, true, true, true, true]);
});
async function seed(page, raw) {
  await page.addInitScript(({ key, raw }) => {
    if (!sessionStorage.getItem('hub-preferences-seeded')) {
      localStorage.setItem(key, raw);
      sessionStorage.setItem('hub-preferences-seeded', 'yes');
    }
  }, { key, raw });
}
test('account avatar identity and defaults are deterministic', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { accountAvatarKey, accountAvatarPalette, accountAvatarIconIds, resolveAccountAvatar } =
      await import('/src/hub/accountAvatars.ts');
    const identity = { installationRoot: 'C:\\Runner\\', agent_id: 'codex', profile_name: 'Case' };
    const equivalent = { ...identity, installationRoot: 'c:/runner' };
    return { key: accountAvatarKey(identity), equivalentKey: accountAvatarKey(equivalent),
      avatar: resolveAccountAvatar(identity), equivalentAvatar: resolveAccountAvatar(equivalent),
      unicodeAvatar: resolveAccountAvatar({ ...identity, profile_name: '\u{1F98A}ops' }),
      caseSensitive: accountAvatarKey({ ...identity, profile_name: 'case' }) !== accountAvatarKey(identity),
      palette: accountAvatarPalette, icons: accountAvatarIconIds };
  });
  expect(result.key).toBe('["c:/runner","codex","Case"]');
  expect(result.equivalentKey).toBe(result.key);
  expect(result.avatar).toEqual({ backgroundColor: '#BC5540', content: { kind: 'text', text: 'C' } });
  expect(result.equivalentAvatar).toEqual(result.avatar);
  expect(result.unicodeAvatar).toEqual({ backgroundColor: '#E5B94C', content: { kind: 'text', text: '\u{1F98A}' } });
  expect(result.caseSensitive).toBe(true);
  expect(result.palette).toEqual(['#078E9C', '#356BC4', '#7755B5', '#C24C72', '#BC5540', '#B77920',
    '#35804C', '#596574', '#32363F', '#E5B94C', '#A7C9EE', '#E8ADC6']);
  expect(result.icons).toEqual(['user', 'cat', 'dog', 'bird', 'rabbit', 'fish', 'bot', 'ghost', 'star',
    'moon', 'zap', 'flame', 'gem', 'heart', 'crown', 'rocket', 'gamepad-2', 'coffee']);
});

test('account avatar overrides round-trip and reset independently in legacy v1 preferences', async ({ page }) => {
  const legacy = { ...defaults, theme: 'black', singleEntry: { runMode: 'issue-run' }, desktopWorkPopups: true };
  await seed(page, JSON.stringify(legacy));
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { accountAvatarKey, accountAvatarPalette, resolveAccountAvatar } = await import('/src/hub/accountAvatars.ts');
    const { HubPreferences, hubPreferencesKey } = await import('/src/hub/preferences.ts');
    const identity = { installationRoot: '/runner', agent_id: 'codex', profile_name: 'profile' };
    const identities = [identity, { ...identity, installationRoot: '/Runner' },
      { ...identity, agent_id: 'claude' }, { ...identity, profile_name: 'Profile' }];
    const keys = identities.map(accountAvatarKey);
    const store = new HubPreferences();
    const before = store.value;
    store.saveAccountAvatar(keys[0], { content: { kind: 'text', text: '\u{1F98A}A' } });
    store.saveAccountAvatar(keys[1], { backgroundColor: accountAvatarPalette[2] });
    store.saveAccountAvatar(keys[2], { backgroundColor: '#a1B2c3', content: { kind: 'icon', iconId: 'gamepad-2' } });
    store.saveAccountAvatar(keys[3], { content: { kind: 'text', text: 'P' } });
    const restored = new HubPreferences();
    const saved = restored.value;
    const effective = resolveAccountAvatar(identity, saved.accountAvatars[keys[0]]);
    const automatic = resolveAccountAvatar(identity);
    restored.resetAccountAvatar(keys[0]);
    const reloaded = new HubPreferences();
    return { before, keys, saved, effective, automatic, reset: reloaded.value, issue: reloaded.issue,
      afterReset: resolveAccountAvatar(identity, reloaded.value.accountAvatars[keys[0]]),
      persisted: JSON.parse(localStorage.getItem(hubPreferencesKey)) };
  });
  const restoredLegacy = { ...legacy, notificationSounds: defaultSounds };
  expect(result.before).toEqual(restoredLegacy);
  const [primary, otherRoot, otherProvider, otherProfile] = result.keys;
  expect(new Set(result.keys).size).toBe(4);
  const remaining = { [otherRoot]: { backgroundColor: '#7755B5' },
    [otherProvider]: { backgroundColor: '#a1B2c3', content: { kind: 'icon', iconId: 'gamepad-2' } },
    [otherProfile]: { content: { kind: 'text', text: 'P' } } };
  const customText = { kind: 'text', text: '\u{1F98A}A' };
  expect(result.saved).toEqual({ ...restoredLegacy, accountAvatars: { ...remaining, [primary]: { content: customText } } });
  expect(result.effective).toEqual({ ...result.automatic, content: customText });
  expect(result.reset).toEqual({ ...restoredLegacy, accountAvatars: remaining });
  expect(result.persisted).toEqual(result.reset);
  expect(result.afterReset).toEqual(result.automatic);
  expect(result.issue).toBe('');
});

test('malformed account avatar data is rejected and protects the original preferences', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async defaults => {
    const { accountAvatarKey } = await import('/src/hub/accountAvatars.ts');
    const { HubPreferences, hubPreferencesKey } = await import('/src/hub/preferences.ts');
    const key = accountAvatarKey({ installationRoot: '/runner', agent_id: 'codex', profile_name: 'profile' });
    const valid = { content: { kind: 'icon', iconId: 'cat' } };
    const invalidAppearances = [null, { backgroundColor: '#abc' }, { backgroundColor: '#12345g' },
      { backgroundColor: '#11223344' }, { backgroundColor: '#123456\n' },
      { content: { kind: 'text', text: '' } }, { content: { kind: 'text', text: '\u{1F98A}AB' } },
      { content: { kind: 'text', text: '\uD800' } }, { content: { kind: 'icon', iconId: 'unknown' } },
      { content: { kind: 'emoji', text: 'A' } }, { ...valid, token: 'fixture-secret' }];
    const invalidMaps = [null, [], { '__invalid_key__': valid }, { '[ "/runner","codex","profile"]': valid },
      { '["C:/RUNNER","codex","profile"]': valid }, { '["/runner","","profile"]': valid },
      ...invalidAppearances.map(appearance => ({ [key]: appearance }))];
    const protectedRecords = invalidMaps.map(accountAvatars => {
      const raw = JSON.stringify({ ...defaults, theme: 'black', accountAvatars }, null, 2);
      localStorage.setItem(hubPreferencesKey, raw);
      const store = new HubPreferences();
      const invalid = store.issue?.key === 'preferences.invalid' && store.value.theme === 'light';
      store.saveAccountAvatar(key, valid);
      store.resetAccountAvatar(key);
      store.update({ language: 'ko' });
      return invalid && localStorage.getItem(hubPreferencesKey) === raw;
    });
    localStorage.setItem(hubPreferencesKey, JSON.stringify(defaults));
    const store = new HubPreferences();
    const raw = localStorage.getItem(hubPreferencesKey);
    for (const appearance of invalidAppearances) store.saveAccountAvatar(key, appearance);
    store.saveAccountAvatar('invalid', valid);
    store.update({ accountAvatars: { [key]: { content: { kind: 'text', text: 'ABC' } } } });
    return { protectedRecords: protectedRecords.every(Boolean),
      rejectedWrites: localStorage.getItem(hubPreferencesKey) === raw && store.value.accountAvatars === undefined };
  }, defaults);
  expect(result).toEqual({ protectedRecords: true, rejectedWrites: true });
});

test('user language and theme changes restore together in a fresh page', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await page.getByRole('button', { name: '블랙', exact: true }).click();
  const restored = await context.newPage();
  await restored.goto('/');
  await expect(restored.getByRole('combobox', { name: '언어', exact: true })).toHaveValue('ko');
  await expect(restored.getByRole('button', { name: '블랙', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await restored.evaluate(key => JSON.parse(localStorage.getItem(key)), key)).toEqual({ ...defaults, language: 'ko', theme: 'black' });
  await restored.close();
});

test('Close Button Behavior is unavailable outside Windows Tauri', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' });
  });
  await page.goto('/tests/fixtures/hub.html');
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'close-behavior')).toHaveCount(0);
});

test('a missing runtime Korean key falls back to English without breaking other translated controls', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  await page.locator('[data-runner-id="first"] .nav-row').click();
  await page.evaluate(async () => {
    const { i18n } = await import('/src/hub/i18n.ts');
    delete i18n.getResourceBundle('ko', 'translation').workspace.previewDisconnected;
  });
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(page.locator('.empty-note')).toHaveText('No connected process for this preview row.');
  await expect(page.getByRole('textbox', { name: 'Runner 지시문', exact: true })).toBeVisible();
});

test('missing preferences start in English independently of browser language and do not save drafts', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('en');
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('private unsaved path');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  await expect(page.getByRole('combobox', { name: /assignment policy/i })).toHaveCount(0);
});

test('desktop notification popup settings restore and default within version 1 preferences', async ({ page }) => {
  const legacy = { ...defaults, notificationSounds: { workCompleted: 'Chime.wav', workInterrupted: 'Alert.wav', userRequest: null } };
  await seed(page, JSON.stringify(legacy));
  await page.goto('/');
  const result = await page.evaluate(async key => {
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    const preferences = new HubPreferences();
    const snapshot = store => ({ enabled: store.desktopNotificationPopups, display: store.desktopNotificationDisplay,
      sound: store.notificationSoundsEnabled,
      copyRevision: store.desktopWorkCopyRevision, activateHub: store.desktopWorkActivateHub, issue: store.issue });
    const before = snapshot(preferences);
    preferences.setDesktopNotificationPopups(false);
    preferences.update({ desktopWorkDisplay: 2, notificationSoundsEnabled: false });
    preferences.update({ desktopWorkCopyRevision: true });
    const copyOnly = snapshot(new HubPreferences());
    preferences.update({ desktopWorkActivateHub: false });
    const persisted = JSON.parse(localStorage.getItem(key));
    const restored = snapshot(new HubPreferences());
    preferences.update({ desktopWorkCopyRevision: 'false', desktopWorkActivateHub: 1, notificationSoundsEnabled: 'true' });
    const rejected = snapshot(preferences);
    preferences.update({ desktopWorkPopups: true, desktopWorkDisplay: null, notificationSoundsEnabled: true,
      desktopWorkCopyRevision: false, desktopWorkActivateHub: true });
    const reset = snapshot(new HubPreferences());
    preferences.saveNotificationSound('workInterrupted', 'Runner.wav');
    preferences.saveNotificationSound('workloadFailed', null);
    const independentSounds = new HubPreferences().notificationSounds;
    localStorage.removeItem(key);
    const fresh = snapshot(new HubPreferences());
    const malformed = ['desktopWorkCopyRevision', 'desktopWorkActivateHub', 'notificationSoundsEnabled'].map(field => {
      localStorage.setItem(key, JSON.stringify({ ...persisted, [field]: null }));
      return !!new HubPreferences().issue;
    });
    return { fresh, before, copyOnly, persisted, restored, rejected, reset, malformed, independentSounds };
  }, key);
  expect(result.before).toEqual({ enabled: false, sound: true, display: null, copyRevision: false, activateHub: true, issue: '' });
  expect(result.fresh).toEqual(result.before);
  expect(result.copyOnly).toEqual({ ...result.before, enabled: false, sound: false, display: 2, copyRevision: true });
  expect(result.persisted).toEqual({ ...legacy, desktopWorkPopups: false, desktopWorkDisplay: 2, notificationSoundsEnabled: false,
    notificationSounds: { ...legacy.notificationSounds, workloadCompleted: 'Chime.wav',
      workloadFailed: 'Alert.wav', projectCompleted: 'Chime.wav', projectRequest: null, projectFailed: 'Alert.wav' },
    desktopWorkCopyRevision: true, desktopWorkActivateHub: false });
  expect(result.restored).toEqual({ ...result.copyOnly, activateHub: false });
  expect(result.rejected).toEqual(result.restored);
  expect(result.reset).toEqual({ ...result.before, enabled: true });
  expect(result.malformed).toEqual([true, true, true]);
  expect(result.independentSounds).toEqual({ workCompleted: 'Chime.wav', userRequest: null, workInterrupted: 'Runner.wav',
    workloadCompleted: 'Chime.wav', workloadFailed: null, projectCompleted: 'Chime.wav', projectRequest: null, projectFailed: 'Alert.wav' });
});
test('saved Korean is ready for the first rendered shell and survives a new page', async ({ page, context }, testInfo) => {
  await seed(page, JSON.stringify({ ...defaults, language: 'ko', theme: 'black' }));
  await page.addInitScript(() => {
    window.__renderedShells = [];
    new MutationObserver(() => {
      const shell = document.querySelector('.installation-setup #hub-dialog-title');
      if (shell) window.__renderedShells.push({ language: document.documentElement.lang, text: shell.textContent });
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: '언어', exact: true })).toHaveValue('ko');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  expect(await page.evaluate(() => window.__renderedShells.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__renderedShells.every(shell => shell.language === 'ko'
    && shell.text === 'AgentRunner 연결하기'))).toBe(true);
  await page.getByRole('combobox', { name: '언어', exact: true }).selectOption('en');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  const next = await context.newPage();
  await next.goto('/');
  await expect(next.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('en');
  await expect(next.locator('.hub')).toHaveAttribute('data-theme', 'light');
  expect(await next.evaluate(key => JSON.parse(localStorage.getItem(key)), key)).toEqual({ ...defaults, notificationSounds: defaultSounds });
  await testInfo.attach('korean-cold-start', { body: await page.screenshot(), contentType: 'image/png' });
  await next.close();
});
for (const { group, entry, taller } of [
  { group: 'settings', entry: 'notification-sounds', taller: 'flyout' },
  { group: 'view', entry: 'terminal-theme', taller: 'parent' },
  { group: 'settings', entry: 'language', taller: 'parent' },
]) {
  test(`application menu panels size independently for ${entry} in Korean/Black`, async ({ page }) => {
    await seed(page, JSON.stringify({ ...defaults, language: 'ko', theme: 'black' }));
    await page.goto('/tests/fixtures/hub.html');
    await openAppEntry(page, group, entry);

    const parent = page.locator('#application-menu-panel');
    const flyout = page.locator('#application-menu-flyout');
    await expect(parent).toBeVisible();
    await expect(flyout).toBeVisible();
    await expect(appItem(page, 'back')).toHaveCount(0);
    const parentBox = await parent.boundingBox();
    const flyoutBox = await flyout.boundingBox();
    expect(parentBox.y).toBeCloseTo(flyoutBox.y);
    const heightDifference = flyoutBox.height - parentBox.height;
    if (taller) expect(taller === 'flyout' ? heightDifference : -heightDifference).toBeGreaterThan(0);
    else expect(heightDifference).toBeCloseTo(0);
  });
}

for (const { group, entry, shorter } of [
  { group: 'settings', entry: 'notification-sounds', shorter: 'parent' },
  { group: 'settings', entry: 'language', shorter: 'flyout' },
]) {
  test(`application menu dismisses from the gap below the ${shorter} panel`, async ({ page }) => {
    await seed(page, JSON.stringify({ ...defaults, language: 'ko', theme: 'black' }));
    await page.goto('/tests/fixtures/hub.html');
    await openAppEntry(page, group, entry);

    const parent = page.locator('#application-menu-panel');
    const flyout = page.locator('#application-menu-flyout');
    const shortBox = await (shorter === 'parent' ? parent : flyout).boundingBox();
    const tallBox = await (shorter === 'parent' ? flyout : parent).boundingBox();
    const shortBottom = shortBox.y + shortBox.height;
    const tallBottom = tallBox.y + tallBox.height;
    expect(tallBottom).toBeGreaterThan(shortBottom);
    const x = shortBox.x + shortBox.width / 2;
    const y = (shortBottom + tallBottom) / 2;
    await page.mouse.click(x, y);

    await expect(parent.or(flyout)).toHaveCount(0);
    await expect(appTrigger(page, group)).toBeFocused();
  });
}

test('application menu consumes one outside click and restores workspace interaction', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'language');

  const container = page.locator('.application-menu-panels');
  const composer = page.locator('.composer textarea');
  const menuBox = await container.boundingBox();
  const composerBox = await composer.boundingBox();
  const x = composerBox.x + composerBox.width / 2;
  const y = composerBox.y + composerBox.height / 2;
  expect(y).toBeGreaterThan(menuBox.y + menuBox.height);
  await composer.evaluate(element => {
    element.addEventListener('click', () => { element.dataset.clicked = 'true'; }, { once: true });
  });

  await page.mouse.click(x, y);
  await expect(page.locator('#application-menu-panel, #application-menu-flyout')).toHaveCount(0);
  await expect(appTrigger(page, 'settings')).toBeFocused();
  await expect(composer).not.toHaveAttribute('data-clicked');

  await page.mouse.click(x, y);
  await expect(composer).toHaveAttribute('data-clicked', 'true');
  await expect(composer).toBeFocused();
});

test('application menu groups the same 24 commands in Korean at both widths', async ({ page }) => {
  await seed(page, JSON.stringify(defaults));
  await page.addInitScript(installRunnerTransport, {});
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' }));
  await page.goto('/');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const groups = {
    runner: ['러너 설치 경로', '|', '러너 배정 방식', '외부 러너 수', '|', '예비·외부 러너 재시작', '전체 러너 재시작'],
    project: ['프로젝트 관리', '|', '새 프로젝트', '기존 프로젝트 연결', '프로젝트 연결 해제'],
    view: ['도메인 표시 방식', '|', '앱 테마', '터미널 테마'],
    tools: ['작업 관리', '프로세스 관리', '|', '비디오 편집기'],
    settings: ['언어', '단축키 설정', '|', '닫기 버튼 동작', '러너 탭 닫기 전 확인', '|', '알림 팝업', '알림음', '|',
      '허브 로그 보관 일수', '러너 페이지 보관 수'],
    help: ['파일 미리 보기 안내'],
  };
  const panel = page.locator('#application-menu-panel');
  const labels = () => panel.locator(':scope > *').evaluateAll(rows => rows.map(row =>
    row.getAttribute('role') === 'separator' ? '|' : row.getAttribute('aria-label')));
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 300 });
    if (width === 400) {
      await appTrigger(page, 'compact').click();
      expect(await labels()).toEqual(['러너', '프로젝트', '보기', '도구', '설정', '도움말']);
      await page.keyboard.press('Escape');
    }
    for (const [group, expected] of Object.entries(groups)) {
      await openAppMenu(page, group);
      expect(await labels()).toEqual(expected);
      if (group === 'runner') {
        await appItem(page, 'allocation').press('ArrowRight');
        expect(await labels()).toEqual(['항상 새 러너 생성', '동일 모드의 유휴 러너 재사용', '모든 모드의 유휴 러너 재사용']);
        await page.keyboard.press('ArrowLeft');
      } else if (group === 'settings') {
        await page.keyboard.press('End');
        await expect(appItem(page, 'page-retention')).toBeFocused();
        await expect(appItem(page, 'page-retention')).toBeInViewport({ ratio: 1 });
      }
      await page.keyboard.press('Tab');
    }
  }
});

test('application menu follows the active trigger during pointer and keyboard navigation', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const parent = page.locator('#application-menu-panel');
  const view = appTrigger(page, 'view');
  const settings = appTrigger(page, 'settings');
  await view.click();
  await expect(appItem(page, 'domain')).toBeFocused();
  expect((await parent.boundingBox()).x).toBeCloseTo((await view.boundingBox()).x, 0);
  await settings.hover();
  await expect(appItem(page, 'language')).toBeFocused();
  expect((await parent.boundingBox()).x).toBeCloseTo((await settings.boundingBox()).x, 0);
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'workloads')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'domain')).toBeFocused();
  expect((await parent.boundingBox()).x).toBeCloseTo((await view.boundingBox()).x, 0);
  await page.keyboard.press('Escape');
  await expect(parent).toHaveCount(0);
  await expect(view).toBeFocused();
});

test('application menu fits an open flyout after resize', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'notification-sounds');
  await page.setViewportSize({ width: 560, height: 220 });
  const parent = page.locator('#application-menu-panel');
  const flyout = page.locator('#application-menu-flyout');
  await expect.poll(async () => (await flyout.boundingBox()).x + (await flyout.boundingBox()).width)
    .toBeLessThanOrEqual(561);
  const parentBox = await parent.boundingBox();
  const flyoutBox = await flyout.boundingBox();
  expect(parentBox.x).toBeGreaterThanOrEqual(0);
  expect(parentBox.x).toBeLessThan((await appTrigger(page, 'settings').boundingBox()).x);
  expect(parentBox.x + parentBox.width).toBeCloseTo(flyoutBox.x, 0);
  expect(parentBox.y).toBeCloseTo(flyoutBox.y, 0);
  for (const panel of [parent, flyout]) {
    const { y, height } = await panel.boundingBox();
    expect(y + height).toBeLessThanOrEqual(220);
    await expect(panel).toHaveCSS('overflow-y', 'auto');
  }
  expect(await flyout.evaluate(panel => { panel.scrollTop = panel.scrollHeight; return panel.scrollTop; })).toBeGreaterThan(0);
  await page.locator('.application-menu-shield').click({ position: { x: 5, y: 210 } });
  await expect(flyout).toHaveCount(0);
});

test('application menu retains compact pointer and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 550 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await page.goto('/tests/fixtures/hub.html');
  const compact = appTrigger(page, 'compact');
  const parent = page.locator('#application-menu-panel');
  await expect(appTrigger(page, 'view')).toBeHidden();
  await compact.click();
  await appItem(page, 'view').click();
  await appItem(page, 'theme').click();
  await expect(appItem(page, 'light')).toBeFocused();
  await expect(page.locator('#application-menu-flyout')).toHaveCount(0);
  await appItem(page, 'black').click();
  await expect(appItem(page, 'black')).toBeChecked();
  await expect(appItem(page, 'black')).toBeFocused();
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(appItem(page, 'light')).toBeChecked();
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'light');
  const box = await parent.boundingBox();
  expect(box.x).toBeCloseTo(8, 0);
  expect(box.x + box.width).toBeLessThanOrEqual(400);
  for (let depth = 0; depth < 3; depth++) await page.keyboard.press('Escape');
  await expect(compact).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(appItem(page, 'runner')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(appItem(page, 'installation')).toBeFocused();
  await expect(appItem(page, 'back')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'runner')).toBeFocused();
  await appItem(page, 'tools').click();
  await expect(appItem(page, 'workloads')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('ArrowLeft');
  await appItem(page, 'settings').click();
  await appItem(page, 'notification-sounds').press('ArrowRight');
  await expect(appItem(page, 'notification-sounds-enabled')).toBeFocused();
  await expect(appItem(page, 'userRequest')).toBeVisible();
  await expect(appItem(page, 'back')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(appItem(page, 'notification-sounds')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(appItem(page, 'settings')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(parent).toHaveCount(0);
  await expect(compact).toBeFocused();
});

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(language + '/' + theme + ' language changes preserve selection, draft, keyboard access and layout', async ({ page }, testInfo) => {
    await seed(page, JSON.stringify({ ...defaults, language, theme }));
    await page.goto('/tests/fixtures/hub.html');
    await page.locator('[data-runner-id="second"] .nav-row').click();
    const title = await page.locator('[data-runner-id="second"] .runner-name').textContent();
    await chooseAppPreference(page, 'settings', 'language', language === 'en' ? 'ko' : 'en');
    await expect(page.locator('[data-runner-id="second"] .nav-row')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-runner-id="second"] .runner-name')).toHaveText(title);
    await expect(page.locator('.workspace-header')).toHaveCount(0);
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    const name = language === 'en' ? 'Runner instructions' : 'Runner 지시문';
    await expect(page.getByRole('textbox', { name, exact: true })).toBeDisabled();
    for (const width of [1400, 1000, 760, 626]) {
      await page.setViewportSize({ width, height: width === 626 ? 450 : 700 });
      await expect(page.getByRole('textbox', { name, exact: true })).toBeInViewport();
      await expect(appTrigger(page, 'settings')).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await page.locator('.output').boundingBox()).height).toBeGreaterThan(90);
      await testInfo.attach(language + '-' + theme + '-' + width, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const composer = page.getByRole('textbox', { name: language === 'en' ? 'Single Entry instructions' : 'Single Entry 지시문', exact: true });
    await composer.fill('keep this draft /status 안녕');
    const nextLanguage = language === 'en' ? 'ko' : 'en';
    await openAppEntry(page, 'settings', 'language');
    await appItem(page, nextLanguage).click();
    await expect(composer).toHaveCount(0);
    await expect(page.locator('.composer textarea')).toHaveValue('keep this draft /status 안녕');
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', theme);
    await expect(appItem(page, nextLanguage)).toBeChecked();
    await expect(appItem(page, nextLanguage)).toBeFocused();
    await expect(appItem(page, 'language').locator('.menu-value')).toHaveText(nextLanguage === 'ko' ? '한국어' : 'English');
    await page.keyboard.press('Escape');
    await expect(appItem(page, 'language')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(appTrigger(page, 'settings')).toBeFocused();
  });
}
async function moveTo(page, locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 16 });
}

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(`application menu hover keeps click and explicit activation ${language}/${theme}`, async ({ page }) => {
    const saved = JSON.stringify({ ...defaults, language, theme });
    await seed(page, saved);
    if (theme === 'black') await page.setViewportSize({ width: 626, height: 450 });
    await page.goto('/tests/fixtures/hub.html');
    const parent = page.locator('#application-menu-panel');
    const flyout = page.locator('#application-menu-flyout');
    const dialogs = page.locator('dialog[open], .retention-popover');
    const item = id => appItem(page, id);
    const trigger = id => appTrigger(page, id);
    const storedPreferences = () => page.evaluate(key => localStorage.getItem(key), key);
    async function clickBranch(id, choice) {
      for (let click = 0; click < 2; click++) {
        await item(id).click();
        await expect(parent.locator(`[data-menu-item="${id}"]`)).toHaveAttribute('aria-expanded', 'true');
        await expect(flyout.locator(`[data-menu-item="${choice}"]`)).toBeVisible();
        expect(await storedPreferences()).toBe(saved);
      }
    }
    async function leaveMenu() {
      await page.mouse.move(-1, 0);
      await page.clock.runFor(250);
      await expect(parent).toBeVisible();
    }
    async function enterPanel(id, row) {
      const button = await trigger(id).boundingBox();
      const panel = await parent.boundingBox();
      await page.mouse.move(button.x + button.width / 2, panel.y + 2, { steps: 8 });
      await moveTo(page, item(row));
    }
    async function enterFlyout(row, choice) {
      const branch = await item(row).boundingBox();
      const child = await flyout.boundingBox();
      const edge = branch.x + branch.width;
      const y = branch.y + branch.height / 2;
      expect(child.x).toBeGreaterThan(edge);
      const paddingX = (edge + child.x) / 2;
      expect(await parent.evaluate((panel, { x, y }) => document.elementFromPoint(x, y) === panel,
        { x: paddingX, y })).toBe(true);
      await page.mouse.move(paddingX, y, { steps: 16 });
      await expect(item(row)).toHaveAttribute('aria-expanded', 'true');
      await expect(flyout).toBeVisible();
      await page.mouse.move(child.x + 4, y, { steps: 4 });
      await moveTo(page, item(choice));
      await expect(item(row)).toHaveAttribute('aria-expanded', 'true');
      expect(await item(choice).evaluate(element => element.matches(':hover'))).toBe(true);
    }

    for (const id of ['runner', 'view', 'settings', 'help']) await moveTo(page, trigger(id));
    await expect(parent).toHaveCount(0);
    await page.clock.install();
    await trigger('runner').click();
    await expect(parent.locator('[data-menu-item="allocation"]')).toBeVisible();
    await enterPanel('runner', 'installation');
    await expect(dialogs).toHaveCount(0);
    await leaveMenu();
    await expect(flyout).toHaveCount(0);
    await item('allocation').hover();
    await expect(item('allocation')).toHaveAttribute('aria-expanded', 'true');
    await clickBranch('allocation', 'reuse-idle');
    await enterFlyout('allocation', 'reuse-idle');
    await leaveMenu();
    await expect(flyout).toBeVisible();
    await expect(item('reuse-idle')).not.toBeChecked();
    expect(await storedPreferences()).toBe(saved);

    await moveTo(page, trigger('view'));
    await expect(item('allocation')).toHaveCount(0);
    await expect(flyout).toHaveCount(0);
    await enterPanel('view', 'theme');
    await expect(flyout.locator('[data-menu-item="black"]')).toBeVisible();
    await clickBranch('theme', 'black');
    await moveTo(page, item('terminal-theme'));
    await expect(item('terminal-theme')).toHaveAttribute('aria-expanded', 'true');
    await expect(flyout.locator('[data-menu-item="black"]')).toHaveCount(0);
    await clickBranch('terminal-theme', 'follow');
    await moveTo(page, item('domain'));
    await expect(flyout.locator('[data-menu-item="run-mode"]')).toBeVisible();
    await clickBranch('domain', 'run-mode');
    const panelBox = await parent.boundingBox();
    await page.mouse.move(panelBox.x + 2, panelBox.y + 2);
    await expect(item('domain')).toHaveAttribute('aria-expanded', 'true');
    await expect(parent).toBeVisible();

    await moveTo(page, trigger('settings'));
    await expect(item('domain')).toHaveCount(0);
    await enterPanel('settings', 'language');
    await expect(flyout.locator('[data-menu-item="ko"]')).toBeVisible();
    await clickBranch('language', 'ko');
    await moveTo(page, item('retention'));
    await expect(flyout).toHaveCount(0);
    await expect(dialogs).toHaveCount(0);
    await expect(item('notification-sounds')).toBeVisible();
    await moveTo(page, item('notification-sounds'));
    await clickBranch('notification-sounds', 'open-sound-folder');
    await enterFlyout('notification-sounds', 'userRequest');
    await expect(item('notification-sounds')).toHaveAttribute('aria-expanded', 'true');
    await expect(dialogs).toHaveCount(0);
    expect(await storedPreferences()).toBe(saved);
    await page.keyboard.press('Escape');
    await expect(item('notification-sounds')).toBeFocused();
    await expect(flyout).toHaveCount(0);
    await item('notification-sounds').hover();
    await expect(flyout).toBeVisible();
    await page.mouse.click(5, 200);
    await expect(parent).toHaveCount(0);
    await expect(trigger('settings')).toBeFocused();
    await expect(flyout).toHaveCount(0);

    await trigger('runner').click();
    await moveTo(page, trigger('help'));
    await enterPanel('help', 'preview');
    await expect(dialogs).toHaveCount(0);
    await item('preview').click();
    await expect(page.locator('.preview-help[open]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger('help')).toBeFocused();

    await trigger('runner').click();
    await enterPanel('runner', 'allocation');
    await enterFlyout('allocation', 'reuse-idle');
    await item('reuse-idle').click();
    await expect(flyout).toBeVisible();
    await expect(item('reuse-idle')).toBeChecked();
    await moveTo(page, trigger('settings'));
    await moveTo(page, item('removal'));
    await expect(item('removal')).toBeChecked();
    await item('removal').click();
    await expect(item('removal')).not.toBeChecked();
    expect(JSON.parse(await storedPreferences()).confirmRunnerRemoval).toBe(false);
    await leaveMenu();
    await page.mouse.click(5, 200);
    await expect(parent).toHaveCount(0);
    await expect(trigger('settings')).toBeFocused();
  });

  test(`application menu keyboard and preview presentation ${language}/${theme}`, async ({ page }, info) => {
    await seed(page, JSON.stringify({ ...defaults, language, theme }));
    await page.goto('/tests/fixtures/hub.html');
    const nav = page.locator('.application-menu');
    const names = language === 'en' ? ['Runner', 'Project', 'View', 'Tools', 'Settings', 'Help']
      : ['러너', '프로젝트', '보기', '도구', '설정', '도움말'];
    await expect(nav.locator('.application-menu-trigger:visible')).toHaveText(names);
    await appTrigger(page, 'runner').focus();
    await page.keyboard.press('ArrowRight');
    await expect(appTrigger(page, 'project')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(appTrigger(page, 'view')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(appTrigger(page, 'tools')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
    await expect(appItem(page, 'domain')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(appItem(page, 'theme')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(appItem(page, theme)).toBeFocused();
    await expect(appItem(page, theme)).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(appItem(page, theme)).toBeFocused();
    await expect(appItem(page, theme)).toBeChecked();
    await page.keyboard.press('ArrowLeft');
    await expect(appItem(page, 'theme')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(appTrigger(page, 'view')).toBeFocused();
    await openAppEntry(page, 'help', 'preview');
    const guide = page.locator('.preview-help[open]');
    expect((await guide.boundingBox()).width).toBe(500);
    await info.attach('normal-guide', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(appTrigger(page, 'help')).toBeFocused();
    await page.setViewportSize({ width: 360, height: 540 });
    await expect(nav.locator('.application-menu-trigger:visible')).toHaveCount(1);
    await openAppMenu(page, 'runner');
    const panel = nav.getByRole('menu');
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThan(0);
    expect(box.x + box.width).toBeLessThan(360);
    await expect(appItem(page, 'installation').locator('.menu-value')).not.toBeEmpty();
    await info.attach('compact-runner-menu', { body: await page.screenshot(), contentType: 'image/png' });
    const composer = await page.locator('.composer textarea').boundingBox();
    expect(composer.y + composer.height).toBeGreaterThan(box.y + box.height);
    await page.mouse.click(composer.x + 5, composer.y + composer.height - 5);
    await expect(panel).toHaveCount(0);
    await expect(appTrigger(page, 'compact')).toBeFocused();
    await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
    await openAppEntry(page, 'help', 'preview');
    await expect(guide.getByRole('heading').first()).toHaveText(language === 'en' ? 'File Preview Guide' : '파일 미리 보기 안내');
    const narrow = await guide.boundingBox();
    expect(narrow.x).toBeGreaterThan(0);
    expect(narrow.x + narrow.width).toBeLessThan(360);
    await info.attach('compact-guide', { body: await page.screenshot(), contentType: 'image/png' });
    await guide.locator('.settings-close').click();
    await expect(appTrigger(page, 'compact')).toBeFocused();
  });

  test('shortcuts settings preserve preferences and accessible capture in ' + language + '/' + theme, async ({ page }, info) => {
    await seed(page, JSON.stringify({ ...defaults, language, theme, singleEntry: { runMode: 'task-run' } }));
    await page.goto('/tests/fixtures/hub.html');
    await openAppEntry(page, 'settings', 'shortcuts');
    const dialog = page.getByRole('dialog'), buttons = dialog.locator('.shortcut-row button');
    await buttons.nth(0).click(); await page.keyboard.press('Alt+Enter');
    await buttons.nth(1).click(); await page.keyboard.press('Alt+Home');
    await buttons.nth(2).click(); await page.keyboard.press('Alt+2');
    await info.attach('shortcuts-' + language + '-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.locator('.composer-actions button').last().click();
    await expect(appTrigger(page, 'settings')).toBeFocused();
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    expect(saved).toEqual({ ...defaults, language, theme, singleEntry: { runMode: 'task-run' }, notificationSounds: defaultSounds,
      shortcuts: { assign: 'Alt+Enter', entry: 'Alt+Home', ...addedKeys, runner: 'Alt+Digit' } });
    await page.reload(); await openAppEntry(page, 'settings', 'shortcuts');
    await expect(buttons.nth(0)).toHaveText('Alt+Enter'); await expect(buttons.nth(1)).toHaveText('Alt+Home');
    await expect(buttons.nth(2)).toContainText('Alt+1–9');
    await dialog.locator('.composer-actions button').first().click();
    await expect(buttons.nth(1)).toHaveText('Ctrl+0');
    await dialog.locator('.composer-actions button').last().click();
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).shortcuts, key)).toEqual({
      assign: 'Enter', entry: 'Ctrl+0', ...addedKeys, runner: 'Ctrl+Digit' });
  });
}
for (const language of ['en', 'ko']) {
  test('shortcuts name reserved editing commands in ' + language, async ({ page }, info) => {
    const ko = language === 'ko';
    await seed(page, JSON.stringify({ ...defaults, language, theme: ko ? 'black' : 'light' }));
    await page.goto('/tests/fixtures/hub.html');
    await openAppEntry(page, 'settings', 'shortcuts');
    await page.setViewportSize({ width: 360, height: 500 });
    const dialog = page.locator('.shortcut-settings');
    const row = dialog.locator('[data-action=duplicate]');
    const button = row.getByRole('button'), alert = row.getByRole('alert');
    const save = dialog.locator('button[data-hub-primary]');
    await button.click();
    for (const [key, enName, koName] of [
      ['a', 'Select All', '전체 선택'], ['c', 'Copy', '복사'], ['x', 'Cut', '잘라내기'],
      ['v', 'Paste', '붙여넣기'], ['y', 'Redo', '다시 실행'], ['z', 'Undo', '실행 취소'],
    ]) {
      await page.keyboard.press('Control+' + key);
      await expect(alert).toHaveText(ko ? '‘' + koName + '’ 명령에 예약된 단축키입니다. 다른 키를 누르세요.'
        : 'Reserved for ' + enName + '. Press another key.');
      await expect(alert).toBeInViewport();
      await expect(save).toBeDisabled();
      if (key === 'a') await info.attach('reserved-' + language, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.keyboard.press('Escape');
    await expect(alert).toHaveCount(0);
    await expect(button).toHaveText('Ctrl+D');
    await expect(save).toBeEnabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+c');
    await expect(alert).toContainText(ko ? '복사' : 'Copy');
    await page.keyboard.press('q');
    await expect(alert).toContainText(ko ? '기능 키' : 'function key');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Alt+k');
    await expect(button).toHaveText('Alt+K');
    await expect(alert).toHaveCount(0);
    await expect(save).toBeEnabled();
    for (const [key, name] of [['z', ko ? '다시 실행' : 'Redo'], ['v', ko ? '서식 없이 붙여넣기' : 'Paste as Plain Text']]) {
      await button.click();
      await page.keyboard.press('Control+Shift+' + key);
      await expect(alert).toContainText(name);
      await expect(save).toBeDisabled();
    }
  });
}

test('shortcuts show held and restricted legacy keys without rewriting them', async ({ page }, info) => {
  const raw = JSON.stringify({ ...defaults, shortcuts: { assign: 'Ctrl+D', entry: 'F2', runner: 'Ctrl+Digit' } });
  await seed(page, raw);
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'shortcuts');
  const dialog = page.locator('.shortcut-settings');
  const rename = dialog.locator('[data-action=rename]');
  await expect(rename.locator('.shortcut-reason')).toContainText('F2 · Used by Go to Single Entry');
  await expect(dialog.locator('[data-action=duplicate] .shortcut-reason')).toContainText('Ctrl+D · Used by Assign instruction');
  await expect(dialog.locator('button[data-hub-primary]')).toBeEnabled();
  await rename.scrollIntoViewIfNeeded();
  await info.attach('held', { body: await dialog.screenshot(), contentType: 'image/png' });
  await dialog.locator('[data-action=entry] button').click();
  await page.keyboard.press('Control+Shift+Home');
  await expect(rename.locator('kbd')).toHaveText('F2');
  await expect(dialog.locator('[data-action=entry] small')).toHaveText('Outside editors');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
});

test('shortcuts keyboard editing, conflict recovery and pinned controls', async ({ page }, info) => {
  await seed(page, JSON.stringify({ ...defaults, language: 'ko', theme: 'black' }));
  await page.goto('/tests/fixtures/hub.html');
  const open = () => openAppEntry(page, 'settings', 'shortcuts');
  const press = chord => page.keyboard.press(chord);
  const dialog = page.locator('.shortcut-settings');
  const rows = dialog.locator('.shortcut-row');
  const buttons = rows.locator('button');
  const close = dialog.locator('.settings-close');
  const footer = dialog.locator('.composer-actions');
  const save = footer.locator('button').last();
  const shot = async name => info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  await open();
  await expect(dialog.locator('h2')).toHaveText(['지시문 입력', '탭 이동', '탭 관리', '북마크']);
  expect(await rows.evaluateAll(items => items.map(item => item.dataset.action))).toEqual([
    'send', 'newline', 'brief', 'assign', 'entry', 'runner', 'next', 'previous', 'nextTab',
    'previousTab', 'lastRunner', 'duplicate', 'menu', 'rename', 'bookmark', 'openUrl',
  ]);
  await expect(buttons).toHaveCount(9);
  const right = await rows.evaluateAll(items => items.map(item => [...item.querySelectorAll('kbd')].at(-1).getBoundingClientRect().right));
  expect(Math.max(...right) - Math.min(...right)).toBeLessThan(1);
  await shot('initial');
  await press('Tab');
  await expect(close).toBeFocused();
  await press('Control+Tab');
  await expect(buttons.first()).toBeFocused();
  await press('Enter');
  await expect(save).toBeDisabled();
  await shot('capture');
  await press('Alt+Enter');
  await press('Tab');
  await press('Space');
  await press('Escape');
  await expect(buttons.first()).toHaveText('Alt+Enter');
  await press('Enter');
  await press('Control+2');
  await expect(rows.nth(4).getByRole('alert')).toContainText('번호로 러너 탭 이동');
  await expect(save).toBeDisabled();
  await shot('conflict');
  await press('Enter');
  await press('Control+Alt+Shift+PageDown');
  await expect(save).toBeEnabled();
  await page.setViewportSize({ width: 360, height: 500 });
  await buttons.nth(1).scrollIntoViewIfNeeded();
  const list = dialog.locator('.shortcut-list');
  expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await shot('narrow');
  const bounds = await footer.boundingBox();
  for (let i = 2; i < 9; i++) await press('Tab');
  await expect(buttons.last()).toBeFocused();
  await expect(buttons.last()).toBeInViewport();
  expect(await footer.boundingBox()).toEqual(bounds);
  await expect(close).toBeInViewport();
  await shot('bottom');
  await press('Tab');
  await press('Enter');
  await expect(buttons.first()).toHaveText('Enter');
  await press('Tab');
  await press('Enter');
  await expect(dialog).toHaveCount(0);
  await open();
  await press('Tab');
  await press('Tab');
  await press('Enter');
  await press('Alt+Enter');
  await press('Shift+Tab');
  await press('Enter');
  await expect(dialog).toHaveCount(0);
  await open();
  await expect(buttons.first()).toHaveText('Enter');
  await press('Tab');
  await press('Shift+Tab');
  await expect(save).toBeFocused();
  await press('Enter');
  await expect(dialog).toHaveCount(0);
});

test('shortcuts capture modified Tab, keep focus travel and restore both directions', async ({ page }) => {
  await seed(page, JSON.stringify({ ...defaults, shortcuts: { assign: 'Alt+Enter', entry: 'Ctrl+D', runner: 'Alt+Digit' } }));
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'shortcuts');
  const buttons = page.locator('.shortcut-row button'), save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(buttons).toHaveCount(9);
  await expect(buttons.nth(5)).toHaveText('Unassigned (conflict)');
  await buttons.nth(3).click();
  await page.keyboard.press('Escape');
  await expect(buttons.nth(3)).toHaveAttribute('aria-pressed', 'false');
  await expect(buttons.nth(3)).toHaveText('Ctrl+Tab');
  await buttons.nth(3).click();
  await page.keyboard.press('Tab'); await expect(buttons.nth(4)).toBeFocused();
  await page.keyboard.press('Shift+Tab'); await expect(buttons.nth(3)).toBeFocused();
  await page.keyboard.press('Control+Shift+Tab'); await expect(save).toBeDisabled();
  await buttons.nth(4).click(); await page.keyboard.press('Control+Tab');
  await save.click(); await page.reload();
  await openAppEntry(page, 'settings', 'shortcuts');
  await expect(buttons.nth(3)).toHaveText('Ctrl+Shift+Tab');
  await expect(buttons.nth(4)).toHaveText('Ctrl+Tab');
  await expect(buttons.nth(5)).toHaveText('Unassigned (conflict)');
  await page.getByRole('button', { name: 'Restore defaults' }).click();
  await page.keyboard.press('Escape');
  await expect(buttons.first()).toBeHidden();
  await openAppEntry(page, 'settings', 'shortcuts');
  await expect(buttons.nth(1)).toHaveText('Ctrl+D');
  await expect(buttons.nth(5)).toHaveText('Unassigned (conflict)');
  await page.getByRole('button', { name: 'Restore defaults' }).click();
  await buttons.nth(1).click(); await page.keyboard.press('Control+d');
  await expect(save).toBeDisabled();
  await expect(page.getByRole('dialog').locator('[data-action=entry] [role=alert]')).toContainText('Duplicate Runner tab');
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).shortcuts.entry, key)).toBe('Ctrl+D');
});

test('shortcuts retain historical keys only on their original actions', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const failures = await page.evaluate(async () => {
    const { restoreShortcuts, projectShortcuts, defaultShortcuts } = await import('/src/hub/shortcuts.ts');
    const failures = [];
    function check(id, chord) {
      const saved = restoreShortcuts({ [id]: chord, runner: 'Alt+Digit', menu: 42 });
      const changed = { ...saved, menu: 'Alt+M' };
      if (saved[id] !== chord || saved.runner !== 'Alt+Digit' || saved.menu !== defaultShortcuts.menu
        || !projectShortcuts(saved, saved) || !projectShortcuts(changed, saved)
        || projectShortcuts({ ...defaultShortcuts, [id]: chord }, defaultShortcuts)) failures.push([id, chord]);
    }
    for (const chord of ['Ctrl+Shift+V', 'Ctrl+Shift+Z']) {
      check('assign', chord);
      check('entry', chord);
    }
    for (const chord of ['End', 'Shift+PageDown', 'Ctrl+ArrowLeft', 'Ctrl+Shift+ArrowRight']) check('assign', chord);
    for (const chord of ['F2', 'Alt+F2', 'Ctrl+F2', 'Ctrl+Alt+Shift+Meta+F2', 'Shift+F10', 'Alt+Shift+F10',
      'Ctrl+Shift+F', 'Ctrl+F', 'F3', 'Shift+F3']) check('entry', chord);
    return failures;
  });
  expect(failures).toEqual([]);
});

for (const entry of ['Alt+F2', 'Ctrl+F2', 'Ctrl+Shift+F', 'Ctrl+D']) {
  test('shortcuts preserve legacy assignment and ' + entry + ' across preference writes', async ({ page }) => {
    const shortcuts = { assign: 'Ctrl+ArrowLeft', entry, runner: 'Alt+Digit' };
    const raw = JSON.stringify({ ...defaults, shortcuts });
    const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    await seed(page, raw);
    await page.goto('/tests/fixtures/hub.html');
    const buttons = page.locator('.shortcut-row button');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const open = async () => {
      await openAppEntry(page, 'settings', 'shortcuts');
      await expect(buttons.first()).toHaveText(shortcuts.assign);
      await expect(buttons.nth(1)).toHaveText(entry);
      await expect(save).toBeEnabled();
    };
    await open();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
    await open();
    await save.click();
    await open();
    await buttons.nth(6).click();
    await page.keyboard.press('Alt+m');
    await save.click();
    expect((await read()).shortcuts).toMatchObject({ ...shortcuts, menu: 'Alt+M' });
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    expect(await read()).toMatchObject({ language: 'ko', shortcuts: { ...shortcuts, menu: 'Alt+M' } });
    await page.reload();
    await chooseAppPreference(page, 'settings', 'language', 'en');
    await open();
    await expect(buttons.nth(6)).toHaveText('Alt+M');
    await buttons.first().click();
    await page.keyboard.press('Alt+Enter');
    await save.click();
    await openAppEntry(page, 'settings', 'shortcuts');
    await buttons.first().click();
    await page.keyboard.press('Control+ArrowLeft');
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: 'Restore defaults' }).click();
    await save.click();
    expect((await read()).shortcuts).toEqual({ ...addedKeys, assign: 'Enter', entry: 'Ctrl+0', runner: 'Ctrl+Digit' });
  });
}

test('shortcuts resolve saved siblings first and reject overlapping edits', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const result = await page.evaluate(async () => {
    const { restoreShortcuts, projectShortcuts, defaultShortcuts } = await import('/src/hub/shortcuts.ts');
    const old = { assign: 'Enter', entry: 'Ctrl+0', runner: 'Ctrl+Digit' };
    const shifted = restoreShortcuts({ runner: 'Ctrl+Shift+Digit', next: 'Ctrl+Shift+9' });
    const { captureShortcut } = await import('/src/hub/shortcuts.ts');
    const key = new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: '(', code: 'Digit9' });
    if (shifted.runner !== captureShortcut(key, true) || shifted.next !== 'Ctrl+Tab') throw Error('Shifted family overlap');
    const conflicts = ['F2', 'Shift+F10', 'ArrowLeft', 'F3', 'Shift+F3', 'Ctrl+F', 'Ctrl+Shift+F', 'Ctrl+Shift+End', 'Ctrl+V',
      'Ctrl+Z', 'Shift+Enter', 'Ctrl+Enter', 'Ctrl+0', 'Ctrl+Tab', 'Tab', 'Shift+Tab',
      ...Array.from('123456789', digit => 'Ctrl+' + digit)];
    return {
      old: restoreShortcuts(old), fresh: restoreShortcuts(null),
      partial: restoreShortcuts({ assign: 'Ctrl+D', entry: 7, runner: 'Alt+Digit', menu: 'Alt+M' }),
      saved: restoreShortcuts({ assign: 'Ctrl+1', entry: 'Ctrl+B', runner: 'Alt+Digit' }),
      accepted: conflicts.filter(duplicate => projectShortcuts({ ...defaultShortcuts, duplicate })),
    };
  });
  const normal = { assign: 'Enter', entry: 'Ctrl+0', runner: 'Ctrl+Digit', ...addedKeys };
  expect(result).toEqual({ fresh: normal, old: normal, accepted: [],
    partial: { ...normal, assign: 'Ctrl+D', runner: 'Alt+Digit', duplicate: '', menu: 'Alt+M' },
    saved: { ...normal, assign: 'Ctrl+1', entry: 'Ctrl+B', runner: 'Alt+Digit', bookmark: '' } });
});

test('shortcuts scope the six defaults to the supported focus pairs', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const matrix = await page.evaluate(async () => {
    const { shortcutAction, restoreShortcuts } = await import('/src/hub/shortcuts.ts');
    const keys = restoreShortcuts(null);
    const host = document.createElement('div');
    document.body.append(host);
    host.innerHTML = '<div class="runner-row active"><button class="nav-row"></button></div>' +
      '<textarea data-instruction="true"></textarea><div data-runner-log-search><input></div>' +
      '<button class="nav-row single-entry"></button><button></button>';
    const inputs = [...host.querySelectorAll('button,textarea,input')];
    const read = (index, selected, bindings = keys, extra = {}) => {
      const node = inputs[index];
      node.focus();
      return ['d', 'M', 'b', 'B', 'Tab', 'Tab'].map((key, i) => {
        const event = new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: !!(i % 2), ...extra });
        node.dispatchEvent(event);
        return shortcutAction(event, bindings, selected) ?? '-';
      }).join(' ');
    };
    return [read(0, 'r'), read(1, 'r'), read(2, 'r'), read(3, null), read(1, null), read(4, null),
      read(1, 'r', keys, { isComposing: true }), read(1, 'r', keys, { keyCode: 229 }),
      read(0, 'r', restoreShortcuts({ entry: 'Ctrl+D' })),
      read(1, null, restoreShortcuts({ next: 'Ctrl+D', previous: 'Ctrl+Shift+M' }))];
  });
  const all = 'duplicate menu bookmark openUrl next previous', single = '- - bookmark openUrl next previous';
  const held = '- - - - - -';
  expect(matrix).toEqual([all, all, all, held, single, held, held, held, 'entry menu bookmark openUrl next previous',
    'next previous bookmark openUrl - -']);
});

for (const failure of ['write', 'concurrent', 'read']) {
  test('shortcuts save reports ' + failure + ' failure and protects the original', async ({ page }) => {
    const raw = JSON.stringify({ ...defaults, theme: 'black' });
    if (failure !== 'concurrent') await seed(page, raw);
    await page.goto('/tests/fixtures/hub.html');
    await page.locator('.application-menu').waitFor();
    await page.evaluate(({ key, raw, failure }) => {
      if (failure === 'concurrent') { localStorage.setItem(key, raw); return; }
      const method = failure === 'read' ? 'getItem' : 'setItem', original = Storage.prototype[method];
      Storage.prototype[method] = function(name, ...args) {
        if (name === key) {
          Storage.prototype[method] = original;
          throw new DOMException('shortcut fixture denied', 'SecurityError');
        }
        return original.call(this, name, ...args);
      };
    }, { key, raw, failure });
    await openAppEntry(page, 'settings', 'shortcuts');
    await page.locator('.shortcut-row button').first().click(); await page.keyboard.press('Alt+Enter');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const alert = page.getByRole('dialog').getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(failure === 'concurrent' ? 'another window' : 'shortcut fixture denied');
    if (failure !== 'concurrent') await expect(alert).toContainText('previous shortcuts are still active');
    for (const viewport of [{ width: 1250, height: 877 }, { width: 360, height: 500 }]) {
      await page.setViewportSize(viewport);
      const readableLines = await alert.evaluate(node => {
        const style = getComputedStyle(node);
        const height = node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        return Math.floor((height + 1) / parseFloat(style.lineHeight));
      });
      expect(readableLines).toBeGreaterThanOrEqual(viewport.width === 360 ? 2 : 1);
      await expect(page.getByRole('dialog').locator('.composer-actions')).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator('.shortcut-row button').first()).toHaveText('Alt+Enter');
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
    await page.keyboard.press('Escape');
    await openAppEntry(page, 'settings', 'shortcuts');
    await expect(page.locator('.shortcut-row button').first()).toHaveText('Enter');
  });
}
for (const entry of ['Home', 'Ctrl+Home', 'Ctrl+Shift+Home']) test('saved shortcut ' + entry + ' restores without rewriting unrelated or custom preferences', async ({ page }) => {
  const restoredEntry = entry === 'Ctrl+Shift+Home' ? entry : 'Ctrl+0';
  const raw = JSON.stringify({ ...defaults, theme: 'black', singleEntry: { runMode: 'issue-run' },
    shortcuts: { assign: 'Alt+Enter', entry, runner: 'Alt+Digit' } });
  await seed(page, raw);
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'shortcuts');
  const buttons = page.locator('.shortcut-row button');
  await expect(buttons.nth(0)).toHaveText('Alt+Enter');
  await expect(buttons.nth(1)).toHaveText(restoredEntry);
  await expect(buttons.nth(2)).toContainText('Alt+1–9');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
  await page.reload();
  await openAppEntry(page, 'settings', 'shortcuts');
  await expect(buttons.nth(1)).toHaveText(restoredEntry);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key)).toEqual({
    ...defaults, theme: 'black', singleEntry: { runMode: 'issue-run' },
    notificationSounds: defaultSounds,
    shortcuts: { assign: 'Alt+Enter', entry: restoredEntry, ...addedKeys, runner: 'Alt+Digit' } });
});

for (const shortcuts of [null, 'Home', {}, { assign: 'Home', entry: 'Home', runner: 'Ctrl+Digit' },
  { assign: 'Alt+Enter', entry: 'unsupported', runner: 'Alt+Digit', draft: 'inert' },
  { assign: 'Ctrl+Enter', entry: 'Ctrl+Home', runner: 'Ctrl+Digit' }]) {
  test('unsupported optional shortcuts isolate defaults: ' + JSON.stringify(shortcuts), async ({ page }) => {
    const raw = JSON.stringify({ ...defaults, theme: 'black', shortcuts,
      singleEntry: { initialized: true, runMode: 'issue-run', account: 'bad\u0000name' } });
    await seed(page, raw); await page.goto('/tests/fixtures/hub.html');
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
    await expect(page.locator('.preferences-error')).toHaveCount(0);
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
    await openAppEntry(page, 'settings', 'shortcuts');
    const buttons = page.locator('.shortcut-row button');
    await expect(buttons.nth(0)).toHaveText(shortcuts?.assign === 'Alt+Enter' ? 'Alt+Enter' : 'Enter');
    await expect(buttons.nth(1)).toHaveText('Ctrl+0');
  });
}

test('Runner page retention uses the settings editor and persists independently', async ({ page }) => {
  await seed(page, JSON.stringify({ ...defaults, hubLogRetentionDays: 14 }));
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'page-retention');
  const editor = page.getByRole('dialog', { name: 'Runner Page Retention Count' });
  const count = editor.getByRole('spinbutton');
  await expect(count).toBeFocused();
  await expect(count).toHaveValue('10');
  await count.press('0');
  await expect(count).toHaveValue('0');
  await count.press('Enter');
  await expect(editor.getByRole('alert')).toBeVisible();
  await count.fill('2');
  await editor.getByRole('button', { name: 'Cancel' }).click();
  const item = appItem(page, 'page-retention');
  await expect(item).toBeFocused();
  await expect(item.locator('.menu-value')).toHaveText('10');
  await item.click();
  await count.fill('1');
  await count.press('Enter');
  await expect(item.locator('.menu-value')).toHaveText('1');
  await expect(appItem(page, 'retention').locator('.menu-value')).toHaveText('14');
  await page.reload();
  await openAppEntry(page, 'settings', 'page-retention');
  await expect(count).toHaveValue('1');
});

test('retention popover validates, cancels and applies through existing preferences', async ({ page }) => {
  await seed(page, JSON.stringify({ ...defaults, hubLogRetentionDays: 14 }));
  await page.goto('/tests/fixtures/hub.html');
  await openAppEntry(page, 'settings', 'retention');
  const editor = page.getByRole('dialog', { name: 'Hub log retention (days)' });
  const days = editor.getByRole('spinbutton');
  await expect(days).toBeFocused();
  await expect(days).toHaveValue('14');
  await moveTo(page, appTrigger(page, 'help'));
  await expect(editor).toBeVisible();
  for (const value of ['', '0', '1.5', '4294967296']) {
    await days.fill(value);
    await days.press('Enter');
    await expect(editor.getByRole('alert')).toBeVisible();
  }
  await days.fill('8');
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(appItem(page, 'retention')).toBeFocused();
  await expect(appItem(page, 'retention').locator('.menu-value')).toHaveText('14');
  await appItem(page, 'retention').click();
  await expect(days).toHaveValue('14');
  await days.fill('7');
  await days.press('Enter');
  await expect(appItem(page, 'retention').locator('.menu-value')).toHaveText('7');
  await page.reload();
  await openAppEntry(page, 'settings', 'retention');
  await expect(days).toHaveValue('7');
});

test('application menu Tab dismissal and compact ArrowLeft restore navigation focus', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const runner = appTrigger(page, 'runner');
  const compact = appTrigger(page, 'compact');
  await runner.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(page.locator('#application-menu-panel')).toHaveCount(0);
  await expect(appTrigger(page, 'project')).toBeFocused();

  await runner.click();
  const triggerBox = await runner.boundingBox();
  const allocationBox = await appItem(page, 'allocation').boundingBox();
  await page.mouse.move(triggerBox.x + triggerBox.width / 2, allocationBox.y + allocationBox.height / 2, { steps: 8 });
  await expect(page.locator('#application-menu-flyout')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 540 });
  await expect(page.locator('#application-menu-flyout')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await moveTo(page, compact);
  await expect(appItem(page, 'allocation')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(compact).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(appItem(page, 'runner')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(appItem(page, 'installation')).toBeFocused();
  await appItem(page, 'allocation').click();
  await expect(appItem(page, 'reuse-idle')).toBeVisible();
  await expect(page.locator('#application-menu-flyout')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'allocation')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'runner')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(compact).toBeFocused();
});

test('current lastVerified-only workspace load freezes context without writing bytes', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWorkspace, runnerWorkspaceKey } = await import('/src/hub/RunnerWorkspace.ts');
    const tab = { id: '12345678-1234-1234-1234-123456789abc', name: 'Retained', createdOrder: 2,
      installationRoot: 'C:/verified-installation', launchOnOpen: true,
      lastVerified: { target: { binding_state: 'bound', owner: 'Project', project: 'Previous' },
        runMode: 'issue-run', workflowKind: 'IssueRun' } };
    const raw = JSON.stringify({ version: 1, tabs: [tab] }, null, 2);
    localStorage.setItem(runnerWorkspaceKey, raw);
    const workspace = new RunnerWorkspace(), tabs = workspace.load();
    return { raw, after: localStorage.getItem(runnerWorkspaceKey), tabs, tab, issue: workspace.issue };
  });
  expect(result.after).toBe(result.raw); expect(result.issue).toBe('');
  expect(result.tabs).toEqual([{ ...result.tab, recoveryHint: result.tab.lastVerified }]);
});

const invalid = [
  '{', JSON.stringify({ ...defaults, version: 99 }), JSON.stringify({ ...defaults, language: 'fr' }),
  JSON.stringify({ ...defaults, theme: 'dark' }), JSON.stringify({ ...defaults, language: ['ko'] }),
  JSON.stringify({ ...defaults, singleEntry: { target: { binding_state: 'bound', owner: 'Project', project: 'x', token: 'rejected' } } }),
  JSON.stringify({ ...defaults, token: 'rejected' }),
];
for (const [index, raw] of invalid.entries()) {
  test('invalid preferences ' + index + ' retain their exact original bytes and allow window-local choices', async ({ page }) => {
    await seed(page, raw);
    await page.goto('/');
    await expect(page.locator('.preferences-error')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: 'Black', exact: true }).click();
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
    await expect(page.locator('.preferences-error')).toContainText('원본');
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
  });
}
test('preference save rejection preserves the prior record and renders a live translated warning', async ({ page }) => {
  const raw = JSON.stringify(defaults);
  await seed(page, raw);
  await page.addInitScript(key => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function(name, value) {
      if (name === key) throw new DOMException('fixture quota reached', 'QuotaExceededError');
      return save.call(this, name, value);
    };
  }, key);
  await page.goto('/');
  await page.getByRole('button', { name: 'Black', exact: true }).click();
  await expect(page.locator('.preferences-error')).toContainText('could not be saved');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await expect(page.locator('.preferences-error')).toContainText('저장하지 못했습니다');
  await expect(page.locator('.preferences-error')).toContainText('fixture quota reached');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
});
test('unreadable preferences retain the original and use defaults without touching workspace or installation', async ({ page }) => {
  await page.addInitScript(key => {
    localStorage.setItem(key, '{"version":99}');
    localStorage.setItem('agent-runner-hub.installation', '/saved/installation');
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function(name) {
      if (name === key) throw new DOMException('fixture preferences read denied', 'SecurityError');
      return get.call(this, name);
    };
  }, key);
  await page.goto('/');
  await expect(page.locator('.preferences-error')).toContainText('could not be restored');
  await expect(page.locator('.preferences-error')).toContainText('fixture preferences read denied');
  await expect(page.getByRole('textbox', { name: 'AgentRunner location', exact: true })).toHaveValue('/saved/installation');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
test('a concurrent saved record is retained instead of being overwritten by an older window', async ({ page }) => {
  await page.goto('/');
  const black = page.getByRole('button', { name: 'Black', exact: true });
  await expect(black).toBeVisible();
  const newer = JSON.stringify({ ...defaults, language: 'ko', theme: 'black' });
  await page.evaluate(({ key, newer }) => localStorage.setItem(key, newer), { key, newer });
  await black.click();
  await expect(page.locator('.preferences-error')).toContainText('changed in another window');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(newer);
});
