import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

async function mountStack(page) {
  await page.setViewportSize({ width: 320, height: 195 });
  await page.addInitScript(() => {
    const callbacks = new Map();
    const listeners = new Map();
    let next = 0;
    let state;
    window.toastFixture = {
      emit(event, payload) {
        for (const [id, name] of listeners) {
          if (name === event) callbacks.get(id)({ event, id, payload });
        }
      },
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
        this.emit('desktop-notifications-state', state);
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
          if (window.queueProbe) return window.toastFixture.emit('desktop-notification-clicked', args);
          if (state.action) return;
          window.toastFixture.update({ ...state, cards: state.cards.filter(
            card => card.id !== args.id) });
          return;
        }
        if (name === 'desktop_notifications_settings') return;
        if (name === 'desktop_notifications_open') {
          window.queueProbe.opened++;
          return window.toastFixture.emit('desktop-notifications-ready');
        }
        if (name === 'plugin:event|emit_to') {
          window.queueProbe.state = args.payload;
          return window.toastFixture.update(args.payload);
        }
        throw new Error(name);
      },
    };
  });
  await page.goto('/?desktop-notifications');
  await expect.poll(() => page.evaluate(() => window.toastFixture.ready)).toBe(true);
}

async function mountQueue(page) {
  await mountStack(page);
  await page.evaluate(async () => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
    window.isTauri = true;
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { useDesktopNotifications } = await import('/src/hub/desktopNotifications.ts');
    const preferences = { desktopNotificationPopups: true };
    const log = { record(entry) { probe.log.push(entry); } };
    const probe = window.queueProbe = {
      opened: 0, runs: [], captures: [], log: [], preferences,
      click(id, intent = 'execute', generation = 0) {
        window.toastFixture.emit('desktop-notification-clicked', { id, intent, generation });
      },
      show(id, revision, key = 'feature:item') {
        const notice = {
          id, source: 'owner-' + id, runner: 'runner-' + id,
          completedAt: 100000 - (revision ?? 0),
          replacement: revision === undefined ? undefined : { key, revision },
          content: () => ({ marker: 'idle', title: 'Title ' + id, heading: 'Status ' + id,
            titleTooltip: 'Tip ' + id, context: 'Context ' + id }),
          capture() {
            probe.captures.push(id);
            return async ({ report }) => {
              probe.runs.push(id);
              const outcome = await new Promise(resolve => { probe.finish = resolve; });
              if (outcome === 'failed') report({ operation: 'test', code: 'ACTION_FAILED', cause: 'fixture' });
              return { outcome, reason: 'unexpectedFailure' };
            };
          },
        };
        probe.queue.show(notice);
        return notice;
      },
    };
    function Owner() {
      probe.queue = useDesktopNotifications('light', 'en', preferences, log);
      return null;
    }
    createRoot(document.body.appendChild(document.createElement('div'))).render(React.createElement(Owner));
  });
  await expect.poll(() => page.evaluate(() => !!window.queueProbe.queue)).toBe(true);
}

test('replaces complete events, moves visible slots and promotes overflow without an extra entry', async ({ page }) => {
  await mountQueue(page);
  const ids = () => page.locator('[data-card]').evaluateAll(nodes => nodes.map(node => node.dataset.card));
  await page.evaluate(() => {
    const p = window.queueProbe;
    p.show('old', 1);
    p.show('peer');
    p.show('overflow', 2, 'other');
    p.show('tail');
  });
  await expect.poll(ids).toEqual(['old', 'peer']);
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions.map(r => r.top))).toEqual([105, 7]);
  await page.evaluate(() => {
    const p = window.queueProbe;
    p.slot = document.querySelector('[data-card="old"]').parentElement;
    p.entered = window.toastFixture.entered.length;
    p.slot.addEventListener('transitionend', event => { p.duration = event.elapsedTime; });
    p.preferences.desktopNotificationPopups = false;
    p.show('suppressed', 9);
    p.preferences.desktopNotificationPopups = true;
    p.current = p.show('new', 4);
    p.show('late', 3);
    p.show('same', 4);
    p.show('old', 5);
    p.show('new', 6);
    p.click('old');
    p.click('new', 'execute', 1);
  });
  await expect.poll(ids).toEqual(['peer', 'new']);
  const current = page.locator('[data-card="new"]');
  await expect(current).toContainText('Status new');
  await expect(current).toContainText('Context new');
  await expect(current.locator('strong')).toHaveAttribute('title', 'Tip new');
  await expect(current.locator('time')).toHaveAttribute('datetime', new Date(99996).toISOString());
  await expect.poll(() => page.evaluate(() => window.queueProbe.duration)).toBeCloseTo(0.18);
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions.map(r => r.top))).toEqual([105, 7]);
  expect(await page.evaluate(() => {
    const p = window.queueProbe;
    let exact = false;
    p.queue.dismiss(notice => {
      if (notice.source === 'owner-new') exact = notice === p.current;
      return false;
    });
    return [exact, p.opened, p.runs, p.slot.firstChild.dataset.card, window.toastFixture.entered.length - p.entered];
  })).toEqual([true, 1, [], 'new', 1]);
  await page.evaluate(() => window.queueProbe.show('promoted', 3, 'other'));
  await expect.poll(ids).toEqual(['new', 'promoted']);
  await page.locator('[data-card="promoted"]').click({ button: 'middle' });
  await expect.poll(ids).toEqual(['peer', 'new']);
  await current.click({ button: 'middle' });
  await expect.poll(ids).toEqual(['peer', 'tail']);
  await page.evaluate(() => {
    window.queueProbe.show('stale', 3);
    window.queueProbe.show('later', 5);
  });
  await expect.poll(() => page.evaluate(() => window.queueProbe.state.cards.map(card => card.id)))
    .toEqual(['peer', 'tail', 'later']);
});

