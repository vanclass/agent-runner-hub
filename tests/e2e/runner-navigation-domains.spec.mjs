import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { quickField, chooseQuick, setQuickRoot } from './quick-settings-actions.mjs';
import { appItem, openAppMenu } from './application-menu.mjs';
import { domain, ids, selectedPty, display, publish } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();

test('navigation confirmed unknown outcome creates domain and current affinity retained after reload', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
  const id = await page.locator('.runner-row').getAttribute('data-runner-id');
  await display(page, 'run-mode');
  await publish(page, 'pty-1', 'issue-run', false, 'unknown');
  await page.waitForTimeout(2100);
  await expect(page.locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes)).toEqual([]);
  await publish(page, 'pty-1', 'task-run');
  await expect(domain(page, 'task-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  await publish(page, 'pty-1', 'issue-run', true, 'unknown');
  await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  await expect(domain(page, 'task-run')).toHaveCount(0);
  await expect(domain(page, 'issue-run').locator('.status-dot.idle')).toBeVisible();
  await expect(page.locator('.runner-management')).toHaveCount(0);
  const heading = domain(page, 'issue-run').locator('.sidebar-label');
  await expect(heading).toHaveText('Issue Run');
  const entryBox = await page.locator('.single-entry').boundingBox();
  expect((await heading.boundingBox()).y - entryBox.y - entryBox.height).toBe(12);
  const presentation = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
  expect(presentation.executedModes).toEqual(['task-run', 'issue-run']);
  expect(presentation.affinities[id]).toBe('issue-run');
  await info.attach('unknown-outcome-domain', { body: await page.screenshot(), contentType: 'image/png' });
  await page.reload();
  await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  await expect(domain(page, 'task-run')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation)).toEqual(presentation);
  await info.attach('unknown-outcome-restored', { body: await page.screenshot(), contentType: 'image/png' });
  await tabAction(domain(page, 'issue-run').locator('.runner-row'), 'close');
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(page.locator('.runner-domain, .add-runner')).toHaveCount(0);
  await expect(page.locator('.single-entry')).toBeVisible();
  await expect(page.locator('.runner-management')).toHaveCount(0);
  await openAppMenu(page, 'runner');
  await expect(appItem(page, 'restart-all')).toBeEnabled();
  await page.keyboard.press('Escape');
  await display(page, 'unified');
  await expect(domain(page, 'runner').locator('.add-runner')).toBeEnabled();
});

