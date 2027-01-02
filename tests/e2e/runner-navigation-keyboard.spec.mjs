import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';
import { domain, ids, selectedPty, display, publish } from './runner-navigation-fixture.mjs';
import { hoverDrop, expectDragCleared, observeSameListMove } from './runner-drag-fixture.mjs';

useRunnerTestSettings();

test('navigation arrows select Runner workspaces across domains and after reorder', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  const taskPty = await selectedPty(page);
  await publish(page, taskPty, 'task-run');
  await create(page);
  const issuePty = await selectedPty(page);
  expect(issuePty).not.toBe(taskPty);
  await publish(page, issuePty, 'issue-run');
  await display(page, 'run-mode');
  const task = domain(page, 'task-run'), issue = domain(page, 'issue-run');
  const [dragged] = await ids(task), [peer] = await ids(issue);
  const selected = page.locator('.runner-row.active');
  const tab = id => page.locator(`[data-runner-id="${id}"] > .nav-row`);
  async function expectWorkspace(id, pty) {
    await expect(tab(id)).toBeFocused();
    await expect(selected).toHaveAttribute('data-runner-id', id);
    await expect(page.locator('.xterm-rows')).toContainText(pty + ':');
  }
  await tab(peer).focus();
  for (const [key, id, pty] of [
    ['ArrowDown', peer, issuePty],
    ['ArrowUp', dragged, taskPty],
    ['ArrowUp', dragged, taskPty],
    ['ArrowDown', peer, issuePty],
  ]) {
    await page.keyboard.press(key);
    await expectWorkspace(id, pty);
  }
  await page.keyboard.press('Shift+ArrowUp');
  await expect(selected).toHaveAttribute('data-runner-id', peer);
  await hoverDrop(page, task.locator('.runner-row'), issue.locator('.runner-row'), false);
  await expect(page.locator('.runner-drop-space')).toHaveAttribute('data-before', peer);
  await page.mouse.up();
  await expectDragCleared(page);
  await expect.poll(() => ids(issue)).toEqual([dragged, peer]);
  await expect(task).toHaveCount(0);
  await expect(selected).toHaveAttribute('data-runner-id', peer);
  await observeSameListMove(page, issue, 1, 0, 'runner-arrow-order', info);
  await tab(peer).focus();
  await page.keyboard.press('Control+Shift+Tab');
  await expectWorkspace(dragged, taskPty);
  await page.keyboard.press('Control+Tab');
  await expectWorkspace(peer, issuePty);
  await page.keyboard.press('ArrowDown');
  await expectWorkspace(dragged, taskPty);
  await page.keyboard.press('ArrowUp');
  await expectWorkspace(peer, issuePty);
  const composer = page.locator('.composer textarea');
  await composer.fill('first line\nsecond line');
  await composer.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  expect(await composer.evaluate(input => input.selectionStart)).toBeGreaterThan(10);
  await page.keyboard.press('ArrowUp');
  expect(await composer.evaluate(input => input.selectionStart)).toBe(0);

  await tab(peer).press('F2');
  const rename = issue.locator('.rename-row input');
  await expect(rename).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rename).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tab(peer)).toBeFocused();
  await page.keyboard.press('Shift+F10');
  const menu = page.locator('.hub-context-menu');
  await expect(menu.locator('[role=menuitem]:focus')).toHaveCount(1);
  const item = await menu.locator('[role=menuitem]:focus').getAttribute('data-context-item');
  await page.keyboard.press('ArrowDown');
  await expect(menu.locator('[role=menuitem]:focus')).not.toHaveAttribute('data-context-item', item);
  await page.keyboard.press('Escape');
  await expectWorkspace(peer, issuePty);
  await page.keyboard.press('Control+0');
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(request => /\.(plan|apply|select_provider)$/.test(request.operation))))).toEqual([]);
});
