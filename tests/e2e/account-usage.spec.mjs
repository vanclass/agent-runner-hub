import { chooseAppPreference } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

const topic = 'account.usage.changed';

const sample = (agent_id, profile_name, observed_at_unix_us, observations, account_label = profile_name) =>
  ({ agent_id, profile_name, account_label, observed_at_unix_us, observations });

const field = (value, observed_at_unix_us) => ({ value, observed_at_unix_us });

const precision = '29.12345678901234567890123456789';

const refresh = 'account_usage.refresh';

const list = 'account_usage.reset_credits.list';

const consume = 'account_usage.reset_credits.consume';

const send = (page, id, payload) => page.evaluate(({ id, topic, payload }) =>
  window.__nativeFixture.notify(id, topic, payload), { id, topic, payload });

const usageKey = 'agent-runner-hub.account-usage.v1';

const savedUsage = page => page.evaluate(key => localStorage.getItem(key), usageKey);

const advertise = (page, id = 'pty-1') => page.evaluate(async ({ id, refresh, list, consume }) => {
  const f = window.__nativeFixture;
  const session = f.sessions.get(id);
  Object.assign(session.feature.features, { runnerRoot: '/fixture/install', accountUsage: { version: 1,
    operations: [refresh, list, consume], refresh_providers: ['codex', 'claude'], reset_credit_providers: ['codex'] } });
  const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
  const requests = [];
  window.__usageOperations = { requests, async finish(index, state, reply) {
    const call = requests[index];
    const features = f.sessions.get(call.session).feature.features;
    const result = features.results.find(r => r.id === call.id);
    Object.assign(result, { state, reply, phase: 'completed' });
    await f.publish(call.session);
  } };
  bridge.invoke = async (command, args) => {
    if (command !== 'runner_feature' || args.request.feature !== 'account_usage') return invoke(command, args);
    const request = args.request.request;
    const id = 90000 + requests.length;
    requests.push({ id, session: args.id, request });
    const features = f.sessions.get(args.id).feature.features;
    features.results.push({ id, feature: 'account_usage', operation: request.operation, state: 'queued' });
    await f.publish(args.id);
    return { state: 'submitted', id, generation: features.generation };
  };
  await f.publish(id);
}, { id, refresh, list, consume });

const calls = page => page.evaluate(() => window.__usageOperations.requests.map(({ session, request }) => ({ session, ...request })));

const finish = (page, index, state, reply) => page.evaluate(({ index, state, reply }) =>
  window.__usageOperations.finish(index, state, reply), { index, state, reply });

test('usage drag keeps Provider boundaries, exact targets and saved slots across restart', async ({ page }, info) => {
  await page.setViewportSize({ width: 620, height: 860 });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const observe = (provider, profile, at = 1) => send(page, 'pty-1',
    sample(provider, profile, at, { weekly_remaining_percent: String(50 + at) }));
  await observe('codex', 'Alpha');
  await observe('codex', 'alpha');
  await observe('claude', 'Beta');
  const usage = page.locator('[data-sidebar-group="account-usage"]');
  const names = usage.locator('.account-usage-name');
  const headings = usage.locator('h3');
  const rows = usage.locator('.account-usage-account-heading');
  const preferences = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')));
  const selected = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.current.account);
  const selection = await selected();
  await expect(names).toHaveText(['Alpha', 'alpha', 'Beta']);
  for (const theme of ['light', 'black']) {
    if (theme === 'black') {
      await chooseAppPreference(page, 'view', 'theme', 'black');
      await page.keyboard.press('Escape');
    }
    await expect(headings.locator('.provider-icon')).toHaveCount(2);
    const colors = await headings.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).backgroundColor));
    expect(colors[0]).not.toBe(colors[1]);
    expect(await usage.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await usage.screenshot({ path: info.outputPath('providers-' + theme + '.png') });
  }
  const before = await preferences();
  const drag = async (from, to, outcome = 'drop') => {
    const start = await from.locator('.usage-grip').boundingBox();
    const end = await to.boundingBox();
    await page.mouse.move(start.x + 4, start.y + 6);
    await page.mouse.down();
    await page.mouse.move(end.x + 30, end.y + end.height / 2, { steps: 7 });
    await expect(usage.locator('.usage-preview')).toBeVisible();
    await expect(usage.locator('.runner-drop-space')).toHaveCount(outcome === 'invalid' ? 0 : 1);
    await expect(to).toHaveCSS('cursor', outcome === 'invalid' ? 'not-allowed' : 'grabbing');
    if (outcome === 'cancel') await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(usage.locator('.usage-preview')).toHaveCount(0);
    await expect(page.locator('.hub')).not.toHaveAttribute('data-usage-cursor');
    await expect(to).toHaveCSS('cursor', 'grab');
  };
  await drag(headings.first(), headings.last(), 'cancel');
  await drag(rows.first(), rows.last(), 'invalid');
  expect(await preferences()).toEqual(before);
  await expect(names).toHaveText(['Alpha', 'alpha', 'Beta']);
  await drag(rows.first(), rows.nth(1));
  await expect(names).toHaveText(['alpha', 'Alpha', 'Beta']);
  await drag(headings.last(), headings.first());
  await expect(names).toHaveText(['Beta', 'alpha', 'Alpha']);
  await observe('codex', 'Alpha', 2);
  await observe('codex', 'New');
  await expect(names).toHaveText(['Beta', 'alpha', 'Alpha', 'New']);
  const { accountUsageOrder, ...other } = await preferences();
  expect(other).toEqual(before);
  expect(accountUsageOrder).toEqual([
    { provider: 'claude', accounts: [['/fixture/install', 'Beta']] },
    { provider: 'codex', accounts: [['/fixture/install', 'alpha'], ['/fixture/install', 'Alpha']] },
  ]);
  expect(await selected()).toEqual(selection);
  expect(await calls(page)).toHaveLength(0);
  await rows.nth(1).locator('.account-usage-refresh').click();
  await expect.poll(() => calls(page)).toMatchObject([{ account: { agent_id: 'codex', profile_name: 'alpha' } }]);
  await rows.first().locator('.account-usage-remove').click();
  await expect(headings).toHaveText(['Codex']);
  await drag(rows.first(), rows.nth(1));
  await observe('claude', 'Beta', 3);
  await expect(names).toHaveText(['Beta', 'Alpha', 'alpha', 'New']);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.observed.has('pty-1'))).toBe(true);
  await expect(usage).toHaveCount(0);
  await observe('codex', 'New');
  await observe('codex', 'alpha');
  await observe('claude', 'Beta');
  await observe('codex', 'Alpha');
  await expect(names).toHaveText(['Beta', 'Alpha', 'alpha', 'New']);
});

