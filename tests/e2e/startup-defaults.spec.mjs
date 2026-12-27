import { test, expect, useRunnerTestSettings } from './runner-test-setup.mjs';
import { quickMenu } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { restore, runner, preferences, evidence, effects } from './quick-settings-fixture.mjs';

useRunnerTestSettings();

async function prepare(page, startupConfig, options = {}) {
  await restore(page, [null, null], { ...options, startupConfig, destinationCatalogs: ['accounts', 'models', 'subagent_roles'],
    roles: [{ id: 'test-role', label: 'Test role', description: 'Test', enabled: true,
      dialogue: true, specialist: false, handoff: false, disabled_reason: '' }],
    singleEntry: { provider: 'codex', runMode: 'task-run' } });
  await runner(page, 0).click();
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const calls = window.defaultCalls = [];
    const saved = window.savedDefaults = { provider: 'claude', run_mode: 'task-run', account: 'first',
      model: 'm0', reasoning_effort: 'medium', service_tier: 'default' };
    bridge.invoke = async (command, args) => {
      if (command !== 'runner_feature' || args.request.feature !== 'startup_defaults') return invoke(command, args);
      const request = args.request.request;
      const { setting, operation, value, agent_id, reasoning_effort } = request;
      const id = 91000 + calls.push(request);
      const features = f.sessions.get(args.id).feature.features;
      if (args.id === window.timeoutRunner && setting === 'account') {
        features.results.push({ id, feature: 'startup_defaults', operation,
          state: 'outcome-unknown', code: 'CONTROL_COMPLETION_TIMEOUT' });
        await f.publish(args.id);
        return { state: 'submitted', id, generation: features.generation };
      }
      const reply = { api_version: 1, session_id: args.id, setting, agent_id: agent_id ?? null,
        status: 'accepted', revision: 'rev-' + setting };
      if (value) {
        if (value === 'm2' && !reasoning_effort) Object.assign(reply, { status: 'rejected',
          code: 'REASONING_SELECTION_REQUIRED', reasoning_efforts: ['high'] });
        else if (value === 'm3') Object.assign(reply, { status: 'rejected', code: 'STARTUP_DEFAULT_CONFLICT' });
        else {
          saved[setting] = value;
          if (reasoning_effort) saved.reasoning_effort = reasoning_effort;
          reply.changed = true;
          if (value === 'm4') Object.assign(reply, { status: 'failure', outcome_unknown: true,
            actual_result: 'Completion uncertain', recommended_next_action: 'Check saved preference' });
        }
      }
      reply.saved = ['model', 'reasoning_effort'].includes(setting)
        ? { model: saved.model, reasoning_effort: saved.reasoning_effort } : saved[setting];
      if (window.holdInspection && !value) {
        window.holdInspection = false;
        await new Promise(resolve => { window.releaseInspection = resolve; });
      }
      features.results.push({ id, feature: 'startup_defaults', operation, state: reply.status, reply, phase: 'completed' });
      await f.publish(args.id);
      return { state: 'submitted', id, generation: features.generation };
    };
    for (const [id, session] of f.sessions) if (session.feature) {
      session.feature.features.startupDefaults = { version: 1, operations: ['startup_defaults.inspect', 'startup_defaults.set'],
        global_settings: ['provider', 'run_mode'], provider_settings: ['account', 'model', 'reasoning_effort', 'service_tier'],
        run_modes: ['task-run', 'direct-run', 'issue-run', 'subagent-run', 'design-run'] };
      await f.publish(id);
    }
  });
}
const trigger = (page, name) => page.locator('.quick-grid button[name="' + name + '"]');
const star = (page, id) => quickMenu(page).locator('.quick-option[value="' + id + '"] ~ .quick-star');
const writes = page => page.evaluate(() => window.defaultCalls.filter(r => r.value));
const accountStar = (page, name) => quickMenu(page).locator('.quick-star-row').filter({ hasText: name }).locator('.quick-star');

