import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';

function inkOffset(frame, rect) {
  const scale = frame.width / rect.viewport;
  const radius = rect.width * scale / 2;
  const cx = rect.x * scale + radius, cy = rect.y * scale + radius;
  const xs = [], ys = [], circleX = [], circleY = [];
  for (let y = Math.floor(cy - radius) - 1; y <= cy + radius + 1; y++) {
    for (let x = Math.floor(cx - radius) - 1; x <= cx + radius + 1; x++) {
      const i = 4 * (y * frame.width + x);
      if (frame.data[i + 2] - frame.data[i] > 70) {
        circleX.push(x);
        circleY.push(y);
      }
      if (Math.hypot(x + .5 - cx, y + .5 - cy) < radius - 2 && frame.data[i] >= 160) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  assert.ok(xs.length, 'Missing WebView avatar ink');
  const center = axis => (Math.min(...axis) + Math.max(...axis)) / 2;
  const offsets = [(center(xs) - center(circleX)) / scale, (center(ys) - center(circleY)) / scale];
  for (const offset of offsets) assert.ok(Math.abs(offset) <= 1, JSON.stringify({ rect, scale, offsets }));
  return offsets;
}

export const hubModalInteractions = runnerRoot => defineNativeCase({
  id: 'hub-modal-interactions', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    const { dom } = hub;
    await hub.settings.openMenu('settings');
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
    await hub.dom.click('.avatar-swatch[title="#356BC4"]');
    const ink = [];
    for (const text of ['지', 'g', 'a']) {
      await hub.dom.changeValue('.avatar-text-input input', text);
      await browser.execute(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      const rects = await browser.execute(() => Array.from(
        document.querySelectorAll('.account-avatar-dialog .account-avatar'), circle => {
          const { x, y, width } = circle.getBoundingClientRect();
          return { x, y, width, viewport: innerWidth, label: circle.textContent };
        }));
      assert.deepEqual(rects.map(r => r.width), [60, 20]);
      const frame = PNG.sync.read(Buffer.from(await browser.takeScreenshot(), 'base64'));
      for (const rect of rects) {
        assert.equal(rect.label, text);
        ink.push({ text, size: rect.width, offset: inkOffset(frame, rect) });
      }
    }
    return { avatar, ink };
  },
});
