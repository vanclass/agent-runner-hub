import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';

export const runnerTabMenu = runnerRoot => defineNativeCase({
  id: 'runner-tab-menu', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    const { tabs, dom, observations, terminal } = hub;
    const tab = await tabs.add('runner');
    const original = await visibleConnection(browser, runnerRoot);
    await hub.draft('runner', '/help');
    await hub.submit('runner');
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Original help output was absent');
    const before = await terminal.buffer();
    await tabs.rename(tab, 'Runner tab menu acceptance');
    await hub.draft('runner', 'Unsent restart draft');
    await tabs.selectSingleEntry();
    const menu = '.hub-context-menu';
    const restart = menu + ' [data-context-item="ready"]';
    await hub.wait(async () => {
      assert.equal(await tabs.openMenu(tab), false, 'Runner tab contextmenu must cancel the default action');
      if (await dom.state(restart)) return true;
      await dom.key(menu, 'Escape');
      return false;
    }, 'Runner did not become eligible for individual restart');
    assert.equal(await tabs.active(), null);
    await dom.click(restart);
    assert.equal(await tabs.active(), null, 'Background restart changed the selected tab');
    await tabs.select(tab);
    await hub.wait(async () => await observations.exited(original.session), 'Original PTY did not exit');
    await hub.wait(async () => !(await tabs.restartStatus()).pending, 'Individual restart did not settle');
    assert.deepEqual((await tabs.restartStatus()).failures, []);
    const replacement = await visibleConnection(browser, runnerRoot);
    assert.notEqual(replacement.session, original.session);
    assert.equal(replacement.tab, original.tab);
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Restart lost original help output');
    const retained = await terminal.buffer();
    assert.equal(retained.full.split('/troubleshoot').length, before.full.split('/troubleshoot').length);
    assert.ok(retained.baseY > 0);
    assert.equal((await dom.state('textarea[data-instruction]')).value, 'Unsent restart draft');
    await tabs.requestRemoval(tab);
    assert.equal((await dom.state('.tab-close-dialog[open] dd')).text, 'Runner tab menu acceptance');
    await tabs.cancelRemoval();
    assert.equal((await dom.state(await tabs.rowSelector(tab) + ' .nav-row')).focused, true);
    return { tab, replaced: true, originalExited: true, selectionPreserved: true, draftPreserved: true,
      defaultContextEventPrevented: true, removalWarningCancelled: true, retainedHelpScrollback: retained.baseY };
  },
  async observe(browser) {
    const { tabs, dom } = new HubActions(browser);
    assert.equal(await tabs.openMenu(await tabs.active()), false);
    const menu = await browser.execute(() => {
      const panel = document.querySelector('.hub-context-menu');
      const bounds = panel.getBoundingClientRect();
      const rows = [...panel.querySelectorAll('[role="menuitem"]')];
      const tab = document.querySelector('.runner-row.active');
      return {
        fits: bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
        labels: rows.map(row => row.textContent.trim()),
        heights: rows.map(row => row.getBoundingClientRect().height),
        separators: panel.querySelectorAll('[role="separator"]').length,
        tabButtons: tab.querySelectorAll('button').length,
        rightPadding: getComputedStyle(tab.querySelector('.nav-row')).paddingRight,
      };
    });
    assert.ok(menu.fits);
    assert.deepEqual(menu.labels.slice(-2), ['Rename', 'Close Tab']);
    assert.ok(menu.heights.every(height => height >= 30 && height <= 32));
    assert.equal(menu.separators, 1);
    assert.equal(menu.tabButtons, 1);
    assert.equal(menu.rightPadding, '10px');
    assert.ok(await dom.state('.hub-context-menu'));
    return { menu, interaction: 'DOM events in the owned Windows WebView' };
  },
});