test('account usage follows pooled and inactive Runners within one Hub lifetime', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await page.addInitScript(({ key, legacy }) => {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, 'seeded');
    localStorage.setItem(key, JSON.stringify(legacy));
  }, { key: usageKey, legacy: [{
    agent_id: 'codex', profile_name: 'Case', account_label: 'Persisted Label',
    observations: { weekly_remaining_percent: field('99', 100) },
  }] });
  await configure(page);
  const usage = page.getByRole('region', { name: 'Account Usage' });
  await expect(usage).toHaveCount(0);
  expect(await savedUsage(page)).toBeNull();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await send(page, 'pty-1', sample('codex', 'Case', 10, {
    five_hour_remaining_percent: precision, five_hour_resets_at: 1234.25,
  }, 'Original Label'));
  await expect(usage.getByText('Original Label')).toBeVisible();
  await expect(usage.getByRole('meter', { name: '5-hour' }))
    .toHaveAttribute('aria-valuetext', `${precision}%`);
  await expect(usage.getByText('Refresh needed')).toBeVisible();

  await create(page);
  await create(page);
  const inactive = page.locator('.runner-row').filter({ hasText: 'Runner 1' }).locator('.nav-row');
  await expect(inactive).not.toHaveAttribute('aria-current', 'page');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').feature.config.current.account = { agent_id: 'claude', profile_name: 'Case' };
    await fixture.publish('pty-1');
  });
  await send(page, 'pty-1', sample('claude', 'Case', 25, { five_hour_remaining_percent: '0' }));
  await send(page, 'pty-1', sample('codex', 'Case', 30, { weekly_remaining_percent: '0', available_reset_credits: 0 }, 'New Label'));
  await send(page, 'pty-2', sample('codex', 'Case', 20, {
    five_hour_remaining_percent: null, weekly_remaining_percent: '65', account_credit_balance: '1.000000000000000007E-20',
  }, 'Older Label'));
  await send(page, 'pty-2', sample('codex', 'case', 21, { weekly_resets_at: 2000.5 }));
  const codex = usage.locator('.account-usage-provider').filter({ has: page.getByRole('heading', { name: 'Codex' }) });
  const claude = usage.locator('.account-usage-provider').filter({ has: page.getByRole('heading', { name: 'Claude' }) });
  const merged = codex.getByRole('listitem').filter({ hasText: 'New Label' });
  await expect(codex.getByRole('listitem')).toHaveCount(2);
  await expect(claude.getByText('Case', { exact: true })).toBeVisible();
  await expect(claude.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', '0%');
  await expect(merged.getByRole('meter', { name: '5-hour' })).toHaveCount(0);
  await expect(merged.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '0%');
  await expect(merged).toContainText('<0.01');
  expect(await savedUsage(page)).toBeNull();

  await inactive.click({ button: 'middle' });
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(usage.getByRole('listitem')).toHaveCount(3);
  await expect(merged.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '0%');
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.observed.has('pty-1'))).toBe(true);
  await expect(usage).toHaveCount(0);
  await send(page, 'pty-1', sample('codex', 'Case', 19, {
    five_hour_remaining_percent: '75', weekly_resets_at: null,
  }, 'Fresh Label'));
  await expect(usage.getByText('Fresh Label')).toBeVisible();
  await expect(usage.getByRole('listitem')).toHaveCount(1);
  await expect(usage.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', '75%');
});

test('account usage merges initial and live events from restored tabs while collapsed', async ({ page }) => {
  await transport(page, undefined, { work: true, accountUsage: true, initialUsage: {
    'pty-1': [sample('codex', 'Shared', 10, { five_hour_remaining_percent: precision })],
    'pty-2': [sample('claude', 'Shared', 20, { weekly_remaining_percent: '50' })],
  } });
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({
      version: 1, tabs: ['Codex tab', 'Claude tab'].map((name, index) => ({
        id: crypto.randomUUID(), name, createdOrder: index + 1, installationRoot: '/fixture/install', launchOnOpen: true,
      })),
    }));
  });
  await configure(page);
  await expect(page.locator('.runner-row')).toHaveCount(2);
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const toggle = usage.getByRole('button', { name: 'Account Usage', exact: true });
  await expect(usage.getByRole('listitem')).toHaveCount(2);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await send(page, 'pty-1', sample('codex', 'Shared', 30, { weekly_remaining_percent: '60' }));
  await send(page, 'pty-2', sample('codex', 'Shared', 25, { weekly_remaining_percent: '45', weekly_resets_at: null }));
  await send(page, 'pty-2', sample('claude', 'Shared', 40, { weekly_remaining_percent: '55' }));
  await toggle.click();
  await expect(usage.getByRole('listitem')).toHaveCount(2);
  await expect(usage.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', `${precision}%`);
  await expect(usage.getByRole('meter', { name: 'Weekly' })).toHaveCount(2);
  for (const value of ['60%', '55%'])
    await expect(usage.locator(`[role="meter"][aria-valuetext="${value}"]`)).toBeVisible();
});

test('usage order distinguishes installations and preserves unavailable accounts and Providers', async ({ page }) => {
  await page.goto('/');
  const actual = await page.evaluate(async payload => {
    const { HubAccountUsage } = await import('/src/hub/HubAccountUsage.ts');
    const { usagePresentation } = await import('/src/hub/accountUsageOrder.ts');
    const store = new HubAccountUsage();
    for (const root of ['C:/first', 'C:/second', 'C:/third']) store.receive(payload, root);
    const saved = usagePresentation(store.getSnapshot()).move('codex', 2, 0);
    const next = new HubAccountUsage();
    next.receive(payload, 'c:/FIRST/');
    next.receive({ ...payload, agent_id: 'claude' }, 'C:/first');
    next.receive(payload, 'C:/second');
    const partial = usagePresentation(next.getSnapshot(), saved).move('codex', 0, 1);
    next.receive(payload, 'C:/third');
    const { groups } = usagePresentation(next.getSnapshot(), partial);
    return groups.map(([provider, rows]) => [provider, rows.map(row => row.installationRoot)]);
  }, sample('codex', 'shared', 1, { weekly_remaining_percent: '72' }));
  expect(actual).toEqual([['codex', ['C:/third', 'C:/second', 'c:/FIRST/']], ['claude', ['C:/first']]]);
});

