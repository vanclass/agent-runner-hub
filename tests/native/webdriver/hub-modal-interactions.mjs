import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';

export const hubModalInteractions = runnerRoot => defineNativeCase({
  id: 'hub-modal-interactions', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    const { dom } = hub;
    await hub.settings.openMenu('work');
    await dom.click('[data-menu-item="desktop-notification-settings"]');
    await dom.click('[data-menu-item="work-completion-url"]');
    await dom.click('.application-menu-shield');
    const bookmark = '.work-url-bookmark';
    const url = '.work-url-dialog[open]';
    const value = 'https://example.org/finished';
    const open = async (opener, modal) => {
      await browser.execute(selector => document.querySelector(selector).focus(), opener);
      await dom.click(opener);
      await hub.wait(() => dom.state(modal), 'Modal did not open: ' + modal);
    };
    const dismiss = async (opener, modal) => {
      for (const method of ['backdrop', 'escape']) {
        await open(opener, modal);
        await dom.dialogGesture(modal, false);
        await dom.dialogGesture(modal, false, true);
        assert.ok(await dom.state(modal));
        if (method === 'backdrop') await dom.dialogGesture(modal, true);
        else assert.equal(await dom.dispatch(modal, 'cancel'), false);
        await hub.wait(async () => !await dom.state(modal), 'Modal did not dismiss: ' + modal);
        assert.equal((await dom.state(opener)).focused, true);
      }
    };
    await dismiss(bookmark, url);
    await open(bookmark, url);
    assert.equal((await dom.state(url + ' input')).focused, true);
    await dom.key(url + ' input', 'Tab', { shiftKey: true });
    assert.equal((await dom.state(url + ' button[type="submit"]')).focused, true);
    await dom.changeValue(url + ' input', value);
    await dom.click(url + ' button[type="submit"]');
    await hub.wait(async () => !await dom.state(url), 'Saved URL modal stayed open');
    assert.equal((await dom.state(bookmark)).focused, true);
    assert.ok(await dom.state(bookmark + '.configured'));

    await hub.addRunner();
    await visibleConnection(browser, runnerRoot);
    const avatar = '.runner-row .edit-account-avatar';
    await hub.wait(() => dom.state(avatar), 'Runner account avatar unavailable');
    await dismiss(avatar, '.account-avatar-dialog[open]');
    return { settings: ['Work Completion URL Integration', 'Account Avatar Settings'],
      dismissals: ['backdrop pointer sequence', 'native dialog cancel event'],
      interiorAndMixedGesturesPreserved: true, restoredFocus: true, urlSaved: true, tabWrapped: true };
  },
  async observe(browser) {
    const hub = new HubActions(browser);
    await hub.dom.click('.runner-row .edit-account-avatar');
    const avatar = await hub.dom.state('.account-avatar-dialog[open]');
    assert.ok(avatar?.rect.width > 0 && avatar.rect.height > 0);
    return { avatar };
  },
});
