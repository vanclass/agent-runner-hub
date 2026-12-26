import { test, expect, useRunnerTestSettings, transport, configure, create, activePty } from './runner-test-setup.mjs';
import { assignedEntry, entry } from './single-entry-fixture.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { display, domain, ids, presentation } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();

async function openLayout(page, names, groups, mode, custom) {
  await transport(page, undefined, { auto: true, work: true });
  await page.addInitScript(({ names, groups, mode, custom }) => {
    const key = 'agent-runner-hub.workspace.v1';
    if (localStorage.getItem(key)) return;
    const tabs = names.map((name, i) => ({ id: crypto.randomUUID(), name, createdOrder: i + 1,
      installationRoot: '/fixture/install', launchOnOpen: true }));
    const order = tabs.map(tab => tab.id);
    const affinities = Object.fromEntries(order.map((id, i) => [id, groups[i] + '-run']));
    const customDomains = custom?.map((indices, i) => ({ id: crypto.randomUUID(),
      name: 'Group ' + i, tabs: indices.map(index => order[index]) }));
    localStorage.setItem('agent-runner-hub.installation', tabs[0].installationRoot);
    localStorage.setItem(key, JSON.stringify({ version: 1, tabs,
      presentation: { order, affinities, executedModes: [], customDomains } }));
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en',
      theme: 'light', singleEntry: {}, confirmRunnerRemoval: true, domainDisplay: mode }));
  }, { names, groups, mode, custom });
  await page.goto('/');
  await expect(page.locator('.runner-row')).toHaveCount(names.length);
}

const rendered = page => page.locator('.runner-domain').evaluateAll(domains =>
  domains.map(group => Array.from(group.querySelectorAll('.runner-row .nav-row'), row => row.title)));

test('execution groups preserve Unified order within each group and flatten in display order', async ({ page }) => {
  await openLayout(page, [...'12345'], ['task', 'task', 'issue', 'direct', 'task'], 'unified');
  expect(await rendered(page)).toEqual([[...'12345']]);
  await display(page, 'run-mode');
  expect(await rendered(page)).toEqual([['4'], [...'125'], ['3']]);
  await display(page, 'unified');
  expect(await rendered(page)).toEqual([[...'41253']]);
});

test('two execution groups flatten into one existing Custom domain', async ({ page }) => {
  await openLayout(page, [...'12345'], ['task', 'task', 'task', 'issue', 'issue'], 'run-mode', [[4, 3, 2, 1, 0]]);
  expect(await rendered(page)).toEqual([[...'123'], [...'45']]);
  await display(page, 'custom');
  expect(await rendered(page)).toEqual([[...'12345']]);
});

async function commitName(page, row, name) {
  await tabAction(row, 'rename');
  const editor = page.getByRole('textbox', { name: 'Runner name', exact: true });
  await editor.fill(name);
  await editor.press('Enter');
  await expect(row.locator('.nav-row')).toHaveAttribute('title', name);
}

test('Custom remembers only latest display names through an execution-mode restart', async ({ page }) => {
  await openLayout(page, [...'ABCDE'], ['task', 'task', 'issue', 'direct', 'task'], 'custom', [[0, 2, 4], [3], [1]]);
  const memory = async () => (await presentation(page)).customDomains.map(group => group.names);
  const original = [[...'ACE'], ['D'], ['B']];
  expect(await rendered(page)).toEqual(original);
  const [a, c, e, d, b] = await ids(page);
  const row = id => page.locator(`.runner-row[data-runner-id="${id}"]`);
  await display(page, 'unified');
  expect(await rendered(page)).toEqual([[...'ACEDB']]);
  await display(page, 'run-mode');
  expect(await rendered(page)).toEqual([['D'], [...'AEB'], ['C']]);
  await row(b).locator('.nav-row').click({ button: 'middle' });
  await page.getByRole('dialog', { name: 'Close Runner tab' }).locator('.tab-close-confirm').click();
  await expect(row(b)).toHaveCount(0);
  await commitName(page, row(e), 'F');
  await domain(page, 'task-run').locator('.add-runner').click();
  const replacement = await page.locator('.runner-row.active').getAttribute('data-runner-id');
  expect(replacement).not.toBe(b);
  await commitName(page, row(replacement), 'B');
  expect(await memory()).toEqual(original);
  await page.reload();
  await expect.poll(() => rendered(page)).toEqual([['D'], [...'AFB'], ['C']]);
  expect(await memory()).toEqual(original);
  await display(page, 'custom');
  const latest = [[...'ACF'], ['D'], ['B']];
  expect(await rendered(page)).toEqual(latest);
  expect(await ids(page)).toEqual([a, c, e, d, replacement]);
  expect(await memory()).toEqual(latest);
  await commitName(page, row(d), 'Direct');
  expect(await memory()).toEqual([[...'ACF'], ['Direct'], ['B']]);
  await display(page, 'unified');
  await commitName(page, row(a), 'a');
  await commitName(page, row(replacement), 'E');
  await display(page, 'custom');
  expect(await rendered(page)).toEqual([[...'CFaE'], ['Direct'], []]);
  expect(await memory()).toEqual([[...'CFaE'], ['Direct'], []]);
});

