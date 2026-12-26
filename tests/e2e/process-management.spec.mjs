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
      const GiB = 1073741824;
      return {
        memoryKind: 'privateWorkingSet',
        system: n === 1 ? { cpu: 40, memoryCapacity: 10 * 1048576, memoryUsed: 6 * 1048576 }
          : n === 4 ? { cpu: null, memoryCapacity: null, memoryUsed: null }
          : { cpu: n === 2 ? 0.01 : 23.4, memoryCapacity: 16 * GiB, memoryUsed: Math.round(2.384 * GiB) },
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
  await expect(appItem(page, 'workloads')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item).toBeFocused();
  await expect(page.locator('[data-menu-item="process-management"] + [role="separator"] + [data-menu-item="video-editor"]')).toBeVisible();
  await page.locator('.application-menu-panel').screenshot({ path: info.outputPath('tools.png') });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.keyboard.press('Enter');
  const row = id => page.locator(`[data-process="${id}"]`);
  const dialog = page.locator('.process-management');
  const total = dialog.locator('.process-summary dd');
  await expect(total).toHaveText(['40.0%', /^(Partial|일부) 8\.0%$/, '60.0% (6.0 MiB)', /^(Partial|일부) 40\.0% \(4\.0 MiB\)$/]);
  await expect(dialog.locator('.process-metric h2')).toHaveText([/CPU/, /Memory|메모리/]);
  await expect(dialog.locator('.process-metric dt')).toHaveText([/PC total|PC 전체/, /Hub family|허브 계열/,
    /PC total|PC 전체/, /Hub family|허브 계열/]);
  const boxes = await dialog.locator('.process-metric, .process-metric dl > div').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect()).map(({ x, y, width }) => ({ x, y, width })));
  // CPU comes first, and both cards align their PC total and Hub family rows.
  expect(boxes[3].x).toBeGreaterThan(boxes[0].x + boxes[0].width);
  expect(boxes[3].y).toBe(boxes[0].y);
  expect(boxes[4].y).toBe(boxes[1].y);
  expect(boxes[5].y).toBe(boxes[2].y);
  await expect(dialog.locator('thead th').last()).toHaveText(/Private working set|전용 작업 집합/);
  await expect(total.locator('small')).toHaveCount(2);
  await expect(row('hub')).toContainText('0.0%');
  await expect(row('hub')).toContainText('1.0 MiB');
  await expect(dialog.locator('.memory-share')).toHaveCount(0);
  await expect(row('session-one').locator('td').last()).toHaveText('20.0% (2.0 MiB)');
  await expect(row('session-one').locator('td').last().locator('strong')).toHaveText('20.0%');
  await expect(row('session-one').locator('.reading-amount')).toHaveText('(2.0 MiB)');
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
  await expect(row('pool').locator('td').last()).toHaveText('0.0% (0.0 MiB)');
  await expect(row(13).locator('td').last()).toHaveText('<0.1% (1.0 MiB)');
  await dialog.locator('.metric-heading button').last().hover();
  await expect(dialog.getByRole('tooltip')).toContainText(/usable physical memory.*WebView2.*Crashpad.*Task Manager/);
  await dialog.locator('header label').hover();
  await expect(total).toHaveText(['<0.1%', /^(Partial|일부) 10\.0%$/, '14.9% (2.38 GiB)', /^(Partial|일부) <0\.1% \(5\.0 MiB\)$/]);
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
  await expect(total.nth(0)).toHaveText(/^(Unavailable|확인 불가)$/);
  await expect(total.nth(1)).toContainText('0.0%');
  await expect(total.nth(2)).toHaveText(/^(Unavailable|확인 불가)$/);
  await expect(total.nth(3)).toHaveText(/^(Unavailable|확인 불가)$/);
  await expect(row('pool').locator('td').last()).toHaveText('0.0 MiB');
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
        system: { cpu: 50, memoryCapacity: 1073741824, memoryUsed: 536870912 },
        native: { pid: 1, name: 'hub', cpu: ++sample, memory: 0 },
        webview: { processes: [], complete: true },
        runners: [],
      };
    });
    await appItem(page, 'process-management').click();
    await page.setViewportSize({ width, height });
    const view = page.locator('.process-management');
    const headings = view.locator('.metric-heading button');
    const tips = view.getByRole('tooltip');
    const away = view.locator('header label');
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
      const cpu = view.locator('.process-summary .hub-family dd').first();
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

