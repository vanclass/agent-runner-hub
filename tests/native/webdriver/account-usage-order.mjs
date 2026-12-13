import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { readyInstalledHub, stopWatching } from './runner-flow.mjs';
import { HubActions } from './hub-actions.mjs';

// Supply synthetic observations on the isolated renderer's PTY channel once it
// has usage coverage. Preserve the sequence of all real packets, including end.
async function withSamples(browser, root) {
  await browser.execute(() => {
    const callbacks = window.__TAURI_INTERNALS__.callbacks;
    const original = callbacks.set;
    window.__restoreUsageFixture = () => { callbacks.set = original; };
    const topic = 'account.usage.changed';
    callbacks.set = function (key, deliver) {
      let insertion, highest = -1;
      return original.call(this, key, packet => {
        const event = packet?.message;
        if (!Number.isInteger(packet?.index)) return deliver(packet);
        // Tauri can deliver packets out of order. Reserve space after every
        // packet already buffered, even when the readiness snapshot arrived late.
        highest = Math.max(highest, packet.index);
        if (insertion !== undefined)
          return deliver(packet.index < insertion ? packet : { ...packet, index: packet.index + 3 });
        if (event?.type !== 'control' || event.update?.snapshot?.state !== 'ready'
          || !event.update.snapshot.coverage?.includes(topic))
          return deliver(packet);
        callbacks.set = original;
        insertion = highest + 1;
        deliver(packet);
        for (const [index, profile] of ['Lake', 'Hill', 'Sky'].entries()) {
          const payload = { profile_name: profile, account_label: profile, agent_id: index === 2 ? 'claude' : 'codex',
            observations: { weekly_remaining_percent: String(75 - 20 * index) }, observed_at_unix_us: 1 };
          deliver({ index: insertion + index, message: { type: 'control', id: event.id,
            update: { kind: 'notification', notification: { topic, payload } } } });
        }
      });
    };
  });
  try {
    await readyInstalledHub(browser, root);
    await browser.waitUntil(() => browser.execute(() =>
      ['Lake', 'Hill', 'Sky'].every(name => document.querySelector('.account-usage-name[title="' + name + '"]'))),
    { timeout: 30000, timeoutMsg: 'Missing sample observations after Runner readiness' });
  } finally {
    await stopWatching(browser);
    await browser.execute(() => { window.__restoreUsageFixture(); delete window.__restoreUsageFixture; });
  }
}

async function drag(browser, selector, from, to) {
  const point = index => browser.execute((selector, index) => {
    const box = document.querySelectorAll(selector)[index].getBoundingClientRect();
    return { clientX: box.x + 8, clientY: box.y + box.height / 2 };
  }, selector, index);
  const dispatch = (type, coords) => browser.execute((selector, from, type, coords) => {
    const heading = document.querySelectorAll(selector)[from];
    // As in RunnerTabs.reorder, scripted pointers have no OS capture.
    if (type === 'pointerdown') heading.setPointerCapture = () => {};
    try {
      heading.dispatchEvent(new PointerEvent(type, {
        ...coords, pointerType: 'mouse', pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1,
        bubbles: true, cancelable: true, isPrimary: true,
      }));
    } finally {
      if (type === 'pointerdown') delete heading.setPointerCapture;
    }
  }, selector, from, type, coords);
  const target = await point(to);
  await dispatch('pointerdown', await point(from));
  await dispatch('pointermove', target);
  await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.usage-preview')
    && !!document.querySelector('.usage-groups .runner-drop-space')), { timeoutMsg: 'No usage insertion preview' });
  await dispatch('pointerup', target);
  await browser.waitUntil(() => browser.execute(() => !document.querySelector('.usage-preview')
    && !document.querySelector('.usage-groups').getAnimations({ subtree: true }).length));
}

export const usageOrderCase = (root, theme) => defineNativeCase({
  id: 'usage-order-' + theme, presentation: 'nonactivating',
  ready: browser => withSamples(browser, root),
  async run(browser) {
    if (theme === 'black') await new HubActions(browser).settings.setTheme(theme);
    return { observations: 'synthetic usage notifications', interaction: 'scripted DOM pointer events' };
  },
  async observe(browser) {
    // Live notifications may arrive during the drag. Dismiss unrelated rows
    // only from the in-memory list of this disposable Hub before capture.
    const dismissOthers = () => browser.execute(() => {
      for (const label of document.querySelectorAll('.account-usage-name')) {
        if (!['Lake', 'Hill', 'Sky'].includes(label.title))
          label.closest('li').querySelector('.account-usage-remove').click();
      }
    });
    await dismissOthers();
    const rows = '.account-usage-account-heading:has([title="Lake"], [title="Hill"])';
    await drag(browser, rows, 1, 0);
    const first = await browser.execute(() => document.querySelector('.account-usage-provider').dataset.provider);
    await drag(browser, '.account-usage-provider h3', 1, 0);
    await dismissOthers();
    const state = await browser.execute(() => {
      const usage = document.querySelector('.usage-groups');
      return { theme: document.querySelector('.hub').dataset.theme,
        names: [...usage.querySelectorAll('.account-usage-name')].map(n => n.title)
          .filter(name => ['Lake', 'Hill', 'Sky'].includes(name)),
        backgrounds: [...usage.querySelectorAll('h3')].map(h => getComputedStyle(h).backgroundColor),
        icons: usage.querySelectorAll('h3 .provider-icon').length,
        fits: usage.scrollWidth <= usage.clientWidth };
    });
    assert.deepEqual(state.names, first === 'codex' ? ['Sky', 'Hill', 'Lake'] : ['Hill', 'Lake', 'Sky']);
    assert.equal(state.theme, theme);
    assert.equal(state.icons, 2);
    assert.ok(state.fits);
    assert.notEqual(state.backgrounds[0], state.backgrounds[1]);
    return state;
  },
});
