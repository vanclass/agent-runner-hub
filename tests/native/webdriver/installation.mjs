import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { readyHub } from './probe.mjs';
import { HubActions } from './hub-actions.mjs';

export const installationEntry = defineNativeCase({
  id: 'installation-entry', presentation: 'background', ready: readyHub,
  async run(browser) {
    const hub = new HubActions(browser);
    const before = await browser.execute(async () => ({ native: !!window.__TAURI_INTERNALS__,
      saved: await window.__TAURI_INTERNALS__.invoke('runner_location_read'),
      disabled: document.querySelector('.installation-verify').disabled }));
    assert.deepEqual(before, { native: true, saved: null, disabled: true });
    const setup = '.installation-setup[open]';
    assert.equal((await hub.dom.state(setup + ' input')).focused, true);
    assert.equal(await hub.dom.key(setup + ' input', 'Escape'), false);
    assert.equal(await hub.dom.dispatch(setup, 'cancel'), false);
    await hub.dom.dialogGesture(setup, true);
    assert.ok(await hub.dom.state(setup));
    await hub.installationPath('relative-not-an-installation');
    const state = await hub.verifyInstallation(browser.options.waitforTimeout);
    const rejected = { message: state.rejection, setupOpen: state.open, saved: state.saved,
      retryEnabled: !(await hub.dom.state('.installation-verify')).disabled,
      runners: await browser.execute(() => document.querySelectorAll('.runner-row').length) };
    assert.match(rejected.message, /absolute path/i);
    assert.equal(rejected.setupOpen, true);
    assert.equal(rejected.saved, null);
    assert.equal(rejected.retryEnabled, true);
    assert.equal(rejected.runners, 0);
    return { method: 'actual Tauri installation UI and native resolver rejection', before, rejected,
      runnerAuthentication: 'not exercised', workAdmission: 'not exercised', workStart: 'not exercised' };
  }
});
