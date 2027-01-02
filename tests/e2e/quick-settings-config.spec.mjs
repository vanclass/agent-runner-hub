import { test, expect, useRunnerTestSettings } from './runner-test-setup.mjs';
import { chooseQuick, expectQuickChoice, quickField, quickMenu } from './quick-settings-actions.mjs';
import { preferences, evidence, effects, setup, restore, runner } from './quick-settings-fixture.mjs';
import { chooseAppPreference } from './application-menu.mjs';

useRunnerTestSettings();

const artConfig = { latest: true, startupConfig: { 'pty-1': { current: { automatic_art_director: true } } } };
const art = 'automatic_art_director', language = 'automatic_language_director';
const both = { [art]: true, [language]: false };
const languageLabel = 'Run Language Director automatically';

test('Director switches show all four combinations and submit only the changed key', async ({ page }) => {
  await setup(page, false, { latest: true, startupConfig: { 'pty-1': { current: both } } });
  const expected = { ...both };
  const mode = quickField(page, 'Run Mode');
  await mode.click();
  const option = quickMenu(page).getByRole('button', { name: languageLabel, exact: true });
  await expect(option).toHaveAttribute('aria-pressed', 'false');
  await expect(option).toContainText('new Task Run and Issue Run');
  await expect(quickMenu(page).locator('[value="' + art + '"] + [value="' + language + '"]')).toBeVisible();
  for (const key of [language, art, language, art]) {
    await quickMenu(page).locator('[value="' + key + '"]').click();
    expected[key] = !expected[key];
    await expect.poll(async () => (await evidence(page))[0].settings[key]).toBe(expected[key]);
    await mode.click();
    for (const id of [art, language])
      await expect(quickMenu(page).locator('[value="' + id + '"]')).toHaveAttribute('aria-pressed', String(expected[id]));
    for (const edit of effects((await evidence(page))[0]).slice(-2)) expect(edit.desired).toEqual({ [key]: expected[key] });
  }
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await quickField(page, '실행 모드').click();
  await expect(quickMenu(page).getByRole('button', { name: 'Language Director 자동 실행', exact: true }))
    .toHaveAttribute('aria-pressed', 'false');
});

test('Art Director is independent of Run Mode and follows the Runner receipt', async ({ page }) => {
  await setup(page, false, artConfig);
  const mode = quickField(page, 'Run Mode');
  const toggle = quickMenu(page).getByRole('button', { name: 'Art Director' });
  await mode.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toContainText('new Task Run and Issue Run');
  await expect(quickMenu(page).locator('[value="automatic_language_director"]')).toHaveCount(0);
  const before = await preferences(page);
  for (const enabled of [false, true]) {
    await quickMenu(page).locator('[value="issue-run"]').focus();
    await page.keyboard.press('ArrowDown');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Space');
    await expect(mode).toBeFocused();
    await expect.poll(async () => (await evidence(page))[0].settings.automatic_art_director).toBe(enabled);
    await mode.click();
    await expect(toggle).toHaveAttribute('aria-pressed', String(enabled));
    await expect(quickMenu(page).locator('[value="task-run"]')).toHaveAttribute('aria-current', 'true');
    const edits = effects((await evidence(page))[0]).slice(-2);
    expect(edits.map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
    for (const edit of edits) expect(edit.desired).toEqual({ automatic_art_director: enabled });
  }
  expect(await preferences(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await quickField(page, '실행 모드').click();
  const localized = quickMenu(page).getByRole('button', { name: 'Art Director', exact: true });
  await expect(localized).toHaveAttribute('aria-pressed', 'true');
  await expect(localized).toContainText('새로 시작하는 작업 실행과 이슈 실행');
});

test('Unavailable Language Director retains its value while Art stays available', async ({ page }) => {
  await setup(page, false, { latest: true, startupConfig: { 'pty-1': { current: both, availability: { [language]: false } } } });
  await quickField(page, 'Run Mode').click();
  const toggle = quickMenu(page).getByRole('button', { name: languageLabel });
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(quickMenu(page).getByRole('button', { name: 'Art Director' })).toBeEnabled();
});

test('Art Director preserves configuration errors and the inspected state', async ({ page }) => {
  await setup(page, false, { latest: true, startupConfig: {
    'pty-1': { ...artConfig.startupConfig['pty-1'], applyOutcome: 'failed' },
  } });
  await chooseQuick(page, 'Run Mode', 'Art Director');
  await expect(page.getByText(/AUTOMATIC_ART_DIRECTOR_WRITE_FAILED/).first()).toBeVisible();
  await quickField(page, 'Run Mode').click();
  await expect(quickMenu(page).locator('[value="automatic_art_director"]')).toHaveAttribute('aria-pressed', 'true');
});

test('Art Director reconciles a stale revision without replaying the change', async ({ page }) => {
  await setup(page, false, artConfig);
  await page.evaluate(() => {
    window.__nativeFixture.sessions.get(window.__quickSession).feature.config.holdOperation = 'session_config.apply';
  });
  await chooseQuick(page, 'Run Mode', 'Art Director');
  const applies = async () => effects((await evidence(page))[0]).filter(r => 'automatic_art_director' in (r.desired ?? {})
    && r.operation === 'session_config.apply').length;
  await expect.poll(applies).toBe(1);
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
    config.current.automatic_art_director = false;
    config.revision = 'f'.repeat(64);
    config.holdOperation = '';
    config.complete();
  });
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: /CONFIG_REVISION_STALE/ })).toBeVisible();
  await quickField(page, 'Run Mode').click();
  await expect(quickMenu(page).locator('[value="automatic_art_director"]')).toHaveAttribute('aria-pressed', 'false');
  expect(await applies()).toBe(1);
});