for (const [names, placements, expected] of [
  ['BGBB', [[3, 1], []], [[0, 2, 3, 1], []]],
  ['ABCDBEB', [[0, 6, 2], [3, 4, 5]], [[0, 1, 2], [3, 4, 6, 5]]],
]) test('Custom consumes equal names in visible order and groups excess copies for ' + names, async ({ page }) => {
  await openLayout(page, [...names], Array(names.length).fill('task'), 'unified', placements);
  const incoming = await ids(page);
  await display(page, 'custom');
  const domains = (await presentation(page)).customDomains;
  for (const [index, group] of domains.entries()) {
    expect(await ids(domain(page, group.id))).toEqual(expected[index].map(i => incoming[i]));
    expect(group.names).toEqual(expected[index].map(i => names[i]));
  }
});

// Older workspace records derive the recovery hint from lastVerified on the first reopen.
async function seedLegacyWorkspace(page) {
  await page.evaluate(() => {
    const key = 'agent-runner-hub.workspace.v1';
    const workspace = JSON.parse(localStorage.getItem(key));
    delete workspace.tabs[0].incidents;
    localStorage.setItem(key, JSON.stringify(workspace));
  });
}

test('future initialization remains readable without replaying saved mode settings', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true });
  await page.addInitScript(() => {
    const id = '00000000-0000-4000-8000-000000000001';
    const tab = { id, name: 'Future', createdOrder: 1, installationRoot: '/fixture/install',
      launchOnOpen: true, initializingMode: 'future-run' };
    localStorage.setItem('agent-runner-hub.installation', tab.installationRoot);
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs: [tab],
      presentation: { order: [id], affinities: {}, executedModes: [], requestedPlacements: { [id]: 'future-run' } } }));
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en', theme: 'light',
      singleEntry: {}, confirmRunnerRemoval: true, runnerSelections: { [id]: { runMode: 'issue-run' } } }));
  });
  await page.goto('/');
  await page.locator('.runner-row .nav-row').click();
  await expect(page.getByRole('textbox', { name: 'Runner instructions' })).toBeEnabled();
  const mode = page.locator('.quick-grid button[name="mode"]');
  await expect(mode).toHaveText('Task Run');
  await mode.click();
  const choice = page.locator('.quick-option[value="issue-run"]');
  await expect(choice).toBeEnabled();
  const before = await page.evaluate(() => ({
    workspace: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')),
    plans: window.__nativeFixture.sessions.get('pty-1').feature.config.requests.filter(r => r.desired),
  }));
  expect(before.workspace.tabs[0].initializingMode).toBe('future-run');
  expect(Object.values(before.workspace.presentation.requestedPlacements)).toEqual(['future-run']);
  expect(before.plans).toEqual([]);
  await choice.click();
  await expect(mode).toHaveText('Issue Run');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].initializingMode)).toBeUndefined();
});


