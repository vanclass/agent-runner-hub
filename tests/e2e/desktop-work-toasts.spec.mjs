import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('desktop Work cards stay stacked, promote overflow and dismiss by stable identity', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 195 });
  await page.addInitScript(() => {
    const callbacks = new Map();
    const listeners = new Map();
    let next = 0;
    let state;
    window.toastFixture = {
      ready: false, clicks: [], regions: [], clipboardWrites: [],
      useKorean() { this.update({ ...state, language: 'ko' }); },
      update(value) {
        state = value;
        for (const [id, event] of listeners) {
          if (event === 'desktop-work-toasts-state') callbacks.get(id)({ event, id, payload: state });
        }
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++next, fn); return next; },
      invoke: async (name, args) => {
        if (name === 'plugin:event|listen') { listeners.set(args.handler, args.event); return args.handler; }
        if (name === 'plugin:event|unlisten') { listeners.delete(args.eventId); return; }
        if (name === 'desktop_work_toasts_ready') { window.toastFixture.ready = true; return; }
        if (name === 'desktop_work_toasts_region') { window.toastFixture.regions = args.regions; return; }
        if (name === 'plugin:clipboard-manager|write_text') {
          window.toastFixture.clipboardWrites.push(args.text);
          await new Promise(resolve => { window.toastFixture.finishClipboard = resolve; });
          if (window.toastFixture.failClipboard) throw new Error('Clipboard unavailable');
          return;
        }
        if (name === 'desktop_work_toasts_activate') {
          window.toastFixture.clicks.push(args);
          window.toastFixture.update({ ...state, cards: state.cards.filter(
            card => card.tabId !== args.tabId || card.workId !== args.workId) });
          return;
        }
        throw new Error(name);
      },
    };
  });
  await page.goto('/?work-completion-toasts');
  await expect.poll(() => page.evaluate(() => window.toastFixture.ready)).toBe(true);
  const completedAt = Date.UTC(2026, 10, 30, 17, 42);
  await page.evaluate(completedAt => {
    const first = { tabId: 'runner-1', workId: 'work-1', tabName: 'Build docs',
      runMode: 'task-run', revision: 'published-revision', project: 'Docs', completedAt };
    window.toastFixture.update({ theme: 'black', language: 'en', generation: 0,
      copyRevision: false, activateHub: true, cards: [
      first, { ...first, workId: 'work-2' },
      { ...first, tabId: 'runner-2', workId: 'work-3', tabName: 'Review', runMode: 'direct-run',
        project: undefined, revision: undefined },
    ] });
  }, completedAt);

  const cards = page.getByRole('button');
  const positions = () => cards.evaluateAll(elements => elements.map(card => Math.round(card.getBoundingClientRect().top)));
  await expect.poll(positions).toEqual([105, 7]);
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Task Published');
  await expect(cards.first()).toContainText('Build docs');
  await expect(cards.first()).toContainText('Task Run · Docs');
  await expect(cards.first().locator('.status-dot.idle')).toBeVisible();
  await expect(cards.first().locator('time')).toHaveAttribute('datetime', new Date(completedAt).toISOString());
  await expect(cards.first()).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions))
    .toEqual([{ left: 0, top: 105, right: 320, bottom: 195, radius: 6 },
      { left: 0, top: 7, right: 320, bottom: 97, radius: 6 }]);

  await cards.first().click();
  await expect.poll(positions).toEqual([105, 7]);
  await expect(cards.last()).toContainText('Review');
  await expect(cards.last()).toContainText('Direct Run');
  expect(await page.evaluate(() => window.toastFixture.clicks))
    .toEqual([{ tabId: 'runner-1', workId: 'work-1', generation: 0, activateHub: true }]);
  await page.evaluate(() => window.toastFixture.useKorean());
  await expect(cards.first()).toContainText('작업 게시 완료');
  await expect(cards.last()).toContainText('작업 완료');

  await page.evaluate(() => window.toastFixture.update({
    theme: 'light', language: 'ko', generation: 1, copyRevision: false, activateHub: true, cards: [],
  }));
  await expect(cards).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions)).toEqual([]);

  const revision = '  exact-revision  ';
  const combinations = [
    [false, true, revision], [false, false, revision], [true, true, revision],
    [true, false, revision], [true, true, undefined], [true, true, revision, true],
  ];
  for (const [index, [copyRevision, activateHub, evidence, failClipboard]] of combinations.entries()) {
    const generation = index + 2;
    const card = { tabId: 'runner-1', workId: 'clicked', tabName: 'Clicked',
      runMode: 'task-run', completedAt, revision: evidence };
    const survivor = { ...card, workId: 'survivor', tabName: 'Survivor' };
    await page.evaluate(({ state, failClipboard }) => {
      Object.assign(window.toastFixture, { clicks: [], clipboardWrites: [], failClipboard });
      window.toastFixture.update(state);
    }, { state: { theme: 'light', language: 'en', generation, copyRevision, activateHub, cards: [card, survivor] },
      failClipboard });
    await expect(cards.first()).toContainText('Clicked');
    await expect(cards.first()).not.toContainText(revision.trim());
    await cards.first().click();
    const writes = () => page.evaluate(() => window.toastFixture.clipboardWrites);
    if (copyRevision && evidence) {
      await expect.poll(writes).toEqual([revision]);
      expect(await page.evaluate(() => window.toastFixture.clicks)).toEqual([]);
      await page.evaluate(() => window.toastFixture.finishClipboard());
    }
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('Survivor');
    expect(await writes()).toEqual(copyRevision && evidence ? [revision] : []);
    expect(await page.evaluate(() => window.toastFixture.clicks))
      .toEqual([{ tabId: 'runner-1', workId: 'clicked', generation, activateHub }]);
  }
});
