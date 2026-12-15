import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppMenu } from './application-menu.mjs';

test('automatic process tree keeps partial values, promotion and exit distinct', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const original = bridge.invoke;
    window.samples = 0;
    bridge.invoke = async (command, args) => {
      if (command !== 'hub_process_snapshot') return original(command, args);
      const n = ++window.samples;
      const leaf = (pid, cpu) => ({ pid, cpu, name: 'worker.exe', memory: 1048576 });
      return {
        memoryKind: 'privateWorkingSet',
        native: n === 4 ? { ...leaf(10, 0), memory: null } : leaf(10, 0),
        webview: n === 2 ? { complete: true, processes: [leaf(14, 2)] } : { complete: false, processes: [] },
        runners: n > 2 ? [] : [
          { session: 'one', tab: 'first', complete: true, processes: [leaf(11, 5), leaf(12, null)] },
          { session: 'two', tab: n === 1 ? null : 'second', complete: true, processes: [leaf(13, 3)] },
        ],
      };
    };
  });
  await openAppMenu(page, 'tools');
  const item = appItem(page, 'process-management');
  await expect(item.locator('svg')).toBeVisible();
  await expect(item).toBeFocused();
  await expect(page.locator('[data-menu-item="process-management"] + [data-menu-item="video-editor"]')).toBeVisible();
  await page.locator('.application-menu-panel').screenshot({ path: info.outputPath('tools.png') });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.keyboard.press('Enter');
  const row = id => page.locator(`[data-process="${id}"]`);
  const dialog = page.locator('.process-management');
  const total = dialog.locator('.process-summary dd');
  await expect(total).toHaveText([/8\.0%/, /4\.0 MiB/]);
  await expect(dialog.locator('thead th').last()).toHaveText(/Private working set|전용 작업 집합/);
  await expect(total.locator('small')).toHaveCount(2);
  await expect(row('hub')).toContainText('0.0%');
  await expect(row('hub')).toContainText('1.0 MiB');
  await expect(row('session-one').locator('.memory-share span')).toHaveAttribute('style', /50%/);
  await expect(row('session-one')).toContainText('Plan the desktop shell');
  await expect(row('session-one')).toContainText(/Partial|일부/);
  await expect(row('webview')).toContainText(/Unavailable|확인 불가/);
  await expect(row('pool')).toContainText('3.0%');
  await row('session-one').locator('button').click();
  await expect(row(12)).toContainText(/Unavailable|확인 불가/);
  await row('native').locator('button').click();
  await expect(row(10)).toContainText('0.0%');
  await dialog.screenshot({ path: info.outputPath('expanded.png') });
  await row('hub').locator('button').click();
  await expect(row('native')).toHaveCount(0);
  await expect(row('session-one')).toBeVisible();
  await row('hub').locator('button').click();
  expect(await page.evaluate(() => window.samples)).toBe(1);
  const promoted = row('session-two').getByRole('button');
  await promoted.click();
  await page.clock.fastForward(1000);
  await expect(promoted).toBeFocused();
  await expect(row(13)).toBeVisible();
  await expect(row('session-two')).toContainText('A very long Runner name');
  await expect(row('pool')).toContainText('0.0 MiB');
  await dialog.locator('dt button').last().hover();
  await expect(dialog.getByRole('tooltip')).toContainText(/WebView2.*Crashpad/);
  await dialog.locator('h1').hover();
  await expect(total).toHaveText([/10\.0%/, /5\.0 MiB/]);
  for (const [key, memory] of [['webview', '1'], ['hub', '2']]) {
    await expect(row(key).locator('small')).toHaveCount(2);
    await expect(row(key)).toContainText(memory + '.0 MiB');
  }
  await expect(row('webview')).toContainText('2.0%');
  await expect(row('hub')).toContainText('2.0%');
  await dialog.screenshot({ path: info.outputPath('promoted.png') });
  await page.setViewportSize({ width: 520, height: 600 });
  const table = dialog.locator('.process-table');
  await row('pool').scrollIntoViewIfNeeded();
  expect(await table.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(row('pool')).toBeInViewport();
  await expect(table.locator('thead th').first()).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath('scrolled.png') });
  await page.clock.fastForward(1000);
  await expect(row('session-two')).toHaveCount(0);
  await expect(row('hub')).toContainText('1.0 MiB');
  await page.clock.fastForward(1000);
  await expect(total.last()).toHaveText(/Unavailable|확인 불가/);
  await expect(total.first()).toContainText('0.0%');
  await expect(row('pool')).toContainText('0.0 MiB');
  await page.evaluate(() => window.closeProcesses());
  await expect(page.locator('.process-management')).toHaveCount(0);
  await page.clock.fastForward(3000);
  expect(await page.evaluate(() => window.samples)).toBe(4);
});