test('Art Director sends the inspected toggle to Runner during work despite an unavailable projection', async ({ page }) => {
  await setup(page, false, artConfig);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__quickSession, s = f.sessions.get(id);
    s.feature.features.sessionConfig.independent_quick_settings = true;
    s.control.observation.execution.owned_execution_alive = true;
    const config = s.feature.config, read = config.configuration.bind(config);
    config.configuration = () => ({ ...read(), setting_application: { automatic_art_director: 'unavailable' } });
    await f.publish(id, true);
  });
  await chooseQuick(page, 'Run Mode', 'Art Director');
  await expect.poll(async () => effects((await evidence(page))[0]).filter(r => r.desired?.automatic_art_director === false)
    .map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
});

test('Art Director is unavailable without an inspected Boolean', async ({ page }) => {
  await setup(page);
  await quickField(page, 'Run Mode').click();
  const option = quickMenu(page).locator('[value="automatic_art_director"]');
  await expect(option).toHaveCount(0);
  await expect(quickMenu(page).locator('[value="automatic_language_director"]')).toHaveCount(0);
  await expect(quickMenu(page).locator('[value="issue-run"]')).toBeEnabled();
});

const namedModels = [
  ['Latest', 'Latest'], ['default', 'Default'], ['claude-opus-5-5', 'Opus 5.5'],
  ['sonnet', 'Sonnet 5.5'], ['fable', 'Fable 5.2'], ['claude-fable-5-1', 'Fable 5.1'],
  ['haiku', 'Haiku 5.5'], ['older', '   '], ['legacy'],
].map(([id, display_name]) => ({ id, display_name, reasoning_efforts: ['medium'], service_tiers: ['default'],
  ...(id === 'Latest' && { agent_id: 'claude', effective_id: 'claude-opus-5-5', default_reasoning_effort: 'medium' }),
  ...(id === 'claude-opus-5-5' && { selection_aliases: ['opus'] }) }));

async function watchPreferenceWrites(page) {
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    if (window.preferenceWrites !== undefined) {
      window.preferenceWrites = 0;
      return;
    }
    window.preferenceWrites = 0;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === 'agent-runner-hub.preferences.v1') window.preferenceWrites++;
      return setItem.call(this, key, value);
    };
  });
}

async function expectCurrentModel(page, id) {
  const rows = quickMenu(page).locator('.quick-option');
  const checked = rows.getByText('✓', { exact: true });
  await expect(rows.first()).toBeVisible();
  await expect(quickMenu(page).locator('.quick-option[aria-current="true"]')).toHaveCount(id ? 1 : 0);
  await expect(checked).toHaveCount(id ? 1 : 0);
  if (id) {
    const active = quickMenu(page).locator(`button[value="${id}"]`);
    await expect(active).toHaveAttribute('aria-current', 'true');
    await expect(active.getByText('✓', { exact: true })).toBeVisible();
  }
}

