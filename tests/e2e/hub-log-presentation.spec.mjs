import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
test.use({ timezoneId: 'Asia/Seoul' });
async function mount(page, count = 450, loading = false) {
  await page.goto('/');
  await page.locator('#app .hub-log').waitFor({ state: 'attached' });
  await page.evaluate(async ({ count, loading }) => {
    const resources = performance.getEntriesByType('resource').map(e => e.name);
    const { default: React } = await import(resources.find(u => /\/react\.js\?/.test(u)));
    const { default: { createRoot } } = await import(resources.find(u => /\/react-dom_client\.js\?/.test(u)));
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { HubLogView } = await import('/src/hub/HubLogView.tsx');
    const { initializeHubLanguage } = await import('/src/hub/i18n.ts'); initializeHubLanguage('en');
    const event = { component: 'task', operation: 'work-started', runner: 'Runner 2', target: 'Project/Example', expected: 'confirmed-outcome', actual: 'started', code: '', nextAction: '' };
    let disk = Array.from({ length: count }, (_, i) => ({ ...event, sequence: i + 1, timestamp: 1 }));
    window.originalBytes = JSON.stringify(disk);
    window.__TAURI_INTERNALS__ = { invoke: async (_, { request }) => {
      if (request.event) disk.push({ ...request.event, sequence: disk.length + 1, timestamp: Date.now() });
      return { records: structuredClone(disk), issue: null };
    } };
    const log = new HubLog(30); if (!loading) await log.start();
    window.startLog = () => log.start();
    document.getElementById('app').style.display = 'none';
    document.querySelectorAll('dialog[open]').forEach(n => n.close());
    document.querySelectorAll('.hub-log').forEach(n => n.remove());
    const host = document.createElement('div'); host.className = 'hub'; host.style.cssText = 'position:fixed;inset:0;z-index:9999'; document.body.append(host);
    const root = createRoot(host);
    window.renderLog = () => root.render(React.createElement(HubLogView, { log })); window.renderLog();
    window.detachLog = () => root.render(null);
    window.appendLog = async (n = 1, fields = {}) => { for (let i = 0; i < n; i++) await log.record({ ...event, ...fields }); };
    window.diskBytes = () => JSON.stringify(disk.slice(0, count));
    window.logState = () => ({ pending: log.pending.length, saved: log.history.length, issue: log.issue });
    window.delayLog = async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      let release;
      const blocked = new Promise(resolve => { release = resolve; });
      window.__TAURI_INTERNALS__.invoke = async (...args) => { await blocked; return invoke(...args); };
      window.releaseLog = async () => { release(); await log.settled(); };
      void log.record({ ...event, runner: 'Delayed event' });
    };
    window.unavailableLog = async () => {
      window.__TAURI_INTERNALS__.invoke = async () => ({ records: structuredClone(disk), issue: 'HUB_LOG_UNAVAILABLE' });
      await log.record({ ...event, runner: 'Unresolved event' });
    };
    window.failLog = async () => { window.__TAURI_INTERNALS__.invoke = async () => { throw 'HUB_LOG_WRITE_FAILED'; }; await log.record(event); };
  }, { count, loading });
  await expect(page.locator('.hub-log-row')).toHaveCount(loading ? 0 : Math.min(count, 200));
}
const bottom = page => page.locator('.hub-log-records').evaluate(n => n.scrollHeight - n.scrollTop - n.clientHeight <= 2);

