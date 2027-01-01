import { expect, test } from './runner-test-setup.mjs';
import { chooseAppPreference } from './application-menu.mjs';

import { activeFixtureSession } from './runner-tab-actions.mjs';

async function installReports(page) {
  await page.evaluate(id => {
    const f = window.__nativeFixture;
    const c = f.sessions.get(id).control;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    c.features.issueReports = { version: 1, operations: ['issue_reports.list', 'issue_reports.read'] };
    window.countReports = 0;
    window.writes = [];
    let seq = 9000;
    bridge.invoke = async (op, args) => {
      if (op === 'plugin:clipboard-manager|write_text') {
        if (window.failWrite) throw Error('fixture clipboard busy');
        if (window.waitWrite) await new Promise(resolve => { window.releaseWrite = resolve; });
        window.writes.push(args.text);
        return;
      }
      if (op !== 'runner_feature' || args.id !== id || args.request.feature !== 'issue_reports') return invoke(op, args);
      const { page, operation, report_id } = args.request.request;
      const reports = Array.from({ length: window.countReports }, (_, i) => ({
        page, report_id: 'result-' + i, purpose: i === 19 ? 'final' : 'interim',
        creation_order: String(i + 1), created_at: '2026-12-28T01:02:03Z',
      })).reverse();
      let reply;
      if (operation === 'issue_reports.list') {
        reply = { page, reports, total_count: reports.length, coverage: 'observed', next_offset: null,
          issue_status: 'interrupted', unaccepted_interim_count: 0, completion_status: null,
          final_report_status: reports.length === 20 ? 'accepted' : 'none', diagnostics: [] };
      } else {
        const bytes = new TextEncoder().encode('  원문\r\n' + report_id + '\n');
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        reply = { report: reports.find(r => r.report_id === report_id), total_bytes: bytes.length, offset: 0,
          sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join(''),
          data_base64: btoa(String.fromCharCode(...bytes)), next_offset: null };
      }
      const result = { id: ++seq, feature: 'issue_reports', operation, phase: 'completed', state: 'accepted', reply };
      c.features.results.push(result);
      await f.publish(id);
      return { state: 'submitted', id: seq, generation: c.features.generation };
    };
  }, await activeFixtureSession(page));
}