for (const [width, height] of [[500, 400], [820, 620]]) {
  test(`metric help follows keyboard and pointer at ${width}x${height}`, async ({ page }) => {
    await page.goto('/tests/fixtures/hub.html?process');
    await openAppMenu(page, 'tools');
    await page.evaluate(() => {
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      let sample = 0;
      bridge.invoke = async (command, args) => command !== 'hub_process_snapshot' ? invoke(command, args) : {
        memoryKind: 'privateWorkingSet',
        native: { pid: 1, name: 'hub', cpu: ++sample, memory: 0 },
        webview: { processes: [], complete: true },
        runners: [],
      };
    });
    await appItem(page, 'process-management').click();
    await page.setViewportSize({ width, height });
    const view = page.locator('.process-management');
    const headings = view.locator('dt button');
    const tips = view.getByRole('tooltip');
    const away = view.locator('h1');
    const help = ['logical processors', 'Crashpad'];
    for (const index of [0, 1]) {
      await view.locator('header button').focus();
      const other = headings.nth(1 - index);
      await other.hover();
      await expect(tips).toContainText(help[1 - index]);
      await page.keyboard.press('Escape');
      await expect(tips).toHaveCount(0);
      await away.hover();
      await other.hover();
      await expect(tips).toContainText(help[1 - index]);
      await away.hover();
      await expect(tips).toHaveCount(0);
      await page.keyboard.press('Tab');
      if (index) await page.keyboard.press('Tab');
      await expect(headings.nth(index)).toBeFocused();
      await expect(tips).toContainText(help[index]);
      await expect(tips).toBeInViewport({ ratio: 1 });
      await other.hover();
      await expect(tips).toHaveCount(1);
      await expect(tips).toContainText(help[1 - index]);
      await expect(headings.nth(index)).toBeFocused();
      await away.hover();
      await expect(tips).toContainText(help[index]);
      await other.hover();
      await page.keyboard.press('Escape');
      await expect(tips).toHaveCount(0);
      const cpu = view.locator('.process-summary dd').first();
      await expect(cpu).not.toHaveText(await cpu.innerText());
      await expect(tips).toHaveCount(0);
      await expect(headings.nth(index)).toBeFocused();
      await away.hover();
      await expect(tips).toHaveCount(0);
      await page.keyboard.press('Enter');
      await expect(tips).toContainText(help[index]);
      await headings.nth(index).hover();
      await page.keyboard.press(index ? 'Shift+Tab' : 'Tab');
      await expect(other).toBeFocused();
      await expect(tips).toContainText(help[1 - index]);
      await away.hover();
    }
  });
}

