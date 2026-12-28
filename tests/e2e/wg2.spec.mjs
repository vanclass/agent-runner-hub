import { appItem, openAppMenu, openAppEntry, chooseAppPreference } from './application-menu.mjs';
import { quickField } from './quick-settings-actions.mjs';
import { test, expect, useRunnerTestSettings, transport, configure } from './runner-test-setup.mjs';

useRunnerTestSettings();

for (const pick of ['account', 'target', 'inactive-target', 'none']) test('Single Entry after installation change with ' + pick, async ({ page }) => {
  const startupConfig = pick === 'inactive-target' ? { 'pty-1': { current: { run_mode: 'pure-direct-run' } } } : {};
  await transport(page, undefined, { work: true, auto: true, quick: true, startupConfig });
  await page.goto('/');
  const result = await page.evaluate(async pick => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    const owner = new RunnerSessions({ allocationPolicy: 'reuse-idle' });
    const old = owner.create('/fixture/install');
    await old.launched;
    await old.session.control.fresh();
    const installation = await resolveRunnerInstallation('/fixture/other');
    owner.setInstallation(installation);
    const desired = pick === 'account' ? { account: { agent_id: 'codex', profile_name: 'first' } }
      : pick === 'none' ? {} : { target: 'workspace' };
    owner.entry.selectQuickSetting({ desired });
    owner.entry.setDraft('Check installation');
    await owner.entry.submit(installation.root);
    const assigned = owner.get(owner.entry.runnerId);
    const result = { root: assigned.installationRoot, id: assigned.control.sessionId,
      retained: owner.get(old.session.view.id) === old.session, sends: window.__nativeFixture.deliveredSets };
    await owner.dispose();
    return result;
  }, pick);
  expect(result.retained).toBe(true);
  expect(result.sends).toEqual([{ id: result.id, instruction: 'Check installation', ids: [] }]);
  expect(result.root).toBe(['none', 'inactive-target'].includes(pick) ? '/fixture/install' : '/fixture/other');
});

for (const display of ['unified', 'run-mode']) for (const scenario of ['always-new', 'reuse-idle', 'reuse-same-mode', 'missing', 'busy']) {
  test(`WG2 allocation ${scenario} with ${display} display`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, startupConfig: {
      'pty-1': { current: { run_mode: 'issue-run' } },
      'pty-2': { current: { run_mode: scenario === 'missing' ? 'issue-run' : 'task-run' } },
    } }); await page.goto('/');
    const result = await page.evaluate(async ({ display, scenario }) => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
      const owner = new RunnerSessions({ allocationPolicy: ['missing', 'busy'].includes(scenario) ? 'reuse-same-mode' : scenario,
        runMode: scenario === 'reuse-idle' ? undefined : 'task-run', accountIdentity: { agent_id: 'codex', profile_name: 'first' },
        target: { binding_state: 'bound', owner: 'Workspace', project: '' } });
      const issue = owner.create('/fixture/install', undefined, 'issue-run'); await issue.launched;
      const task = owner.create('/fixture/install', undefined, scenario === 'missing' ? 'issue-run' : 'task-run'); await task.launched;
      owner.setInstallation(await resolveRunnerInstallation('/fixture/install'));
      await new Promise(resolve => {
        const ready = () => {
          if (owner.poolSnapshot.state === 'ready') { unsubscribe(); resolve(); }
        };
        const unsubscribe = owner.subscribe(ready);
        ready();
      });
      await Promise.all([issue.session.control.fresh(), task.session.control.fresh()]);
      if (!issue.session.assignmentAvailable || !task.session.assignmentAvailable)
        throw Error('fixture candidates not ready');
      owner.navigation.project(owner.getSnapshot(), display);
      const token = Symbol('busy fixture');
      if (scenario === 'busy' && !task.session.reserve(token)) throw Error('fixture reservation failed');
      const before = [issue.session, task.session].map(s => JSON.stringify(s.control.config.actual));
      owner.entry.setDraft('WG2 once'); await owner.entry.submit('/fixture/install');
      const selected = owner.entry.runnerId;
      const result = { detail: owner.entry.detail,
        selected: selected === issue.session.view.id ? 'issue' : selected === task.session.view.id ? 'task' : 'new',
        unchanged: [issue.session, task.session].every((s, i) => s.view.id === selected || JSON.stringify(s.control.config.actual) === before[i]),
        submits: [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length };
      if (scenario === 'busy') task.session.release(token);
      await owner.dispose(); return result;
    }, { display, scenario });
    expect(result.selected).toBe(scenario === 'reuse-idle' ? 'issue' : scenario === 'reuse-same-mode' ? 'task' : 'new');
    expect(result.unchanged).toBe(true); expect(result.submits, JSON.stringify(result.detail)).toBe(1);
  });
}

for (const theme of ['Light', 'Black']) test(`WG2 ${theme} rendered allocation preference and submission`, async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.addInitScript(() => {
    const key = 'agent-runner-hub.preferences.v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, language: 'en',
      theme: 'light', confirmRunnerRemoval: true, runnerSelections: {},
      singleEntry: { initialized: true, provider: 'codex', runMode: 'task-run' } }));
  });
  await configure(page);
  const mode = quickField(page, 'Run Mode');
  await expect(mode).toHaveText('Task Run');
  await chooseAppPreference(page, 'view', 'theme', theme.toLowerCase());
  await openAppEntry(page, 'runner', 'allocation');
  const policy = appItem(page, 'allocation');
  await expect(page.getByRole('menuitemradio').locator('span:not([aria-hidden])')).toHaveText(
    ['Always create a new Runner', 'Reuse an idle Runner in the same mode', 'Reuse an idle Runner from any mode']);
  await appItem(page, 'reuse-same-mode').click();
  await info.attach(`${theme}-allocation`, { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape'); await page.reload();
  await expect(mode).toHaveText('Task Run');
  await expect(page.getByText('Runner control channel is not ready', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh available choices' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill('Use actual Runner settings');
  await page.locator('textarea[data-instruction]').press('Enter');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Release unsent assignment', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s =>
    s.feature.requests).filter(r => r.operation === 'work.submit').length)).toBe(1);
  await openAppMenu(page, 'runner');
  await expect(policy).toContainText('Reuse an idle Runner in the same mode'); await expect(policy).toBeEnabled();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await openAppEntry(page, 'runner', 'allocation');
  await expect(page.getByRole('menuitemradio').locator('span:not([aria-hidden])')).toHaveText(
    ['항상 새 러너 생성', '동일 모드의 유휴 러너 재사용', '모든 모드의 유휴 러너 재사용']);
  await info.attach(`${theme}-korean-locked`, { body: await page.screenshot(), contentType: 'image/png' });
});
