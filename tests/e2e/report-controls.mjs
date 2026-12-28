import { expect } from './runner-test-setup.mjs';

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
  await generate(0);
  await expect(rail).toHaveCount(0);
  await generate(1);
  await expect(direct).toHaveCount(1);
  const b = await bookmark.boundingBox(), first = await direct.boundingBox();
  expect(first.x + first.width / 2).toBeCloseTo(b.x + b.width / 2);
  expect(first.y - b.y - b.height).toBe(10);
  await expect(direct).toHaveAccessibleName(/Interim report 1.*2026.*ir-199.*Not copied/);
  const dismiss = rail.locator('.report-dismiss').first();
  await direct.hover();
  await expect(dismiss).toHaveCSS('opacity', '1');
  await page.mouse.move(0, 0);
  await direct.focus();
  await page.keyboard.press('Tab');
  await expect(dismiss).toBeFocused();
  await expect(dismiss).toHaveCSS('opacity', '1');
  await page.evaluate(() => { window.failWrite = true; });
  await direct.click();
  await expect(rail.getByRole('alert')).toContainText('fixture clipboard busy');
  await expect(rail.locator('.report-check')).toHaveCount(0);
  await page.evaluate(() => { window.failWrite = false; window.waitWrite = true; });
  await direct.click();
  await expect(rail.getByRole('status')).toHaveText('Copying…');
  await expect.poll(() => page.evaluate(() => !!window.releaseWrite)).toBe(true);
  await page.evaluate(() => { window.waitWrite = false; window.releaseWrite(); });
  await expect(rail.locator('.report-check')).toBeVisible();
  await direct.click();
  await expect.poll(() => page.evaluate(() => window.writes)).toEqual(Array(2).fill('  원문\r\nresult-0\n'));
  await tab(1).click();
  await expect(rail).toHaveCount(0);
  await tab(0).click();
  await expect(rail.locator('.report-check')).toBeVisible();
  const size = page.viewportSize();
  async function resize(height) {
    const box = await viewport.boundingBox();
    await page.setViewportSize({ width: 900, height: Math.round(page.viewportSize().height + height - box.height) });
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
  await expect(direct).toHaveCount(4);
  await expect(more).toHaveCount(0);
  await generate(5);
  await expect(direct).toHaveCount(3);
  await expect(more).toContainText('2');
  await more.click();
  await expect(panel.locator('.report-row')).toHaveCount(2);
  await expect(panel.locator('.report-row').first()).toContainText('Interim report 5');
  await expect(more).toHaveAttribute('data-unread', 'true');
  for (const item of await panel.locator('.report-copy').all()) {
    await item.click();
    await expect(item).toHaveAccessibleName(/Copied/);
  }
  await expect(more).toHaveAttribute('data-unread', 'false');
  await expect(more.locator('.report-check')).toBeVisible();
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
  await latest.click();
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
  await expect(direct).toHaveCount(0);
  await more.click();
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(more).toBeFocused();
  await page.setViewportSize({ width: size.width, height: 1500 });
  await expect(more).toHaveCount(0);
  await expect(direct.last().locator('.report-badge')).toHaveText('F');
  await expect(direct.last().locator('.report-check')).toBeVisible();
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
    if (!workspace.save([{ ...saved, workPages, lastPage: workPages[1].selector }])) throw Error('save');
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
  await more.click();
  await expect(panel.locator('.report-copy').first()).toHaveAccessibleName(/Final report.*Copied/);
  await pages.getByText('2', { exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(direct.first()).toHaveAccessibleName(/Interim report 1.*ir-200.*Not copied/);
}