test('account usage store publishes immutable snapshots and accepts registration after removal', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async ({ initial, invalid, later }) => {
    const { HubAccountUsage } = await import('/src/hub/HubAccountUsage.ts');
    const store = new HubAccountUsage();
    const sizes = [];
    const unsubscribe = store.subscribe(() => sizes.push(store.getSnapshot().length));
    const root = '/fixture/install';
    store.receive(initial, root);
    const first = store.getSnapshot();
    store.receive(invalid, root);
    const invalidIgnored = store.getSnapshot() === first;
    store.receive({ ...initial, observations: { weekly_remaining_percent: '90' } }, root);
    const tieRetained = store.getSnapshot() === first;
    const removed = store.remove(first[0]);
    const afterRemoval = store.getSnapshot();
    store.receive(later, root);
    unsubscribe();
    const frozen = [first, first[0], first[0].observations, first[0].observations.weekly_remaining_percent].every(Object.isFrozen);
    return { sizes, invalidIgnored, tieRetained, removed, afterRemoval, frozen,
      registered: store.getSnapshot(), fresh: new HubAccountUsage().getSnapshot() };
  }, {
    initial: sample('codex', 'Profile', 25, { weekly_remaining_percent: precision }),
    invalid: sample('codex', 'Profile', 26, { weekly_remaining_percent: '100.000000000000000000001' }),
    later: sample('codex', 'Profile', 24, { five_hour_remaining_percent: '0' }),
  });
  expect(result).toEqual({
    sizes: [1, 0, 1], invalidIgnored: true, tieRetained: true, removed: true, afterRemoval: [], frozen: true,
    fresh: [],
    registered: [{ agent_id: 'codex', profile_name: 'Profile', account_label: 'Profile', installationRoot: '/fixture/install',
      observations: { five_hour_remaining_percent: field('0', 24) } }],
  });
});

test('account usage coverage is optional for existing Runner connections', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  await send(page, 'pty-1', sample('codex', 'Profile', 25, { weekly_remaining_percent: '0' }));
  await expect(page.getByRole('region', { name: 'Account Usage' })).toHaveCount(0);
  await expect(page.locator('.sidebar-groups')).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
});

test('account usage frees its sidebar space after the last removal and re-registers on observation', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await page.addInitScript(key => {
    localStorage.setItem(key, 'legacy usage');
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (entry) {
      if (entry === key) throw new DOMException('Fixture cleanup failure', 'SecurityError');
      return remove.call(this, entry);
    };
  }, usageKey);
  await configure(page);
  await create(page);
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const container = page.locator('.sidebar > .sidebar-groups');
  const sidebarGap = () => page.locator('.sidebar').evaluate(sidebar =>
    sidebar.getBoundingClientRect().bottom - sidebar.querySelector('nav').getBoundingClientRect().bottom);
  await expect(usage).toHaveCount(0);
  await expect(container).toHaveCount(0);
  expect(await sidebarGap()).toBe(0);

  const observation = sample('codex', 'Profile', 25, { weekly_remaining_percent: '42' });
  await send(page, 'pty-1', observation);
  await expect(usage.getByRole('listitem')).toHaveCount(1);
  expect(await sidebarGap()).toBeGreaterThan(0);
  await usage.getByRole('button', { name: 'Remove Profile from Account Usage' }).press('Enter');
  await expect(usage).toHaveCount(0);
  await expect(container).toHaveCount(0);
  expect(await sidebarGap()).toBe(0);
  await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toBeFocused();
  expect(await savedUsage(page)).toBe('legacy usage');

  await send(page, 'pty-1', observation);
  await expect(usage.getByRole('button', { name: 'Account Usage', exact: true }))
    .toHaveAttribute('aria-expanded', 'true');
  await expect(usage.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '42%');
});

test('account usage stays visible across tabs and updates at the retained quota reset', async ({ page }) => {
  const now = Date.UTC(2026, 0, 2);
  await page.clock.install({ time: now });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await create(page);
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const deadline = now / 1000 + 60;
  await send(page, 'pty-1', sample('codex', 'shared', now * 1000, {
    five_hour_remaining_percent: '40', five_hour_resets_at: deadline, weekly_remaining_percent: '0',
  }, 'Work account'));
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await send(page, 'pty-2', sample('codex', 'shared', now * 1000 + 1, {
    available_reset_credits: 2, account_credit_balance: '1.000000000000000007E-20',
  }, 'Work account'));
  await send(page, 'pty-2', sample('claude', 'side', now * 1000, {
    five_hour_remaining_percent: null, weekly_remaining_percent: '40.000000000000000000001',
    available_reset_credits: 0, account_credit_balance: '0E-20',
  }, 'Side account'));
  const codex = usage.locator('.account-usage-provider').filter({ has: page.getByRole('heading', { name: 'Codex' }) });
  const claude = usage.locator('.account-usage-provider').filter({ has: page.getByRole('heading', { name: 'Claude' }) });
  await expect(codex.getByRole('listitem')).toHaveCount(1);
  await expect(codex).toContainText('Work account');
  await expect(codex).toContainText('Reset credits 2 ·');
  await expect(codex).toContainText('<0.01');
  await expect(claude).toContainText('Side account');
  await expect(claude.getByRole('meter')).toHaveCount(1);
  await expect(claude.locator('.account-usage-quota')).toHaveAttribute('data-color', 'green');
  await expect(claude).not.toContainText(/Reset credits|Credit balance/);
  const fiveHour = codex.getByRole('meter', { name: '5-hour' });
  const weekly = codex.getByRole('meter', { name: 'Weekly' });
  await expect(weekly).toHaveAttribute('aria-valuetext', '0%');
  await expect(weekly.locator('..')).toHaveAttribute('data-color', 'red');
  await expect(weekly).not.toHaveAttribute('aria-description');
  await expect(fiveHour.locator('..')).toHaveAttribute('data-color', 'yellow');
  await expect(fiveHour).toHaveAttribute('aria-description', /^Reset scheduled:/);
  await page.locator('.runner-row .nav-row').first().click();
  await expect(fiveHour).toHaveAttribute('aria-valuetext', '40%');
  await page.clock.fastForward(61_000);
  await expect(fiveHour).toHaveAttribute('aria-valuetext', '40%');
  await expect(codex.getByText('Refresh needed')).toBeVisible();
  await send(page, 'pty-2', sample('codex', 'shared', (deadline + 1) * 1_000_000, {
    five_hour_remaining_percent: '20',
  }, 'Work account'));
  await expect(fiveHour).toHaveAttribute('aria-valuetext', '20%');
  await expect(fiveHour.locator('..')).toHaveAttribute('data-color', 'red');
});

