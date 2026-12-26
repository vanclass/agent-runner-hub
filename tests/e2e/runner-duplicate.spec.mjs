import { test, expect, useRunnerTestSettings } from './runner-test-setup.mjs';
import { openTabMenu, activeFixtureSession } from './runner-tab-actions.mjs';
import { restore, evidence, effects, saved, preferences, runner, tabId } from './quick-settings-fixture.mjs';
import { chooseQuick, quickField } from './quick-settings-actions.mjs';
import { domain, display } from './runner-navigation-fixture.mjs';

import { appItem, chooseAppPreference, openAppEntry } from './application-menu.mjs';

useRunnerTestSettings();

const rows = page => page.locator('.runner-row');
const workspace = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
const ids = page => rows(page).evaluateAll(nodes => nodes.map(n => n.dataset.runnerId));
const selection = saved('codex', 'second', 's2', { runMode: 'issue-run',
  providerPreferences: { claude: { accountIdentity: null, model: null } } });

async function duplicate(page) {
  const before = await ids(page);
  const menu = await openTabMenu(rows(page).first());
  await menu.getByRole('menuitem', { name: 'Duplicate Runner tab' }).click();
  await expect(rows(page)).toHaveCount(before.length + 1);
  await expect(runner(page, 1)).toHaveAttribute('aria-current', 'page');
  await expect(runner(page, 1)).toHaveAttribute('title', 'Saved 0');
  const after = await ids(page);
  expect(before).not.toContain(after[1]);
  expect(after.toSpliced(1, 1)).toEqual(before);
  return after[1];
}

for (const state of ['idle', 'active', 'suspended', 'exited', 'disconnected']) {
  test('duplicate ' + state + ' without source requests', async ({ page }) => {
    await page.addInitScript(() => { window.copyCalls = []; });
    await restore(page, [selection, null]);
    await runner(page, 0).click();
    await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
    await chooseQuick(page, 'Project / Target', 'Exact');
    await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
    const draft = page.locator('textarea[data-instruction]');
    await draft.fill('never send this');
    await page.evaluate(async state => {
      const f = window.__nativeFixture, source = f.sessions.get('pty-1'), c = source.control;
      if (state === 'active') {
        c.activity = 'running';
        c.observation.execution.owned_execution_alive = true;
      }
      if (state === 'suspended') {
        c.activity = 'suspended';
        c.observation.attention.suspension_status = 'suspended';
      }
      if (state === 'disconnected') c.state = 'disconnected';
      if (state === 'exited') f.exit('pty-1');
      else await f.publish('pty-1', true);
      source.feature.config.hold = true;
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = (command, args) => {
        if (args?.id === 'pty-1' && /feature|command|refresh|input/.test(command)) window.copyCalls.push(command);
        return invoke(command, args);
      };
    }, state);
    const source = (await evidence(page))[0];
    const id = await duplicate(page);
    const pty = await activeFixtureSession(page);
    expect(pty).not.toBe('pty-1');
    const settings = source.settings;
    expect(settings.target).toBe('project:Exact');
    await expect.poll(async () => (await evidence(page)).find(row => row.id === pty)?.settings).toMatchObject(settings);
    await expect(draft).toHaveValue('');
    const result = await evidence(page);
    expect(effects(result[0])).toEqual(effects(source));
    expect(await page.evaluate(() => window.copyCalls)).toEqual([]);
    const created = result.find(row => row.id === pty);
    expect(created.work.filter(request => request.operation !== 'work.list')).toEqual([]);
    expect(created.recovery).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
    expect((await preferences(page)).runnerSelections[id]).toMatchObject(selection);
    expect((await workspace(page)).tabs.find(tab => tab.id === id)).not.toHaveProperty('recovery');
    if (state === 'idle') {
      await chooseQuick(page, 'Run Mode', 'Task Run');
      await runner(page, 0).click();
      await expect(draft).toHaveValue('never send this');
      await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
      await duplicate(page);
      const order = await ids(page);
      await page.reload();
      await expect(rows(page)).toHaveCount(4);
      expect(await ids(page)).toEqual(order);
      expect((await preferences(page)).runnerSelections[id].runMode).toBe('task-run');
    }
  });
}

