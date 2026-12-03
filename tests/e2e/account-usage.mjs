import { chooseAppPreference } from './application-menu.mjs';

const topic = 'account.usage.changed';
const sample = (agent_id, profile_name, observed_at_unix_us, observations, account_label = profile_name) =>
  ({ agent_id, profile_name, account_label, observed_at_unix_us, observations });
const field = (value, observed_at_unix_us) => ({ value, observed_at_unix_us });
const precision = '29.12345678901234567890123456789';

export function registerAccountUsage({ test, expect, transport, configure, create }) {
  const send = (page, id, payload) => page.evaluate(({ id, topic, payload }) =>
    window.__nativeFixture.notify(id, topic, payload), { id, topic, payload });
  const restored = page => page.evaluate(async () => {
    const { HubAccountUsage } = await import('/src/hub/HubAccountUsage.ts');
    return new HubAccountUsage().getSnapshot();
  });

  test('account usage follows the hidden spare and inactive Runners across account switches and Hub reload', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, accountUsage: true });
    await configure(page);
    await expect(page.locator('.runner-row')).toHaveCount(0);
    await send(page, 'pty-1', sample('codex', 'Case', 10, {
      five_hour_remaining_percent: precision, five_hour_resets_at: 1234.25,
    }, 'Original Label'));
    await expect.poll(() => restored(page)).toEqual([{
      agent_id: 'codex', profile_name: 'Case', account_label: 'Original Label',
      observations: { five_hour_remaining_percent: field(precision, 10), five_hour_resets_at: field(1234.25, 10) },
    }]);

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
    const expected = [
      { agent_id: 'codex', profile_name: 'Case', account_label: 'New Label', observations: {
        five_hour_remaining_percent: field(null, 20), weekly_remaining_percent: field('0', 30),
        five_hour_resets_at: field(1234.25, 10), available_reset_credits: field(0, 30),
        account_credit_balance: field('1.000000000000000007E-20', 20),
      } },
      { agent_id: 'claude', profile_name: 'Case', account_label: 'Case', observations: {
        five_hour_remaining_percent: field('0', 25),
      } },
      { agent_id: 'codex', profile_name: 'case', account_label: 'case', observations: {
        weekly_resets_at: field(2000.5, 21),
      } },
    ];
    await expect.poll(() => restored(page)).toEqual(expected);

    await inactive.click({ button: 'middle' });
    await page.getByRole('dialog').locator('.tab-close-confirm').click();
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.observed.has('pty-1'))).toBe(true);
    await send(page, 'pty-1', sample('codex', 'Case', 19, {
      five_hour_remaining_percent: '75', weekly_resets_at: null,
    }, 'Stale Label'));
    expected[0].observations.weekly_resets_at = field(null, 19);
    await expect.poll(() => restored(page)).toEqual(expected);
  });

  test('account usage store publishes read-only updates, persists removal and accepts registration again', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async ({ initial, invalid, later }) => {
      const { HubAccountUsage } = await import('/src/hub/HubAccountUsage.ts');
      const store = new HubAccountUsage();
      const sizes = [];
      const unsubscribe = store.subscribe(() => sizes.push(store.getSnapshot().length));
      store.receive(initial);
      const first = store.getSnapshot();
      store.receive(invalid);
      const invalidIgnored = store.getSnapshot() === first;
      store.receive({ ...initial, observations: { weekly_remaining_percent: '90' } });
      const tieRetained = store.getSnapshot() === first;
      const removed = store.remove(initial.agent_id, initial.profile_name);
      const afterRemoval = new HubAccountUsage().getSnapshot();
      store.receive(later);
      unsubscribe();
      const frozen = [first, first[0], first[0].observations, first[0].observations.weekly_remaining_percent].every(Object.isFrozen);
      return { sizes, invalidIgnored, tieRetained, removed, afterRemoval, frozen, restored: new HubAccountUsage().getSnapshot() };
    }, {
      initial: sample('codex', 'Profile', 25, { weekly_remaining_percent: precision }),
      invalid: sample('codex', 'Profile', 26, { weekly_remaining_percent: '100.000000000000000000001' }),
      later: sample('codex', 'Profile', 24, { five_hour_remaining_percent: '0' }),
    });
    expect(result).toEqual({
      sizes: [1, 0, 1], invalidIgnored: true, tieRetained: true, removed: true, afterRemoval: [], frozen: true,
      restored: [{ agent_id: 'codex', profile_name: 'Profile', account_label: 'Profile',
        observations: { five_hour_remaining_percent: field('0', 24) } }],
    });
  });

  test('account usage coverage is optional for existing Runner connections', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page);
    await create(page);
    await send(page, 'pty-1', sample('codex', 'Profile', 25, { weekly_remaining_percent: '0' }));
    expect(await restored(page)).toEqual([]);
    await expect(page.getByRole('region', { name: 'Account Usage' })).toHaveCount(0);
    await expect(page.locator('.sidebar-groups')).toHaveCount(0);
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  });
  test('account usage frees its sidebar space after the last removal and re-registers on observation', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, accountUsage: true });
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
    expect(await restored(page)).toEqual([]);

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
    await expect(codex).toContainText('Reset credits2');
    await expect(codex).toContainText('1.000000000000000007E-20');
    await expect(claude).toContainText('Side account');
    await expect(claude.getByRole('meter')).toHaveCount(1);
    await expect(claude.locator('.account-usage-quota')).toHaveAttribute('data-color', 'green');
    await expect(claude).not.toContainText(/Reset credits|Credit balance/);
    const fiveHour = codex.getByRole('meter', { name: '5-hour' });
    const weekly = codex.getByRole('meter', { name: 'Weekly' });
    await expect(weekly).toHaveAttribute('aria-valuetext', '0%');
    await expect(weekly.locator('..')).toHaveAttribute('data-color', 'red');
    await expect(weekly).toHaveAttribute('aria-description', /^Last observed:[^\n]+$/);
    await expect(fiveHour.locator('..')).toHaveAttribute('data-color', 'yellow');
    await expect(fiveHour).toHaveAttribute('aria-description', /Last observed:.*\nReset scheduled:/);
    await page.locator('.runner-row .nav-row').first().click();
    await expect(fiveHour).toHaveAttribute('aria-valuetext', '40%');
    await page.clock.fastForward(61_000);
    await expect(fiveHour).toHaveAttribute('aria-valuetext', '40% · Awaiting update');
    await expect(codex.getByText('Awaiting update')).toBeVisible();
    await send(page, 'pty-2', sample('codex', 'shared', (deadline + 1) * 1_000_000, {
      five_hour_remaining_percent: '20',
    }, 'Work account'));
    await expect(fiveHour).toHaveAttribute('aria-valuetext', '20%');
    await expect(fiveHour.locator('..')).toHaveAttribute('data-color', 'red');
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
    await page.evaluate(() => {
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'agent-runner-hub.account-usage.v1') {
          Storage.prototype.setItem = save;
          throw new DOMException('Fixture write failure', 'QuotaExceededError');
        }
        return save.call(this, key, value);
      };
    });
    await toggle.focus();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await expect(remove).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    await expect(usage.getByRole('alert')).toContainText('Could not remove');
    await expect(usage.getByRole('listitem')).toHaveCount(5);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(usage.getByRole('listitem')).toHaveCount(4);
    await expect(toggle).toBeFocused();
    await page.reload();
    await expect(usage.getByRole('listitem')).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.observed.has('pty-1'))).toBe(true);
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
}
