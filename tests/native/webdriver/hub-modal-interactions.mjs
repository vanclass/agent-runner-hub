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
    const dismiss = async (opener, modal, cancel) => {
      for (const method of ['backdrop', 'escape', 'cancel']) {
        await open(opener, modal);
        assert.equal(await dom.state(modal + ' .settings-close'), null);
        await dom.dialogGesture(modal, false);
        await dom.dialogGesture(modal, false, true);
        assert.ok(await dom.state(modal));
        if (method === 'backdrop') await dom.dialogGesture(modal, true);
        else if (method === 'escape') assert.equal(await dom.dispatch(modal, 'cancel'), false);
        else await dom.click(modal + ' ' + cancel);
        await hub.wait(async () => !await dom.state(modal), 'Modal did not dismiss: ' + modal);
        assert.equal((await dom.state(opener)).focused, true);
      }
    };
    await dismiss(bookmark, url, '.work-url-actions button:nth-last-child(2)');
    await open(bookmark, url);
    assert.equal((await dom.state(url + ' input')).focused, true);
    await dom.key(url + ' input', 'Tab', { shiftKey: true });
    assert.equal((await dom.state(url + ' button[type="submit"]')).focused, true);
    await dom.changeValue(url + ' input', value);
    assert.equal(await dom.key(url + ' input', 'Enter', { isComposing: true }), true);
    assert.equal(await dom.key(url + ' select', 'Enter'), true);
    assert.ok(await dom.state(url));
    assert.equal(await dom.key(url + ' input', 'Enter'), false);
    await hub.wait(async () => !await dom.state(url), 'Saved URL modal stayed open');
    assert.equal((await dom.state(bookmark)).focused, true);
    assert.ok(await dom.state(bookmark + '.configured'));

    await hub.addRunner();
    await visibleConnection(browser, runnerRoot);
    const avatar = '.runner-row .edit-account-avatar';
    await hub.wait(() => dom.state(avatar), 'Runner account avatar unavailable');
    const avatarModal = '.account-avatar-dialog[open]';
    await dismiss(avatar, avatarModal, '.avatar-editor-actions button:nth-last-child(2)');
    await open(avatar, avatarModal);
    assert.equal((await dom.state(avatarModal + ' h1')).focused, true);
    await dom.key(avatarModal + ' h1', 'Tab');
    assert.equal((await dom.state(avatarModal + ' .avatar-swatch')).focused, true);
    await dom.click(avatarModal + ' [role="tab"]:first-child');
    await dom.changeValue(avatarModal + ' .avatar-text-input input', 'Q');
    await dom.key(avatarModal + ' .avatar-text-input input', 'Enter');
    await hub.wait(async () => !await dom.state(avatarModal), 'Saved avatar modal stayed open');
    assert.equal((await dom.state(avatar)).focused, true);
    return { settings: ['Work Completion URL Integration', 'Account Avatar Settings'],
      dismissals: ['backdrop pointer sequence', 'dialog cancel event', 'Cancel button'],
      interiorAndMixedGesturesPreserved: true, restoredFocus: true, tabWrapped: true,
      syntheticWebViewKeys: { urlSaved: true, avatarSaved: true, compositionPreserved: true, selectEnterPreserved: true } };
  },
  async observe(browser) {
    const hub = new HubActions(browser);
    await hub.dom.click('.runner-row .edit-account-avatar');
    const avatar = await hub.dom.state('.account-avatar-dialog[open]');
    assert.ok(avatar?.rect.width > 0 && avatar.rect.height > 0);
    return { avatar };
  },
});