test('timeout and failed readback leave healthy stars interactive and report one incident', async ({ page }) => {
  await prepare(page);
  const account = trigger(page, 'account');
  await account.click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { window.timeoutRunner = 'pty-1'; });
  await accountStar(page, 'second').click();
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'CONTROL_COMPLETION_TIMEOUT' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.defaultCalls.map(r => r.operation)))
    .toEqual(['startup_defaults.inspect', 'startup_defaults.set', 'startup_defaults.inspect']);
  await expect(quickMenu(page)).not.toContainText(/CONTROL_COMPLETION_TIMEOUT|Inspect startup defaults/);
  await expect(quickMenu(page).locator('.quick-startup-note')).toHaveCount(0);
  await runner(page, 1).click();
  await account.click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  for (const [field, value] of [['model', 'm2'], ['reasoning', 'medium'], ['fast', 'fast'], ['account', 'second']]) {
    await trigger(page, field).click();
    const target = field === 'account' ? accountStar(page, value) : star(page, value);
    await expect(target).toBeEnabled();
    await expect(target).toHaveAttribute('aria-pressed', 'false');
    const checked = await quickMenu(page).locator('[aria-current=true]').allTextContents();
    await target.hover();
    await expect(target).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await target.click();
    if (field === 'model') await quickMenu(page).getByRole('group').getByText('high').click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(await quickMenu(page).locator('[aria-current=true]').allTextContents()).toEqual(checked);
    await page.keyboard.press('Escape');
  }
  expect((await writes(page)).map(r => r.value)).toEqual(['second', 'm2', 'm2', 'medium', 'fast', 'second']);
  await runner(page, 0).click();
  await account.click();
  await expect(accountStar(page, 'second')).toHaveAttribute('aria-pressed', 'true');
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('returning to Hub reconciles an external account change without changing the session', async ({ page }) => {
  await prepare(page);
  const account = trigger(page, 'account');
  await account.click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  const checked = await quickMenu(page).locator('[aria-current=true]').allTextContents();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.savedDefaults.account = 'second'; });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await page.evaluate(() => window.defaultCalls.length)).toBe(1);
  await account.click();
  await expect(accountStar(page, 'second')).toHaveAttribute('aria-pressed', 'true');
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'false');
  expect(await quickMenu(page).locator('[aria-current=true]').allTextContents()).toEqual(checked);
  expect(await page.evaluate(() => window.defaultCalls.map(r => r.operation)))
    .toEqual(['startup_defaults.inspect', 'startup_defaults.inspect']);
});

test('only a settings invalidation retires an independent pending account inspection', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => { window.holdInspection = true; });
  await trigger(page, 'account').click();
  await page.waitForFunction(() => !!window.releaseInspection);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-2').control.deliveryIncomplete = true;
    await f.publish('pty-2', true);
    window.releaseInspection();
  });
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.defaultCalls.length)).toBe(1);
  await page.evaluate(() => {
    window.holdInspection = true;
    delete window.releaseInspection;
    window.dispatchEvent(new Event('focus'));
  });
  await page.waitForFunction(() => !!window.releaseInspection);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    window.savedDefaults.account = 'second';
    f.sessions.get('pty-1').control.results.push({ id: 701, command: '/account', state: 'accepted', changed: true });
    await f.publish('pty-1');
    window.releaseInspection();
  });
  await expect(accountStar(page, 'second')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.defaultCalls.length)).toBe(3);
});

test('another connection can inspect and write before a late read completes', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => { window.holdInspection = true; });
  await trigger(page, 'account').click();
  await page.waitForFunction(() => !!window.releaseInspection);
  await runner(page, 1).click();
  await trigger(page, 'account').click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await accountStar(page, 'second').click();
  await expect(accountStar(page, 'second')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.releaseInspection());
  await runner(page, 0).click();
  await trigger(page, 'account').click();
  await expect(accountStar(page, 'second')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.defaultCalls.length)).toBe(3);
});

test('restored authentication retries the open menu without replaying the failed write', async ({ page }) => {
  await prepare(page);
  await trigger(page, 'account').click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { window.timeoutRunner = 'pty-1'; });
  await accountStar(page, 'second').click();
  await expect.poll(() => page.evaluate(() => window.defaultCalls.length)).toBe(3);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    delete window.timeoutRunner;
    session.control.state = 'connecting';
    await f.publish('pty-1', true);
    session.control.state = 'ready';
    session.control.presentationGeneration++;
    await f.publish('pty-1', true);
  });
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await expect(accountStar(page, 'second')).toBeEnabled();
  expect(await writes(page)).toHaveLength(1);
});