test('workspace restores five stable tabs without replaying input or commands', async ({ page }) => {
  await transport(page); await configure(page);
  for (let index = 0; index < 5; index++) await create(page);
  await tabAction(page.locator('.runner-row').filter({ has: page.getByText('Runner 2', { exact: true }) }), 'rename');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).fill('Durable 이름');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).press('Enter');
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('must never replay');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
  expect(saved.tabs).toHaveLength(5);
  expect(saved.tabs[1].name).toBe('Durable 이름');
  expect(saved.tabs[1].lastVerified.target.owner).toBe('Project');
  expect(JSON.stringify(saved)).not.toContain('must never replay');
  for (let reopening = 0; reopening < 2; reopening++) {
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveCount(5);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(6);
    expect(await page.locator('.runner-row').evaluateAll(rows => rows.map(row => row.dataset.runnerId)))
      .toEqual(saved.tabs.map(tab => tab.id));
    await page.locator('.runner-row').nth(1).locator('.nav-row').click();
    await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Durable 이름');
    await expect(page.locator('.runner-recovery')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('');
    expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
  }
});

for (const target of [
  { binding_state: 'bound', owner: 'Project', project: 'Fresh B' },
  { binding_state: 'unbound', owner: '', project: '' },
]) {
  test(`workspace retains historical A across fresh ${target.project || 'unbound'} observations and settings changes`, async ({ page }) => {
    await transport(page, target); await configure(page); await create(page);
    const historical = { target: { binding_state: 'bound', owner: 'Project', project: 'Historical A' },
      runMode: 'issue-run', workflowKind: 'IssueRun' };
    await page.evaluate(async ({ context, id }) => {
      const observation = window.__nativeFixture.sessions.get(id).control.observation;
      observation.target = context.target; observation.run_mode = context.runMode;
      observation.execution.workflow_kind = context.workflowKind;
      await window.__nativeFixture.publish(id, true);
    }, { context: historical, id: await activePty(page) });
    const verified = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].lastVerified);
    await expect.poll(verified).toEqual(historical);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
    expect(saved.tabs[0].lastVerified).toEqual(historical);
    expect(saved.tabs[0].recoveryHint).toBeUndefined();
    await seedLegacyWorkspace(page);
    for (let reopening = 0; reopening < 3; reopening++) {
      await page.reload();
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await page.locator('.runner-row .nav-row').click();
      await expect.poll(verified).toEqual({ target, runMode: 'task-run', workflowKind: '' });
      const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
      expect(persisted.tabs[0].id).toBe(saved.tabs[0].id);
      expect(persisted.tabs[0].createdOrder).toBe(saved.tabs[0].createdOrder);
      expect(persisted.tabs[0].lastVerified).toEqual({ target, runMode: 'task-run', workflowKind: '' });
      await expect(page.locator('.runner-recovery')).toHaveCount(0);
      expect(persisted.tabs[0].recoveryHint).toEqual(historical);
      await expect(page.locator('.task-panel .terminal-observation')).toHaveCount(0);
      expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
      if (reopening === 0) {
        // This observation fixture has no work/configuration capability; simulate a fresh settings change.
        await page.evaluate(async id => {
          const control = window.__nativeFixture.sessions.get(id).control;
          control.observation.target = { binding_state: 'bound', owner: 'Project', project: 'Changed C' };
          control.observation.run_mode = 'direct-run';
          control.results = [{ id: 1, command: '/target', state: 'accepted', changed: true }];
          control.observation.commands.push({ id: 'recover', text: '/recover', aliases: [], parent_id: null,
            visible: true, enabled: true, disabled_reason: '', description: 'Discover work', children: [] });
          await window.__nativeFixture.publish(id, true);
        }, await activePty(page));
        await expect.poll(verified).toEqual({ target: { binding_state: 'bound', owner: 'Project', project: 'Changed C' },
          runMode: 'direct-run', workflowKind: '' });
        await expect(page.getByRole('button', { name: 'Recover earlier work', exact: true })).toHaveCount(0);
        const changed = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0]);
        expect(changed.lastVerified.target.project).toBe('Changed C');
        expect(changed.lastVerified.runMode).toBe('direct-run');
        expect(changed.recoveryHint).toEqual(historical);
      }
    }
  });
}