for (const [requested, expected] of [
  ['opus', 'claude-opus-5-5'], ['Latest', 'Latest'], ['default', 'default'],
  ['fable', 'fable'], ['claude-opus-5-5', 'claude-opus-5-5'], ['haiku', 'haiku'],
  ['missing', null], ['shared', null],
]) test(`model checkmark for restored ${requested} on both surfaces`, async ({ page }) => {
  const account = { agent_id: 'claude', profile_name: 'first' };
  const models = namedModels.map(m => m.id === 'sonnet' || m.id === 'haiku'
    ? { ...m, display_name: 'Same name', selection_aliases: ['shared', 'fable', 'default'] } : m);
  const config = { provider: 'claude', models, current: { model: { id: requested, reasoning_effort: 'medium' } } };
  const execution = { account, modelProvider: 'claude', model: requested, reasoning: 'medium', tier: 'default' };
  await restore(page, [null], { latest: true, singleEntry: { provider: 'claude', execution },
    startupConfig: { 'pty-1': config, 'pty-2': config } });
  for (const [index, tab] of [page.locator('.single-entry'), runner(page, 0)].entries()) {
    await tab.click();
    if (requested === 'Latest' && index === 1) {
      await page.evaluate(async () => {
        const f = window.__nativeFixture;
        const c = f.sessions.get('pty-1').feature.config;
        c.latestId = 'claude-opus-5-5';
        await f.publish('pty-1', true);
      });
      await expect(quickField(page, 'Model')).toHaveText('Opus 5.5');
    }
    await watchPreferenceWrites(page);
    await quickField(page, 'Model').click();
    await expect(quickMenu(page).locator('[value="claude-opus-5-5"]')).toBeVisible();
    await expectCurrentModel(page, expected);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.preferenceWrites)).toBe(0);
  }
  expect((await preferences(page)).singleEntry.execution).toMatchObject(execution);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('open Runner menu follows refreshed alias metadata without changing settings', async ({ page }) => {
  await setup(page, false, { latest: true, startupConfig: { 'pty-1': { provider: 'claude', models: namedModels,
    current: { model: { id: 'opus', reasoning_effort: 'medium' } } } } });
  const model = quickField(page, 'Model');
  await watchPreferenceWrites(page);
  await model.click();
  await expectCurrentModel(page, 'claude-opus-5-5');
  const before = await preferences(page);
  const settings = (await evidence(page))[0].settings;
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get(window.__quickSession);
    session.control.state = 'connecting';
    await f.publish(window.__quickSession, true);
    const c = session.feature.config, original = c.models();
    c.models = () => [...original, { ...original[2], id: 'opus' }];
    session.control.state = 'ready';
    session.control.presentationGeneration++;
    await f.publish(window.__quickSession, true);
  });
  await expect(model).toHaveAttribute('aria-expanded', 'true');
  await expectCurrentModel(page, 'opus');
  await page.keyboard.press('Escape');
  await model.click();
  await expectCurrentModel(page, 'opus');
  expect(await preferences(page)).toEqual(before);
  expect(await page.evaluate(() => window.preferenceWrites)).toBe(0);
  expect((await evidence(page))[0].settings).toEqual(settings);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('legacy menu uses the configured ID even with a different next execution', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get(window.__quickSession).feature.config;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), next_execution: {
      model: { id: 'm2', reasoning_effort: 'medium' }, service_tier: 'default' } });
    await f.publish(window.__quickSession, true);
  });
  const model = quickField(page, 'Model');
  await expect(model).toHaveText('m2');
  await model.click();
  await expectCurrentModel(page, 'm0');
});

test('pending choice leaves the active alias checked in the same account', async ({ page }) => {
  await setup(page, false, { latest: true, startupConfig: { 'pty-1': { provider: 'claude', models: namedModels,
    current: { model: { id: 'opus', reasoning_effort: 'medium' } } } } });
  await quickField(page, 'Model').click();
  await expectCurrentModel(page, 'claude-opus-5-5');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get(window.__quickSession).feature.config;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), pending_settings: { model: { id: 'Latest' } } });
    await f.publish(window.__quickSession, true);
  });
  await expect(quickMenu(page).locator('[value="Latest"] .quick-reserved')).toHaveCount(2);
  await expectCurrentModel(page, 'claude-opus-5-5');
});

async function checkModelMenu(page, single) {
  const model = quickField(page, 'Model');
  await expect(model).toHaveAccessibleName('Model · Opus 5.5');
  await expect(model).toHaveAttribute('title', /Opus 5.5/);
  await model.click();
  const labels = quickMenu(page).locator('.quick-option-label');
  await expect(labels).toHaveText([...(single ? ['—'] : []), ...namedModels.map(m => m.display_name?.trim() || m.id)]);
  await expect(quickMenu(page).getByRole('button', { name: 'Fable 5.1', exact: true })).toBeVisible();
  await expectCurrentModel(page, 'claude-opus-5-5');
  await expect(quickMenu(page).locator('button[value="Latest"]')).toHaveAttribute('aria-current', 'false');
  expect(await labels.evaluateAll(rows => rows.every(row => row.getBoundingClientRect().right <= innerWidth))).toBe(true);
  await page.keyboard.press('Escape');
}