test('a timeout already shown by the observation banner is not repeated', async ({ page }) => {
  await prepare(page);
  await trigger(page, 'account').click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.timeoutRunner = 'pty-1';
    const control = f.sessions.get(id).control;
    control.observationCurrent = false;
    control.observationFailure = { requestId: 8001, status: 'timeout', phase: null, code: 'CONTROL_COMPLETION_TIMEOUT' };
    await f.publish(id, true);
  });
  const banners = page.locator('.runner-status-incident').filter({ hasText: 'CONTROL_COMPLETION_TIMEOUT' });
  await expect(banners).toBeVisible();
  await accountStar(page, 'second').click();
  await expect.poll(() => page.evaluate(() => window.defaultCalls.length)).toBe(3);
  await expect(banners).toHaveCount(1);
  await expect(quickMenu(page)).not.toContainText('CONTROL_COMPLETION_TIMEOUT');
});

test('failed inspection retries on reopen and failed refresh retains a confirmed star', async ({ page }) => {
  await prepare(page);
  const account = trigger(page, 'account');
  await page.evaluate(() => { window.timeoutRunner = 'pty-1'; });
  await account.click();
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'CONTROL_COMPLETION_TIMEOUT' })).toBeVisible();
  await expect(accountStar(page, 'second')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { delete window.timeoutRunner; });
  await account.click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    window.timeoutRunner = 'pty-1';
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(() => page.evaluate(() => window.defaultCalls.length)).toBe(3);
  await runner(page, 1).click();
  await account.click();
  await expect(accountStar(page, 'first')).toHaveAttribute('aria-pressed', 'true');
  await expect(accountStar(page, 'second')).toBeEnabled();
  expect(await writes(page)).toHaveLength(0);
});

test('future mode stays visible and inert in both menus and saved startup stars', async ({ page }) => {
  const modes = ['direct-run', 'future-run', 'task-run', 'issue-run', 'subagent-run'];
  await prepare(page, undefined, { modes });
  await page.evaluate(async modes => {
    window.savedDefaults.run_mode = 'future-run';
    for (const [id, session] of window.__nativeFixture.sessions) {
      if (!session.feature) continue;
      session.feature.features.startupDefaults.run_modes = modes;
      await window.__nativeFixture.publish(id);
    }
  }, modes);
  const before = await preferences(page);
  for (const entry of [false, true]) {
    if (entry) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await trigger(page, 'mode').click();
    const menu = quickMenu(page);
    const option = menu.locator('.quick-option[value="future-run"]');
    const favorite = star(page, 'future-run');
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    expect(await menu.locator('.quick-star-row .quick-option').evaluateAll(rows => rows.map(r => r.value))).toEqual(modes);
    const reason = 'This version of Hub does not support this run mode.';
    await expect(option.locator('small')).toHaveText(reason);
    for (const button of [option, favorite]) {
      await expect(button).toBeDisabled();
      await expect(button).toHaveCSS('color', 'rgb(115, 121, 131)');
      await expect(button).toHaveAttribute('title', reason);
      await expect(button).toHaveAttribute('tabindex', '-1');
      await button.click({ force: true });
      await button.press('Enter');
      await button.press('Space');
      await expect(menu).toBeVisible();
    }
    await menu.locator('.quick-option[value="direct-run"]').press('ArrowDown');
    await expect(menu.locator('.quick-option[value="task-run"]')).toBeFocused();
    await page.keyboard.press('Escape');
  }
  expect(await writes(page)).toEqual([]);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  expect((await preferences(page)).singleEntry).toEqual(before.singleEntry);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await trigger(page, 'mode').click();
  await expect(quickMenu(page).locator('[value="future-run"] small')).toHaveText('현재 Hub 버전에서 지원하지 않는 런 모드입니다.');
});