test('Hub log preserves its DOM selection when copying by drag', async ({ page }) => {
  await mount(page, 1);
  await page.evaluate(() => {
    window.logDrags = [];
    document.addEventListener('dragstart', event => window.logDrags.push({
      text: event.dataTransfer.getData('text/plain'), types: [...event.dataTransfer.types],
      effect: event.dataTransfer.effectAllowed, trusted: event.isTrusted
    }));
  });
  const message = page.locator('.hub-log-message');
  const bounds = await message.evaluate(node => {
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 7);
    return range.getBoundingClientRect().toJSON();
  });
  const y = bounds.top + bounds.height / 2;
  await page.mouse.move(bounds.left, y);
  await page.mouse.down();
  await page.mouse.move(bounds.right, y, { steps: 8 });
  await page.mouse.up();
  const text = await page.evaluate(() => window.getSelection().toString());
  expect(text).toBe((await message.textContent()).slice(0, 7));
  expect(await page.evaluate(() => window.logDrags)).toEqual([]);
  await page.mouse.move((bounds.left + bounds.right) / 2, y);
  await page.mouse.down();
  await page.mouse.move(bounds.left, y + 55, { steps: 10 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.logDrags)).toEqual([{ text, types: ['text/plain'], effect: 'copy', trusted: true }]);
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(text);
});

test('repeated rejections show one localized alert, keep confirmed rows and yield to storage faults', async ({ page }) => {
  await mount(page, 1);
  await page.evaluate(async () => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async () => { throw 'HUB_LOG_INVALID_REQUEST:actual'; };
    await window.appendLog(2, { actual: 'PRIVATE!' });
    bridge.invoke = invoke;
    await window.appendLog(1, { runner: '러너' });
  });
  const alert = page.locator('.hub-log .runner-status-incident');
  await expect(alert).toHaveCount(1);
  await expect(alert).toHaveAttribute('data-tone', 'warning');
  await expect(alert.getByRole('button')).toHaveAccessibleName(/Hub log request rejected.*Logging continues/);
  await alert.getByRole('button').press('Enter');
  await expect(alert.locator('.runner-status-detail')).toContainText('append · HUB_LOG_INVALID_REQUEST:actual');
  await expect(page.locator('.hub-log-row')).toHaveCount(2);
  await expect(page.locator('.hub-log-row').last()).toContainText('러너');
  await expect(page.locator('.hub-log')).not.toContainText('PRIVATE');
  await page.evaluate(async () => {
    const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
    initializeHubLanguage('ko'); window.renderLog();
  });
  await expect(alert).toContainText('허브 로그 요청이 거부되었습니다');
  await expect(alert.locator('.runner-status-detail')).toBeVisible();
  await expect(alert.locator('.runner-status-dismiss')).toHaveAccessibleName(/허브 로그 요청/);
  await page.evaluate(() => window.failLog());
  await expect(alert).toHaveAttribute('data-tone', 'error');
  await expect(alert).not.toContainText('INVALID_REQUEST');
  await alert.getByRole('button').click();
  await expect(alert).toContainText('HUB_LOG_WRITE_FAILED');
  await alert.locator('.runner-status-dismiss').click();
  await expect(alert).toHaveCount(0);
  expect(await page.evaluate(() => window.logState())).toEqual({ pending: 1, saved: 2, issue: 'HUB_LOG_WRITE_FAILED' });
});

test('dismissal survives refresh and a new rejection of the same field reopens collapsed', async ({ page }) => {
  await mount(page);
  const viewport = page.locator('.hub-log-records');
  const height = () => viewport.evaluate(n => n.clientHeight);
  const full = await height();
  const toggle = page.locator('.hub-log .runner-status-toggle');
  const reject = () => page.evaluate(async () => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async () => { throw 'HUB_LOG_INVALID_REQUEST:code'; };
    await window.appendLog();
    bridge.invoke = invoke;
  });
  await reject();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const collapsed = await height();
  expect(collapsed).toBeLessThan(full);
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await height()).toBeLessThan(collapsed);
  await expect.poll(() => bottom(page)).toBe(true);
  await toggle.press('Enter');
  expect(await height()).toBe(collapsed);
  await toggle.click();
  await page.locator('.hub-log .runner-status-dismiss').press('Enter');
  await expect(toggle).toHaveCount(0);
  expect(await height()).toBe(full);
  await page.evaluate(() => window.detachLog());
  await expect(viewport).toHaveCount(0);
  await page.evaluate(async () => { await window.appendLog(); window.renderLog(); });
  await expect(viewport).toBeVisible();
  await page.setViewportSize({ width: 560, height: 540 });
  await expect(toggle).toHaveCount(0);
  await page.evaluate(() => window.detachLog());
  await expect(viewport).toHaveCount(0);
  await reject();
  await page.evaluate(() => window.renderLog());
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hub-log .runner-status-detail')).toContainText('HUB_LOG_INVALID_REQUEST:code');
});