test('minimum size keeps the inspected session in place during membership changes', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await openAppMenu(page, 'tools');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.change = false;
    bridge.invoke = async (cmd, args) => {
      if (cmd !== 'hub_process_snapshot') return invoke(cmd, args);
      const leaf = pid => ({ name: 'worker', pid, cpu: window.change && pid === 114 ? 100 : 0, memory: 1048576 });
      return {
        native: leaf(1), webview: { processes: [], complete: false }, memoryKind: 'privateWorkingSet',
        runners: Array.from({ length: 24 }, (_, i) => ({
          session: String(i), tab: String(i), complete: true, processes: [leaf(100 + i)],
        })).slice(window.change ? 1 : 0),
      };
    };
  });
  await appItem(page, 'process-management').click();
  await page.setViewportSize({ width: 500, height: 400 });
  const cpu = page.locator('dt button').first();
  await cpu.focus();
  await expect(page.getByRole('tooltip')).toContainText('logical processors');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const row = page.locator('[data-process="session-14"]');
  const button = row.getByRole('button');
  await page.evaluate(() => {
    for (const key of ['session-13', 'session-15']) {
      document.querySelector('[data-process="' + key + '"] button').click();
    }
  });
  await expect(page.locator('[data-process="113"]')).toBeVisible();
  await expect(page.locator('[data-process="115"]')).toBeVisible();
  await button.click();
  await row.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const metrics = () => row.evaluate(el => ({
    y: el.getBoundingClientRect().top,
    columns: Array.from(el.cells, cell => cell.offsetWidth),
    overflow: Array.from(document.querySelectorAll('.process-table, .process-management, td'))
      .some(node => node.scrollWidth > node.clientWidth),
  }));
  const before = await metrics();
  expect(before.overflow).toBe(false);
  await page.evaluate(() => { window.change = true; });
  await expect(row).toContainText('100.0%');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const after = await metrics();
  expect(after.columns).toEqual(before.columns);
  expect(after.overflow).toBe(false);
  // Scroll offsets round to device pixels while table rows can have fractional heights.
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath('minimum.png') });
});

test('reopen ignores a late response addressed to the retired view', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.calls = [];
    bridge.invoke = async (command, args) => {
      if (command !== 'hub_process_snapshot') return invoke(command, args);
      const sequence = window.calls.push(args.generation);
      if (window.calls.length === 1) await new Promise(resolve => { window.release = resolve; });
      return {
        memoryKind: 'privateWorkingSet',
        native: { pid: 10, name: 'Hub', cpu: sequence, memory: null },
        webview: { processes: [], complete: false },
        runners: [{ session: 'one', tab: 'first', complete: true, processes: [
          { pid: 11, name: 'A', cpu: 0, memory: 1048576 },
          { pid: 12, name: 'B', cpu: 0, memory: null },
        ] }],
      };
    };
  });
  for (let opening = 0; opening < 2; opening++) {
    await openAppMenu(page, 'tools');
    await appItem(page, 'process-management').click();
    await expect.poll(() => page.evaluate(() => window.calls.length)).toBe(opening + 1);
    if (!opening) {
      await expect(page.locator('.process-busy')).toBeVisible();
      await page.evaluate(() => window.closeProcesses());
    }
  }
  await page.evaluate(() => window.release());
  await expect(page.locator('.process-summary dd')).toHaveText([/2\.0%/, /1\.0 MiB/]);
  const session = page.locator('[data-process="session-one"]');
  await expect(session.locator('small')).toHaveCount(1);
  await expect(session.locator('td').last()).toContainText(/Partial|일부/);
  expect(await page.evaluate(() => new Set(window.calls).size)).toBe(2);
});