test('workspace isolates malformed records, duplicate identities and launch failures', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    const tab = (index, root = '/fixture/install') => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      name: `Saved ${index}`, createdOrder: index, installationRoot: root, launchOnOpen: true });
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
      tabs: [tab(3), tab(1), tab(1), { ...tab(9), id: 'bad' }, tab(2, '/missing'),
        { ...tab(8), createdOrder: 3 }, { ...tab(4), installationRoot: 'relative' },
        { ...tab(5), recoveryHint: { target: null } }] }));
    window.__nativeFixture.failNext();
  });
  await page.goto('/');
  await expect(page.locator('.runner-row')).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  expect(await page.locator('.runner-row .runner-name').allTextContents()).toEqual(['Saved 1', 'Saved 2', 'Saved 3']);
  await page.locator('.runner-row').nth(0).locator('.nav-row').click();
  await page.locator('.runner-status-toggle').click();
  await expect(page.locator('.runner-status-detail').filter({ hasText: 'fixture process launch failed' })).toBeVisible();
  await page.locator('.runner-row').nth(1).locator('.nav-row').click();
  await page.locator('.runner-status-toggle').click();
  await expect(page.locator('.runner-status-detail').filter({ hasText: 'Wrong configured installation' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Runner interaction', exact: true })).toHaveCount(0);
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  await page.locator('.runner-row').nth(2).locator('.nav-row').click();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'invalid or duplicate' })).toBeVisible();
});

for (const raw of ['{"version":1,"tabs":[', '{"version":99,"tabs":[]}']) {
  test(`workspace retains unreadable or unsupported data: ${raw}`, async ({ page }) => {
    await transport(page);
    await page.addInitScript(raw => localStorage.setItem('agent-runner-hub.workspace.v1', raw), raw);
    await configure(page);
    await expect(page.getByRole('alert').filter({ hasText: 'Workspace restoration unavailable' })).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).toBe(raw);
  });
}

test('workspace retains the last atomic commit when storage rejects a write', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await seedLegacyWorkspace(page);
  await page.reload();
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
    .tabs[0].lastVerified?.target.project)).toBe('pty-1');
  const before = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
  expect(JSON.parse(before).tabs[0].recoveryHint.target.project).toBe('pty-1');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'agent-runner-hub.workspace.v1') throw new Error('fixture storage interrupted');
      original.call(this, key, value);
    };
  });
  await tabAction(page.locator('.runner-row'), 'rename');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).fill('Uncommitted');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Workspace save failed' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).toBe(before);
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].name)).toBe('Runner 1');
});

test('workspace keeps ended tabs dormant and strips untrusted replay fields', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
    tabs: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Ended', createdOrder: 4,
      installationRoot: '/fixture/install', launchOnOpen: false,
      recoveryHint: { target: { binding_state: 'bound', owner: 'Project', project: 'Retained A', key: 'private' },
        runMode: 'task-run', workflowKind: 'TaskRun', instructions: 'never persist' },
      pid: 42, pty: 'old', key: 'secret', draft: 'replay', instruction: 'execute', sessionId: 'stale' }] })));
  await configure(page);
  await expect(page.locator('.runner-row')).toHaveCount(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
  expect(stored.tabs[0].incidents).toEqual([]);
  expect(Object.keys(stored.tabs[0]).sort()).toEqual(['createdOrder', 'id', 'incidents', 'installationRoot', 'launchOnOpen', 'name', 'recoveryHint']);
  expect(stored.tabs[0].recoveryHint).toEqual({ target: { binding_state: 'bound', owner: 'Project', project: 'Retained A' },
    runMode: 'task-run', workflowKind: 'TaskRun' });
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  await expect(page.locator('.task-panel .terminal-observation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Project / Target /target', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recover earlier work', exact: true })).toHaveCount(0);
});

test('workspace drops an uncertain Single Entry submission on reopening', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await entry(page, '/status WG6 uncertain instruction');
  await page.evaluate(() => window.__nativeFixture.failWrite());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Delivery outcome unknown');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).not.toContain('WG6 uncertain instruction');
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('');
  expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
});