test('sortable siblings retain raw precision and Hub settings', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await openAppMenu(page, 'tools');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const leaf = (pid, cpu, memory) => ({ pid, cpu, memory, name: 'leaf' });
    bridge.invoke = async (cmd, args) => cmd !== 'hub_process_snapshot' ? invoke(cmd, args) : {
      native: leaf(1, 2, 200), memoryKind: 'privateWorkingSet',
      system: { cpu: 20, memoryCapacity: 10000, memoryUsed: 5000 },
      webview: { processes: [leaf(7, null, null), leaf(6, 1.02, 101), leaf(5, 1.01, 102),
        leaf(4, 1.01, 103), leaf(3, 10, 99)], complete: true },
      runners: [{ session: 's', tab: null, complete: true, processes: [leaf(8, 99, 1)] }],
    };
  });
  await appItem(page, 'process-management').click();
  await page.locator('[data-process=webview] button').click();
  const cpu = page.locator('thead th:nth-child(3) button');
  const memory = page.locator('thead th:last-child button');
  const order = () => page.locator('.process-leaf').evaluateAll(rows => rows.map(r => Number(r.dataset.process)));
  await cpu.press('Enter');
  await expect(page.locator('thead [aria-sort]')).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('tbody tr').first()).toHaveAttribute('data-process', 'pool');
  expect(await order()).toEqual([3, 6, 4, 5, 7]);
  await cpu.press('Space');
  expect(await order()).toEqual([4, 5, 6, 3, 7]);
  await memory.click();
  expect(await order()).toEqual([4, 5, 6, 3, 7]);
  await memory.click();
  expect(await order()).toEqual([3, 6, 5, 4, 7]);
  const refresh = page.locator('.process-management select');
  await refresh.focus();
  await refresh.press('ArrowDown');
  await expect(refresh).toHaveValue('2000');
  await page.locator('.process-management header button').press('Space');
  await expect(page.locator('.process-management header button')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.closeProcesses());
  await openAppMenu(page, 'tools');
  await appItem(page, 'process-management').click();
  await expect(page.locator('.process-management select')).toHaveValue('2000');
  await expect(page.locator('.process-management header button')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('thead th:last-child')).toHaveAttribute('aria-sort', 'ascending');
});