test('slow deadlines are skipped, hidden work retires and restore takes a fresh baseline', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await openAppMenu(page, 'tools');
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.requests = [];
    bridge.invoke = (cmd, args) => {
      if (cmd === 'hub_process_subscribe') window.activity = args.activity;
      if (cmd !== 'hub_process_snapshot') return invoke(cmd, args);
      window.requests.push([performance.now(), args.fresh]);
      return new Promise(resolve => {
        window.complete = cpu => resolve({
          memoryKind: 'privateWorkingSet',
          native: { pid: 10, name: 'Hub', cpu, memory: 0 },
          webview: { processes: [], complete: false },
          runners: [],
        });
      });
    };
    window.suspend = hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  await appItem(page, 'process-management').click();
  const requests = () => page.evaluate(() => window.requests);
  await expect.poll(requests).toHaveLength(1);
  await page.clock.runFor(2400);
  await page.evaluate(() => window.complete(1));
  await page.clock.runFor(599);
  expect(await requests()).toHaveLength(1);
  await page.clock.runFor(1);
  await page.evaluate(() => window.suspend(true));
  await page.clock.runFor(3200);
  expect(await requests()).toHaveLength(2);
  await page.evaluate(() => { window.suspend(false); window.suspend(false); });
  expect(await requests()).toHaveLength(2);
  await page.evaluate(() => window.complete(99));
  await expect(page.locator('.process-summary dd').first()).toContainText('1.0%');
  const [[start], [next, fresh], [resume, reset]] = await requests();
  expect([next - start, fresh, resume - start, reset]).toEqual([3000, false, 6200, true]);
  await page.evaluate(() => window.complete(null));
  await expect(page.locator('.process-summary dd').first()).toHaveText(/Unavailable|확인 불가/);
  await page.evaluate(() => window.activity.onmessage(false));
  await page.clock.runFor(3000);
  expect(await requests()).toHaveLength(3);
  await page.evaluate(() => {
    window.activity.onmessage(true);
    window.activity.onmessage(true);
  });
  const restored = await requests();
  expect(restored).toHaveLength(4);
  expect(restored[3]).toEqual([start + 9200, true]);
});

test('compact Tools keeps refresh status and missing readings distinct', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 510, height: 590 });
  await expect(appTrigger(page, 'compact')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (command, args) => command !== 'hub_process_snapshot' ? invoke(command, args)
      : new Promise((resolve, reject) => {
        window.finish = () => resolve({
          memoryKind: 'resident',
          native: { pid: 10, name: 'hub.exe', cpu: null, memory: 0 },
          webview: { processes: [], complete: false },
          runners: null,
        });
        window.fail = () => reject(new Error('snapshot failed'));
      });
  });
  await openAppMenu(page, 'tools');
  await appItem(page, 'process-management').click();
  const dialog = page.locator('.process-management');
  await expect(dialog.locator('.process-actions > button')).toHaveCount(0);
  await expect(dialog.locator('.process-busy')).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('loading.png') });
  await page.evaluate(() => { window.first = window.finish; window.finish(); });
  await expect(dialog.locator('dd')).toHaveText(['확인 불가', '일부 0.0 MiB']);
  await expect(dialog.locator('thead th').last()).toHaveText('상주 메모리');
  await expect.poll(() => page.evaluate(() => window.finish !== window.first)).toBe(true);
  await expect(dialog.locator('.process-busy')).toHaveCount(0);
  await expect(dialog.locator('.memory-share')).toHaveCount(0);
  await expect(dialog.locator('[data-process="pool"]')).toContainText('확인 불가');
  await dialog.screenshot({ path: info.outputPath('compact.png') });
  const before = await dialog.locator('table').boundingBox();
  await dialog.locator('dt button').last().focus();
  await expect(dialog.getByRole('tooltip')).toContainText('공유 페이지');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog.locator('table')).toBeVisible();
  expect(await dialog.locator('table').boundingBox()).toEqual(before);
  await page.evaluate(() => { window.previous = window.finish; window.fail(); });
  await expect(dialog.locator('.process-error')).toContainText('마지막');
  await expect(dialog.locator('dd')).toHaveText(['확인 불가', '일부 0.0 MiB']);
  await expect.poll(() => page.evaluate(() => window.finish !== window.previous)).toBe(true);
  await page.evaluate(() => window.finish());
  await expect(dialog.locator('.process-error')).toBeEmpty();
  const pin = dialog.getByRole('button', { name: '항상 위에 표시' });
  await expect(pin).toHaveAttribute('title', '항상 위에 표시');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.closeProcesses());
  await expect(dialog).toHaveCount(0);
});
