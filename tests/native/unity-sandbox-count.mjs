import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { commandMs } from '../../tools/native-probe/limits.mjs';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { HubActions } from './webdriver/hub-actions.mjs';
import { readyHub } from './webdriver/probe.mjs';
import { disposableInstallation } from './webdriver/project-management.mjs';

const item = '[data-menu-item="unity-sandboxes"]';
const field = '#unity-sandbox-count';
let installation;

async function standalone(...args) {
  const { root, python } = installation;
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-m', 'runner', 'unity-sandbox-count', ...args],
    { cwd: root, windowsHide: true, timeout: commandMs });
  const reply = JSON.parse(stdout);
  assert.equal(reply.ok, true);
  return reply.sandbox_count;
}

nativeSuite([{
  id: 'unity-sandbox-count', presentation: 'background',
  async ready(browser, { profile }) {
    await readyHub(browser);
    installation = await disposableInstallation(process.env.HUB_RUNNER_ACCEPTANCE_ROOT, profile,
      { configureProject: false });
    const packages = path.join(installation.root, 'local/runtime/python-env/Lib/site-packages');
    // Keep Runner unavailable until this fixture has redirected Windows known folders.
    await fs.writeFile(path.join(packages, 'sandbox_fixture.py'), String.raw`
import ctypes, os, sys
from pathlib import Path
root = Path(__file__).resolve().parents[5]
if 'run' in sys.argv or 'manage' in sys.argv:
    os._exit(1)
def folder(hwnd, code, token, flags, buffer):
    buffer.value = str(root / 'isolated')
    (root / 'redirected').touch()
    return 0
ctypes.windll.shell32.SHGetFolderPathW = folder
sys.path.insert(0, str(root / 'src'))
`, { flag: 'wx' });
    await fs.writeFile(path.join(packages, 'hub-project-fixture.pth'), 'import sandbox_fixture\n');
    const hub = new HubActions(browser);
    await hub.installationPath(installation.root);
    assert.equal((await hub.verifyInstallation()).rejection, null);
  },
  async run(browser) {
    const hub = new HubActions(browser);
    const displayed = expected => hub.wait(async () =>
      (await hub.dom.state(item + ' .menu-value'))?.text === expected, 'Expected displayed count ' + expected);
    const tabs = async () => (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs);
    assert.deepEqual(await tabs(), []);
    await hub.settings.openMenu('settings');
    await displayed('1');
    await fs.access(path.join(installation.root, 'redirected'));
    assert.equal(await standalone('set', '3'), '3');
    await hub.dom.click(item);
    await hub.wait(async () => (await hub.dom.state(field))?.value === '3', 'External change missing');
    const count = '9007199254740993';
    await hub.dom.changeValue(field, count);
    await hub.dom.click('.retention-actions button[type="submit"]');
    await displayed(count);
    assert.equal(await standalone('get'), count);
    assert.deepEqual(await tabs(), []);
    return { standaloneToHub: '3', hubToStandalone: count };
  },
}], { root: process.cwd(), target: path.resolve('src-tauri/target') });