test('Claude five-hour usage retries an accepted refresh that still shows 0%', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 0, 2) });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const start = await page.evaluate(() => Date.now() + 1000);
  await page.clock.pauseAt(start);
  const deadline = (start + 10_000.125) / 1000;
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const meter = usage.getByRole('meter', { name: '5-hour' });
  const observation = (time, fields) => sample('claude', 'Depleted', time * 1000, fields);
  const depleted = { five_hour_remaining_percent: '0', five_hour_resets_at: deadline };
  await send(page, 'pty-1', observation(start, depleted));
  await expect(meter).toHaveAttribute('aria-valuetext', '0%');
  await send(page, 'pty-1', observation(start + 1, { five_hour_resets_at: null }));
  await expect(usage.locator('.account-usage-time')).toHaveCount(0);
  await page.clock.fastForward(15_000);
  expect(await calls(page)).toHaveLength(0);
  await page.clock.fastForward(1);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.clock.fastForward(2000);
  await finish(page, 0, 'accepted', { observation: observation(start + 17_001, depleted) });
  await expect(meter).toHaveAttribute('aria-valuetext', '0%');
  await expect(usage.getByText('Refreshing…')).toHaveCount(0);
  await expect(usage.getByText('Refresh needed')).toBeVisible();
  await page.clock.fastForward(9_999);
  expect(await calls(page)).toHaveLength(1);
  await page.clock.fastForward(1);
  await expect.poll(() => calls(page)).toHaveLength(2);
  await send(page, 'pty-1', observation(start + 27_001, { five_hour_remaining_percent: '82' }));
  await expect(meter).toHaveAttribute('aria-valuetext', '82%');
  await finish(page, 1, 'failure');
  await expect(usage.getByRole('status')).toHaveCount(0);
  await expect(usage.locator('.account-usage-time')).toHaveCount(0);
  await page.clock.fastForward(120_000);
  expect(await calls(page)).toHaveLength(2);
});

test('a Claude manual refresh sampled before reset leaves the due automatic attempt available', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 0, 2) });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const start = await page.evaluate(() => Date.now() + 1000);
  await page.clock.pauseAt(start);
  const deadline = (start + 10_000) / 1000;
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const meter = usage.getByRole('meter', { name: '5-hour' });
  const observation = (at, fields) => sample('claude', 'Depleted', (start + at) * 1000, fields);
  const depleted = { five_hour_remaining_percent: '0', five_hour_resets_at: deadline };
  await send(page, 'pty-1', observation(0, depleted));
  await usage.getByRole('button', { name: 'Refresh usage for Depleted' }).click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.clock.fastForward(16_000);
  expect(await calls(page)).toHaveLength(1);
  await finish(page, 0, 'accepted', { observation: observation(9000, depleted) });
  await expect.poll(() => calls(page)).toHaveLength(2);
  await expect(usage.getByText('Refreshing…')).toBeVisible();
  await expect(meter).toHaveAttribute('aria-valuetext', '0%');
  await finish(page, 1, 'accepted', { observation: observation(16_000, { five_hour_remaining_percent: '78' }) });
  await expect(meter).toHaveAttribute('aria-valuetext', '78%');
  await expect(usage.getByRole('status')).toHaveCount(0);
  await expect(usage.locator('.account-usage-time')).toHaveCount(0);
});

test('staggered quota windows share only fresh applicable refresh evidence', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 0, 2) });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const start = await page.evaluate(() => Date.now() + 1000);
  await page.clock.pauseAt(start);
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const observation = (at, fields) => sample('codex', 'Two Windows', (start + at) * 1000, fields);
  const unchanged = { five_hour_remaining_percent: '0', weekly_remaining_percent: '25' };
  await send(page, 'pty-1', observation(0, { ...unchanged,
    five_hour_resets_at: (start + 10_000) / 1000, weekly_resets_at: (start + 15_000) / 1000 }));
  await page.clock.fastForward(15_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.clock.fastForward(6000);
  await finish(page, 0, 'accepted', { observation: observation(19_000, unchanged) });
  await expect.poll(() => calls(page)).toHaveLength(2);
  await page.clock.fastForward(4000);
  await finish(page, 1, 'outcome-unknown');
  await expect(usage.getByText('Refresh needed')).toBeVisible();
  await page.clock.fastForward(5999);
  expect(await calls(page)).toHaveLength(2);
  await page.clock.fastForward(1);
  await expect.poll(() => calls(page)).toHaveLength(3);
  await page.clock.fastForward(4000);
  expect(await calls(page)).toHaveLength(3);
  await finish(page, 2, 'accepted', { observation: observation(35_000, unchanged) });
  await expect(usage.getByText('Refresh needed')).toBeVisible();
  await page.clock.fastForward(29_999);
  expect(await calls(page)).toHaveLength(3);
  await page.clock.fastForward(1);
  await expect.poll(() => calls(page)).toHaveLength(4);
  await finish(page, 3, 'accepted', { observation: observation(65_000, {
    five_hour_remaining_percent: '86', weekly_remaining_percent: '93',
  }) });
  await expect(usage.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', '86%');
  await expect(usage.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '93%');
  await expect(usage.getByRole('status')).toHaveCount(0);
});

