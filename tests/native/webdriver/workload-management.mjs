import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyHub } from './probe.mjs';

const exec = promisify(execFile);
const label = 'workload-management';
const menu = page => '[data-menu-item="workload-' + page + '"]';
const fixture = fileURLToPath(new URL('./workload-management-fixture.py', import.meta.url));

async function press(browser, parent, text) {
  return browser.execute((parent, text) => {
    const button = Array.from(document.querySelectorAll(parent + ' button')).find(node => node.textContent.trim() === text);
    if (!button || button.disabled) throw new Error('Unavailable control: ' + text);
    button.click();
  }, parent, text);
}

async function capture(browser, name) {
  const snapshot = await browser.execute(() => {
    const main = document.querySelector('.workload-management');
    const box = query => document.querySelector(query)?.getBoundingClientRect().toJSON();
    const list = document.querySelector('.workload-list');
    return { theme: main.dataset.theme, viewport: [innerWidth, innerHeight], list: box('.workload-list'),
      toolbar: box('.workload-toolbar'), selection: box('.workload-selection'), log: box('.workload-log'),
      horizontalOverflow: main.scrollWidth > main.clientWidth || list.scrollWidth > list.clientWidth,
      font: getComputedStyle(main).fontFamily };
  });
  assert.equal(snapshot.horizontalOverflow, false);
  assert.ok(snapshot.list.height >= 90);
  if (process.env.HUB_WORKLOAD_SCREENSHOTS) {
    await fs.writeFile(path.join(process.env.HUB_WORKLOAD_SCREENSHOTS, name + '.png'), Buffer.from(await browser.takeScreenshot(), 'base64'));
  }
  return snapshot;
}