test('minimum size keeps the inspected session in place during membership changes', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await openAppMenu(page, 'tools');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.change = false;
    bridge.invoke = async (cmd, args) => {
      if (cmd !== 'hub_process_snapshot') return invoke(cmd, args);
      // One byte below 1 GiB must not round to 1024.0 MiB.
      const leaf = pid => ({ name: 'worker', pid, cpu: window.change && pid === 114 ? 80 : pid - 40, memory: 1073741823 });
      return {
        native: leaf(1), webview: { processes: [], complete: false }, memoryKind: 'privateWorkingSet',
        system: { cpu: 100, memoryCapacity: 1073741824, memoryUsed: 1073741824 },
        runners: Array.from({ length: 24 }, (_, i) => ({
          session: String(i), tab: String(i), complete: true, processes: [leaf(100 + i)],
        })).slice(window.change ? 1 : 0),
      };
    };
  });
  await appItem(page, 'process-management').click();
  await page.setViewportSize({ width: 500, height: 400 });
  const cpu = page.locator('.metric-heading button').first();
  await cpu.focus();
  await expect(page.getByRole('tooltip')).toContainText('logical processors');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.locator('thead th:nth-child(3) button').click();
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
  await expect(row.locator('td').last()).toHaveText('100.0% (1.00 GiB)');
  const cards = await page.locator('.process-metric').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().y));
  expect(cards[1]).toBe(cards[0]);
  await page.evaluate(() => { window.change = true; });
  await expect(row).toContainText('80.0%');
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
        system: { cpu: 5, memoryCapacity: 104857600, memoryUsed: 52428800 },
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
  await expect(page.locator('.process-summary dd')).toHaveText(['5.0%', /2\.0%/, '50.0% (50.0 MiB)', /1\.0% \(1\.0 MiB\)/]);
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
          system: { cpu: null, memoryCapacity: null, memoryUsed: null },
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
  await expect(page.locator('.process-summary .hub-family dd').first()).toContainText('1.0%');
  const [[start], [next, fresh], [resume, reset]] = await requests();
  expect([next - start, fresh, resume - start, reset]).toEqual([3000, false, 6200, true]);
  await page.evaluate(() => window.complete(null));
  await expect(page.locator('.process-summary .hub-family dd').first()).toHaveText(/Unavailable|확인 불가/);
  await page.evaluate(() => window.activity.onmessage(false));
  const interval = page.locator('.process-management select');
  await interval.selectOption('500');
  await page.clock.runFor(3000);
  expect(await requests()).toHaveLength(3);
  await page.evaluate(() => {
    window.activity.onmessage(true);
    window.activity.onmessage(true);
  });
  const restored = await requests();
  expect(restored).toHaveLength(4);
  expect(restored[3]).toEqual([start + 9200, true]);
  await page.evaluate(() => window.complete(null));
  await page.clock.runFor(500);
  expect((await requests())[4]).toEqual([start + 9700, false]);
  await interval.selectOption('5000');
  await interval.selectOption('2000');
  await page.clock.runFor(4200);
  expect(await requests()).toHaveLength(5);
  await page.evaluate(() => window.complete(2));
  await page.clock.runFor(1800);
  expect((await requests())[5]).toEqual([start + 15700, false]);
  await page.evaluate(() => window.complete(3));
  for (const value of ['500', '1000', '5000']) await interval.selectOption(value);
  await page.clock.runFor(4999);
  expect(await requests()).toHaveLength(6);
  await page.clock.runFor(1);
  expect((await requests())[6]).toEqual([start + 20700, false]);
  await page.evaluate(() => { window.closeProcesses(); window.complete(4); });
  await page.clock.runFor(10000);
  expect(await requests()).toHaveLength(7);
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
          system: { cpu: null, memoryCapacity: null, memoryUsed: null },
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
  await expect(dialog.locator('dd')).toHaveText(['확인 불가', '확인 불가', '확인 불가', '일부 0.0 MiB']);
  await expect(dialog.locator('thead button').last()).toHaveAccessibleName('상주 메모리');
  await expect(dialog.locator('.process-metric dt')).toHaveText(['PC 전체', '허브 계열', 'PC 전체', '허브 계열']);
  await expect.poll(() => page.evaluate(() => window.finish !== window.first)).toBe(true);
  await expect(dialog.locator('.process-busy')).toHaveCount(0);
  await expect(dialog.locator('.memory-share')).toHaveCount(0);
  await expect(dialog.locator('[data-process="pool"]')).toContainText('확인 불가');
  await dialog.screenshot({ path: info.outputPath('compact.png') });
  const before = await dialog.locator('table').boundingBox();
  await dialog.locator('.metric-heading button').last().focus();
  await expect(dialog.getByRole('tooltip')).toContainText('공유 페이지');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog.locator('table')).toBeVisible();
  expect(await dialog.locator('table').boundingBox()).toEqual(before);
  await page.evaluate(() => { window.previous = window.finish; window.fail(); });
  await expect(dialog.locator('.process-error')).toContainText('마지막');
  await expect(dialog.locator('dd')).toHaveText(['확인 불가', '확인 불가', '확인 불가', '일부 0.0 MiB']);
  await expect.poll(() => page.evaluate(() => window.finish !== window.previous)).toBe(true);
  await page.evaluate(() => window.finish());
  await expect(dialog.locator('.process-error')).toBeEmpty();
  const pin = dialog.getByRole('button', { name: '항상 위에 표시' });
  await expect(pin).toHaveAttribute('title', '항상 위에 표시');
  await expect(pin).toHaveText('');
  await expect(dialog.locator('h1')).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: '새로 고침 간격' })).toHaveValue('1000');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.closeProcesses());
  await expect(dialog).toHaveCount(0);
});