test('simultaneous windows share requests and exhaust retries independently of other accounts', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 0, 2) });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const start = await page.evaluate(() => Date.now() + 1000);
  await page.clock.pauseAt(start);
  const deadline = (start + 10_000) / 1000;
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const codex = usage.getByRole('listitem').filter({ hasText: 'Two Windows' });
  const claude = usage.getByRole('listitem').filter({ hasText: 'Other Account' });
  const codexSample = (afterStart, fields) => sample('codex', 'Two Windows', (start + afterStart) * 1000, fields);
  const claudeSample = (afterStart, fields) => sample('claude', 'Other Account', (start + afterStart) * 1000, fields);
  await send(page, 'pty-1', codexSample(0, {
    five_hour_remaining_percent: '0', five_hour_resets_at: deadline,
    weekly_remaining_percent: '25', weekly_resets_at: deadline,
  }));
  await send(page, 'pty-1', claudeSample(0, { weekly_remaining_percent: '0', weekly_resets_at: deadline }));
  await page.clock.fastForward(15_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(codex.getByText('Refreshing…')).toBeVisible();
  await codex.getByRole('button', { name: 'Refresh usage for Two Windows' }).evaluate(button => button.click());
  expect(await calls(page)).toHaveLength(1);
  await finish(page, 0, 'accepted', { observation: codexSample(15_000, {
    five_hour_remaining_percent: '0', five_hour_resets_at: deadline + 3600,
    weekly_remaining_percent: '25', weekly_resets_at: deadline,
  }) });
  await expect(codex.getByText('Refresh needed')).toBeVisible();
  await expect(codex.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', '0%');
  await expect(codex).toContainText('59m');
  await expect.poll(() => calls(page)).toHaveLength(2);
  await expect(claude.getByText('Refreshing…')).toBeVisible();
  await finish(page, 1, 'accepted', { observation: claudeSample(15_000, {
    weekly_remaining_percent: '43', weekly_resets_at: null,
  }) });
  await expect(claude.getByRole('meter')).toHaveAttribute('aria-valuetext', '43%');
  await expect(claude.getByText('Refresh needed')).toHaveCount(0);

  for (const [index, delay, outcome] of [[2, 10_000, 'accepted'], [3, 30_000, 'failure'], [4, 60_000, 'failure']]) {
    await page.clock.fastForward(delay - 1);
    expect(await calls(page)).toHaveLength(index);
    await page.clock.fastForward(1);
    await expect.poll(() => calls(page)).toHaveLength(index + 1);
    expect((await calls(page))[index].account).toEqual({ agent_id: 'codex', profile_name: 'Two Windows' });
    const elapsed = await page.evaluate(anchor => Date.now() - anchor, start);
    const reply = outcome === 'accepted' ? { observation: codexSample(elapsed, { weekly_remaining_percent: '25' }) } : undefined;
    await finish(page, index, outcome, reply);
    await expect(codex.getByText(index === 4 ? 'Refresh failed' : 'Refresh needed')).toBeVisible();
  }
  await page.clock.fastForward(120_000);
  expect(await calls(page)).toHaveLength(5);
  await codex.getByRole('button', { name: 'Refresh usage for Two Windows' }).click();
  await expect.poll(() => calls(page)).toHaveLength(6);
  await finish(page, 5, 'accepted', { observation: codexSample(245_000, {
    weekly_remaining_percent: '71', weekly_resets_at: null,
  }) });
  await expect(codex.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '71%');
  await expect(codex.getByRole('status')).toHaveCount(0);
  await send(page, 'pty-1', codexSample(1000, { weekly_remaining_percent: '0', weekly_resets_at: deadline }));
  await expect(codex.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuetext', '71%');
  await page.clock.fastForward(120_000);
  expect(await calls(page)).toHaveLength(6);
});

for (const previous of ['recovered', 'exhausted']) {
  test(`an overdue deadline starts its own quota cycle after the previous one has ${previous}`, async ({ page }) => {
    await page.clock.install({ time: Date.UTC(2026, 0, 2) });
    await transport(page, undefined, { auto: true, work: true, accountUsage: true });
    await configure(page);
    await create(page);
    await advertise(page);
    const start = await page.evaluate(() => Date.now() + 1000);
    await page.clock.pauseAt(start);
    const usage = page.getByRole('region', { name: 'Account Usage' });
    const observation = (at, fields) => sample('claude', 'Rolling', at * 1000, fields);
    const depleted = { five_hour_remaining_percent: '0', five_hour_resets_at: (start + 10_000) / 1000 };
    await send(page, 'pty-1', observation(start, depleted));
    const delays = previous === 'exhausted' ? [15_000, 10_000, 30_000, 60_000] : [15_000];
    for (const [index, delay] of delays.entries()) {
      await page.clock.fastForward(delay);
      await expect.poll(() => calls(page)).toHaveLength(index + 1);
      if (previous === 'exhausted') {
        await finish(page, index, 'failure');
        await expect(usage.getByText(index === 3 ? 'Refresh failed' : 'Refresh needed')).toBeVisible();
      } else {
        await finish(page, index, 'accepted', { observation: observation(start + 15_000, {
          five_hour_remaining_percent: '84',
        }) });
        await expect(usage.getByRole('status')).toHaveCount(0);
      }
    }
    const afterPrevious = await page.evaluate(() => Date.now());
    await send(page, 'pty-1', observation(afterPrevious + 1, { five_hour_resets_at: depleted.five_hour_resets_at }));
    await page.clock.fastForward(120_000);
    expect(await calls(page)).toHaveLength(delays.length);
    const now = await page.evaluate(() => Date.now());
    const overdue = observation(now, { five_hour_remaining_percent: '0', five_hour_resets_at: (now - 6000) / 1000 });
    if (previous === 'exhausted') {
      await usage.getByRole('button', { name: 'Refresh usage for Rolling' }).click();
      await expect.poll(() => calls(page)).toHaveLength(delays.length + 1);
      await finish(page, delays.length, 'accepted', { observation: overdue });
    } else {
      await send(page, 'pty-1', overdue);
    }
    const automatic = delays.length + (previous === 'exhausted' ? 1 : 0);
    await expect.poll(() => calls(page)).toHaveLength(automatic + 1);
    await expect(usage.getByText('Refreshing…')).toBeVisible();
    await expect(usage.getByRole('meter')).toHaveAttribute('aria-valuetext', '0%');
    await finish(page, automatic, 'accepted', { observation: observation(now + 1, {
      five_hour_remaining_percent: '76', five_hour_resets_at: null,
    }) });
    await expect(usage.getByRole('meter')).toHaveAttribute('aria-valuetext', '76%');
    await expect(usage.getByRole('status')).toHaveCount(0);
  });
}

test('account usage refreshes exact accounts during active Runner work and keeps credit expiry separate', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 0, 2) });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await create(page);
  await advertise(page);
  await expect(page.locator('.runner-row .nav-row').first()).not.toHaveAttribute('aria-current', 'page');
  const activeWork = await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const control = fixture.sessions.get('pty-1').control;
    control.activity = 'running';
    Object.assign(control.observation.execution, { owned_execution_alive: true, workflow_kind: 'task-run' });
    await fixture.publish('pty-1');
    return structuredClone({ selection: control.observation.selection, execution: control.observation.execution });
  });
  const now = await page.evaluate(() => Date.now());
  const deadline = now / 1000 + 45;
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const disclosure = usage.getByRole('button', { name: 'Account Usage', exact: true });
  const codex = { agent_id: 'codex', profile_name: 'ExactCase' };
  const claude = { agent_id: 'claude', profile_name: 'Different' };
  const priorCommands = await page.evaluate(() => window.__nativeFixture.commands.length);
  await send(page, 'pty-1', sample(codex.agent_id, codex.profile_name, now * 1000, {
    five_hour_remaining_percent: '33', five_hour_resets_at: deadline, weekly_remaining_percent: '19',
    weekly_resets_at: now / 1000 + 5 * 86400 + 3.5 * 3600, available_reset_credits: 1,
    nearest_reset_credit_expires_at: now / 1000 + 4 * 86400 + 8.5 * 3600, reset_credit_expiry_unavailable: false,
  }));
  const row = usage.getByRole('listitem').filter({ hasText: codex.profile_name });
  const refreshButton = row.getByRole('button', { name: 'Refresh usage for ExactCase' });
  await expect(refreshButton).toHaveCSS('opacity', '0');
  await refreshButton.focus();
  await expect(refreshButton).toHaveCSS('opacity', '1');
  const remove = row.getByRole('button', { name: 'Remove ExactCase from Account Usage' });
  await expect(remove).toHaveCSS('opacity', '1');
  expect((await refreshButton.boundingBox()).x).toBeLessThan((await remove.boundingBox()).x);
  await expect(row.locator('.account-usage-meter').first()).toHaveCSS('height', '3px');
  await expect(row.locator('.account-usage-quota').first()).toContainText('<1m');
  await expect(row).toContainText('5d 3h');
  await expect(row.locator('.account-usage-credits')).toHaveCount(1);
  await expect(row.locator('.account-usage-credits')).toContainText('1 · 4d 8h');
  const times = row.locator('.account-usage-time');
  await expect(times).toHaveText(['· <1m', '· 5d 3h', '· 4d 8h']);
  for (const time of await times.all()) {
    const { label, muted, trailing, dot, fits } = await time.evaluate(node => ({
      label: getComputedStyle(node.previousElementSibling).color,
      muted: getComputedStyle(node.parentElement).color,
      trailing: getComputedStyle(node).color,
      dot: getComputedStyle(node.firstElementChild).color,
      fits: getComputedStyle(node).whiteSpace === 'nowrap' && node.scrollWidth <= node.clientWidth,
    }));
    expect(label).not.toBe(muted);
    expect(trailing).toBe(muted);
    expect(dot).toBe(muted);
    expect(fits).toBe(true);
  }
  await expect(row.locator('[title*="observed"]')).toHaveCount(0);

  await refreshButton.click();
  await expect(row.getByText('Refreshing…')).toBeVisible();
  await disclosure.click();
  await page.clock.fastForward(51_000);
  expect(await calls(page)).toEqual([{ session: 'pty-1', operation: refresh, api_version: 1, account: codex }]);
  await finish(page, 0, 'accepted', { observation: sample(codex.agent_id, codex.profile_name, (deadline + 1) * 1_000_000,
    { five_hour_remaining_percent: '77', five_hour_resets_at: deadline + 3600 }) });
  await disclosure.click();
  await expect(row.getByRole('meter', { name: '5-hour' })).toHaveAttribute('aria-valuetext', '77%');
  await expect(row.locator('.account-usage-quota').first()).toContainText('59m');
  await expect(row.getByText('Refreshing…')).toHaveCount(0);

  const expiry = deadline + 140;
  await send(page, 'pty-1', sample(claude.agent_id, claude.profile_name, (deadline + 2) * 1_000_000, {
    weekly_remaining_percent: '62', weekly_resets_at: expiry,
  }));
  await disclosure.click();
  await page.clock.fastForward(141_000);
  await expect.poll(() => calls(page)).toHaveLength(2);
  expect((await calls(page))[1]).toEqual({ session: 'pty-1', operation: refresh, api_version: 1, account: claude });
  await finish(page, 1, 'failure');
  await disclosure.click();
  const claudeRow = usage.getByRole('listitem').filter({ hasText: claude.profile_name });
  await expect(claudeRow.getByText('Refresh needed')).toBeVisible();
  await disclosure.click();
  await send(page, 'pty-1', sample(claude.agent_id, claude.profile_name, (expiry + 6) * 1_000_000, {
    weekly_remaining_percent: '85', weekly_resets_at: expiry + 7 * 86400,
  }));
  await page.clock.fastForward(120_000);
  expect(await calls(page)).toHaveLength(2);
  await disclosure.click();
  await expect(claudeRow.getByRole('meter')).toHaveAttribute('aria-valuetext', '85%');
  await expect(claudeRow).toContainText('6d 23h');

  const creditExpiry = await page.evaluate(() => Date.now() / 1000 + 30);
  await send(page, 'pty-1', sample(codex.agent_id, codex.profile_name, (creditExpiry - 20) * 1_000_000, {
    nearest_reset_credit_expires_at: creditExpiry, available_reset_credits: 1,
  }));
  await disclosure.click();
  await page.clock.fastForward(31_000);
  await expect.poll(() => calls(page)).toHaveLength(3);
  expect((await calls(page))[2]).toEqual({ session: 'pty-1', operation: refresh, api_version: 1, account: codex });
  await finish(page, 2, 'failure');
  await page.clock.fastForward(120_000);
  expect(await calls(page)).toHaveLength(3);
  expect(await page.evaluate(() => window.__nativeFixture.commands.length)).toBe(priorCommands);
  expect(await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    const { observation } = fixture.sessions.get('pty-1').control;
    return { selection: observation.selection, execution: observation.execution, closed: fixture.closed };
  })).toEqual({ ...activeWork, closed: [] });
});