export const workloadManagementCase = root => defineNativeCase({
  id: 'workload-management', presentation: 'background', configuredRunnerProfile: true,
  async ready(browser) {
    if (!root) throw new BlockedPrerequisite('Pass --runner-root for the existing Runner.');
    await readyHub(browser);
    const hub = new HubActions(browser);
    await hub.installationPath(root);
    const result = await hub.verifyInstallation();
    assert.equal(result.rejection, null, JSON.stringify(result));
  },
  async run(browser) {
    const hub = new HubActions(browser);
    const suffix = randomUUID().replaceAll('-', '');
    const identity = 'hub-probe-' + suffix + '-long-workload-identity';
    const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
    const record = JSON.parse((await exec(python, ['-I', '-B', fixture, root, identity],
      { timeout: startupMs, windowsHide: true })).stdout);
    const row = '[data-workload-id="' + identity + '"]';
    const open = async page => {
      await browser.switchToWindow('main');
      await hub.settings.openMenu('workloads');
      await hub.dom.click(menu(page));
      await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Workload Management did not open');
      await browser.switchToWindow(label);
    };
    const settle = status => hub.wait(() => hub.dom.state('.workload-log-bar [data-status="' + status + '"]'),
      'Runner did not report ' + status);
    const openSelection = async () => {
      await hub.wait(() => hub.dom.state(row), 'Disposable Runner workload missing');
      await browser.execute(row => document.querySelector(row).scrollIntoView({ block: 'nearest' }), row);
      await hub.dom.click(row);
    };
    const snapshots = [];
    const numbered = record.archive.replace(/\.zip$/, '-2.zip');
    try {
      const menuOrder = await browser.execute(() => [...document.querySelectorAll('[data-menu-trigger]:not([data-menu-trigger="compact"])')]
        .map(button => button.dataset.menuTrigger));
      assert.deepEqual(menuOrder, ['runner', 'project', 'workloads', 'view', 'settings', 'help']);
      const tab = await hub.tabs.add('runner');
      const tabs = await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId));
      await open('manage');
      await openSelection();
      assert.match((await hub.dom.state(row)).text, /May 1, 2026/);
      await press(browser, '.workload-selection', 'Edit Tag');
      await hub.wait(() => hub.dom.state('.workload-tag-input input'), 'Tag dialog unavailable');
      await hub.dom.changeValue('.workload-tag-input input', 'Native workload probe');
      await press(browser, '.workload-dialog', 'Save Tag');
      await hub.wait(async () => (await hub.dom.state(row))?.text.includes('Native workload probe'), 'Tag was not retained');
      await hub.dom.click('.workload-log-bar button');
      snapshots.push(await capture(browser, '406-workload-light'));
      await hub.dom.click('.workload-log-bar button');
      await press(browser, '.workload-selection', 'Recover');
      await hub.wait(() => hub.dom.state('.workload-candidate-options'), 'Resolved candidates unavailable');
      const resolution = await hub.dom.state('.workload-dialog');
      assert.match(resolution.text, /eligible|unavailable/i);
      await press(browser, '.workload-dialog', 'Close');
      await browser.closeWindow();
      await browser.switchToWindow('main');
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId)), tabs);
      assert.equal(await hub.tabs.active(), tab);
      await hub.settings.setTheme('black');
      await open('export');
      await hub.wait(async () => (await hub.dom.state('.workload-pages [aria-pressed="true"]'))?.text === 'Export Artifacts',
        'Export menu did not reach the retained window');
      await openSelection();
      assert.match((await hub.dom.state(row)).text, /Native workload probe/);
      snapshots.push(await capture(browser, '406-workload-black'));
      const size = await browser.getWindowRect();
      await browser.setWindowRect(size.x, size.y, 680, 495);
      await hub.wait(() => browser.execute(() => innerWidth < 700), 'Management window did not resize');
      snapshots.push(await capture(browser, '406-workload-black-resized'));
      await browser.setWindowRect(size.x, size.y, size.width, size.height);
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Export confirmation missing');
      await press(browser, '.workload-dialog', 'Export ZIP');
      await settle('success');
      assert.ok((await fs.stat(record.archive)).size > 0);
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Collision confirmation missing');
      await press(browser, '.workload-dialog', 'Create Numbered Copy');
      await settle('success');
      assert.ok((await fs.stat(numbered)).size > 0);
      const payload = await fs.open(path.join(record.workload, 'export-cancellation.bin'), 'wx');
      try {
        const chunk = randomBytes(1024 * 1024);
        for (let i = 0; i < 112; i++) await payload.writeFile(chunk);
      } finally { await payload.close(); }
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Cancellation export confirmation missing');
      await press(browser, '.workload-dialog', 'Replace Existing ZIP');
      await hub.wait(() => hub.dom.state('.workload-active-controls button'), 'Runner did not advertise export cancellation');
      await press(browser, '.workload-active-controls', 'Cancel Export');
      await browser.closeWindow();
      await open('export');
      await hub.wait(() => hub.dom.state('.workload-log-list [data-status="cancelled"]'), 'Runner did not settle export cancellation');
      assert.ok((await fs.stat(record.archive)).size > 0);
      await open('folder');
      await hub.wait(async () => (await hub.dom.state('.workload-log-bar')).text.includes('Open Workload Folder'),
        'Open Export Folder menu did not dispatch the native opener');
      await settle('success');
      assert.match((await hub.dom.state('.workload-log-bar')).text, /Open Workload Folder/);
      await fs.rename(record.workload, record.workload + '-missing');
      try {
        await press(browser, '.workload-selection', 'Open Workload Folder');
        await settle('failure');
        assert.match((await hub.dom.state('.workload-problem')).text, /folder is unavailable/i);
      } finally { await fs.rename(record.workload + '-missing', record.workload); }
      await open('reissue');
      await hub.wait(async () => (await hub.dom.state('.workload-heading')).text.includes('Issue Run'), 'Reissue scope not selected');
      await open('settle');
      await hub.wait(() => hub.dom.state('select[aria-label="Project"]:enabled'), 'Task Project selector missing');
      await open('recover');
      await hub.wait(async () => (await hub.dom.state('.workload-pages [aria-pressed="true"]'))?.text === 'Recover', 'Recover view missing');
      await open('cleanup');
      await press(browser, '.workload-scopes', 'Direct Run');
      await openSelection();
      await press(browser, '.workload-selection', 'Delete Workload');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Cleanup confirmation missing');
      await press(browser, '.workload-dialog', 'Delete Workload');
      await settle('removed');
      await assert.rejects(fs.stat(record.workload), { code: 'ENOENT' });
      assert.ok((await fs.stat(record.archive)).size > 0);
      await browser.closeWindow();
      await browser.switchToWindow('main');
      return { menuOrder, snapshots, tag: 'persisted', export: ['original', 'numbered', 'cancelled'],
        folder: ['export folder dispatch', 'missing-folder diagnostic'], cleanup: 'removed', tabs };
    } finally {
      const boundary = await fs.realpath(root);
      for (const owned of [record.session, record.workload, record.archive, numbered]) {
        const relative = path.relative(boundary, owned);
        assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative) && relative.includes(identity));
        const observed = await fs.lstat(owned).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (!observed) continue;
        assert.equal(await fs.realpath(owned), owned);
        await fs.rm(owned, { recursive: observed.isDirectory() });
      }
    }
  },
});