export async function reportControls(page, publish, tab) {
  await installReports(page);
  let revision = 1;
  async function generate(count) {
    await page.evaluate(n => { window.countReports = n; }, count);
    await publish(page, { revision: ++revision, pause: 'paused', ownership: 'absent' });
  }
  const rail = page.locator('.report-rail'), direct = rail.locator('.report-slot .report-copy');
  const more = rail.locator('.report-more'), panel = rail.locator('.report-panel');
  const viewport = page.locator('.runner-log-viewport'), bookmark = viewport.locator('.work-url-bookmark');
  async function capture(name, target = viewport) {
    const { x, y, width, height } = await target.boundingBox();
    const clip = { x: x - 8, y: y - 8, width: width + 16, height: height + 16 };
    await test.info().attach(name, { body: await page.screenshot({ clip }), contentType: 'image/png' });
  }
  await generate(0);
  await expect(rail).toHaveCount(0);
  await generate(1);
  await expect(direct).toHaveCount(1);
  const b = await bookmark.boundingBox(), first = await direct.boundingBox();
  expect(first.x + first.width / 2).toBeCloseTo(b.x + b.width / 2);
  expect(first.y - b.y - b.height).toBe(10);
  await expect(direct).toHaveAccessibleName(/Interim report 1.*2026.*ir-199.*Not copied/);
  for (const control of [bookmark, direct]) {
    expect(await control.boundingBox()).toMatchObject({ width: 36, height: 36 });
    expect(await control.locator('svg').boundingBox()).toMatchObject({ width: 19, height: 19 });
  }
  await expect(direct.locator('.report-badge')).toHaveText('1');
  const tick = 'svg .report-tick';
  await expect(direct.locator(tick)).toHaveCount(0);
  const dismiss = rail.locator('.report-dismiss').first();
  await direct.hover();
  await expect(dismiss).toHaveCSS('opacity', '1');
  await page.mouse.move(0, 0);
  await direct.focus();
  await page.keyboard.press('Tab');
  await expect(dismiss).toBeFocused();
  await expect(dismiss).toHaveCSS('opacity', '1');
  const access = enabled => page.evaluate(enabled => {
    const control = window.__nativeFixture.sessions.get(window.__tabMenuTarget).control;
    control.features.issueReports.operations = enabled
      ? ['issue_reports.list', 'issue_reports.read'] : ['issue_reports.list'];
  }, enabled);
  await access(false);
  await generate(1);
  await expect(direct).toHaveAccessibleName(/Cannot read reports/);
  await expect(direct).toBeDisabled();
  await access(true);
  await generate(1);
  await expect(direct).toBeEnabled();
  await page.evaluate(() => { window.failWrite = true; });
  await direct.click();
  await expect(rail.getByRole('alert')).toContainText('fixture clipboard busy');
  await expect(rail.locator('.report-check')).toHaveCount(0);
  await page.evaluate(() => { window.failWrite = false; window.waitWrite = true; });
  await direct.click();
  await expect(rail.getByRole('status')).toHaveText('Copying…');
  await expect.poll(() => page.evaluate(() => !!window.releaseWrite)).toBe(true);
  await page.evaluate(() => { window.waitWrite = false; window.releaseWrite(); });
  await expect(direct.locator(tick)).toBeVisible();
  await expect(direct.locator('svg rect')).toBeVisible();
  await expect(direct.locator('span')).toHaveText(['1']);
  await direct.click();
  await expect.poll(() => page.evaluate(() => window.writes)).toEqual(Array(2).fill('  원문\r\nresult-0\n'));
  await tab(1).click();
  await expect(rail).toHaveCount(0);
  await tab(0).click();
  await expect(direct.locator(tick)).toBeVisible();
  const size = page.viewportSize();
  async function resize(height) {
    await page.setViewportSize({ width: 900, height: page.viewportSize().height });
    // The composer can reflow at a new window height. Target the rendered log.
    await expect(async () => {
      const delta = height - Math.floor((await viewport.boundingBox()).height);
      if (delta) await page.setViewportSize({ width: 900, height: page.viewportSize().height + delta });
      expect(Math.floor((await viewport.boundingBox()).height)).toBe(height);
    }).toPass({ timeout: 3000 });
  }
  await page.evaluate(() => window.__nativeFixture.emit(window.__tabMenuTarget,
    Array.from({ length: 160 }, (_, i) => 'log-' + i + '\r\n').join('')));
  await expect(viewport.locator('.xterm-rows')).toContainText('log-159');
  await viewport.hover();
  await page.mouse.wheel(0, -500);
  await expect(viewport.locator('.runner-log-latest')).toBeVisible();
  expect(await direct.boundingBox()).toEqual(first);
  await viewport.locator('.runner-log-latest').click();
  await expect(viewport.locator('.runner-log-latest')).toBeHidden();
  await resize(250);
  await generate(4);
  await expect(direct).toHaveCount(2);
  await expect(more.locator('.report-badge')).toHaveText('2');
  const actions = viewport.locator('.runner-log-actions');
  const usable = async () => (await actions.boundingBox()).y - (await viewport.boundingBox()).y;
  const top = (await rail.boundingBox()).y - (await viewport.boundingBox()).y;
  expect(top).toBe(58);
  expect((await rail.boundingBox()).height).toBe(128);
  await capture('report-250');
  const setUsage = assigned => page.evaluate(assigned => window.externalWorkUpdates.onmessage({
    capacity: 2, assigned, idle: 2 - assigned, waiting: 0, jobs: [], terminal: [],
  }), assigned);
  await setUsage(1);
  const operations = page.locator('.hub-operation-panel');
  await operations.locator('.operation-toggle').click();
  await expect(operations).toHaveAttribute('data-expanded', 'true');
  const edge = (await operations.boundingBox()).x;
  for (const control of [bookmark, dismiss, more.locator('.report-badge')]) {
    const rect = await control.boundingBox();
    expect(rect.x + rect.width).toBeLessThanOrEqual(edge);
  }
  await setUsage(0);
  await expect(operations).toBeHidden();
  const four = top + 4 * 36 + 3 * 10 + 4;
  expect(await usable()).toBeLessThan(four);
  const boundary = Math.ceil((await viewport.boundingBox()).height - await usable() + four);
  await resize(boundary - 1);
  await expect(direct).toHaveCount(2);
  await resize(boundary);
  await expect(direct).toHaveCount(4);
  const lastBadge = await direct.last().locator('.report-badge').boundingBox();
  expect(lastBadge.y + lastBadge.height).toBeLessThanOrEqual((await actions.boundingBox()).y);
  await expect(more).toHaveCount(0);
  await generate(5);
  await expect(direct).toHaveCount(3);
  await expect(more).toContainText('2');
  await more.click();
  await expect(panel.locator('.report-row')).toHaveCount(2);
  await expect(panel.locator('.report-row').first()).toContainText('Interim report 5');
  await expect(more).toHaveAttribute('data-unread', 'true');
  await expect(more.locator(tick)).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel.locator('.report-copy').first()).toBeFocused();
  for (const item of await panel.locator('.report-copy').all()) {
    await item.click();
    await expect(item).toHaveAccessibleName(/Copied/);
  }
  await expect(more).toHaveAttribute('data-unread', 'false');
  await expect(more.locator(tick)).toBeVisible();
  await expect(more.locator('span')).toHaveText(['2']);
  await expect(more).toHaveAccessibleName(/Copied/);
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await more.click();
  await panel.locator('.report-dismiss').last().click();
  await expect(more).toHaveCount(0);
  await expect(direct.last()).toHaveAccessibleName(/Interim report 5/);
  await generate(20);
  await more.click();
  await expect(panel.locator('.report-row')).toHaveCount(16);
  const latest = panel.locator('.report-copy').first();
  await expect(latest).toContainText('Final report Latest');
  await expect(latest.locator(tick)).toHaveCount(0);
  await expect(latest).toHaveAccessibleName(/Final report.*Not copied/);
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.locator('.application-menu-shield').click();
  await page.setViewportSize({ width: size.width, height: 1500 });
  await expect(more).toHaveCount(0);
  await expect(direct.last().locator('span')).toHaveCount(0);
  await expect(direct.last()).toHaveAttribute('title', /Final report.*Not copied/);
  await expect(direct.last().locator(tick)).toHaveCount(0);
  await capture('final-uncopied', direct.last());
  await resize(boundary);
  await more.click();
  await latest.click();
  await expect(latest.locator(tick)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.writes.at(-1))).toBe('  원문\r\nresult-19\n');
  const box = await viewport.boundingBox(), pop = await panel.boundingBox();
  expect(pop.x).toBeGreaterThanOrEqual(box.x);
  expect(pop.x + pop.width).toBeLessThan((await more.boundingBox()).x);
  expect(pop.y).toBeGreaterThanOrEqual(box.y);
  expect(pop.y + pop.height).toBeLessThanOrEqual(box.y + box.height);
  await panel.hover();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await viewport.click({ position: { x: 10, y: 10 } });
  await expect(panel).toBeHidden();
  await direct.first().hover();
  await dismiss.click();
  await expect(direct.first()).toHaveAccessibleName(/Interim report 2/);
  await resize(80);
  await expect(rail).toHaveAttribute('data-compact', 'true');
  const compact = await more.boundingBox();
  expect(compact.x + compact.width + 10).toBe((await bookmark.boundingBox()).x);
  await capture('report-compact');
  await viewport.locator('.xterm-helper-textarea').press('Control+f');
  const search = viewport.locator('.runner-log-search');
  await expect(search).toBeVisible();
  const searchBox = await search.boundingBox();
  expect(searchBox.x + searchBox.width).toBeLessThan(compact.x);
  await search.locator('input').press('Escape');
  await expect(search).toBeHidden();
  await expect(direct).toHaveCount(0);
  await more.click();
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(more).toBeFocused();
  await page.setViewportSize({ width: size.width, height: 1500 });
  await expect(more).toHaveCount(0);
  await expect(direct.last().locator('span')).toHaveCount(0);
  await expect(direct.last().locator(tick)).toBeVisible();
  await expect(direct.last()).toHaveAccessibleName(/Final report.*Copied/);
  await capture('final-copied', direct.last());
  await expect(rail.locator('.report-check')).toHaveCount(0);
  await page.setViewportSize(size);
  await expect(direct.first()).toBeVisible();
  await page.evaluate(async () => (await import('/src/hub/i18n.ts')).initializeHubLanguage('ko'));
  await expect(direct.first()).toHaveAccessibleName(/중간 보고서 2/);
  await more.click();
  await expect(panel).toContainText('최종 보고서');
  await expect(panel).toContainText('복사됨');

  // Supply retained selectors, preserving the actual marks saved by the UI.
  await page.evaluate(async () => {
    const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
    const workspace = new RunnerWorkspace();
    const saved = workspace.load().find(tab => tab.reportMarks?.length);
    const workPages = ['ir-199', 'ir-200'].map(issue_run_id => ({
      selector: { run_mode: 'issue-run', issue_run_id }, completed: true,
    }));
    const incidents = [{ id: crypto.randomUUID(), tone: 'error', text: 'Retained notice\nDetails\nSecond line' }];
    if (!workspace.save([{ ...saved, incidents, workPages, lastPage: workPages[1].selector }])) throw Error('save');
  });
  await page.evaluate(() => sessionStorage.setItem('withoutBookmark', 'true'));
  await page.reload();
  await tab(0).click();
  const pages = viewport.locator('.work-pages');
  await expect(pages.getByText('3', { exact: true })).toBeVisible();
  await installReports(page);
  await page.evaluate(async id => {
    window.countReports = 20;
    await window.__nativeFixture.publish(id);
  }, await activeFixtureSession(page));
  await pages.getByText('3', { exact: true }).click();
  await expect(direct.first()).toHaveAccessibleName(/Interim report 2.*ir-199/);
  await expect(bookmark).toHaveCount(0);
  await expect(direct.first().locator('.report-badge')).toHaveText('2');
  const toggle = page.locator('.runner-status-toggle').filter({ hasText: 'Retained notice' });
  const normal = await viewport.boundingBox();
  await toggle.click();
  await expect.poll(async () => (await viewport.boundingBox()).height).toBeLessThan(normal.height);
  expect((await rail.boundingBox()).y - (await viewport.boundingBox()).y).toBe(12);
  await toggle.click();
  await expect.poll(() => viewport.boundingBox()).toEqual(normal);
  await more.click();
  await expect(panel.locator('.report-copy').first()).toHaveAccessibleName(/Final report.*Copied/);
  await pages.getByText('2', { exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(direct.first()).toHaveAccessibleName(/Interim report 1.*ir-200.*Not copied/);
  await page.setViewportSize({ width: 680, height: 540 });
  await expect(rail).toHaveCSS('top', '12px');
  await more.click();
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox()).x).toBeGreaterThanOrEqual((await viewport.boundingBox()).x);
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
}