test('navigation Runner mode edit immediately moves the same session before submission', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
  const id = await page.locator('.runner-row').getAttribute('data-runner-id');
  await create(page);
  const other = await page.locator('.runner-row.active').getAttribute('data-runner-id');
  const editor = page.locator('textarea[data-instruction]');
  const single = page.getByRole('button', { name: 'Single Entry', exact: true });
  const editDraft = async (tab, first, last) => {
    await tab.click();
    await expect(editor).toBeEditable();
    await editor.click();
    await page.keyboard.insertText(first);
    await page.keyboard.insertText(last);
    await expect(editor).toHaveValue(first + last);
  };
  const deliveryCounts = () => page.evaluate(() => {
    const fixture = window.__nativeFixture;
    return {
      work: [...fixture.sessions.values()].flatMap(session => session.feature.requests)
        .filter(request => request.operation === 'work.submit').length,
      apply: [...fixture.sessions.values()].flatMap(session => session.feature.config.requests)
        .filter(request => request.operation === 'session_config.apply').length,
      commands: fixture.commands.length,
      writes: fixture.writes.length,
    };
  });
  const beforeEdits = await deliveryCounts();
  await editDraft(page.locator(`[data-runner-id="${other}"] .nav-row`), 'Peer Runner', ' draft');
  await editDraft(single, 'Single Entry', ' draft');
  await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
  await publish(page, 'pty-1', 'issue-run'); await display(page, 'run-mode');
  await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  await expect.poll(() => ids(page)).toEqual([other, id]);
  const mode = quickField(page, 'Run Mode');
  await expect(domain(page, 'direct-run')).toHaveCount(0);
  const text = page.locator('.composer textarea');
  const moved = page.locator(`[data-runner-id="${id}"] .nav-row`);
  await editDraft(moved, 'move this', ' existing Runner');
  const before = await page.evaluate(() => ({ native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await setQuickRoot(page, 'C:/navigation-root');
  await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
  await expect(page.locator(`[data-runner-id="${id}"]`)).toHaveCount(1);
  await expect(domain(page, 'issue-run')).toHaveCount(0);
  await expect(mode).toHaveText('Direct Run');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').feature.config.current.run_mode = 'issue-run';
    await fixture.publish('pty-1');
  });
  await expect(mode).toHaveText('Issue Run');
  await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
  await expect(text).toHaveValue('move this existing Runner');
  await expect.poll(() => ids(page)).toEqual([id, other]);
  await single.click();
  await page.keyboard.press('Control+1');
  await expect(moved).toHaveAttribute('aria-current', 'page');
  await expect(moved).toBeFocused();
  await expect(editor).toHaveValue('move this existing Runner');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('move this');
  await editor.press('Control+y');
  await expect(editor).toHaveValue('move this existing Runner');
  await single.click();
  await expect(editor).toHaveValue('Single Entry draft');
  await page.locator(`[data-runner-id="${other}"] .nav-row`).click();
  await expect(editor).toHaveValue('Peer Runner draft');
  expect(await deliveryCounts()).toEqual({ ...beforeEdits, apply: beforeEdits.apply + 2 });
  await moved.click();
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => ({ native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }))).toEqual(before);
  await page.evaluate(() => {
    const f = window.__nativeFixture.sessions.get('pty-1').feature;
    const old = f.observations.get('terminal:1');
    const work = { ...old, event_id: old.event_id + 1, owner_revision: old.owner_revision + 1 };
    f.observations.set(work.observation_id, work);
    f.push(work, 'updated');
  });
  await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
  await expect(domain(page, 'issue-run')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit'))).toEqual([]);
  await page.locator(`[data-runner-id="${other}"] .nav-row`).click();
  await expect(mode).toHaveText('Task Run');
  await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
  await expect(text).toHaveValue('move this existing Runner');
  await info.attach('immediate-tab-mode-move', { body: await page.screenshot(), contentType: 'image/png' });
});

test('navigation domain Add places a tab without configuring its Runner', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await publish(page, await selectedPty(page), 'issue-run');
  await display(page, 'run-mode');
  const issue = domain(page, 'issue-run');
  await issue.locator('.add-runner').click();
  await expect(issue.locator('.runner-row')).toHaveCount(2);
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(request => /\.(plan|apply|select_provider)$/.test(request.operation))))).toEqual([]);
});

test('navigation unstarted tab survives display toggles and reload without false history or process counts', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
  const id = await page.locator('.runner-row').getAttribute('data-runner-id');
  await page.locator('.composer textarea').fill('retained draft');
  await openAppMenu(page, 'view');
  await appItem(page, 'domain').click();
  const flyout = page.locator('#application-menu-flyout');
  for (const value of ['run-mode', 'unified', 'run-mode']) {
    const option = flyout.locator(`[data-menu-item="${value}"]`);
    await option.click();
    await expect(option).toBeChecked();
    await expect(option.locator('.menu-mark')).toHaveText('✓');
    await expect(appItem(page, 'domain')).toHaveAttribute('aria-expanded', 'true');
    await expect(appItem(page, 'domain').locator('.menu-value'))
      .toHaveText(value === 'unified' ? 'Unified' : 'By execution mode');
    await expect(domain(page, 'runner')).toHaveCount(value === 'unified' ? 1 : 0);
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
    await expect(page.locator('.composer textarea')).toHaveValue('retained draft');
    await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  }
  await expect(flyout.locator('[data-menu-item="back"]')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(flyout).toHaveCount(0);
  await expect(appItem(page, 'domain')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveAttribute('data-runner-id', id);
  await expect(domain(page, 'runner')).toHaveCount(0);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes)).toEqual([]);
});