test('replacement drops only the obsolete reservation and shares the Open Page drain', async ({ page }) => {
  await mountQueue(page);
  await page.evaluate(() => {
    const p = window.queueProbe;
    p.show('active');
    p.show('old', 1);
    p.show('peer');
    p.show('tail');
    p.click('active');
    p.click('old');
    p.click('peer');
    p.queue.scheduleOpenPage(() => new Promise(resolve => { p.runs.push('settings'); p.finish = resolve; }));
    p.click('tail');
    p.show('new', 2);
    p.click('old');
  });
  const positions = () => page.evaluate(() => window.queueProbe.state?.cards.map(c => [c.id, c.waiting ?? 0]));
  await expect.poll(positions).toEqual([['active', 0], ['peer', 1], ['tail', 3], ['new', 0]]);
  await page.evaluate(() => {
    const p = window.queueProbe;
    p.click('tail', 'dismiss');
    p.click('new');
    p.finish('completed');
  });
  const runs = () => page.evaluate(() => window.queueProbe.runs);
  await expect.poll(runs).toEqual(['active', 'peer']);
  await page.evaluate(() => window.queueProbe.finish('completed'));
  await expect.poll(runs).toEqual(['active', 'peer', 'settings']);
  await page.evaluate(() => window.queueProbe.finish());
  await expect.poll(runs).toEqual(['active', 'peer', 'settings', 'new']);
  await page.evaluate(() => window.queueProbe.finish('completed'));
  await expect.poll(positions).toEqual([]);
});

for (const outcome of ['completed', 'failed', 'interrupted']) {
  test('isolates a retired action settling as ' + outcome, async ({ page }) => {
    await mountQueue(page);
    await page.evaluate(() => {
      const p = window.queueProbe;
      p.show('old', 1);
      p.click('old');
    });
    await expect(page.locator('.processing')).toHaveCount(1);
    await page.evaluate(() => window.queueProbe.show('new', 2));
    const card = page.locator('[data-card="new"]');
    await expect(card).toBeEnabled();
    await expect(page.locator('.processing, .dismissing, .waiting')).toHaveCount(0);
    await page.evaluate(value => window.queueProbe.finish(value), outcome);
    await expect.poll(() => page.evaluate(() => window.queueProbe.state.action)).toBeNull();
    expect(await page.evaluate(() => window.queueProbe.runs)).toEqual(['old']);
    if (outcome === 'failed') expect(await page.evaluate(() => window.queueProbe.log[0].runner)).toBe('runner-old');
    await expect(card.locator('time')).toBeVisible();
    await card.click();
    await expect(card).toBeDisabled();
    await page.evaluate(value => window.queueProbe.finish(value), outcome);
    if (outcome === 'completed') {
      await expect(card).toHaveCount(0);
    } else {
      await expect(card).toHaveAttribute('data-outcome', outcome);
      await card.click();
      await expect(card).toBeDisabled();
      await page.evaluate(value => window.queueProbe.finish(value), outcome);
      await expect(card).toHaveAttribute('data-outcome', outcome);
      await page.evaluate(() => window.queueProbe.show('fresh', 3));
      await expect(page.locator('[data-card="fresh"] time')).toBeVisible();
      await expect(page.locator('[data-outcome]')).toHaveCount(0);
      expect(await page.evaluate(() => window.queueProbe.runs)).toEqual(['old', 'new', 'new']);
    }
  });
}

test('a fresh click during movement waits for the executing predecessor', async ({ page }) => {
  await mountQueue(page);
  await page.evaluate(() => {
    const p = window.queueProbe;
    p.show('active', 1);
    p.show('peer');
    p.click('active');
  });
  await expect(page.locator('.processing')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.toastFixture.regions.map(r => r.top))).toEqual([105, 7]);
  await page.evaluate(() => {
    const p = window.queueProbe;
    const slot = document.querySelector('.processing').parentElement;
    slot.addEventListener('transitionrun', () => {
      const button = slot.firstElementChild;
      const box = button.getBoundingClientRect();
      const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      p.target = target.closest('button')?.dataset.card;
      target.click();
    }, { once: true });
    p.show('new', 2);
  });
  await expect(page.locator('[data-card="new"].waiting')).toContainText('Waiting #1');
  expect(await page.evaluate(() => {
    const p = window.queueProbe;
    return [p.target, p.captures, p.runs, window.toastFixture.clicks];
  })).toEqual(['new', ['active', 'new'], ['active'], [{ id: 'new', generation: 0, intent: 'execute' }]]);
  await page.evaluate(() => window.queueProbe.finish('interrupted'));
  await expect(page.locator('[data-card="new"].processing')).toHaveCount(1);
  expect(await page.evaluate(() => window.queueProbe.runs)).toEqual(['active', 'new']);
  await page.evaluate(() => window.queueProbe.finish('completed'));
  await expect(page.locator('[data-card="new"]')).toHaveCount(0);
});

test('desktop notification cards stay stacked, promote overflow and dismiss by stable identity', async ({ page }, info) => {
  await mountStack(page);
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
