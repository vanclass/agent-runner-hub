export function registerQuickSettings({ test, expect, transport, configure, create, chooseAppPreference }) {
  const tabId = index => '10000000-0000-4000-8000-' + String(index + 1).padStart(12, '0');
  const project = { binding_state: 'bound', owner: 'Project', project: 'Exact' };
  const saved = (provider, profile_name, model, fields = {}) => ({
    provider, accountIdentity: { agent_id: provider, profile_name },
    model: { agent_id: provider, model, reasoning_effort: 'high', service_tier: 'fast' }, ...fields,
  });
  const preferences = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')));
  const runner = (page, index) => page.locator('.runner-row').nth(index).locator('.nav-row');
  async function restore(page, choices, options = {}, recovery = [], previous = []) {
    await transport(page, undefined, { auto: true, work: true, quick: true, ...options });
    await page.addInitScript(({ tabs, selections }) => {
      if (sessionStorage.getItem('startup-seeded')) return;
      sessionStorage.setItem('startup-seeded', 'yes');
      localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
      localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs }));
      localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en',
        theme: 'light', confirmRunnerRemoval: true, singleEntry: { runMode: 'issue-run' }, runnerSelections: selections }));
    }, { tabs: choices.map((_, index) => ({ id: tabId(index), name: 'Saved ' + index, createdOrder: index + 1,
      installationRoot: '/fixture/install', launchOnOpen: true, recovery: recovery[index], lastVerified: previous[index] })),
      selections: Object.fromEntries(choices.flatMap((value, index) => value ? [[tabId(index), value]] : [])) });
    await page.goto('/');
    await expect(page.locator('.runner-row')).toHaveCount(choices.length);
  }
  const evidence = page => page.evaluate(() => [...window.__nativeFixture.sessions.values()].filter(s => s.feature).map(s => ({
    settings: s.feature.config.current, config: s.feature.config.requests, work: s.feature.requests,
    recovery: s.recoveries ?? [],
  })));
  const effects = entry => entry.config.filter(r =>
    ['session_config.select_provider', 'session_config.plan', 'session_config.apply'].includes(r.operation));

  test('a restored Runner with only allocation policy initializes from authenticated current settings', async ({ page }) => {
    const allocationPolicy = 'reuse-idle';
    await restore(page, [{ allocationPolicy }]);
    await runner(page, 0).click();
    await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(0)]).toMatchObject({
      initialized: true,
      allocationPolicy,
      target: { binding_state: 'bound', owner: 'Workspace' },
      accountIdentity: { agent_id: 'codex', profile_name: 'first' },
      model: { agent_id: 'codex', model: 'm0', reasoning_effort: 'medium', service_tier: 'default' },
      runMode: 'task-run',
    });
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
    const [restored] = await evidence(page);
    expect(effects(restored)).toEqual([]);
  });

  test('startup restoration keeps independent requests through reload and applies only the submitting tab', async ({ page }) => {
    const first = saved('codex', 'first', 'm2', { runMode: 'issue-run', target: project });
    const second = saved('codex', 'second', 's2', { runMode: 'pure-direct-run', root: 'D:/Explicit Root' });
    await restore(page, [first, second], { startupConfig: { 'pty-2': { provider: 'claude' } } }, [],
      [{ runMode: 'issue-run', target: project, workflowKind: '' }]);
    await runner(page, 0).click();
    const mode = page.getByRole('combobox', { name: 'Requested Run Mode' });
    await expect(mode).toHaveValue(JSON.stringify('issue-run'));
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toBeEnabled();
    const startup = await evidence(page);
    expect(startup.slice(0, 2).map(e => e.settings.run_mode)).toEqual(['task-run', 'task-run']);
    expect(startup.flatMap(effects)).toEqual([]);
    expect((await preferences(page)).runnerSelections).toEqual({ [tabId(0)]: first, [tabId(1)]: second });
    await page.reload();
    await runner(page, 0).click();
    await expect(mode).toHaveValue(JSON.stringify('issue-run'));
    await expect(input).toBeEnabled();
    await input.fill('Use saved tab settings');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    const [submitted, peer] = await evidence(page);
    expect(submitted.settings).toMatchObject({ run_mode: 'issue-run', target: 'project:Exact',
      model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast' });
    expect(effects(submitted).map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
    expect(effects(peer)).toEqual([]);
    expect(peer.work.filter(request => request.operation === 'work.submit')).toEqual([]);
    expect((await preferences(page)).singleEntry).toEqual({ runMode: 'issue-run' });
  });


  test('startup restoration keeps saved requests while exact work recovery proceeds', async ({ page }) => {
    const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
      task_number: '42', task_workload_id: 'exact-work-42' };
    const selection = saved('codex', 'first', 'm2', { target: project, runMode: 'issue-run' });
    const unresolved = { ...selection, provider: 'claude', runMode: 'future-run' };
    await restore(page, [selection, unresolved], {
      recoveryContexts: [{ reference, runMode: 'task-run', disposition: 'suspended' }],
    }, [{ state: 'eligible', runMode: 'task-run', reference }]);
    await expect.poll(async () => (await evidence(page))[0]?.recovery.some(r => r.operation === 'recovery.recover')).toBe(true);
    await runner(page, 1).click();
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
    expect((await evidence(page)).flatMap(effects)).toEqual([]);
    expect((await preferences(page)).runnerSelections).toEqual({ [tabId(0)]: selection, [tabId(1)]: unresolved });
  });

  test('shared Hub catalogs serve Single Entry, a new Runner tab, and repeated quick menus', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, quick: true });
    await configure(page);
    const model = page.getByRole('combobox', { name: 'Requested Model', exact: true });
    const mode = page.getByRole('combobox', { name: 'Requested Run Mode', exact: true });
    await expect(model.getByRole('option', { name: 'm4', exact: true })).toBeAttached();
    await mode.selectOption(JSON.stringify('issue-run'));
    await create(page);
    await create(page);
    const bar = page.getByRole('region', { name: 'Runner quick settings' });
    await expect(model.getByRole('option', { name: 'm4', exact: true })).toBeAttached();
    const counts = () => page.evaluate(() => {
      const requests = [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.config.requests);
      return {
        pages: requests.filter(r => r.operation === 'session_config.inspect' && r.offset > 0).map(r => r.offset),
        providers: requests.filter(r => r.operation === 'session_config.providers').length,
      };
    });
    for (const label of ['Runner 1', 'Runner 2']) {
      await page.locator('.runner-row').filter({ hasText: label }).click();
      await bar.getByRole('button', { name: 'Model · m0', exact: true }).click();
      await expect(bar.getByRole('dialog').getByRole('button', { name: 'm4', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await mode.selectOption(JSON.stringify('task-run'));
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect(mode).toHaveValue(JSON.stringify('issue-run'));
    expect(await counts()).toEqual({ pages: [2, 4], providers: 1 });
  });

  async function setup(page, quickConfirm = false) {
    await transport(page, undefined, { work: true, auto: true, quick: true, quickConfirm });
    await configure(page);
    await expect(page.getByRole('region', { name: 'Runner quick settings' })).toHaveCount(0);
    await create(page);
    const terminal = page.locator('.xterm-rows');
    await expect(terminal).toContainText(/pty-\d+:/);
    await terminal.evaluate(node => { window.__quickSession = node.textContent.match(/pty-\d+/)[0]; });
    return page.getByRole('region', { name: 'Runner quick settings' });
  }

  test('Runner quick settings discover Providers and resume Work and options after None', async ({ page }) => {
    const bar = await setup(page);
    const counts = () => page.evaluate(() => {
      const { config, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature;
      return { inspect: config.requests.filter(r => r.operation === 'session_config.inspect').length,
        providers: config.requests.filter(r => r.operation === 'session_config.providers').length,
        work: requests.filter(r => r.operation === 'work.list').length };
    });
    await expect.poll(async () => (await counts()).inspect).toBe(3);
    await page.clock.install();
    await page.evaluate(async () => {
      const session = window.__nativeFixture.sessions.get(window.__quickSession);
      const { config } = session.feature;
      session.subscription = 2;
      config.current.account = { agent_id: 'none', profile_name: '' };
      await window.__nativeFixture.publish(window.__quickSession, true);
    });
    await expect(bar.getByRole('button', { name: 'Provider · None' })).toBeVisible();
    const inactive = await counts();
    await page.clock.runFor(3500);
    expect(await counts()).toEqual(inactive);
    await bar.getByRole('button', { name: 'Provider · None' }).click();
    await bar.getByRole('button', { name: 'Codex', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await expect.poll(async () => Object.values((await preferences(page)).runnerSelections ?? {})[0]?.provider).toBe('codex');
    await expect.poll(async () => (await counts()).inspect).toBe(inactive.inspect + 1);
    await expect.poll(async () => (await counts()).work).toBeGreaterThan(inactive.work);
    expect((await counts()).providers).toBe(1);
  });

  test('Runner quick settings proportional row, anchored choices and themes', async ({ page }, info) => {
    const bar = await setup(page);
    const target = bar.getByRole('button', { name: /Project \/ Target · Workspace/ });
    await target.click();
    await bar.getByRole('dialog').getByRole('button', { name: 'Exact' }).click();
    await expect(bar.getByRole('button', { name: /long registered Target label/ })).toBeVisible();
    for (const width of [1440, 1101, 900, 640, 520]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await bar.locator('.quick-grid').evaluate(grid => {
        const buttons = [...grid.children];
        const bounds = buttons.map(button => button.getBoundingClientRect());
        const scroll = grid.parentElement;
        return { y: bounds.map(value => value.y), heights: bounds.map(value => value.height),
          widths: bounds.map(value => value.width), total: grid.getBoundingClientRect().width,
          gap: +getComputedStyle(grid).columnGap.replace('px', ''), scrolls: scroll.scrollWidth > scroll.clientWidth,
          clipped: buttons[6].scrollWidth > buttons[6].clientWidth, title: buttons[6].title };
      });
      expect(new Set(layout.y).size).toBe(1);
      expect(layout.heights).toEqual(Array(7).fill(31));
      expect(layout.widths[4]).toBe(30);
      expect(layout.gap).toBe(5);
      expect(layout.title).toContain('long registered Target label');
      const variable = layout.total - 60;
      [11, 14, 23, 9, 0, 17, 26].forEach((weight, i) => {
        if (weight) expect(Math.abs(layout.widths[i] - variable * weight / 100)).toBeLessThan(1);
      });
      if (width === 520) { expect(layout.scrolls).toBe(true); expect(layout.clipped).toBe(true); }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const model = bar.getByRole('button', { name: 'Model · m0', exact: true });
    for (const theme of ['light', 'black']) {
      if (theme === 'black') {
        await chooseAppPreference(page, 'view', 'theme', 'black');
        await page.locator('.application-menu-shield').click({ position: { x: 4, y: 100 } });
      }
      await model.click();
      const popup = bar.getByRole('dialog', { name: 'Model' });
      await expect(popup.locator('button[aria-current="true"]')).toHaveText('✓m0');
      const anchor = await model.boundingBox(), menu = await popup.boundingBox();
      expect(menu.y + menu.height).toBeLessThan(anchor.y);
      await info.attach('quick-settings-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
      await page.keyboard.press('Escape');
      await expect(model).toBeFocused();
      await expect(popup).toHaveCount(0);
    }
  });

  test('Runner quick settings reuse startup options across elapsed time, tab changes and menu openings', async ({ page }) => {
    await page.clock.install();
    const bar = await setup(page);
    const trigger = bar.getByRole('button', { name: 'Model · m0' });
    const popup = bar.getByRole('dialog', { name: 'Model' });
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests);
    await expect.poll(async () => (await requests()).length).toBe(4);
    const initial = await requests();
    await trigger.click();
    await expect(popup.getByRole('button', { name: 'm1', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.locator('.runner-row').first().click();
    await page.clock.fastForward(65_000);
    await trigger.click();
    await expect(popup.getByRole('button', { name: 'm1', exact: true })).toBeVisible();
    expect(await requests()).toEqual(initial);
  });

  test('Runner quick settings count startup, menu and reasoning requests', async ({ page }, info) => {
    const bar = await setup(page);
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .map(request => request.operation.replace('session_config.', '')));
    const trigger = bar.getByRole('button', { name: 'Reasoning effort · medium' });
    await expect(page.getByRole('combobox', { name: 'Requested Model' }).getByRole('option', { name: 'm1', exact: true })).toBeAttached();
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    await expect.poll(requests).toHaveLength(4);
    const startup = await requests();
    for (let i = 0; i < 2; i++) {
      await trigger.click();
      await expect(bar.getByRole('dialog').getByRole('button', { name: 'high' })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    const menus = (await requests()).slice(startup.length);
    await trigger.click();
    const choice = bar.getByRole('dialog').getByRole('button', { name: 'high' });
    await expect(choice).toBeVisible();
    const before = (await requests()).length;
    await choice.click();
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    const change = (await requests()).slice(before);
    const counts = { startup, menus, change };
    await info.attach('configuration-requests', { body: JSON.stringify(counts), contentType: 'application/json' });
    expect(startup.filter(op => op === 'inspect')).toHaveLength(3);
    expect(startup.filter(op => op === 'providers')).toHaveLength(1);
    expect(menus).toEqual([]);
    expect(change).toEqual(['plan', 'apply', 'inspect']);
  });

  test('Runner quick settings use the applicable model when changing reasoning', async ({ page }) => {
    await page.clock.install();
    const bar = await setup(page);
    const popup = bar.getByRole('dialog');
    await expect(page.getByRole('combobox', { name: 'Requested Model' }).getByRole('option', { name: 'm1', exact: true })).toBeAttached();
    await bar.getByRole('button', { name: 'Model · m0' }).click();
    await popup.getByRole('button', { name: 'm1', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Model · m1' })).toBeVisible();
    await bar.getByRole('button', { name: 'Reasoning effort · medium' }).click();
    await popup.getByRole('button', { name: 'high', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Model · m1' })).toBeVisible();
    await bar.getByRole('button', { name: 'Reasoning effort · high' }).click();
    const medium = popup.getByRole('button', { name: 'medium', exact: true });
    await expect(medium).toBeVisible();
    await page.evaluate(() => {
      window.__nativeFixture.sessions.get(window.__quickSession).feature.config.holdOperation = 'session_config.apply';
    });
    const applies = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .filter(r => r.operation === 'session_config.apply').length);
    const confirmed = await applies();
    await medium.click();
    await expect.poll(applies).toBe(confirmed + 1);
    await page.evaluate(() => {
      const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      config.current.model = { id: 'm2', reasoning_effort: 'medium' };
      config.revision = 'f'.repeat(64);
      config.holdOperation = '';
      config.complete();
    });
    await expect(bar.getByText(/CONFIG_REVISION_STALE/)).toBeVisible();
    expect(await page.evaluate(() => {
      const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      return config.current.model;
    })).toEqual({ id: 'm2', reasoning_effort: 'medium' });
    expect(await applies()).toBe(confirmed + 1);
  });

  test('Runner quick settings continue an advertised confirmation and preserve cancellation', async ({ page }) => {
    const bar = await setup(page, true);
    await page.evaluate(() => {
      for (const session of window.__nativeFixture.sessions.values())
        session.feature.config.providerRejection = 'CONFIG_CONFIRMATION_REQUIRED';
    });
    await bar.getByRole('button', { name: 'Provider · Codex' }).click();
    await bar.getByRole('dialog').getByRole('button', { name: 'Claude', exact: true }).click();
    await bar.getByRole('button', { name: 'Open /provider in Runner' }).click();
    await expect(bar.getByText('Current context will be released.')).toBeVisible();
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.features.results.filter(result => result.operation === 'interaction.respond')))).toEqual([]);
    await bar.getByRole('button', { name: 'Keep context' }).click();
    await expect(bar.getByText(/CANCELLED/)).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.config.requests.filter(request => request.operation === 'session_config.select_provider')))).toHaveLength(1);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });

  test('Runner quick settings use scoped catalogs, confirmed receipts and originating tab defaults', async ({ page }) => {
    const bar = await setup(page);
    const choose = async (button, choice) => {
      await bar.getByRole('button', { name: button }).click();
      await bar.getByRole('dialog').getByRole('button', { name: choice, exact: true }).click();
    };
    await choose('Reasoning effort · medium', 'high');
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await bar.getByRole('button', { name: 'Fast off' }).click();
    await expect(bar.getByRole('button', { name: 'Fast on' })).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: 'Fast on' }).click();
    const accountReads = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .filter(r => r.operation === 'session_config.inspect' && r.account?.profile_name === 'second').map(r => r.offset));
    expect(await accountReads()).toEqual([]);
    await choose('Account · first', 'second');
    await bar.getByRole('dialog').getByRole('button', { name: 's0', exact: true }).click();
    await expect.poll(() => page.evaluate(() => {
      const { current, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      return { account: current.account.profile_name, last: requests.filter(r => !r.operation.endsWith('.inspect')).slice(-2) };
    })).toMatchObject({ account: 'second' });
    await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
    await choose('Model · s0', 's1');
    await expect(bar.getByRole('button', { name: 'Fast unavailable for this model' })).toHaveAttribute('aria-disabled', 'true');
    expect(await accountReads()).toEqual([0, 2, 4]);
    await choose('Run Mode · Task Run', 'Direct Run');
    await bar.getByRole('dialog').getByRole('button', { name: /Browse/ }).click();
    await expect(bar.getByRole('button', { name: 'Direct / Pure Direct Root · /fixture/folder' })).toBeVisible();

    await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = 'CONFIG_PROVIDER_STALE'; });
    await choose('Provider · Codex', 'Claude');
    await expect(bar.getByText(/CONFIG_PROVIDER_STALE/)).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = ''; });
    await choose('Provider · Codex', 'Claude');
    await expect(bar.getByRole('button', { name: 'Provider · Claude' })).toBeVisible();
    await bar.getByRole('button', { name: 'Account · first' }).click();
    await expect(bar.getByRole('dialog').getByRole('button', { name: 'second', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.locator('.runner-row').first().click();
    await expect(bar.getByRole('button', { name: 'Provider · Claude' })).toBeVisible();

    const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
    await composer.fill('Quick settings preserve the originating tab.');
    await composer.press('Enter');
    await expect.poll(() => page.evaluate(() => {
      const { config, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature;
      return { submitted: requests.some(request => request.operation === 'work.submit'), ...config.current };
    })).toMatchObject({ submitted: true, run_mode: 'direct-run', root: '/fixture/folder',
      account: { agent_id: 'claude', profile_name: 'first' } });
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });
}