test('Only ordinary modes offer startup stars and update the global mode across tabs', async ({ page }) => {
  await prepare(page, undefined, { brief: true, design: {} });
  await trigger(page, 'mode').click();
  await expect(page.locator('.quick-option:is([value="design-run"], [value="art-run"])')).toHaveCount(0);
  await star(page, 'issue-run').click();
  await expect(star(page, 'issue-run')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await runner(page, 1).click();
  await trigger(page, 'mode').click();
  await expect(star(page, 'issue-run')).toHaveAttribute('aria-pressed', 'true');
  expect(await writes(page)).toMatchObject([{ setting: 'run_mode', value: 'issue-run' }]);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('authenticated startup Provider changes refresh an open list once', async ({ page }) => {
  await prepare(page);
  await trigger(page, 'provider').click();
  await expect(star(page, 'claude')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const [id, session] = [...f.sessions].find(([, s]) => s.feature);
    session.control.observation.configured_startup_agent_id = window.savedDefaults.provider = 'codex';
    await f.publish(id);
    await f.publish(id);
  });
  await expect(star(page, 'codex')).toHaveAttribute('aria-pressed', 'true');
  await star(page, 'claude').click();
  await expect(star(page, 'claude')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await trigger(page, 'provider').click();
  await expect(star(page, 'claude')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.defaultCalls.map(r => [r.setting, r.value ?? null])))
    .toEqual([['provider', null], ['provider', null], ['provider', 'claude']]);
});

test('account changes stay with the originating Provider and refresh only on demand', async ({ page }) => {
  await prepare(page, { 'pty-2': { provider: 'claude' } });
  const account = trigger(page, 'account');
  const first = quickMenu(page).locator('.quick-star-row').filter({ hasText: 'first' }).locator('.quick-star');
  for (const index of [0, 1]) {
    await runner(page, index).click();
    await account.click();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
  }
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const [id, session] = [...f.sessions].find(([, s]) => s.feature?.config.current.account.agent_id === 'codex');
    window.savedDefaults.account = 'second';
    session.control.results.push({ id: 702, command: '/account', state: 'accepted', changed: true });
    await f.publish(id);
  });
  await account.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await runner(page, 0).click();
  await account.click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.defaultCalls.map(r => [r.setting, r.agent_id]))).toEqual([
    ['account', 'codex'], ['account', 'claude'], ['account', 'codex']]);
});