test('an unknown bridge outcome pauses without replay or private diagnostic text', async ({ page }) => {
  await mount(page, 1);
  const attempts = await page.evaluate(async () => {
    let calls = 0;
    window.__TAURI_INTERNALS__.invoke = async () => { calls++; throw Error('PRIVATE!'); };
    await window.appendLog(2);
    return calls;
  });
  expect(attempts).toBe(1);
  const warning = page.locator('.hub-log .runner-status-incident');
  await expect(warning).toHaveAttribute('data-tone', 'warning');
  await warning.getByRole('button').click();
  await expect(warning.locator('.runner-status-header')).toContainText('Logging paused.');
  await expect(warning.locator('.runner-status-detail')).toHaveText(/Check history after restart\.\s+HUB_LOG_UNCONFIRMED/);
  await expect(page.locator('.hub-log')).not.toContainText('PRIVATE');
  expect(await page.evaluate(() => window.logState())).toEqual({ pending: 2, saved: 1, issue: 'HUB_LOG_UNCONFIRMED' });
});

test('storage loading remains visible until retained history arrives', async ({ page }) => {
  await mount(page, 450, true);
  await expect(page.locator('.hub-log > [role="status"]')).toBeVisible();
  await expect(page.locator('.hub-log-records')).not.toContainText('No retained Hub events.');
  await page.evaluate(() => window.startLog());
  await expect(page.locator('.hub-log > [role="status"]')).toHaveCount(0);
  await expect(page.locator('.hub-log-row')).toHaveCount(200);
  expect(await bottom(page)).toBe(true);
});