test('custom membership and an empty URL with a trigger survive reload independently', async ({ page }) => {
  await restore(page, [null, null]);
  await display(page, 'custom');
  await page.evaluate(() => {
    const key = 'agent-runner-hub.workspace.v1';
    const value = JSON.parse(localStorage.getItem(key));
    value.presentation.customDomains.unshift({ id: crypto.randomUUID(), name: 'Other', tabs: [] });
    value.tabs[0].workCompletionUrl = { url: '', trigger: 'send-revision' };
    localStorage.setItem(key, JSON.stringify(value));
  });
  await page.reload();
  await expect(page.locator('.custom-domain-label')).toHaveCount(2);
  const id = await duplicate(page);
  await activeFixtureSession(page);
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  const stored = await workspace(page);
  expect(stored.presentation.customDomains.map(group => group.tabs)).toEqual([[], [tabId(0), id, tabId(1)]]);
  const names = [[], ['Saved 0', 'Saved 0', 'Saved 1']];
  expect(stored.presentation.customDomains.map(group => group.names)).toEqual(names);
  expect(stored.tabs.find(row => row.id === id).workCompletionUrl).toEqual({ url: '', trigger: 'send-revision' });
  expect(await ids(page)).toEqual([tabId(0), id, tabId(1)]);
  await display(page, 'unified');
  const extra = await duplicate(page);
  expect((await workspace(page)).presentation.customDomains.map(group => group.names)).toEqual(names);
  await display(page, 'custom');
  expect(await ids(page)).toEqual([tabId(0), extra, id, tabId(1)]);
  expect((await workspace(page)).presentation.customDomains[1].names).toEqual(['Saved 0', 'Saved 0', 'Saved 0', 'Saved 1']);
});

test('suspended recovery stays on the original when copying its saved selections', async ({ page }) => {
  const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
    task_number: '42', task_workload_id: 'exact-work-42' };
  await restore(page, [selection], {
    recoveryContexts: [{ reference, runMode: 'task-run', disposition: 'suspended', target: 'project:Exact' }],
    startupConfig: { 'pty-1': { current: { target: '' } } },
  }, [{ state: 'eligible', runMode: 'task-run', reference }]);
  await runner(page, 0).click();
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  const before = await workspace(page);
  expect(before.tabs[0].recovery.reference).toEqual(reference);
  const id = await duplicate(page);
  await expect(quickField(page, 'Run Mode')).toHaveText('Issue Run');
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  const tabs = (await workspace(page)).tabs;
  expect(tabs[0].recovery.reference).toEqual(reference);
  expect(tabs.find(row => row.id === id).recovery?.reference).toBeUndefined();
  expect(tabs.find(row => row.id === id).detachedRecovery).toBeUndefined();
  const pty = await activeFixtureSession(page);
  const result = await evidence(page);
  expect(effects(result[0])).toEqual([]);
  const reads = result.find(row => row.id === pty).recovery;
  for (const request of reads) expect(request).toEqual({ api_version: 1, operation: 'recovery.current' });
});

for (const variant of ['match', 'different', 'unavailable', 'rejected', 'failed']) {
  test('Project copy with unreadable completion - ' + variant, async ({ page }) => {
    await restore(page, [null], { pendingStartups: ['pty-2'], startupConfig: {
      'pty-1': { current: { target: 'project:Exact' } }, 'pty-3': { fault: 'copy-' + variant },
    } });
    await runner(page, 0).click();
    await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
    await duplicate(page);
    const diagnostic = page.locator('.runner-output-diagnostic');
    await expect(quickField(page, 'Project / Target')).toBeEnabled();
    if (variant === 'match') {
      await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
      await expect(diagnostic.filter({ hasText: /Could not copy|CONFIG_RECEIPT_UNVERIFIED/ })).toHaveCount(0);
    } else {
      const failure = diagnostic.filter({ hasText: 'Could not copy Project / Target' });
      await expect(failure).toContainText('results[0].committed.target');
      await expect(failure).toContainText('next action');
      if (variant === 'different') await expect(failure).toContainText(/project:Exact.*workspace/s);
    }
    const destination = (await evidence(page)).find(row => row.id === 'pty-3');
    expect(effects(destination).filter(r => r.operation === 'session_config.apply')).toHaveLength(1);
    expect(destination.work.filter(r => r.operation !== 'work.list')).toEqual([]);
  });
}

