import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, activePty } from './runner-test-setup.mjs';
import { quickField, chooseQuick } from './quick-settings-actions.mjs';
import { openTabMenu } from './runner-tab-actions.mjs';
import { drop } from './composer-drop.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { exportTransport } from './work-notification-fixture.mjs';

useRunnerTestSettings();
const input = page => page.locator('textarea[data-instruction]');
const note = '색상 🌙\n  keep  spacing';
const padded = '  ' + note + '\t ';
const bare = { operation: 'run.invoke', api_version: 1 };

async function setup(page) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', design: {} });
  await configure(page);
}
async function open(page, mode) {
  await launchProduct(page, mode);
  await expect(quickField(page, 'Design')).toHaveText('—');
  const id = await activePty(page);
  await input(page).fill(note);
  await input(page).press('Control+Enter');
  await expect(input(page)).toHaveValue(note);
  if (mode === 'design-run') await chooseQuick(page, 'Design', 'web-app-ui New');
  else {
    await chooseQuick(page, 'Design', 'Store UI');
    await input(page).press('Control+Enter');
    await expect(input(page)).toHaveValue(note);
    await chooseQuick(page, 'Design', 'Full inspection');
  }
  return id;
}
const deliveries = (page, id) => page.evaluate(id => {
  const f = window.__nativeFixture, s = f.sessions.get(id);
  return { work: f.deliveredSets.filter(item => item.id === id).map(item => [item.instruction, item.ids.length]),
    runs: s.run.requests.filter(item => item.operation === 'run.invoke'), brief: s.briefRequests ?? [] };
}, id);

for (const mode of ['design-run', 'art-run']) {
  test(mode + ' recent export resolves the exact inventory selector', async ({ page }) => {
    await exportTransport(page, (page, _, options) => transport(page, undefined,
      { ...options, quick: true, brief: true, runResult: 'pending', workMode: 'succeeded', design: {} }));
    await configure(page);
    const id = await open(page, mode);
    const scope = { kind: mode };
    const workload = { kind: mode, identity: mode === 'art-run' ? 'inspection_1' : 'registration',
      target_folder: mode === 'art-run' ? '' : 'a'.repeat(64), role_id: '', run_id: '1'.repeat(32) };
    await page.evaluate(({ id, workload }) => {
      const session = window.__nativeFixture.sessions.get(id);
      window.exportFixture.inventory = [{ workload: { ...workload, run_id: '2'.repeat(32) } }, { workload }];
      window.exportFixture.complete = true;
      session.design.art = { workload_id: workload.run_id, outcome: 'inspected' };
      const project = session.run.project;
      session.run.project = () => ({ ...project(), repository_execution: { requested: true, execution_id: workload.run_id } });
    }, { id, workload });
    await input(page).press('Control+Enter');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    const action = menu.locator('[data-context-item="export"]');
    await expect(action).toContainText(workload.run_id);
    await action.click();
    await expect.poll(() => page.evaluate(() => window.exportFixture.requests.filter(r => r.method !== 'operations.get')))
      .toMatchObject([{ method: 'inventory', params: { scope, view: 'export' } },
        { method: 'export.start', params: { scope, workload } }]);
  });

  test(mode + ' binds one local attachment to the appropriate request', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/local.txt']);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual(mode === 'design-run'
      ? { work: [], runs: [{ ...bare, text: note }], brief: [] }
      : { work: [[note, 1]], runs: [bare], brief: [] });
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r =>
      r.request.operation === 'references.register'))).toHaveLength(1);
  });

  test(mode + ' Korean Run stays first and keeps the local draft', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    await expect(menu.locator('[data-context-item]').first()).toHaveText('작업 실행');
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [bare], brief: [] });
    await expect(input(page)).toHaveValue(note);
  });

  test(mode + ' rejected invocation leaves submitted text in Undo history', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).run.mode = 'rejected'; }, id);
    await input(page).press('Control+Enter');
    await expect(page.locator('.runner-output-diagnostic')).toBeVisible();
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    await expect(input(page)).toHaveValue('');
    await input(page).press('Control+z');
    await expect(input(page)).toHaveValue(note);
    expect(await deliveries(page, id)).toEqual({ work: [], runs: [{ ...bare, text: note }], brief: [] });
  });

  test(mode + ' inline and repeated Ctrl+Enter', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await input(page).press('Control+Enter');
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [{ ...bare, text: note }], brief: [] });
    await expect(input(page)).toHaveValue('');
  });

  test(mode + ' preserves exact discussion and attachment before bare execution', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/one.txt']);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 1]], runs: [bare], brief: [] });
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
  });

  test(mode + ' Enter discusses once and active Run preserves the next draft', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await input(page).press('End');
    await input(page).press('Shift+Enter');
    await expect(input(page)).toHaveValue(note + '\n');
    await input(page).press('Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[note + '\n', 0]], runs: [], brief: [] });
    await input(page).fill('keep');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[note + '\n', 0]], runs: [bare], brief: [] });
    await expect(input(page)).toHaveValue('keep');
  });

  for (const failure of ['rejected-before-work', 'failed', 'incomplete', 'interrupted', 'unknown']) {
    test(mode + ' skips Run after ' + failure, async ({ page }) => {
      await setup(page);
      const id = await open(page, mode);
      await page.evaluate(({ id, failure }) => { window.__nativeFixture.sessions.get(id).feature.mode = failure; }, { id, failure });
      await input(page).fill(padded);
      await input(page).press('Control+Enter');
      await expect(page.getByText(/Discussion was not confirmed/).first()).toBeVisible();
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    });
  }

  for (const end of ['rejected', 'replaced', 'closed']) {
    test(mode + ' delayed Work with ' + end + ' execution', async ({ page }) => {
      await setup(page);
      const id = await open(page, mode);
      await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.holdSubmit = true; }, id);
      await input(page).fill(padded);
      await input(page).press('Control+Enter');
      await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
      await input(page).fill('next');
      await input(page).press('Control+Enter');
      await expect(input(page)).toHaveValue('next');
      await page.evaluate(async ({ id, end }) => {
        const f = window.__nativeFixture, session = f.sessions.get(id);
        if (end === 'replaced') {
          session.control.presentationGeneration++;
          session.control.runnerSessionId = 'replacement';
        }
        if (end === 'closed') f.exit(id, 1);
        if (end === 'rejected') session.run.mode = 'rejected';
        await f.publish(id);
        session.feature.releaseSubmit();
        await f.publish(id);
      }, { id, end });
      if (end === 'rejected') await expect.poll(async () => (await deliveries(page, id)).runs).toEqual([bare]);
      await expect(input(page)).toHaveValue('next');
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: end === 'rejected' ? [bare] : [], brief: [] });
    });
  }

  test(mode + ' background Run leaves both drafts and local file alone', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/local.txt']);
    const first = page.locator('.runner-row').first();
    const other = await open(page, mode === 'art-run' ? 'design-run' : 'art-run');
    await input(page).fill('unrelated');
    const menu = await openTabMenu(first);
    await expect(menu.locator('[data-context-item]').first()).toHaveText('Run');
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [bare], brief: [] });
    expect(await deliveries(page, other)).toEqual({ work: [], runs: [], brief: [] });
    await expect(input(page)).toHaveValue('unrelated');
    await first.locator('.nav-row').click();
    await expect(input(page)).toHaveValue(note);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r =>
      r.request.operation === 'references.register'))).toEqual([]);
  });
}