test('header-free log retains its localized accessible name and fills the region', async ({ page }) => {
  await mount(page);
  for (const [language, name] of [['en', 'Hub log'], ['ko', '허브 로그']]) {
    await page.evaluate(async language => {
      const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
      initializeHubLanguage(language); window.renderLog();
    }, language);
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    await expect(page.locator('.hub-log .terminal-tools, .hub-log button')).toHaveCount(0);
    const gap = await page.locator('.hub-log-records').evaluate(n => {
      const parent = n.parentElement.getBoundingClientRect(), view = n.getBoundingClientRect();
      return { top: view.top - parent.top, bottom: parent.bottom - view.bottom };
    });
    expect(gap).toEqual({ top: 0, bottom: 0 });
  }
});
test('delayed save renders once only after confirmation and survives unrelated updates', async ({ page }) => {
  await mount(page, 2);
  const rows = page.locator('.hub-log-records .hub-log-row');
  const saved = await rows.allTextContents();
  await page.evaluate(() => window.delayLog());
  expect(await page.evaluate(() => window.logState())).toEqual({ pending: 1, saved: 2, issue: '' });
  await expect(rows).toHaveCount(2); expect(await rows.allTextContents()).toEqual(saved);
  await expect(page.locator('.hub-log-pending, .hub-log [role="alert"]')).toHaveCount(0);
  await expect(page.locator('.hub-log')).not.toContainText('Not confirmed saved');
  await expect(page.locator('.hub-log')).not.toContainText('Delayed event');
  await page.evaluate(() => window.releaseLog());
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Delayed event' })).toHaveCount(1);
  expect(await page.evaluate(() => window.logState())).toEqual({ pending: 0, saved: 3, issue: '' });
  await page.evaluate(async () => {
    const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
    initializeHubLanguage('ko'); window.renderLog();
  });
  await expect(rows.filter({ hasText: 'Delayed event' })).toHaveCount(1);
  await page.evaluate(() => window.appendLog());
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'Delayed event' })).toHaveCount(1);
});
test('empty history keeps its empty state and follows its first arriving record', async ({ page }) => {
  await mount(page, 0);
  await expect(page.locator('.hub-log-records')).toContainText('No retained Hub events.');
  await page.evaluate(() => window.appendLog());
  await expect(page.locator('.hub-log-row')).toHaveCount(1);
  expect(await bottom(page)).toBe(true);
});
test('unavailable save outcome keeps prior history and external actionable error', async ({ page }) => {
  await mount(page, 2);
  const saved = await page.locator('.hub-log-row').allTextContents();
  await page.evaluate(() => window.unavailableLog());
  await page.locator('.hub-log .runner-status-toggle').click();
  const detail = page.locator('.hub-log .runner-status-detail');
  await expect(detail).toContainText('HUB_LOG_UNAVAILABLE');
  await expect(detail).toContainText('Check app-local storage before restarting');
  expect(await page.locator('.hub-log-row').allTextContents()).toEqual(saved);
  expect(await page.evaluate(() => window.logState())).toEqual({ pending: 1, saved: 2, issue: 'HUB_LOG_UNAVAILABLE' });
  await expect(page.locator('.hub-log')).not.toContainText('Unresolved event');
  await expect(page.locator('.hub-log-pending, .hub-log-records [role="alert"]')).toHaveCount(0);
});
const anchor = page => page.locator('.hub-log-records').evaluate(n => {
  const row = [...n.querySelectorAll('[data-sequence]')].find(r => r.getBoundingClientRect().bottom > n.getBoundingClientRect().top);
  return { sequence: row.dataset.sequence, y: row.getBoundingClientRect().top };
});
test('layout clamping before resize delivery keeps bottom following', async ({ page }) => {
  await mount(page);
  const viewport = page.locator('.hub-log-records');
  await expect.poll(() => bottom(page)).toBe(true);
  await viewport.evaluate(async node => {
    await new Promise(requestAnimationFrame);
    const host = node.closest('.hub');
    host.style.height = 'calc(100dvh + 30px)';
    node.scrollTop = node.scrollHeight;
    host.style.height = 'calc(100dvh + 2px)';
    node.dispatchEvent(new Event('scroll'));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  expect(await bottom(page)).toBe(true);
  await page.evaluate(() => window.appendLog());
  await expect(page.locator('.hub-log-row')).toHaveCount(201);
  expect(await bottom(page)).toBe(true);
});

test('bottom following, historical anchor over multiple appends and expansion, re-entry and unchanged stored bytes', async ({ page }) => {
  await mount(page); expect(await bottom(page)).toBe(true);
  await page.evaluate(() => window.appendLog(3)); await expect(page.locator('.hub-log-row')).toHaveCount(203); expect(await bottom(page)).toBe(true);
  await page.locator('.hub-log-records').evaluate(n => { n.scrollTop = 350; n.dispatchEvent(new Event('scroll')); });
  const before = await anchor(page);
  await page.evaluate(() => window.appendLog(5)); await expect(page.locator('.hub-log-row')).toHaveCount(208); expect(await anchor(page)).toEqual(before);
  const viewport = page.locator('.hub-log-records');
  await viewport.hover();
  await page.mouse.wheel(0, -10000);
  await expect(page.locator('.hub-log-row')).toHaveCount(408);
  expect(await viewport.locator('[data-sequence="251"]').evaluate(n =>
    n.getBoundingClientRect().top - n.parentElement.getBoundingClientRect().top)).toBe(10);
  const expanded = await anchor(page);
  await page.evaluate(() => window.appendLog(4)); await expect(page.locator('.hub-log-row')).toHaveCount(412); expect(await anchor(page)).toEqual(expanded);
  await page.mouse.wheel(0, -20000);
  await expect(page.locator('.hub-log-row')).toHaveCount(462);
  expect(await viewport.locator('[data-sequence="51"]').evaluate(n =>
    n.getBoundingClientRect().top - n.parentElement.getBoundingClientRect().top)).toBe(10);
  await page.mouse.wheel(0, -20000);
  await expect.poll(async () => (await anchor(page)).sequence).toBe('1');
  await expect(page.locator('.hub-log-row')).toHaveCount(462);
  expect(await page.locator('.hub-log-row').evaluateAll(rows => rows.map(n => Number(n.dataset.sequence))))
    .toEqual(Array.from({ length: 462 }, (_, i) => i + 1));
  await page.locator('.hub-log-records').evaluate(n => { n.scrollTop = n.scrollHeight; n.dispatchEvent(new Event('scroll')); });
  await page.evaluate(() => window.appendLog()); await expect(page.locator('.hub-log-row')).toHaveCount(463); expect(await bottom(page)).toBe(true);
  await page.evaluate(() => window.detachLog()); await expect(page.locator('.hub-log')).toHaveCount(0);
  await page.evaluate(() => window.renderLog()); await expect(page.locator('.hub-log-row')).toHaveCount(200); expect(await bottom(page)).toBe(true);
  expect(await page.evaluate(() => window.diskBytes() === window.originalBytes)).toBe(true);
});
test('Hub UI recovery messages and unknown codes follow the Hub language', async ({ page }) => {
  await page.goto('/');
  for (const lang of ['en', 'ko']) {
    const { messages, expected } = await page.evaluate(async language => {
      const { formatHubRecord } = await import('/src/hub/HubLog.ts');
      const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
      initializeHubLanguage(language);
      const { default: { hubLog } } = language === 'en'
        ? await import('/src/hub/locales/en.json') : await import('/src/hub/locales/ko.json');
      const labels = { ...hubLog.view, HUB_VIEW_UNKNOWN: hubLog.events.other };
      const event = { component: 'system', operation: 'view-recovery', actual: 'detail' };
      return {
        messages: Object.keys(labels).map(code => formatHubRecord({ ...event, code }).message),
        expected: Object.values(labels).map(label => label + ' · detail'),
      };
    }, lang);
    expect(messages).toEqual(expected);
  }
});

test('localized outcomes, exact local timestamp dates, safe legacy fallback, narrow wrapping and storage error', async ({ page }) => {
  await mount(page);
  const result = await page.evaluate(async () => {
    const { formatHubRecord, formatHubTimestamp } = await import('/src/hub/HubLog.ts');
    const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
    const base = { component: 'task', operation: 'work-outcome', runner: 'Runner 2', target: '', expected: 'confirmed-outcome', actual: 'succeeded', code: 'SECRET error instructions', nextAction: 'SECRET' };
    const result = {};
    for (const lang of ['en', 'ko']) {
      initializeHubLanguage(lang);
      const assignment = { ...base, component: 'settings', operation: 'runner-mode-assignment',
        runner: 'Renamed Runner', target: 'Project/Verified Target', expected: 'issue-run' };
      result[`${lang}Assignments`] = ['rejected', 'failed', 'mismatch', 'confirmation_required', 'uncertain',
        'cancelled', 'unsupported', 'unavailable'].map(actual => formatHubRecord({ ...assignment, actual }));
      result[`${lang}ApplyRejection`] = formatHubRecord({ ...base, component: 'settings',
        operation: 'configuration-apply', actual: 'rejected' });
      result[`${lang}ApplyCancellation`] = formatHubRecord({ ...base, component: 'settings',
        operation: 'configuration-apply', actual: 'cancelled', target: 'Workspace/' });
      result[lang] = [base, { ...base, component: 'system', operation: 'spare-prepared' }, { ...base, component: 'settings', operation: 'configuration-apply', actual: 'applied' }, { ...base, actual: 'failed' }, { ...base, actual: 'unknown' }, { ...base, component: 'work', code: 'FAILED' }].map(formatHubRecord);
      result[`${lang}History`] = ['connection', 'work', 'configuration', 'runner'].map((component, i) => formatHubRecord({ ...base,
        component, operation: ['observe', 'observe', 'session_config.apply', 'spare.preparing/SECRET'][i],
        expected: 'SECRET', actual: 'SECRET', code: 'SECRET', nextAction: 'SECRET' }));
      result[`${lang}Unsafe`] = formatHubRecord({ ...base, component: 'SECRET', operation: 'SECRET', expected: 'legacy' });
    }
    result.dates = [new Date(2026, 0, 1, 23, 59, 59).getTime(), new Date(2026, 0, 2, 0, 0, 1).getTime()].map(formatHubTimestamp);
    result.utcBoundary = formatHubTimestamp(Date.UTC(2026, 0, 1, 15, 0, 1));
    initializeHubLanguage('en'); return result;
  });
  expect(result.dates).toEqual(['2026-01-01 23:59:59', '2026-01-02 00:00:01']);
  expect(result.utcBoundary).toBe('2026-01-02 00:00:01');
  expect(result.en.map(r => r.category)).toEqual(['Task', 'System', 'Settings', 'Task', 'Task', 'Task']);
  expect(result.ko.map(r => r.category)).toEqual(['작업', '시스템', '설정', '작업', '작업', '작업']);
  expect(result.en.map(r => r.tone)).toEqual(['success', 'success', 'success', 'failure', 'warning', 'normal']);
  expect(result.en[0].message).toContain('Completed'); expect(result.ko[0].message).toContain('작업 완료');
  expect(result.ko[1].message).toContain('예비 러너 준비됨'); expect(result.ko[2].message).toContain('설정 적용');
  expect(result.en[5].message).toContain('outcome unverified'); expect(JSON.stringify(result)).not.toContain('SECRET');
  for (const lang of ['en', 'ko']) {
    const assignments = result[`${lang}Assignments`];
    expect(assignments.map(row => row.tone)).toEqual([
      'failure', 'failure', 'failure', 'warning', 'warning', 'warning', 'warning', 'warning',
    ]);
    expect(assignments[3].message).toContain('RUNNER_ASSIGNMENT_CONFIRMATION_REQUIRED');
    expect(assignments[3].message).toContain(lang === 'en' ? 'requires confirmation' : '확인이 필요합니다');
    for (const row of assignments) {
      expect(row.message).toContain('Renamed Runner');
      expect(row.message).toContain('Project/Verified Target');
    }
    expect(result[`${lang}ApplyRejection`].tone).toBe('failure');
    const cancelled = result[`${lang}ApplyCancellation`];
    expect(cancelled.tone).toBe('warning');
    expect(cancelled.message).toContain(lang === 'en' ? 'Runner cancelled the change. · Workspace' : 'Runner에서 변경을 취소했습니다. · 작업 공간');
    const history = result[`${lang}History`];
    expect(new Set(history.map(r => r.message)).size).toBe(4);
    expect(history.map(r => r.tone)).toEqual(Array(4).fill('normal'));
    for (const row of history) expect(row.message).toContain(lang === 'en' ? 'outcome unverified' : '결과 검증되지 않음');
    expect(history[3].message).toContain('spare.preparing');
  }
  await page.evaluate(() => window.appendLog(1, { runner: 'Long Runner '.repeat(20), actual: 'failed', operation: 'work-outcome' }));
  await page.setViewportSize({ width: 360, height: 640 }); await expect(page.locator('.hub-log-row')).toHaveCount(201);
  const style = await page.locator('.hub-log-row').last().evaluate(n => ({ overflow: n.scrollWidth > n.clientWidth, height: n.clientHeight, color: getComputedStyle(n.querySelector('.hub-log-message')).color, category: getComputedStyle(n.querySelector('.hub-log-category')).color }));
  expect(style.overflow).toBe(false); expect(style.height).toBeGreaterThan(36); expect(style.color).not.toBe(style.category);
  const saved = await page.locator('.hub-log-row').allTextContents();
  await page.evaluate(() => window.failLog());
  await page.locator('.hub-log .runner-status-toggle').click();
  const detail = page.locator('.hub-log .runner-status-detail');
  await expect(detail).toContainText('HUB_LOG_WRITE_FAILED');
  expect(await detail.evaluate(n => n.scrollWidth <= n.clientWidth)).toBe(true);
  await expect(page.locator('.hub-log-records [role="alert"], .hub-log-pending')).toHaveCount(0);
  expect(await page.locator('.hub-log-row').allTextContents()).toEqual(saved);
  expect((await page.evaluate(() => window.logState())).pending).toBe(1);
});