test('terminal default changes retire only applicable reads across Runner tabs', async ({ page }) => {
  await prepare(page);
  await trigger(page, 'mode').click();
  await expect(star(page, 'task-run')).toHaveAttribute('aria-pressed', 'true');
  await trigger(page, 'model').click();
  await expect(star(page, 'm0')).toBeEnabled();
  await page.keyboard.press('Escape');
  const reads = () => page.evaluate(() => window.defaultCalls.filter(r => !r.value).map(r => [r.setting, r.agent_id ?? null]));
  const warm = await reads();
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const [id, session] = [...f.sessions].find(([, s]) => s.feature);
    window.savedDefaults.run_mode = 'direct-run';
    session.control.results.push({ id: 701, command: '/run-mode', state: 'accepted', phase: 'completed' });
    await f.publish(id);
  });
  await runner(page, 1).click();
  expect(await reads()).toEqual(warm);
  await trigger(page, 'mode').click();
  await expect(star(page, 'direct-run')).toHaveAttribute('aria-pressed', 'true');
  await star(page, 'task-run').click();
  await expect(star(page, 'task-run')).toHaveAttribute('aria-pressed', 'true');
  expect(await writes(page)).toMatchObject([{ setting: 'run_mode', value: 'task-run' }]);
  await page.keyboard.press('Escape');
  await runner(page, 0).click();
  await trigger(page, 'mode').click();
  await expect(star(page, 'task-run')).toHaveAttribute('aria-pressed', 'true');
  await trigger(page, 'model').click();
  await expect(star(page, 'm0')).toBeEnabled();
  expect(await reads()).toEqual([...warm, ['run_mode', null]]);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('six isolated stars, saved pair, explicit choice, conflict and shared updates', async ({ page }, info) => {
  await prepare(page);
  const menu = quickMenu(page);
  await page.setViewportSize({ width: 608, height: 416 });
  const before = await preferences(page);
  for (const [field, value] of [['provider', 'codex'], ['mode', 'subagent-run'], ['model', 'm2'],
    ['reasoning', 'medium'], ['fast', 'fast'], ['account', 'second']]) {
    const button = trigger(page, field);
    await button.click();
    const target = field === 'account'
      ? menu.locator('.quick-star-row').filter({ hasText: value }).locator('.quick-star') : star(page, value);
    await expect(target).toBeEnabled();
    const selected = await menu.locator('[aria-current=true]').allTextContents();
    await target.click();
    if (field === 'model') {
      await expect(target).toHaveAttribute('aria-pressed', 'false');
      await expect(menu.getByRole('group')).toBeVisible();
      await info.attach('model-effort', { body: await menu.screenshot(), contentType: 'image/png' });
      await menu.getByRole('group').getByText('high').click();
    }
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(await target.evaluate(el => el.getBoundingClientRect().right <= innerWidth &&
      el.getBoundingClientRect().left >= el.previousElementSibling.getBoundingClientRect().right)).toBe(true);
    const count = (await writes(page)).length;
    await target.click();
    expect(await writes(page)).toHaveLength(count);
    expect(await menu.locator('[aria-current=true]').allTextContents()).toEqual(selected);
    if (field === 'model') {
      await star(page, 'm3').click();
      await expect(page.locator('.runner-status-incident').filter({ hasText: 'STARTUP_DEFAULT_CONFLICT' })).toBeVisible();
      await expect(target).toHaveAttribute('aria-pressed', 'true');
      expect((await writes(page)).filter(r => r.value === 'm3')).toHaveLength(1);
    }
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
  for (const r of await writes(page)) {
    expect(r.revision).toBe('rev-' + r.setting);
    expect(r.agent_id).toBe(['provider', 'run_mode'].includes(r.setting) ? undefined : 'codex');
  }
  await trigger(page, 'location').click();
  await expect(menu.locator('.quick-star')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect((await preferences(page)).runnerSelections).toEqual(before.runnerSelections);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await runner(page, 1).click();
  await trigger(page, 'mode').click();
  await expect(star(page, 'subagent-run')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await trigger(page, 'mode').click();
  await expect(star(page, 'subagent-run')).toHaveAttribute('aria-pressed', 'true');
  await star(page, 'direct-run').click();
  await expect(star(page, 'direct-run')).toHaveAttribute('aria-pressed', 'true');
  expect((await preferences(page)).singleEntry).toEqual(before.singleEntry);
});

test('dark theme focus, role navigation and uncertain write reconciliation', async ({ page }, info) => {
  await prepare(page);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await trigger(page, 'mode').click();
  const current = star(page, 'task-run');
  await expect(current).toHaveCSS('color', 'rgb(255, 204, 25)');
  await current.focus();
  await page.keyboard.press('ArrowDown');
  await expect(star(page, 'issue-run')).toBeFocused();
  await info.attach('dark-modes', { body: await quickMenu(page).screenshot(), contentType: 'image/png' });
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await expect(quickMenu(page).locator('[value="test-role"]')).toBeVisible();
  await expect(quickMenu(page).locator('.quick-star')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await trigger(page, 'model').click();
  await star(page, 'm4').click();
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'Check saved preference' })).toBeVisible();
  await expect(star(page, 'm4')).toHaveAttribute('aria-pressed', 'true');
  expect(await writes(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.defaultCalls.filter(row => row.setting === 'model'
    && row.operation === 'startup_defaults.inspect'))).toHaveLength(2);
});

test('named model favorite submits its original ID', async ({ page }) => {
  const models = ['m0', 'm1'].map(id => ({ id, display_name: 'Codex ' + id,
    reasoning_efforts: ['medium'], service_tiers: ['default'] }));
  await prepare(page, { 'pty-1': { models } });
  await trigger(page, 'model').click();
  const favorite = star(page, 'm1');
  await expect(favorite).toHaveAccessibleDescription('Codex m1');
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  expect(await writes(page)).toContainEqual(expect.objectContaining({ setting: 'model', value: 'm1' }));
});

test('startup profile and saved model determine eligibility independently of session choices', async ({ page }) => {
  await prepare(page, { 'pty-1': { modelNames: {
    first: { Latest: 'Session latest' }, second: { Latest: 'Startup latest' },
  } } }, { latest: true });
  const menu = quickMenu(page);
  await trigger(page, 'account').click();
  const second = menu.locator('.quick-star-row').filter({ hasText: 'second' }).locator('.quick-star');
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await trigger(page, 'model').click();
  await expect(star(page, 'Latest')).toHaveAccessibleDescription('Startup latest');
  await expect(menu.locator('.quick-option[value="Latest"]')).toHaveAccessibleName('Session latest');
  await expect(star(page, 'm2')).toBeDisabled();
  await expect(menu.locator('.quick-option[value="m2"]')).toBeEnabled();
  await expect(menu.locator('.quick-option[value="s1"]')).toBeDisabled();
  await star(page, 's1').click();
  await expect(star(page, 's1')).toHaveAttribute('aria-pressed', 'true');
  await expect(menu.locator('.quick-option[value="s1"]')).toHaveAttribute('aria-current', 'false');
  const current = menu.locator('.quick-option[aria-current="true"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute('value', 'm0');
  await expect(current.getByText('✓', { exact: true })).toBeVisible();
  await trigger(page, 'fast').click();
  await expect(star(page, 'default')).toBeEnabled();
  await expect(star(page, 'fast')).toBeDisabled();
  await expect(menu.locator('.quick-option[value="fast"]')).toBeEnabled();
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});