test('an unset Project cannot replay a clear command against a bound destination', async ({ page }) => {
  await restore(page, [null], { startupConfig: { 'pty-1': { current: { target: '' } } } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await duplicate(page);
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Could not copy Project / Target' }))
    .toContainText('/clear');
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('Korean action never applies legacy or recovery Project metadata', async ({ page }) => {
  const target = { binding_state: 'bound', owner: 'Project', project: 'Old' };
  await restore(page, [{ target, runMode: 'task-run' }], {}, [], [{ target, runMode: 'task-run', workflowKind: '' }]);
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const menu = await openTabMenu(rows(page).first());
  await menu.getByRole('menuitem', { name: '탭 복사', exact: true }).click();
  await expect(runner(page, 1)).toHaveAttribute('aria-current', 'page');
  const pty = await activeFixtureSession(page);
  const created = (await evidence(page)).find(s => s.id === pty);
  expect(created.settings.target).toBe('workspace');
  expect(effects(created).some(request => request.desired?.target)).toBe(false);
  expect((await preferences(page)).runnerSelections[(await ids(page))[1]]).not.toHaveProperty('target');
});

test('delayed launch uses invocation-time choices even after source editing', async ({ page }) => {
  await restore(page, [selection], { pendingStartups: ['pty-2', 'pty-3'] });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toHaveText('Issue Run');
  const id = await duplicate(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await runner(page, 0).click();
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-3').control.state = 'ready';
    await f.publish('pty-3', true);
  });
  await expect.poll(async () => (await evidence(page)).find(s => s.id === 'pty-3')?.settings.run_mode).toBe('issue-run');
  const { runnerSelections } = await preferences(page);
  expect(runnerSelections[id].runMode).toBe('issue-run');
  expect(runnerSelections[tabId(0)].runMode).toBe('task-run');
  await expect(runner(page, 0)).toHaveAttribute('aria-current', 'page');
});

test('failed fresh launch leaves the named tab and its settings available', async ({ page }) => {
  await restore(page, [selection], { pendingStartups: ['pty-2'] });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await page.evaluate(() => window.__nativeFixture.failNext());
  const id = await duplicate(page);
  await page.getByRole('button', { name: /^Runner launch failed/ }).click();
  await expect(page.getByText(/fixture process launch failed/).first()).toBeVisible();
  expect((await preferences(page)).runnerSelections[id]).toMatchObject(selection);
  expect(await ids(page)).toEqual([tabId(0), id]);
});

async function setUrl(page, url, trigger) {
  await page.locator('.work-url-bookmark').click();
  const dialog = page.locator('.work-url-dialog[open]');
  await dialog.locator('input').fill(url);
  await dialog.locator('select').selectOption(trigger);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
}

test('unavailable model leaves copied tab usable with other settings applied', async ({ page }) => {
  await restore(page, [saved('codex', 'first', 'Latest', { runMode: 'issue-run' })], {
    latest: true, startupConfig: { 'pty-1': { current: { target: 'project:Exact' } },
      'pty-2': { fault: 'latest-unavailable' }, 'pty-3': { fault: 'latest-unavailable' } },
  });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await duplicate(page);
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Could not copy Model' })).toBeVisible();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  const pty = await activeFixtureSession(page);
  await expect.poll(async () => (await evidence(page)).find(r => r.id === pty)?.settings.target).toBe('project:Exact');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
});

test('fresh launch clears Root and copies the completion URL independently', async ({ page }) => {
  await restore(page, [null], { pendingStartups: ['pty-2'], startupConfig: {
    'pty-1': { current: { run_mode: 'direct-run', root: '' } },
    'pty-3': { current: { run_mode: 'direct-run', root: '/previous' } },
  } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toHaveText('Direct Run');
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-completion-url').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  const url = 'https://chatgpt.com/c/12345678-1234-1234-1234-123456789abc';
  await setUrl(page, url, 'send-revision');
  const id = await duplicate(page);
  expect(await activeFixtureSession(page)).toBe('pty-3');
  await expect.poll(async () => (await evidence(page)).find(r => r.id === 'pty-3')?.settings.root).toBe('');
  const tab = async id => (await workspace(page)).tabs.find(row => row.id === id);
  expect((await tab(id)).workCompletionUrl).toEqual({ url, trigger: 'send-revision' });
  await setUrl(page, 'https://example.org/', 'none');
  expect((await tab(tabId(0))).workCompletionUrl).toEqual({ url, trigger: 'send-revision' });
  expect((await tab(id)).workCompletionUrl.trigger).toBe('none');
  expect((await preferences(page)).runnerSelections[id].root).toBe('');
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  expect((await preferences(page)).runnerSelections[id].root).toBe('');
  expect((await tab(id)).workCompletionUrl.trigger).toBe('none');
});

test('standby promotion keeps provider preferences, custom order and mode group', async ({ page }) => {
  await restore(page, [{ ...saved('claude', 'first', 'm2'), runMode: 'issue-run',
    providerPreferences: { codex: { model: selection.model, accountIdentity: selection.accountIdentity } } }],
    { startupConfig: { 'pty-1': { provider: 'claude', current: { run_mode: 'issue-run' } } } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await display(page, 'custom');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  const id = await duplicate(page);
  expect(await activeFixtureSession(page)).toBe('pty-2');
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  const [source, created] = await evidence(page);
  expect(created.settings).toEqual(source.settings);
  expect(created.settings.account.agent_id).toBe('claude');
  expect((await preferences(page)).runnerSelections[id].providerPreferences.codex.model).toEqual(selection.model);
  expect((await workspace(page)).presentation.customDomains[0].tabs).toEqual([tabId(0), id]);
  await display(page, 'run-mode');
  expect(await domain(page, 'issue-run').locator('.runner-row').count()).toBe(2);
});
