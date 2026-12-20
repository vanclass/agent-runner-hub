import assert from 'node:assert/strict';
import path from 'node:path';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { HubActions } from './webdriver/hub-actions.mjs';
import { disposableInstallation } from './webdriver/project-management.mjs';
import { readyInstalledHub, visibleConnection } from './webdriver/runner-flow.mjs';

let installation;
nativeSuite([{
  id: 'verified-settings', presentation: 'background',
  async ready(browser, { profile }) {
    installation = await disposableInstallation(process.env.HUB_RUNNER_ACCEPTANCE_ROOT, profile,
      { configureProject: false });
    await readyInstalledHub(browser, installation.root);
  },
  async run(browser) {
    const hub = new HubActions(browser);
    const { settings, tabs, terminal } = hub;
    const expected = ['language', 'close-behavior', 'retention', 'page-retention', 'external-runners', 'shortcuts'];
    for (const language of ['ko', 'en']) {
      await settings.edit('language', language);
      assert.equal((await settings.appearance()).language, language);
      await settings.openMenu('settings');
      const entries = await browser.execute(() => Array.from(
        document.querySelectorAll('#application-menu-panel [data-menu-item]'), item => item.dataset.menuItem));
      assert.deepEqual(entries, expected);
      await hub.dom.click('.application-menu-shield');
    }
    for (const [name, value] of [['retentionDays', '7'], ['runnerPageRetentionCount', '5'], ['externalRunnerCount', '1']]) {
      await settings.edit(name, value);
      assert.equal((await settings.field(name)).value, value);
    }

    await tabs.add('runner');
    const original = await visibleConnection(browser, installation.root);
    await hub.draft('runner', '/help');
    await hub.submit('runner');
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Missing Runner help');
    await tabs.openMenu(original.tab);
    await hub.dom.click('.hub-context-menu [data-context-item="ready"]');
    const confirm = 'dialog[open]:has(#restart-warning) .tab-close-confirm';
    let confirmed = false;
    await hub.wait(async () => {
      if (!confirmed && await hub.dom.state(confirm)) {
        confirmed = true;
        await hub.dom.click(confirm);
      }
      return (await hub.logs.history()).records.some(row => row.operation === 'runner-restarted');
    }, 'Missing restart event');
    const replacement = await visibleConnection(browser, installation.root);
    assert.equal(replacement.tab, original.tab);
    assert.notEqual(replacement.session, original.session);
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Missing retained help');
    const before = (await terminal.buffer()).full.split('/troubleshoot').length;
    await hub.draft('runner', '/help');
    await hub.submit('runner');
    await hub.wait(async () => (await terminal.buffer()).full.split('/troubleshoot').length > before,
      'No help response from replacement Runner');
    return { settings: expected, restarted: true };
  },
}], { root: process.cwd(), target: path.resolve('local/native-probe/target') });
