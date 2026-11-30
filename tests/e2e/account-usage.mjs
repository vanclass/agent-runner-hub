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
    await page.getByRole('dialog').getByRole('button', { name: 'Terminate and close tab', exact: true }).click();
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
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  });
}