for (const width of [800, 1280]) test(`Runner model names on both surfaces at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 780 });
  const account = { agent_id: 'claude', profile_name: 'first' };
  const execution = { account, modelProvider: 'claude', model: 'opus', reasoning: 'medium' };
  const config = { provider: 'claude', models: namedModels,
    current: { model: { id: 'claude-opus-5-5', reasoning_effort: 'medium' } } };
  await restore(page, [null], { latest: true, singleEntry: { provider: 'claude', execution },
    startupConfig: { 'pty-1': config, 'pty-2': config } });
  await page.locator('.single-entry').click();
  await checkModelMenu(page, true);
  expect((await preferences(page)).singleEntry.execution.model).toBe('opus');
  await chooseQuick(page, 'Model', 'Fable 5.1');
  await expect.poll(async () => (await preferences(page)).singleEntry.execution.model).toBe('claude-fable-5-1');
  await runner(page, 0).click();
  await checkModelMenu(page, false);
});

test('Latest reservation registers, replaces, cancels and persists only after settlement', async ({ page }) => {
  await setup(page, false, { latest: true, destinationCatalogs: ['models'],
    startupConfig: { 'pty-1': { current: { model: { id: 'Latest', reasoning_effort: 'low' } },
      modelNames: { second: { s2: 'Destination model' } } } } });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get(window.__quickSession), c = s.feature.config;
    c.reservedAccount = c.accounts[1];
    c.modelReservation = {};
    const project = c.configuration.bind(c);
    c.configuration = () => ({ ...project(), setting_application: { model: 'reservation' },
      pending_settings: { ...c.modelReservation, ...(c.reservedAccount && { service_tier: 'fast' }) }, post_run_actions: c.actions ?? [] });
    await f.publish(window.__quickSession, true);
  });
  const model = quickField(page, 'Model');
  await chooseQuick(page, 'Model', 'Latest');
  await expect(model).toHaveAttribute('aria-description', 'Reserved: Latest');
  await model.click();
  await expect(quickMenu(page).locator('button[value="Latest"] .quick-reserved')).toHaveCount(2);
  await expectCurrentModel(page, null);
  await chooseQuick(page, 'Model', 'Destination model');
  await expect(model).toHaveAttribute('aria-description', 'Reserved: Destination model');
  await model.click();
  await expectCurrentModel(page, null);
  await expect(quickMenu(page).locator('[value="s2"] .quick-reserved')).toHaveCount(2);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession)
    .feature.config.modelReservation.model.id)).toBe('s2');
  await chooseQuick(page, 'Model', 'Cancel reservation');
  await expect(model).not.toHaveAttribute('aria-description');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-description', 'Reserved: Fast on');
  await model.click();
  await expectCurrentModel(page, null);
  await expect(quickMenu(page).locator('.quick-reserved')).toHaveCount(0);
  await chooseQuick(page, 'Model', 'Latest');
  await expect(model).toHaveAttribute('aria-description', 'Reserved: Latest');
  await expect(model).toHaveAttribute('aria-label', 'Model · fixture-concrete');

  const saved = async () => Object.values((await preferences(page))?.runnerSelections ?? {}).find(p => p.model)?.model;
  expect(await saved()).toBeUndefined();
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get(window.__quickSession), c = s.feature.config;
    c.actions = [{ run_id: 'run', action_id: 'tuning', kind: 'destination_settings_change',
      run_phase: 'released', phase: 'completed', terminal: true, settings: c.modelReservation,
      settlement: { outcome: 'completed', evidence: 'applied' } }];
    c.current.account = c.reservedAccount;
    c.current.model = { id: 'Latest', reasoning_effort: 'max' };
    c.reservedAccount = null;
    c.modelReservation = {};
    await f.publish(window.__quickSession, true);
  });
  await expect(model).toHaveText('fixture-concrete');
  await expect(model).not.toHaveAttribute('aria-description');
  await expect.poll(saved).toMatchObject({ model: 'Latest', reasoning_effort: 'max' });
  await model.click();
  await expectCurrentModel(page, 'Latest');
  await expect(quickMenu(page).locator('.quick-reserved')).toHaveCount(0);
  const outcomes = await page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession)
    .feature.features.results.flatMap(r => r.reply?.results?.map(step => step.reservation_outcome) ?? []));
  expect(outcomes).toEqual(['registered', 'replaced', 'cancelled', 'registered']);
});

test('Latest keeps requested reasoning separate from the applied and next pairs', async ({ page }) => {
  const bar = await setup(page, false, { latest: true, lowOnly: true, startupConfig: { 'pty-1': {
    current: { model: { id: 'Latest', reasoning_effort: 'max' } } } } });
  const model = quickField(page, 'Model'), effort = quickField(page, 'Reasoning effort');
  await model.click();
  const first = quickMenu(page).locator('.quick-option').first();
  await expect(first.locator('.quick-option-label')).toHaveText('Latest');
  await expect(model).toHaveText('fixture-replacement');
  await expect(effort).toHaveText('low');
  await expect(model).not.toHaveAttribute('aria-description');
  await expect(first).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  const saved = async () => Object.values((await preferences(page)).runnerSelections).find(p => p.model)?.model;
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect.poll(saved).toMatchObject({ model: 'Latest', reasoning_effort: 'max', service_tier: 'fast' });
  await chooseQuick(page, 'Reasoning effort', 'low');
  await expect.poll(saved).toMatchObject({ model: 'Latest', reasoning_effort: 'low' });
  await chooseQuick(page, 'Model', 'm2');
  await expect(model).toHaveText('m2');
  await expect(bar).toHaveAttribute('aria-busy', 'false');
  await expect.poll(saved).toMatchObject({ model: 'm2' });
  const writes = effects((await evidence(page)).find(s => effects(s).length));
  expect(writes.filter(r => r.operation.endsWith('.apply')).map(r => r.desired)).toEqual([
    { service_tier: 'fast' },
    { model: { reasoning_effort: 'low' } }, { model: { id: 'm2' } },
  ]);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get(window.__quickSession);
    s.control.observation.execution.owned_execution_alive = true;
    s.feature.config.current.model = { id: 'Latest', reasoning_effort: 'max' };
    await f.publish(window.__quickSession, true);
  });
  await expect(model).toHaveText('fixture-replacement');
  await expect(model).not.toHaveAttribute('aria-description');
});

test('Single Entry edits a saved Claude opus alias after the catalog Runner exits', async ({ page }) => {
  const account = { agent_id: 'claude', profile_name: 'first' };
  const execution = { account, modelProvider: 'claude', model: 'opus', reasoning: 'ultra' };
  const concrete = { id: 'opaque-id', reasoning_efforts: ['ultra', 'persistent'], service_tiers: ['default'] };
  const models = [
    { ...concrete, id: 'Latest', agent_id: 'claude', effective_id: concrete.id, default_reasoning_effort: 'ultra' },
    { ...concrete, id: 'other', reasoning_efforts: ['low'] }, concrete,
  ];
  await restore(page, [], { latest: true, singleEntry: { provider: 'claude', execution },
    startupConfig: { 'pty-1': { provider: 'claude', models } } });
  await expectQuickChoice(page, 'Model', concrete.id);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  const before = await evidence(page);
  await expect(quickField(page, 'Model')).toHaveText('opus');
  await quickField(page, 'Reasoning effort').click();
  await expect(quickMenu(page).locator('.quick-option-label')).toHaveText(['—', 'ultra', 'persistent']);
  await chooseQuick(page, 'Reasoning effort', 'persistent');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('persistent');
  await expect.poll(async () => (await preferences(page)).singleEntry.execution)
    .toEqual({ ...execution, reasoning: 'persistent' });
  await chooseQuick(page, 'Account', '—');
  await chooseQuick(page, 'Account', 'first');
  await expect.poll(async () => (await preferences(page)).singleEntry.execution)
    .toEqual({ ...execution, reasoning: 'persistent' });
  expect((await evidence(page)).map(s => s.config)).toEqual(before.map(s => s.config));
});

test('Saved Claude alias uses the observed concrete model for Provider efforts', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await setup(page, false, { latest: true, startupConfig: { 'pty-1': {
    provider: 'claude', current: { model: { id: 'opus', reasoning_effort: 'persistent' } },
    models: [{ id: 'fixture-opus', reasoning_efforts: ['ultra', 'persistent'], service_tiers: ['default'] }],
  } } });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get(window.__quickSession).feature.config;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), next_execution: {
      model: { id: 'fixture-opus', reasoning_effort: c.current.model.reasoning_effort }, service_tier: 'default' } });
    await f.publish(window.__quickSession, true);
  });
  await expect(quickField(page, 'Model')).toHaveText('fixture-opus');
  await quickField(page, 'Model').click();
  await expect(quickMenu(page).locator('[value="fixture-opus"]')).toBeVisible();
  await expectCurrentModel(page, null);
  await page.keyboard.press('Escape');
  const effort = quickField(page, 'Reasoning effort');
  await expect(effort).toHaveText('persistent');
  const size = await effort.evaluate(button => {
    const range = document.createRange();
    range.selectNodeContents(button);
    return { grid: button.parentElement.clientWidth, button: button.getBoundingClientRect().width,
      content: button.clientWidth - 2 * parseFloat(getComputedStyle(button).paddingLeft),
      text: range.getBoundingClientRect().width };
  });
  console.log('Reasoning fit', size);
  expect(size.text).toBeLessThanOrEqual(size.content);
  expect((await evidence(page))[0].settings.model.id).toBe('opus');
  await effort.click();
  await expect(quickMenu(page).locator('.quick-option-label')).toHaveText(['ultra', 'persistent']);
  await page.keyboard.press('Escape');
  await expect(effort).toBeFocused();
  await chooseQuick(page, 'Reasoning effort', 'ultra');
  const saved = async () => Object.values((await preferences(page)).runnerSelections).find(p => p.model)?.model;
  await expect.poll(saved).toMatchObject({ agent_id: 'claude', model: 'opus', reasoning_effort: 'ultra' });
  expect(effects((await evidence(page))[0]).map(r => r.desired)).toEqual([
    { model: { reasoning_effort: 'ultra' } }, { model: { reasoning_effort: 'ultra' } },
  ]);
});

test('Latest stays qualified across Provider changes', async ({ page }) => {
  await setup(page, false, { latest: true, destinationCatalogs: ['accounts', 'models'] });
  await chooseQuick(page, 'Model', 'Latest');
  await expect(quickField(page, 'Model')).toHaveText('fixture-concrete');
  await chooseQuick(page, 'Reasoning effort', 'max');
  const picks = async () => Object.values((await preferences(page)).runnerSelections)[0].providerPreferences;
  await expect.poll(picks).toMatchObject({ codex: { model: { model: 'Latest', reasoning_effort: 'max' } } });
  await chooseQuick(page, 'Provider', 'Claude');
  await expect(quickField(page, 'Provider')).toHaveText('Claude');
  await chooseQuick(page, 'Model', 'Latest');
  await expect.poll(picks).toMatchObject({
    codex: { model: { agent_id: 'codex', model: 'Latest', reasoning_effort: 'max' } },
    claude: { model: { agent_id: 'claude', model: 'Latest' } },
  });
  await quickField(page, 'Model').click();
  await expectCurrentModel(page, 'Latest');
  const writes = (await evidence(page)).flatMap(s => effects(s))
    .filter(r => r.operation.endsWith('.apply') && r.desired.model?.id);
  expect(writes.map(r => r.desired.model)).toEqual([
    { id: 'Latest', agent_id: 'codex' }, { id: 'Latest', agent_id: 'claude' },
  ]);
});

test('location follows committed mode and retains independent destinations', async ({ page }, info) => {
  await setup(page);
  const field = page.locator('.quick-grid button[name=location]'), menu = quickMenu(page);
  const path = '/fixture/' + 'long directory/'.repeat(12) + 'end';
  const mode = name => chooseQuick(page, 'Run Mode', name);
  const open = async direct => {
    await field.click();
    await expect(menu.locator('form')).toHaveCount(direct ? 1 : 0);
    await expect(menu.locator('button[value="workspace"],button[value="project:Exact"]')).toHaveCount(direct ? 0 : 2);
    await expect(menu.getByRole('button', { name: '—', exact: true })).toHaveCount(direct ? 0 : 1);
    await expect(menu).not.toContainText('/clear');
    if (!direct) await expect(menu).not.toContainText('Direct / Pure Direct');
    await expect(menu.locator('.quick-heading, .directory-field label')).toHaveText([
      direct ? 'Working directory' : 'Project / Target',
    ]);
  };
  await open(false);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(field).toHaveText(/^Exact/);
  await mode('Direct Run');
  await expect(field).toHaveText('—');
  await open(true);
  const input = menu.getByRole('textbox');
  await expect(menu.locator('.current-folder strong')).toHaveText('Not set');
  await menu.screenshot({ path: info.outputPath('unset.png') });
  await input.fill(path);
  await input.selectText();
  await input.press('ControlOrMeta+x');
  await expect(input).toHaveValue('');
  await input.press('ControlOrMeta+v');
  await expect(menu.getByRole('textbox')).toHaveValue(path);
  await menu.getByRole('textbox').press('Enter');
  await expect(field).toHaveText(path);
  await page.setViewportSize({ width: 640, height: 650 });
  await expect(field).toHaveAttribute('title', 'Direct / Pure Direct Root · ' + path);
  expect(await field.evaluate(b => b.scrollWidth > b.clientWidth && getComputedStyle(b).textOverflow === 'ellipsis')).toBe(true);
  await mode('Task Run');
  await expect(field).toHaveText(/^Exact/);
  await expect(field).toHaveAttribute('title', /long registered Target/);
  await mode('Direct Run');
  await expect(field).toHaveText(path);
  await open(true);
  await expect(menu.getByRole('textbox')).toHaveValue(path);
  await menu.screenshot({ path: info.outputPath('directory.png') });
  await expect(menu.getByRole('button')).toHaveCount(1);
  await input.fill('');
  await page.keyboard.press('Escape');
  await expect(field).toHaveText(path);
  await open(true);
  await expect(input).toHaveValue(path);
  await input.fill('');
  await input.press('Enter');
  await expect(field).toHaveText('—');
  await mode('Task Run');
  await expect(field).toHaveText(/^Exact/);
  await mode('Issue Run');
  await open(false);
  await menu.screenshot({ path: info.outputPath('targets.png') });
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
  await mode('Pure Direct Run');
  await open(true);
  await page.locator('textarea[data-instruction]').click();
  await expect(menu).toHaveCount(0);
  const session = (await evidence(page)).find(s => s.id === 'pty-1');
  expect(session.settings).toMatchObject({ target: 'project:Exact', root: '', run_mode: 'pure-direct-run' });
  expect(effects(session).filter(r => r.operation.endsWith('.apply')).map(r => r.desired)).toEqual([
    { target: 'project:Exact' }, { run_mode: 'direct-run' }, { root: path }, { run_mode: 'task-run' },
    { run_mode: 'direct-run' }, { root: '' }, { run_mode: 'task-run' }, { run_mode: 'issue-run' },
    { run_mode: 'pure-direct-run' },
  ]);
});

test('Subagent Run exposes the optional Target only', async ({ page }) => {
  await restore(page, [null], { startupConfig: { 'pty-1': {
    current: { run_mode: 'subagent-run', target: '', root: '/hidden' },
  } } });
  await runner(page, 0).click();
  const field = quickField(page, 'Project / Target');
  await expect(field).toHaveText('—');
  await field.click();
  await expect(quickMenu(page).locator('form')).toHaveCount(0);
  await expect(quickMenu(page)).not.toContainText('Direct / Pure Direct');
  await expect(quickMenu(page).getByRole('button', { name: '—' })).toHaveAttribute('aria-current', 'true');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(field).toHaveText(/^Exact/);
});

test('a reserved directory clear stays visible and cancels with null', async ({ page }) => {
  await restore(page, [null], { latest: true, startupConfig: { 'pty-1': {
    current: { run_mode: 'direct-run', root: '/kept' },
  } } });
  await runner(page, 0).click();
  const field = quickField(page, 'Direct / Pure Direct Root');
  await expect(field).toHaveText('/kept');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
    c.rootReservation = {};
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), setting_application: { root: 'reservation' },
      pending_settings: { target: 'project:Exact', ...c.rootReservation } });
    await f.publish('pty-1', true);
  });
  await field.click();
  await quickMenu(page).getByRole('textbox').fill('');
  await quickMenu(page).getByRole('textbox').press('Enter');
  await expect(field).toHaveAttribute('aria-description', 'Reserved: Clear Direct Root');
  await expect(field).toContainText('/kept');
  await chooseQuick(page, 'Direct / Pure Direct Root', 'Cancel reservation');
  await expect(field).not.toHaveAttribute('aria-description');
  const [session] = await evidence(page);
  expect(session.settings).toMatchObject({ root: '/kept', run_mode: 'direct-run' });
  expect(effects(session).map(r => r.desired)).toEqual([{ root: '' }, { root: '' }, { root: null }, { root: null }]);
});

test('Active Task Run reselects unset to cancel only the Target reservation', async ({ page }) => {
  await restore(page, [null], { latest: true, quickConfirm: true, startupConfig: { 'pty-1': {
    current: { target: '', run_mode: 'task-run', root: '/fixture/folder' },
  } } });
  await runner(page, 0).click();
  const location = 'Project / Target';
  await expect(quickField(page, location)).toHaveText('—');
  await expectQuickChoice(page, location, 'Exact');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    s.control.observation.execution.owned_execution_alive = true;
    c.targetReservation = '';
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), setting_application: { target: 'reservation', run_mode: 'reservation' },
      pending_settings: { run_mode: 'issue-run', ...(c.targetReservation && { target: c.targetReservation }) } });
    await f.publish('pty-1', true);
  });
  const field = quickField(page, location);
  await chooseQuick(page, location, 'Exact');
  await expect(field).toHaveAttribute('aria-description', 'Reserved: Exact');
  await field.click();
  const unset = quickMenu(page).getByRole('button', { name: '—', exact: true });
  await expect(unset).toHaveAttribute('aria-current', 'true');
  await expect(quickMenu(page).getByText('Cancel reservation')).toHaveCount(0);
  await unset.click();
  await expect(field).not.toHaveAttribute('aria-description', /Reserved/);
  await expect(quickField(page, 'Run Mode')).toHaveAttribute('aria-description', 'Reserved: Issue Run');
  const [session] = await evidence(page);
  expect(session.settings).toMatchObject({ target: '', run_mode: 'task-run', root: '/fixture/folder' });
  expect(effects(session).map(r => r.desired)).toEqual([
    { target: 'project:Exact' }, { target: 'project:Exact' }, { target: null }, { target: null },
  ]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('Active Work keeps all controls open and gates Target and Root separately', async ({ page }) => {
  const bar = await setup(page);
  await expectQuickChoice(page, 'Model', 'm1');
  const publish = target => page.evaluate(async target => {
    const f = window.__nativeFixture, s = f.sessions.get(window.__quickSession), c = s.feature.config;
    s.feature.features.sessionConfig.independent_quick_settings = true;
    s.control.observation.execution.owned_execution_alive = true;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), setting_application: { service_tier: 'next_execution',
      target: target ? 'reservation' : 'unavailable', root: target ? 'unavailable' : 'immediate' } });
    await f.publish(window.__quickSession, true);
  }, target);
  await publish(false);
  await expect(bar.locator('.quick-grid button[aria-disabled="false"]')).toHaveCount(7);
  await quickField(page, 'Project / Target').click();
  const option = name => quickMenu(page).locator('button.quick-option').filter({ hasText: name });
  await expect(option('Exact')).toHaveAttribute('aria-disabled', 'true');
  await expect(option('Direct / Pure Direct Root')).toHaveCount(0);
  await publish(true);
  await expect(option('Exact')).toHaveAttribute('aria-disabled', 'false');
  await expect(option('Direct / Pure Direct Root')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-description', 'Next execution: Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'false');
});

test('Runner quick settings discover Providers and resume Work and options after None', async ({ page }) => {
  const bar = await setup(page);
  const counts = () => page.evaluate(() => {
    const { sessions } = window.__nativeFixture;
    const { config, requests } = sessions.get(window.__quickSession).feature;
    return { inspect: config.requests.filter(r => r.operation === 'session_config.inspect').length,
      inspectStarts: config.requests.filter(r => r.operation === 'session_config.inspect' && r.offset === 0).length,
      providers: config.requests.filter(r => r.operation === 'session_config.providers').length,
      work: requests.filter(r => r.operation === 'work.list').length };
  });
  await expect.poll(counts).toMatchObject({ inspectStarts: 1, inspect: 3, providers: 1 });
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
  await expectQuickChoice(page, 'Model', 'm1');
  await expect.poll(async () => (await counts()).work).toBeGreaterThan(inactive.work);
  expect((await counts()).inspect).toBe(inactive.inspect);
  expect((await counts()).providers).toBe(1);
});

test('Runner quick settings reuse startup options across elapsed time, tab changes and menu openings', async ({ page }) => {
  await page.clock.install();
  const bar = await setup(page);
  const trigger = bar.getByRole('button', { name: 'Model · m0' });
  const popup = bar.getByRole('dialog', { name: 'Model' });
  const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests);
  await expect.poll(async () => (await requests()).filter(r => r.operation === 'session_config.inspect').map(r => r.offset))
    .toEqual([0, 2, 4]);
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
  await expectQuickChoice(page, 'Model', 'm4');
  await expect(bar).toHaveAttribute('aria-busy', 'false');
  const startup = await requests();
  const perSession = async () => (await evidence(page)).map(s => s.config
    .map(request => [request.operation, request.offset ?? null]));
  const expected = [['session_config.providers', null], ...[0, 2, 4].map(offset => ['session_config.inspect', offset])];
  await expect.poll(perSession).toEqual([expected, expected]);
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
  const counts = { startup, perSession: await perSession(), menus, change };
  await info.attach('configuration-requests', { body: JSON.stringify(counts), contentType: 'application/json' });
  expect(menus).toEqual([]);
  expect(change).toEqual(['plan', 'apply']);
});

test('Runner Quick Settings dispatches after submission and with an unrelated command still queued', async ({ page }) => {
  await setup(page);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Submit work before changing a setting.');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect.poll(async () => (await evidence(page))[0].work.filter(r => r.operation === 'work.submit').length).toBe(1);
  const applies = async () => effects((await evidence(page))[0]).filter(r => r.operation === 'session_config.apply').length;
  const before = await applies();
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
  expect(await applies()).toBe(before + 1);
  await input.fill('/status');
  await input.press('Enter');
  const queued = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').control.results
    .some(result => result.command === '/status' && result.state === 'queued'));
  await expect.poll(queued).toBe(true);
  await chooseQuick(page, 'Reasoning effort', 'high');
  await expect.poll(applies).toBe(before + 2);
  expect(await queued()).toBe(true);
});

test('Runner Quick Settings Account selection does not require a destination model catalog', async ({ page }) => {
  const bar = await setup(page);
  await quickField(page, 'Account').click();
  const second = quickMenu(page).getByRole('button', { name: 'second', exact: true });
  await expect(second).toBeVisible();
  await page.evaluate(() => {
    window.__nativeFixture.sessions.get(window.__quickSession).feature.config.fault = 'missing';
  });
  await second.click();
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
});

test('Runner quick settings use the applicable model when changing reasoning', async ({ page }) => {
  await page.clock.install();
  const bar = await setup(page);
  const popup = bar.getByRole('dialog');
  await expectQuickChoice(page, 'Model', 'm1');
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
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: /CONFIG_REVISION_STALE/ })).toBeVisible();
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
  await expect(page.locator('.quick-feedback, .quick-interaction')).toHaveCount(0);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('/provider');
  await input.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('Current context will be released.');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(session => session.feature.features.results.filter(result => result.operation === 'interaction.respond')))).toEqual([]);
  await input.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession)
    .control.results[0]?.ownerStatus)).toBe('CANCELLED');
  await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(session => session.feature.config.requests.filter(request => request.operation === 'session_config.select_provider')))).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(1);
});

test('Runner quick settings use scoped catalogs, confirmed receipts and originating tab defaults', async ({ page }) => {
  const bar = await setup(page);
  const choose = async (button, choice) => {
    await bar.getByRole('button', { name: button }).click();
    await bar.getByRole('dialog').getByRole('button', { name: choice, exact: true }).click();
  };
  await choose('Reasoning effort · medium', 'high');
  await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
  await chooseQuick(page, 'Fast Mode', 'Default');
  const accountReads = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
    .filter(r => r.operation === 'session_config.inspect' && r.account?.profile_name === 'second').map(r => r.offset));
  expect(await accountReads()).toEqual([]);
  await choose('Account · first', 'second');
  await expect.poll(() => page.evaluate(() => {
    const { current, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
    return { account: current.account.profile_name, last: requests.filter(r => !r.operation.endsWith('.inspect')).slice(-2) };
  })).toMatchObject({ account: 'second' });
  await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
  await quickField(page, 'Model').click();
  await expectCurrentModel(page, 's0');
  await page.keyboard.press('Escape');
  await choose('Model · s0', 's1');
  await expect(bar).toHaveAttribute('aria-busy', 'false');
  const beforeDisabled = (await evidence(page)).flatMap(effects);
  await quickField(page, 'Fast Mode').click();
  await expect(quickMenu(page).getByRole('button', { name: 'Fast on', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect((await evidence(page)).flatMap(effects)).toEqual(beforeDisabled);
  expect(await accountReads()).toEqual([]);
  await choose('Run Mode · Task Run', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await bar.getByRole('dialog').getByRole('button', { name: /Browse/ }).click();
  await expect(bar.getByRole('button', { name: 'Direct / Pure Direct Root · /fixture/folder' })).toBeVisible();

  await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = 'CONFIG_PROVIDER_STALE'; });
  await choose('Provider · Codex', 'Claude');
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: /CONFIG_PROVIDER_STALE/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
  await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = ''; });
  await choose('Provider · Codex', 'Claude');
  await expect(bar.getByRole('button', { name: 'Provider · Claude' })).toBeVisible();
  await bar.getByRole('button', { name: 'Account · first' }).click();
  const accounts = bar.getByRole('dialog', { name: 'Account', exact: true });
  await expect(accounts.locator('.quick-heading')).toHaveText('Account');
  await expect(accounts.getByRole('button', { name: 'second', exact: true })).toHaveCount(0);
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