test('Runner members group by executable while workers, roots and WebView roles stay distinct', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await openAppMenu(page, 'tools');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const MiB = 1048576;
    const base = 'C:\\Python312\\python.exe';
    const venv = 'C:\\work\\.venv\\Scripts\\python.exe';
    const host = 'C:\\Windows\\System32\\conhost.exe';
    const at = (pid, path, cpu, memory, extra = {}) => ({
      pid, path, name: path.split('\\').pop(), created: 1700000000000 + pid, cpu, memory: memory * MiB, ...extra,
    });
    const view = (pid, role, views, memory) => at(pid, 'C:\\WebView\\msedgewebview2.exe', 1, memory, { role, views });
    window.phase = 1;
    window.detailRequests = [];
    bridge.invoke = async (cmd, args) => {
      if (cmd === 'hub_process_details') {
        window.detailRequests.push(args);
        return { parent: 100, parentRunning: args.pid !== 105, path: base, purpose: 'python -m runner.agents.codex.computer_use.mcp' };
      }
      if (cmd !== 'hub_process_snapshot') return invoke(cmd, args);
      const second = window.phase === 2;
      const runner = [at(100, base, 1, 40), at(101, base, 1, 1), at(102, base, 2, 2), at(103, base, null, 3),
        at(104, venv, 0, 4), at(105, venv, 0, 5), at(106, host, 0, 1), at(107, host, 0, 1), at(108, host, 0, 1),
        at(109, 'C:\\codex\\codex.exe', 3, 20)];
      return {
        memoryKind: 'privateWorkingSet',
        system: { cpu: 30, memoryCapacity: 1000 * MiB, memoryUsed: 500 * MiB },
        native: at(10, 'C:\\Hub\\hub.exe', 1, 10),
        webview: { complete: true, processes: [
          view(20, 'browser', { kind: 'shared' }, 30),
          view(21, 'renderer', { kind: 'window', windows: ['Agent Runner Hub'] }, 50),
          view(22, 'renderer', { kind: 'shared', windows: ['Agent Runner Hub', 'Process Management'] }, 10),
          view(23, 'gpu', { kind: 'shared' }, 20),
          view(24, 'renderer', { kind: 'unidentified' }, 5),
          view(25, 'renderer', { kind: 'unavailable' }, 5),
        ] },
        workers: [
          { id: 1, state: 'idle', complete: true, root: 200, processes: [at(200, base, 0, 30), at(201, host, 0, 1)] },
          { id: 2, state: 'busy', complete: true, root: 210, processes: [at(210, base, 4, 32)] },
        ],
        runners: [{ session: 'one', tab: 'first', complete: true, root: 100, processes: second
          ? [...runner.filter(p => p.pid !== 106 && p.pid !== 107), at(111, base, 1, 4)] : runner }],
      };
    };
  });
  await appItem(page, 'process-management').click();
  const row = key => page.locator(`[data-process="${key.replaceAll('\\', '\\\\')}"]`);
  const group = path => row('session-one/' + path.toLowerCase());
  const base = 'C:\\Python312\\python.exe';
  const venv = 'C:\\work\\.venv\\Scripts\\python.exe';
  // Workers are a separate peer and part of the Hub family total.
  await expect(row('workers')).toContainText(/Runner management|러너 관리/);
  await expect(row('workers').locator('td').last()).toHaveText('6.3% (63.0 MiB)');
  await expect(page.locator('.process-summary dd').last()).toHaveText(/^(Partial|일부) 27\.1% \(271\.0 MiB\)$/);
  await row('workers').locator('button').click();
  await expect(row('worker-1')).toContainText(/Idle|대기/);
  await expect(row('worker-2')).toContainText(/Busy|작업 중/);
  await row('worker-1').locator('button').click();
  await expect(row('200@1700000000200')).toContainText(/Worker root|워커 루트/);
  await expect(row('201@1700000000201')).toContainText('conhost.exe');
  // WebView roles and their verified, shared, unidentified or unavailable associations.
  await row('webview').locator('button').click();
  await expect(row('20@1700000000020')).toContainText(/(Browser|브라우저) · (Shared|공유)/);
  await expect(row('21@1700000000021')).toContainText(/(Renderer|렌더러) · Agent Runner Hub/);
  await expect(row('22@1700000000022')).toContainText(/(Shared|공유): Agent Runner Hub, Process Management/);
  await expect(row('23@1700000000023')).toContainText(/GPU · (Shared|공유)/);
  await expect(row('24@1700000000024')).toContainText(/Unidentified view|확인되지 않은 화면/);
  await expect(row('25@1700000000025')).toContainText(/View unavailable|화면 확인 불가/);
  // The verified Runner root precedes repeated executables consolidated by image path.
  await row('session-one').locator('button').click();
  const children = () => page.locator('tbody tr').evaluateAll(rows => {
    const start = rows.findIndex(r => r.dataset.process === 'session-one');
    const depth = r => parseInt(r.cells[0].style.paddingInlineStart, 10);
    const inside = [];
    for (const r of rows.slice(start + 1)) {
      if (depth(r) <= depth(rows[start])) break;
      if (depth(r) === depth(rows[start]) + 18) inside.push(r.cells[0].textContent.replace(/^[▸▾]/, ''));
    }
    return inside;
  });
  await expect.poll(children).toEqual([
    expect.stringMatching(/^python\.exe(Runner root|러너 루트)$/), 'python.exe (3)Python312', 'python.exe (2)Scripts',
    'conhost.exe (3)', 'codex.exe',
  ]);
  await expect(group(base).locator('td').nth(1)).toHaveText(/^(Partial|일부) 3\.0%$/);
  await expect(group(base).locator('td').last()).toHaveText('0.6% (6.0 MiB)');
  await expect(group(venv).locator('td').last()).toHaveText('0.9% (9.0 MiB)');
  await group(base).locator('button').click();
  for (const pid of [101, 102, 103]) await expect(row(`${pid}@${1700000000000 + pid}`)).toBeVisible();
  await expect(row('103@1700000000103')).toContainText(/Unavailable|확인 불가/);
  // Sorting reorders supporting processes and leaves the root first.
  await page.locator('thead th:last-child button').click();
  await expect.poll(children).toEqual([
    expect.stringMatching(/^python\.exe(Runner root|러너 루트)$/), 'codex.exe', 'python.exe (2)Scripts',
    'python.exe (3)Python312', 'conhost.exe (3)',
  ]);
  // Membership changes keep the expanded group and update its count and totals.
  await page.evaluate(() => { window.phase = 2; });
  await expect(group(base)).toContainText('python.exe (4)');
  await expect(group(base).locator('button')).toHaveAttribute('aria-expanded', 'true');
  await expect(row('111@1700000000111')).toBeVisible();
  await expect(group(base).locator('td').last()).toHaveText('1.0% (10.0 MiB)');
  await expect(row('108@1700000000108')).toContainText('conhost.exe');
  await expect(row('session-one/c:\\windows\\system32\\conhost.exe')).toHaveCount(0);
  // Details are requested once when opened and stay out of the sampling ticks.
  const leaf = row('101@1700000000101').locator('button');
  await leaf.focus();
  await leaf.press('Enter');
  await expect(leaf).toHaveAttribute('aria-expanded', 'true');
  const details = page.locator(`[id="${await leaf.getAttribute('aria-controls')}"]`);
  await expect(details).toContainText(/Parent PID|부모 PID/);
  await expect(details).toContainText('100');
  await expect(details).toContainText('python -m runner.agents.codex.computer_use.mcp');
  await expect(details).toContainText(base);
  const requests = await page.evaluate(() => window.detailRequests.length);
  expect(requests).toBe(1);
  await page.waitForTimeout(2200);
  expect(await page.evaluate(() => window.detailRequests)).toEqual([
    expect.objectContaining({ pid: 101, created: 1700000000101 })]);
  await expect(leaf).toBeFocused();
  await leaf.press('Space');
  await expect(leaf).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toHaveCount(0);
  await group(venv).locator('button').click();
  await row('105@1700000000105').locator('button').click();
  await expect(page.locator('.process-details')).toContainText(/100 \(exited\)|100 \(종료됨\)/);
});