for (const layoutOnly of [true, false]) test(layoutOnly
  ? 'reset credit description fits at desktop width and wraps on a narrow viewport'
  : 'account usage lists credits in Runner order and consumes only the explicitly confirmed selection', async ({ page }, info) => {
  if (layoutOnly) await page.setViewportSize({ width: 1000, height: 700 });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await create(page);
  await advertise(page);
  const now = await page.evaluate(() => Date.now());
  const row = page.getByRole('listitem').filter({ hasText: 'Exact Account' });
  const dialog = page.getByRole('dialog', { name: 'Reset credits for Exact Account' });
  const account = { agent_id: 'codex', profile_name: 'Exact Account' };
  const description = "Thanks for using Codex! You've been granted one free rate limit reset.";
  const credits = { available_reset_credits: 2, entries: [
    { credit_id: 'z', title: 'Full reset', description, expires_at: null, expiry_unavailable: false },
    { credit_id: 'a', title: 'Second credit', description: 'Second description', expires_at: null, expiry_unavailable: true },
  ] };
  await send(page, 'pty-1', sample('codex', account.profile_name, now * 1000, {
    available_reset_credits: 2, nearest_reset_credit_expires_at: null, reset_credit_expiry_unavailable: false,
  }));
  await expect(row).toContainText('2 · No expiry');
  const sidebarUse = row.getByRole('button', { name: 'Use' });
  const dialogUse = dialog.getByRole('button', { name: 'Use' });
  const background = button => button.evaluate(node => getComputedStyle(node).backgroundColor);
  const accent = await background(sidebarUse);
  await sidebarUse.hover();
  expect(await background(sidebarUse)).not.toBe(accent);
  await sidebarUse.click();
  await expect(dialog.getByText('Loading reset credits…')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog.locator('.settings-close')).toHaveCount(0);
  await expect(dialog.locator('#hub-dialog-description')).toHaveCount(0);
  await expect(dialogUse).toBeDisabled();
  expect(await background(dialogUse)).not.toBe(accent);
  await dialog.screenshot({ path: info.outputPath('reset-credit-loading.png') });
  await finish(page, 0, 'accepted', { reset_credits: credits });
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio').first()).toHaveAccessibleName(/Full reset .* No expiry/);
  await expect(dialog.getByRole('radio').first()).toBeChecked();
  await expect(dialogUse).toBeEnabled();
  expect(await background(dialogUse)).toBe(accent);
  expect(await background(dialog.getByRole('button', { name: 'Cancel' }))).not.toBe(accent);
  const descriptionLines = () => dialog.getByText(description, { exact: true }).evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length;
  });
  await expect.poll(descriptionLines).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialogUse).toBeFocused();
  await expect(dialogUse).toHaveCSS('outline-style', 'solid');
  await dialog.screenshot({ path: info.outputPath('reset-credit-desktop.png') });
  await page.setViewportSize({ width: 340, height: 420 });
  await expect.poll(descriptionLines).toBeGreaterThan(1);
  const bounds = await dialog.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(340);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(420);
  expect(await dialog.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(
    await dialog.evaluate(node => node.clientWidth));
  await dialog.screenshot({ path: info.outputPath('reset-credit-narrow.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await calls(page)).toHaveLength(1);
  await expect(row.getByRole('button', { name: 'Use' })).toBeFocused();
  if (layoutOnly) return;

  await page.setViewportSize({ width: 1280, height: 800 });
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await page.keyboard.press('Escape');
  const darkAccent = await background(sidebarUse);
  expect(darkAccent).not.toBe(accent);
  await row.getByRole('button', { name: 'Use' }).click();
  await finish(page, 1, 'accepted', { reset_credits: credits });
  await dialog.getByRole('radio', { name: /Second credit.*Expiry unavailable/ }).check();
  await dialog.getByRole('radio', { name: /Second credit.*Expiry unavailable/ }).press('Enter');
  expect(await calls(page)).toHaveLength(2);
  expect(await background(dialogUse)).toBe(darkAccent);
  await dialog.screenshot({ path: info.outputPath('reset-credit-black.png') });
  await dialog.getByRole('button', { name: 'Use' }).click();
  await expect(dialog.getByText('Using reset credit…')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Use' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(dialog).toBeVisible();
  expect(await calls(page)).toEqual([
    { session: 'pty-1', operation: list, api_version: 1, account },
    { session: 'pty-1', operation: list, api_version: 1, account },
    { session: 'pty-1', operation: consume, api_version: 1, account, credit_id: 'a' },
  ]);
  await send(page, 'pty-1', sample('codex', account.profile_name, now * 1000 + 1, { available_reset_credits: 1 }));
  await finish(page, 2, 'accepted', {
    consume: { outcome: 'reset', sent: true, available: true, outcome_unknown: false },
    post_refresh: { reset_credits: { available_reset_credits: 1, entries: [credits.entries[0]] } },
  });
  await expect(dialog.getByText('Usage limits reset.')).toBeVisible();
  await expect(dialog.getByText('Available reset credits: 1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(row).toContainText('1 · No expiry');
  expect(await calls(page)).toHaveLength(3);

  await row.getByRole('button', { name: 'Use' }).click();
  await finish(page, 3, 'accepted', { reset_credits: credits });
  await dialog.getByRole('button', { name: 'Use' }).click();
  await finish(page, 4, 'failure', {
    consume: { outcome: null, sent: true, available: false, outcome_unknown: true },
    post_refresh: { reset_credits: null },
  });
  await expect(dialog.getByText('The reset credit outcome is unknown.')).toBeVisible();
  await expect(dialog.getByText('Could not refresh the credit list after use.')).toBeVisible();
  expect(await calls(page)).toHaveLength(5);

  for (const [outcome, state, text] of [
    ['alreadyRedeemed', 'accepted', 'This credit was already redeemed.'],
    ['nothingToReset', 'accepted', 'There were no usage limits to reset.'],
    ['noCredit', 'accepted', 'The selected credit is no longer available.'],
    [null, 'rejected', 'Runner rejected the reset credit request.'],
    [null, 'failure', 'The reset credit request failed.'],
  ]) {
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    const index = (await calls(page)).length;
    await row.getByRole('button', { name: 'Use' }).click();
    await finish(page, index, 'accepted', { reset_credits: credits });
    await dialog.getByRole('button', { name: 'Use' }).click();
    await finish(page, index + 1, state, outcome ? {
      consume: { outcome, sent: true, available: true, outcome_unknown: false },
      post_refresh: { reset_credits: credits },
    } : undefined);
    await expect(dialog.getByText(text, { exact: true })).toBeVisible();
    expect(await calls(page)).toHaveLength(index + 2);
  }
});

test('sidebar groups stack by visible registration and disclose independently', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { SidebarGroupContainer } = await import('/src/hub/SidebarGroup.tsx');
    const host = document.createElement('div');
    host.id = 'group-fixture';
    document.querySelector('.sidebar').append(host);
    const root = createRoot(host);
    window.renderGroups = visible => root.render(React.createElement(SidebarGroupContainer, {
      groups: ['Alpha', 'Beta'].map(title => visible.includes(title) ? {
        id: title, title, summary: title === 'Beta' ? '2 items' : undefined,
        content: () => title + ' content',
      } : null),
      focusNavigation: () => {},
    }));
  });
  const render = (...titles) => page.evaluate(titles => window.renderGroups(titles), titles);
  const groups = page.locator('#group-fixture .sidebar-group-heading');
  const alpha = page.getByRole('region', { name: 'Alpha' });
  const beta = page.getByRole('region', { name: 'Beta' });
  await render('Beta');
  await expect(groups).toHaveText(['Beta2 items']);
  await beta.getByRole('button').press('Space');
  await expect(beta.getByText('Beta content')).toBeHidden();
  await render('Alpha', 'Beta');
  await expect(groups).toHaveText(['Alpha', 'Beta2 items']);
  await expect(alpha.getByText('Alpha content')).toBeVisible();
  await expect(beta.getByText('Beta content')).toBeHidden();
  expect((await alpha.boundingBox()).y).toBeLessThan((await beta.boundingBox()).y);
  await alpha.getByRole('button').press('Space');
  await expect(alpha.getByText('Alpha content')).toBeHidden();
  await render('Alpha');
  await expect(beta).toHaveCount(0);
  await render('Alpha', 'Beta');
  await expect(groups).toHaveText(['Beta2 items', 'Alpha']);
  await expect(beta.getByText('Beta content')).toBeVisible();
  await expect(alpha.getByText('Alpha content')).toBeHidden();
  await render();
  await expect(page.locator('#group-fixture .sidebar-groups')).toHaveCount(0);
});

test('account usage sidebar scrolls separately and supports keyboard removal and reopening', async ({ page }, info) => {
  await page.setViewportSize({ width: 620, height: 390 });
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page);
  for (let i = 0; i < 4; i++) await create(page);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const sidebar = page.locator('.sidebar');
  const usage = page.getByRole('region', { name: 'Account Usage' });
  const toggle = usage.getByRole('button', { name: 'Account Usage', exact: true });
  const body = usage.locator('.sidebar-group-body');
  const domains = sidebar.locator('.runner-domains');
  const data = index => sample('codex', 'profile-' + index, 25, {
    five_hour_remaining_percent: '18', weekly_remaining_percent: '68', available_reset_credits: 2,
    account_credit_balance: '12345.6789',
  }, 'Account ' + index);
  for (let i = 1; i <= 5; i++) await send(page, 'pty-1', data(i));
  await expect(usage.getByRole('listitem')).toHaveCount(5);
  await domains.evaluate(node => { node.scrollTop = 0; });
  await expect.poll(() => body.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  expect(await domains.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  const usageBox = await usage.boundingBox();
  const sidebarBox = await sidebar.boundingBox();
  expect(usageBox.y + usageBox.height).toBeCloseTo(sidebarBox.y + sidebarBox.height, 0);
  expect(await body.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await usage.locator('.account-usage-name').first().evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await sidebar.screenshot({ path: info.outputPath('usage-light.png') });
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await page.keyboard.press('Escape');
  await sidebar.screenshot({ path: info.outputPath('usage-black.png') });
  const lastAccount = usage.getByRole('listitem').filter({ hasText: 'Account 5' });
  await body.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(lastAccount).toBeInViewport();
  expect(await domains.evaluate(node => node.scrollTop)).toBe(0);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeFocused();
  expect(await domains.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(lastAccount).toBeInViewport();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(body).toBeHidden();
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(usage.getByRole('listitem')).toHaveCount(5);
  await expect(lastAccount).toBeInViewport();
  await body.evaluate(node => { node.scrollTop = 0; });
  const remove = usage.getByRole('button', { name: 'Remove Account 1 from Account Usage' });
  await expect(remove).toHaveCSS('opacity', '0');
  await usage.getByText('Account 1', { exact: true }).hover();
  await expect(remove).toHaveCSS('opacity', '1');
  const preferences = () => page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'));
  const beforeRemoval = await preferences();
  await toggle.focus();
  await page.keyboard.press('Tab');
  await expect(remove).toBeFocused();
  await expect(remove).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(usage.getByRole('listitem')).toHaveCount(4);
  await expect(toggle).toBeFocused();
  expect(await preferences()).toBe(beforeRemoval);
  expect(await savedUsage(page)).toBeNull();
  await send(page, 'pty-1', data(1));
  await expect(usage.getByRole('listitem')).toHaveCount(5);
  await expect(usage.getByText('Account 1', { exact: true })).toBeAttached();
  await page.setViewportSize({ width: 620, height: 280 });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).press('End');
  const add = page.getByRole('button', { name: 'New Runner', exact: true });
  await expect(add).toBeFocused();
  await expect(add).toBeInViewport();
  await expect(toggle).toBeInViewport();
});
