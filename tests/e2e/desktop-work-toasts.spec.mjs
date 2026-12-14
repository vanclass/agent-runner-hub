import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('desktop notification cards stay stacked, promote overflow and dismiss by stable identity', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 195 });
  await page.addInitScript(() => {
    const callbacks = new Map();
    const listeners = new Map();
    let next = 0;
    let state;
    window.toastFixture = {
      ready: false, clicks: [], regions: [], entered: [], regionCalls: 0,
      appearance(theme, language) { this.update({ ...state, theme, language }); },
      processing(cardId) {
        this.update({ ...state, action: cardId ? { cardId } : null,
          cards: state.cards.map(card => ({ ...card, waiting: undefined })) });
      },
      waiting(id) {
        this.update({ ...state, cards: state.cards.map(card => card.id === id ? { ...card, waiting: 1 } : card) });
      },
      useKorean() {
        this.update({ ...state, language: 'ko',
          cards: state.cards.map(card => ({ ...card, heading: card.id === 'project' ? '프로젝트 관리' : '작업 완료' })) });
      },
      update(value) {
        state = value;
        for (const [id, event] of listeners) {
          if (event === 'desktop-notifications-state') callbacks.get(id)({ event, id, payload: state });
        }
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++next, fn); return next; },
      invoke: async (name, args) => {
        if (name === 'plugin:event|listen') { listeners.set(args.handler, args.event); return args.handler; }
        if (name === 'plugin:event|unlisten') { listeners.delete(args.eventId); return; }
        if (name === 'desktop_notifications_ready') { window.toastFixture.ready = true; return; }
        if (name === 'desktop_notifications_region') {
          window.toastFixture.regionCalls++;
          window.toastFixture.regions = args.regions;
          if (args.entered) window.toastFixture.entered.push(args.regions.length);
          return;
        }
        if (name === 'desktop_notifications_click') {
          window.toastFixture.clicks.push(args);
          if (state.action) return;
          window.toastFixture.update({ ...state, cards: state.cards.filter(
            card => card.id !== args.id) });
          return;
        }
        throw new Error(name);
      },
    };
  });
  await page.goto('/?desktop-notifications');
  await expect.poll(() => page.evaluate(() => window.toastFixture.ready)).toBe(true);
  const completedAt = Date.UTC(2026, 10, 30, 17, 42);
  await page.evaluate(completedAt => {
    const first = { id: 'work-1', heading: 'Task Published', marker: 'idle', title: 'Build docs',
      titleTooltip: 'Build docs', context: 'Task Run · Docs', completedAt };
    window.toastFixture.update({ theme: 'black', language: 'en', generation: 0, cards: [
      first, { id: 'project', heading: 'Project Management', marker: 'attention', title: 'Game · Settings · Partial', completedAt },
      { ...first, id: 'work-3', title: 'Review', titleTooltip: 'Review', heading: 'Work Completed', context: 'Direct Run' },
    ] });
  }, completedAt);

  const cards = page.getByRole('button');
  const positions = () => cards.evaluateAll(elements => elements.map(card => Math.round(card.getBoundingClientRect().top)));
  await expect.poll(positions).toEqual([105, 7]);
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Task Published');
  await expect(cards.first()).toContainText('Build docs');
  await expect(cards.first()).toContainText('Task Run · Docs');
  await expect(cards.last()).toContainText('Project Management');
  await expect(cards.last().locator('.status-dot.attention')).toBeVisible();
  await expect(cards.first().locator('.status-dot.idle')).toBeVisible();
  await expect(cards.first().locator('time')).toHaveAttribute('datetime', new Date(completedAt).toISOString());
  await expect(cards.first()).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  const originalBorder = await cards.first().evaluate(card => getComputedStyle(card).borderColor);
  const regions = () => page.evaluate(() => window.toastFixture.regions);
  const stableRegions = [{ left: 0, top: 105, right: 320, bottom: 195, radius: 6 },
    { left: 0, top: 7, right: 320, bottom: 97, radius: 6 }];
  await expect.poll(regions).toEqual(stableRegions);
  // Only the dispatch that adds cards requests topmost ordering; animation frames do not.
  const entered = () => page.evaluate(() => window.toastFixture.entered);
  expect(await entered()).toEqual([2]);

  await page.evaluate(() => window.toastFixture.processing('work-1'));
  const spinner = cards.first().locator('.work-toast-spinner');
  await expect(spinner).toHaveCSS('animation-name', 'work-toast-spin');
  await expect(cards.first().locator('time')).toHaveCount(0);
  await expect(cards.first()).toContainText('Processing');
  await expect(cards.first()).toHaveClass(/\bprocessing\b/);
  await expect(cards.first()).toBeDisabled();
  await expect(cards.last()).toBeEnabled();
  await expect(cards.first()).not.toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await expect(cards.first()).not.toHaveCSS('border-top-color', originalBorder);
  await cards.last().click();
  await page.evaluate(() => window.toastFixture.waiting('project'));
  await expect(cards.last()).toContainText('Waiting #1');
  await expect(cards.last()).toHaveAttribute('title', 'Middle-click to cancel and dismiss.');
  await expect(cards.last().locator('time')).toHaveCount(0);
  await cards.last().click();
  await page.mouse.click(35, 130, { button: 'middle' });
  await cards.last().click({ button: 'middle' });
  expect(await page.evaluate(() => window.toastFixture.clicks.splice(0))).toEqual([
    { id: 'project', generation: 0, intent: 'execute' }, { id: 'project', generation: 0, intent: 'dismiss' },
  ]);
  await info.attach('queued popup', { body: await page.screenshot(), contentType: 'image/png' });
  await expect.poll(positions).toEqual([105, 7]);
  await expect.poll(regions).toEqual(stableRegions);
  expect(await page.evaluate(async () => {
    const nativeBounds = HTMLButtonElement.prototype.getBoundingClientRect;
    let measured = 0;
    HTMLButtonElement.prototype.getBoundingClientRect = function () { measured++; return nativeBounds.call(this); };
    try {
      for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
      return measured;
    } finally { delete HTMLButtonElement.prototype.getBoundingClientRect; }
  })).toBe(0);
  await page.evaluate(() => window.toastFixture.useKorean());
  await expect(cards.last()).toContainText('대기 1번');
  await expect(cards.first()).toContainText('처리 중');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(spinner).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => window.toastFixture.processing('project'));
  await page.setViewportSize({ width: 320, height: 100 });
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('프로젝트 관리');
  await expect(cards.first()).toContainText('처리 중');
  await page.setViewportSize({ width: 320, height: 195 });
  await expect.poll(positions).toEqual([105, 7]);
  await page.evaluate(() => window.toastFixture.processing(null));
  const beforePromotion = (await entered()).length;
  await expect(cards.first().locator('time')).toBeVisible();
  await expect(cards.last()).toBeEnabled();
  await cards.first().click();
  await expect.poll(positions).toEqual([105, 7]);
  await expect(cards.last()).toContainText('Review');
  await expect(cards.last()).toContainText('Direct Run');
  expect((await entered()).slice(beforePromotion)).toEqual([2]);
  expect(await page.evaluate(() => window.toastFixture.clicks))
    .toEqual([{ id: 'work-1', generation: 0, intent: 'execute' }]);
  await page.evaluate(() => window.toastFixture.useKorean());
  await expect(cards.first()).toContainText('프로젝트 관리');
  await expect(cards.last()).toContainText('작업 완료');

  await page.setViewportSize({ width: 320, height: 295 });
  await page.evaluate(completedAt => {
    const card = { heading: 'Task Published', marker: 'idle', title: 'Build docs', completedAt };
    window.toastFixture.update({ theme: 'light', language: 'en', generation: 0, action: null, cards: [
      { ...card, id: 'normal' },
      { ...card, id: 'interrupted', result: { outcome: 'interrupted', reason: 'checkConversation' } },
      { ...card, id: 'failed', result: { outcome: 'failed', reason: 'existingDraft' } },
    ] });
  }, completedAt);
  await expect(cards).toHaveCount(3);
  const interrupted = page.locator('[data-card="interrupted"]');
  const failed = page.locator('[data-card="failed"]');
  await expect(interrupted).toContainText('Interrupted');
  await expect(failed).toContainText('Action Failed');
  await expect(interrupted).toHaveAttribute('title', /Check the conversation.*\nLeft-click to retry\.\nMiddle-click to dismiss\./);
  await expect(failed).toHaveAttribute('title', /already contains a draft/);
  await expect(interrupted).toContainText('Task Published');
  await expect(failed.locator('.work-toast-outcome-marker')).toBeVisible();
  await expect(failed.locator('time')).toHaveCount(0);
  const color = card => card.locator('.work-toast-outcome-marker').evaluate(marker => getComputedStyle(marker).color);
  expect(await color(interrupted)).toBe('rgb(150, 98, 0)');
  expect(await color(failed)).toBe('rgb(181, 56, 56)');
  await info.attach('light notification outcomes', { body: await page.screenshot(), contentType: 'image/png' });
  const regionCalls = await page.evaluate(() => window.toastFixture.regionCalls);
  await page.evaluate(() => window.toastFixture.appearance('black', 'ko'));
  await expect(interrupted).toContainText('중단됨');
  await expect(failed).toContainText('처리 실패');
  expect(await color(interrupted)).toBe('rgb(238, 196, 113)');
  expect(await color(failed)).toBe('rgb(255, 133, 133)');
  await info.attach('dark notification outcomes', { body: await page.screenshot(), contentType: 'image/png' });
  expect(await page.evaluate(() => window.toastFixture.regionCalls)).toBe(regionCalls);
  await page.evaluate(() => window.toastFixture.processing('failed'));
  await expect(failed).toContainText('처리 중');
  await expect(failed).not.toHaveAttribute('data-outcome');
  await expect(failed.locator('.work-toast-outcome-marker')).toHaveCount(0);
  await page.evaluate(() => window.toastFixture.processing(null));
  await expect(failed).toContainText('처리 실패');
  for (const id of ['normal', 'interrupted', 'failed']) {
    const card = page.locator(`[data-card="${id}"]`);
    await card.click({ button: 'middle' });
    await expect(card).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.toastFixture.clicks.slice(1))).toEqual(
    ['normal', 'interrupted', 'failed'].map(id => ({ id, generation: 0, intent: 'dismiss' })));

  await page.evaluate(() => window.toastFixture.update({
    theme: 'light', language: 'ko', generation: 1, cards: [],
  }));
  await expect(cards).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions)).toEqual([]);

  await page.evaluate(completedAt => window.toastFixture.update({
    theme: 'light', language: 'en', generation: 0,
    cards: [{ id: 'stale', marker: 'idle', heading: 'Work Completed', title: 'Stale', completedAt }],
  }), completedAt);
  await expect(cards).toHaveCount(0);
});
