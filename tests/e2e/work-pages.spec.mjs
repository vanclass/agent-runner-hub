import { test, expect, transport, configure, create, activePty, useRunnerTestSettings } from './runner-test-setup.mjs';
import { checkMessage, recordMessages } from './message-export.mjs';
import { completedMarkdown } from './completed-markdown.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appItem, chooseAppPreference, openAppEntry } from './application-menu.mjs';

import { chooseQuick, quickField } from './quick-settings-actions.mjs';

useRunnerTestSettings();

async function setup(page, mounted = false, quick = false, viewportFixture = false, content = false, images = {}, referenceVersion) {
  const workHistory = mounted ? Array.from({ length: 6 }, (_, i) => ({
    observation_id: 'terminal:' + (i + 1), origin: 'terminal', submission_request_id: null, run_mode: 'task-run',
    work_id: { kind: 'task', id: String(i + 1) }, execution_id: String(i + 1), event_id: i + 1, started_event_id: i + 1,
    admission: 'admitted', terminal: true, state: 'succeeded', outcome: 'succeeded', owner: 'task', owner_revision: 1, code: '',
  })) : [];
  await transport(page, undefined, { auto: true, work: true, workHistory, quick, ...images });
  if (mounted || viewportFixture) { await configure(page); await create(page); }
  else await page.goto('/');
  await page.evaluate(async ([pty, content, referenceVersion]) => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const presentation = new RunnerTerminalPresentation();
    const { pages, terminal } = presentation;
    terminal.resize(60, 10);
    const stream = { streamId: '1'.repeat(32), workspace: '/verified' };
    const events = [], requests = [], attempts = [];
    const control = { sessionId: 'fixture', snapshot: { state: 'ready', presentationSupported: true,
      presentationContent: content, presentationGeneration: 1 }, work: { presentedAttempts: attempts } };
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = async (command, args) => {
      if (command !== 'runner_presentation' || args.id !== (pty ?? 'fixture')) return original(command, args);
      requests.push(args.request);
      const cursor = args.request.after_sequence;
      return { subscription_id: 'sub', stream_id: 'stream', events: events.slice(cursor),
        reference_contexts: window.locationGroups, coverage: 'complete',
        next_sequence: events.length, caught_up: true };
    };
    if (pty) {
      window.__nativeFixture.sessions.get(pty).control.presentationSupported = true;
      window.__nativeFixture.sessions.get(pty).control.presentationContent = content;
      window.__nativeFixture.sessions.get(pty).control.presentationReferenceContextVersion = referenceVersion;
      await window.__nativeFixture.publish(pty);
    } else pages.observe(control);
    let first = true, batch = 0;
    const send = async (data, split = false) => {
      if (pty) {
        window.__nativeFixture.emit(pty, data, first ? stream : undefined);
        first = false;
        return;
      }
      const bytes = new TextEncoder().encode(data);
      for (let i = 0; i < bytes.length; i += split ? 7 : bytes.length) {
        presentation.write(bytes.slice(i, split ? i + 7 : bytes.length), () => {}, first ? stream : undefined);
        first = false;
      }
      await presentation.drained();
      while (pages.connection.reading) await new Promise(resolve => setTimeout(resolve, 1));
      if (pages.viewer) await new Promise(r => pages.viewer.terminal.write('', r));
    };
    const frame = (event, fields) => '\x1b]6975;' + JSON.stringify({ v: 1, stream_id: stream.streamId,
      writer_id: 'writer', event, ...fields }) + '\x1b\\';
    const bind = (id, boundary, page = { run_mode: 'task-run', repository_namespace: 'repo',
      task_number: String(id), task_workload_id: String(id) }) => {
      events.push({ type: 'work', sequence: events.length + 1, after_sequence: events.length, boundary_id: boundary, page });
      return frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length });
    };
    const packet = (boundary, body,
      { start = true, end = true, bad = false, occurrence = boundary, source = null, origin = 'live' } = {}) => {
      batch++;
      const fields = { occurrence_id: occurrence, boundary_id: boundary, index: 0, batch };
      if (end) events.push({ type: 'log', boundary: 'work_completion', presentation_id: boundary,
        sequence: events.length + 1, start_offset: 0, end_offset: 4, final_fragment: true });
      return (start ? frame('work_start', fields) : '') +
        frame('range', { index: 0, batch, placed: !!source, source, origin }) + body + '\r\n' +
        (source ? frame('end', { index: 0, batch }) : '') +
        (end ? frame('work_end', { ...fields, presentation_id: boundary }) : '') +
        frame('commit', { batch, count: 1, work_count: bad ? 0 : Number(start) + Number(end) });
    };
    const settle = (id, outcome = 'succeeded', fields = {}) => {
      attempts.push({ work: { admission: 'admitted', terminal: true, state: outcome, outcome, event_id: attempts.length + 1,
        run_mode: 'task-run', work_id: { kind: 'task', id: String(id) }, ...fields } });
      pages.observe(control);
    };
    const lines = async (term = pages.viewer?.terminal ?? terminal) => {
      await new Promise(r => term.write('', r));
      const buffer = term.buffer.normal;
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
    };
    const restart = saved => {
      pages.replace(saved);
      pages.bind(control, undefined, false, () => {});
      control.snapshot.presentationGeneration++;
      pages.observe(control);
      presentation.beginReplacementOutput(() => {});
      first = true;
      stream.streamId = String(control.snapshot.presentationGeneration).repeat(32);
    };
    window.pagesTest = { pty, events, frame, stream, pages, terminal, requests, presentation, packet, send, bind, settle, lines, control, restart };
  }, [mounted ? await activePty(page) : undefined, content, referenceVersion]);
}

test('generated collection follows page identity, deletion, capacity and restoration', async ({ page }) => {
  await setup(page);
  await page.evaluate(async fixture => {
    const { RunnerImages } = await import('/src/hub/runnerImages.ts');
    const { pages, control } = window.pagesTest;
    const selector = n => ({ run_mode: 'task-run', repository_namespace: 'repo',
      task_number: String(n), task_workload_id: String(n) });
    const images = control.images = new RunnerImages(() => {});
    const row = (n, id) => ({ page: n ? selector(n) : null, executionId: 'execution-' + n,
      image: { ...fixture.generatedImages[0], imageId: String(id).padStart(32, '0') } });
    const live = [row(1, 1), row(1, 2), row(1, 1), row(null, 3)];
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const calls = [], reads = [];
    native.invoke = async (command, args) => {
      if (command === 'runner_images_inventory') {
        const n = args.page?.task_number;
        calls.push([args.id, n]);
        if (!n) return { images: args.id === 'replacement' ? [] : live, revision: 'live' };
        if (n === '2') throw Error('missing journal');
        if (n === '1') await new Promise(resolve => { window.finishPage = resolve; });
        return { images: n === '3' ? [row(3, 4)] : n === '1' ? [row(1, 1)] : [] };
      }
      if (command === 'runner_image_read') {
        reads.push(args);
        return { image: args.expected, bytes: fixture.generatedPng };
      }
      return invoke(command, args);
    };
    const frames = live.slice(0, 3).map(({ image }) =>
      images.place({ kind: 'generated_image', contentId: image.imageId }));
    pages.bind(control, undefined, false, () => {}, undefined,
      [1, 2, 3].map(n => ({ selector: selector(n), completed: true })));
    images.start('first');
    images.observe(true, true, false, true, true, true);
    Object.assign(window.pagesTest, { images, reads, calls, live, frames, row });
  }, generatedFixture());
  await page.waitForFunction(() => !!window.finishPage);
  const before = await page.evaluate(() => {
    const { images, pages, reads } = window.pagesTest;
    const { groups, unattributed } = images.collection.value;
    window.pagesTest.selected = pages.identity(1);
    pages.select(1);
    return [groups.map(g => [g.number, g.count, g.status]), unattributed.length,
      images.collection.value.count, reads.length, groups[2].items.map(item => item.imageId.slice(-1))];
  });
  expect(before).toEqual([[[2, 1, 'available'], [3, 0, 'unavailable'], [4, 2, 'pending']], 1, 4, 0, ['1', '2']]);
  await page.evaluate(async () => {
    const { images, pages, live, row, send, bind, packet } = window.pagesTest;
    pages.delete(3, false);
    await send(bind(4, 'four') + packet('four', 'four'));
    await send(bind(5, 'five') + packet('five', 'five'));
    live.push({ ...row(3, 6), image: { ...row(3, 6).image, source: 'design-run.mockup' } },
      row(3, 4), row(5, 5));
    images.inventoryChanged('live');
    images.inventoryChanged('live');
    window.finishPage();
  });
  await page.waitForFunction(() => !window.pagesTest.images.busy);
  expect(await page.evaluate(() => {
    const { images, pages, selected, calls } = window.pagesTest;
    const groups = images.collection.value.groups;
    expectOrder(groups[2].items);
    function expectOrder(items) {
      if (items.map(item => item.imageId.slice(-1)).join() !== '6,4' || items.some(item => item.retained))
        throw Error('Live and journal overlap changed order or retrieval ownership');
    }
    pages.setCapacity(3);
    return [groups.map(g => [g.number, g.selector.task_number, g.count]), groups[2].identity === selected,
      calls.filter(([, n]) => !n).length, pages.savedWorkPages.map(p => p.selector.task_number)];
  })).toEqual([[[1, '5', 1], [2, '4', 0], [3, '3', 2], [4, '2', 0]], true, 2, ['3', '4', '5']]);
  await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const { RunnerImages } = await import('/src/hub/runnerImages.ts');
    const { pages, control } = window.pagesTest;
    const replacement = window.pagesTest.replacement = new RunnerImages(() => {});
    const restored = window.pagesTest.restored = new RunnerTerminalPresentation().pages;
    const stale = window.pagesTest.row(1, 1);
    restored.bind({ ...control, images: replacement }, pages.latest, true, () => {},
      [{ page: stale.page, placements: [{ ...stale, contentId: stale.image.imageId }] }], pages.savedWorkPages);
    replacement.start('replacement');
    replacement.observe(true, true, false, true, true, true);
  });
  await page.waitForFunction(() => !window.pagesTest.replacement.busy);
  expect(await page.evaluate(() => {
    const { images, replacement } = window.pagesTest;
    const { groups, items } = replacement.collection.value;
    replacement.mount();
    window.pagesTest.hide = replacement.showGallery(items[0]);
    return [groups.map(g => g.count), images.collection.value.count, items.length];
  })).toEqual([[0, 0, 1], 4, 1]);
  await page.waitForFunction(() => !window.pagesTest.replacement.busy);
  expect(await page.evaluate(() => {
    const { reads, replacement, restored, hide } = window.pagesTest;
    const item = replacement.collection.value.items[0];
    const url = item.url;
    hide();
    replacement.showGallery(item)();
    restored.setCapacity(2);
    return [reads.length, reads[0].id, reads[0].retained, !!url, item.preview.size, replacement.collection.value.count];
  })).toEqual([1, 'replacement', { executionId: 'execution-3', page: { run_mode: 'task-run',
    task_number: '3', task_workload_id: '3', repository_namespace: 'repo' } }, true, 0, 0]);
});

test('retained search follows open tab order, exact historical hits and origin', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(1, 'a') + packet('a', 'old targetX targetX') +
      bind(2, 'b') + packet('b', 'recent targetX'));
  });
  const panel = page.locator('.runner-log-search'), input = panel.locator('input');
  const rows = panel.locator('.log-search-results [aria-current]');
  const groups = panel.locator('.log-search-group');
  const host = page.locator('.terminal-host');
  await expect(host).toContainText('recent targetX');
  await host.locator('textarea').press('Control+f');
  await panel.getByText('Current Runner', { exact: true }).click();
  await input.fill('targetX');
  await expect(panel.locator('output')).toHaveText('Matches 3 · Pages 2');
  await expect(groups).toHaveCount(0);
  await expect(rows.locator('small')).toHaveText(['Page 1', 'Page 2', 'Page 2']);
  await expect(page.locator('.work-page-output')).toHaveCount(0);
  await input.press('Escape');
  await create(page);
  const other = await activePty(page);
  await page.evaluate(id => window.__nativeFixture.emit(id, '\r\norigin targetX\r\n'), other);
  await expect(host).toContainText('origin targetX');
  await page.evaluate(id => window.__nativeFixture.exit(id, 0), other);
  await host.locator('textarea').press('Control+Shift+f');
  await input.fill('recent');
  await input.fill('targetX');
  await expect(panel.locator('output')).toHaveText('Matches 4 · Pages 3 · Runners 2');
  await expect(groups).toHaveText([/\(3\)/, /\(1\)/]);
  await expect(host).toContainText('origin targetX');
  await groups.last().click();
  await expect(rows).toHaveCount(3);
  await rows.last().click();
  await expect(page.locator('.work-page-output')).toContainText('old targetX targetX');
  const selected = page.locator('.work-page-output .xterm-selection > div').first();
  await expect(selected).toBeVisible();
  const left = () => selected.evaluate(el => el.offsetLeft);
  const second = await left();
  await expect(input).toHaveValue('targetX');
  await expect(groups.last()).toHaveAttribute('aria-expanded', 'false');
  await input.press('Shift+Enter');
  await expect.poll(left).toBeLessThan(second);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  await panel.getByRole('button', { name: 'Return to reading position' }).click();
  await expect(panel).toHaveCount(0);
  await expect(host).toContainText('origin targetX');
});

test('retained result scroll survives navigation and returns to the reading row', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    const lines = (prefix) => Array.from({ length: 90 }, (_, i) => prefix + i).join('\r\n');
    return send(bind(1, 'a') + packet('a', lines('previousX')) +
      bind(2, 'b') + packet('b', lines('readingX')));
  });
  const live = page.locator('.terminal-host .xterm').first();
  await expect(live).toContainText('readingX89');
  await live.locator('textarea').press('Home');
  await expect(live).toContainText('readingX0');
  await live.locator('textarea').press('Control+Shift+f');
  const panel = page.locator('.runner-log-search');
  await panel.locator('input').fill('previousX');
  const list = panel.locator('.log-search-results');
  await expect(list).toContainText('previousX0');
  await list.evaluate(el => { el.scrollTop = 1300; });
  await list.getByText('54', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('previousX54');
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(1300);
  await panel.getByRole('button', { name: 'Return to reading position' }).click();
  await expect(panel).toHaveCount(0);
  await expect(live).toContainText('readingX0');
});

test('search reconciles rotation, live input, deletion and tab closure', async ({ page }) => {
  await setup(page, true);
  const rotate = (id, text) => page.evaluate(([id, text]) => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(id, text) + packet(text, text + ' needleX'));
  }, [id, text]);
  await rotate(1, 'alpha');
  await expect(page.locator('.terminal-host')).toContainText('alpha');
  await create(page);
  const id = await activePty(page);
  await page.evaluate(id => window.__nativeFixture.emit(id, '\r\nsecond needleX\r\n'), id);
  const composer = page.locator('textarea[data-instruction]');
  await composer.fill('uninterrupted draft');
  await composer.press('Control+Shift+f');
  const panel = page.locator('.runner-log-search'), input = panel.locator('input');
  await input.fill('alpha');
  await input.fill('needleX');
  const count = panel.locator('output');
  await expect(count).toHaveText('Matches 2 · Pages 2 · Runners 2');
  await rotate(2, 'beta');
  await expect(count).toHaveText('Matches 3 · Pages 3 · Runners 2');
  await expect(panel.locator('small')).toHaveText(['Page 1', 'Page 2', 'Page 1']);
  await expect(composer).toHaveValue('uninterrupted draft');
  await composer.press('End');
  await page.evaluate(id => window.__nativeFixture.emit(id, 'another needleX\r\n'), id);
  await composer.pressSequentially(' plus');
  await expect(composer).toHaveValue('uninterrupted draft plus');
  await expect(count).toHaveText('Matches 4 · Pages 3 · Runners 2');
  await panel.getByText(/alpha/).click();
  const previous = page.locator('.work-pages').getByText('2', { exact: true });
  await expect(page.locator('.work-page-output')).toContainText('alpha');
  await previous.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(count).toHaveText('Matches 3 · Pages 2 · Runners 2');
  await expect(panel).not.toContainText('alpha');
  await tabAction(page.locator('.runner-row').last(), 'close');
  if (await page.locator('.tab-close-dialog').isVisible()) await page.locator('.tab-close-confirm').click();
  await expect(count).toHaveText('Matches 1 · Pages 1 · Runners 1');
  await expect(input).toHaveValue('needleX');
  await panel.getByText(/beta/).click();
  await rotate(3, 'gamma');
  await expect(count).toHaveText('Matches 2 · Pages 2 · Runners 1');
  await expect(panel.locator('[aria-current=true]')).toContainText('beta');
  await page.evaluate(() => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    fiber.memoizedProps.session.presentation.pages.setCapacity(1);
  });
  await expect(count).toHaveText('Matches 1 · Pages 1 · Runners 1');
  await expect(panel).not.toContainText('beta');
  await expect(panel.locator('[aria-current=true]')).toHaveCount(0);
  await input.press('Enter');
  await expect(panel.locator('[aria-current=true]')).toContainText('gamma');
});

test('retired Runner keeps selected page and navigable original history until retry succeeds', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet, pty } = window.pagesTest;
    await send(bind(1, 'a') + packet('a', 'earlier output') + bind(2, 'b') + packet('b', 'latest output'));
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => {
      if (command !== 'pty_close' || args.id !== pty) return invoke(command, args);
      native.invoke = invoke;
      return Promise.reject({ code: 'termination-failed', detail: 'hold original pages' });
    };
  });
  const nav = page.locator('.work-pages');
  await nav.getByText('2', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('earlier output');
  await tabAction(page.locator('.runner-row').first(), 'close');
  if (await page.locator('.tab-close-dialog').isVisible()) await page.locator('.tab-close-confirm').click();
  await page.locator('.termination-failures button').click();
  await expect(nav.locator('[aria-current]')).toHaveText('2');
  await expect(page.locator('.work-page-output')).toContainText('earlier output');
  await nav.getByText('1', { exact: true }).click();
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('latest output');
  await tabAction(page.locator('.termination-failures'), 'retryTermination');
  await expect(page.locator('.termination-failures')).toHaveCount(0);
});

test('five protected pages at capacity three unlock both menu actions after exact settlement', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1',
    JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true,
      runnerPageRetentionCount: 3 })));
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    for (let i = 7; i <= 11; i++) await send(bind(i, String(i)) + packet(String(i), 'result ' + i));
  });
  const nav = page.locator('.work-pages');
  const menu = async (number, single, bulk) => {
    await nav.getByText(String(number), { exact: true }).click({ button: 'right' });
    const one = page.getByRole('menuitem', { name: 'Delete Page', exact: true });
    const earlier = page.getByRole('menuitem', { name: 'Delete All Earlier Pages' });
    await expect(one).toBeEnabled({ enabled: single });
    await expect(earlier).toBeEnabled({ enabled: bulk });
    await page.keyboard.press('Escape');
  };
  await expect(nav).toHaveText('«‹12345›»');
  for (let i = 1; i <= 5; i++) await menu(i, false, false);
  await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const { pty } = window.pagesTest, native = window.__nativeFixture;
    for (let i = 7; i <= 11; i++) {
      const work = terminalWork(i, i, { run_mode: 'task-run', work_id: { kind: 'task', id: String(i) },
        owner: 'task_completion', terminal: true, state: 'succeeded', outcome: 'succeeded' });
      native.sessions.get(pty).feature.observations.set(work.observation_id, work);
      native.notify(pty, 'work.changed', { work, change: 'created' });
    }
    await native.publish(pty);
  });
  await expect(nav).toHaveText('«‹123›»');
  for (let i = 1; i <= 3; i++) {
    await nav.getByText(String(i), { exact: true }).click();
    await expect(page.locator('.terminal-host .xterm-rows:visible')).toContainText('result ' + (12 - i));
    await menu(i, true, i < 3);
  }
  await nav.getByText('3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(nav.locator('[aria-current]')).toHaveText('2');
  await nav.getByText('1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete All Earlier Pages' }).click();
  await expect(nav).toHaveText('«‹1›»');
});

test('period after ir-204 follows the independent Issue and keeps the old warning local', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const { send, bind, packet, pty } = window.pagesTest, native = window.__nativeFixture;
    const { feature, control } = native.sessions.get(pty);
    feature.config.current.run_mode = control.observation.run_mode = 'issue-run';
    const work = terminalWork(7, 7, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-204' },
      terminal: true, state: 'succeeded', outcome: 'succeeded', owner: 'issue_lifecycle' });
    feature.observations.set(work.observation_id, work);
    native.notify(pty, 'work.changed', { work, change: 'created' });
    await native.publish(pty);
    await send(bind(7, 'old', { run_mode: 'issue-run', issue_run_id: 'ir-204' })
      + packet('old', 'row\r\n'.repeat(100), { end: false })
      + packet('old', 'ir-204 result', { start: false, bad: true }));
  });
  const nav = page.locator('.work-pages'), composer = page.locator('textarea[data-instruction]');
  await expect(nav.getByRole('status')).toBeVisible();
  await nav.getByText('1', { exact: true }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete Page', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await composer.fill('.');
  await composer.press('Enter');
  await expect.poll(() => page.evaluate(() =>
    window.__nativeFixture.sessions.get(window.pagesTest.pty).feature.work?.work_id?.kind)).toBe('issue');
  // Let the previous viewport move after submission but before the PTY cut.
  await page.locator('.terminal-host .xterm-screen').hover();
  await page.mouse.wheel(0, -900);
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await page.evaluate(async () => {
    const { send, bind, packet, pty } = window.pagesTest;
    const issue = window.__nativeFixture.sessions.get(pty).feature.work.work_id.id;
    if (issue === 'ir-204') throw Error('Expected an independent Issue');
    await send(bind(8, 'new', { run_mode: 'issue-run', issue_run_id: issue })
      + packet('new', 'current Issue output', { end: false }));
  });
  await expect(nav.locator('[aria-current]')).toHaveText('1');
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('current Issue output');
  await expect(nav.getByRole('status')).toHaveCount(0);
  await nav.getByText('2').click();
  await expect(page.locator('.work-page-output')).toContainText('ir-204 result');
  await expect(page.locator('.work-page-output')).toContainText('restoration could not be confirmed');
});

test('Issue Resume follows live output and preserves the previous work page', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet, pty } = window.pagesTest;
    const native = window.__nativeFixture;
    const { control, feature } = native.sessions.get(pty);
    const issue = { run_mode: 'issue-run', issue_run_id: 'fixture' };
    feature.config.current.run_mode = control.observation.run_mode = issue.run_mode;
    control.observation.commands.find(item => item.text === '/resume').enabled = true;
    await native.publish(pty);
    await send(bind(1, 'older') + packet('older', 'Previous work diagnostic')
      + bind(2, 'issue', issue) + packet('issue', 'Suspended: account_exhaustion', { end: false }));
  });
  const nav = page.locator('.work-pages');
  await nav.getByText('2', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('Previous work diagnostic');
  await tabAction(page.locator('.runner-row.active'), 'resume');
  await expect(nav.locator('[aria-current]')).toHaveText('1');
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('Suspended: account_exhaustion');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.map(item => item.command)))
    .toContain('/resume');
  await page.evaluate(() => {
    const { send, packet } = window.pagesTest;
    return send(packet('issue', '\x1b[1;31mISSUE_RUN_RETRY_AUTHORITY_MISMATCH\x1b[0m\r\n'
      + 'M2: retry_in_progress; grant_status=consumed\r\n'
      + '\x1b[1;31mISSUE_RUN_RETRY_AUTHORITY_MISMATCH\x1b[0m\r\n'
      + 'B3: retry_in_progress; grant_status=consumed\r\n'
      + 'Operation: resume Work Group\r\nInspect C:/fixture/terminal_result.json', { start: false, end: false }));
  });
  const rows = page.locator('.terminal-host .xterm-rows');
  await expect(rows.getByText('ISSUE_RUN_RETRY_AUTHORITY_MISMATCH', { exact: true })).toHaveCount(2);
  await expect(rows).toContainText('M2: retry_in_progress; grant_status=consumed');
  await expect(rows).toContainText('B3: retry_in_progress; grant_status=consumed');
  await expect(rows).toContainText('Operation: resume Work Group');
  await expect(rows).toContainText('Inspect C:/fixture/terminal_result.json');
  await nav.getByText('2', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('Previous work diagnostic');
  await nav.getByText('1', { exact: true }).click();
  await expect(rows.getByText('ISSUE_RUN_RETRY_AUTHORITY_MISMATCH', { exact: true })).toHaveCount(2);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(3, 'next') + packet('next', 'Independent work'));
  });
  await nav.getByText('2', { exact: true }).click();
  const history = page.locator('.work-page-output');
  await expect(history.getByText('ISSUE_RUN_RETRY_AUTHORITY_MISMATCH', { exact: true })).toHaveCount(2);
  await expect(history).toContainText('Operation: resume Work Group');
  await expect(history).toContainText('Inspect C:/fixture/terminal_result.json');
});

test('attachment restores selected cells before Local Control without reviving a deleted occurrence', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, bind, packet, send, settle, stream, lines } = window.pagesTest;
    const bytes = [1, 2, 3, 4].map(i => bind(i, String(i)) + packet(String(i), 'body ' + i)).join('');
    await send(bytes);
    for (const id of [1, 2, 3]) settle(id);
    pages.delete(2, false);
    pages.select(1);
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const attached = new RunnerTerminalPresentation();
    attached.pages.bind(control, pages.latest, false, () => {});
    attached.write(new TextEncoder().encode(bytes), () => {}, stream);
    await attached.drained();
    const restored = attached.pages;
    const selected = restored.viewer && await lines(restored.viewer.terminal);
    restored.select(2);
    const earlier = restored.viewer && await lines(restored.viewer.terminal);
    const live = await lines(attached.terminal);
    const count = restored.count;
    attached.dispose();
    return { count, selected, earlier, live };
  });
  expect(result).toEqual({ count: 3, selected: ['body 3'], earlier: ['body 1'], live: ['body 4'] });
});

for (const [mode, timing] of [['task-run', 'early'], ['task-run', 'late'], ['issue-run', 'early'], ['issue-run', 'late']])
for (const status of ['incomplete', 'unverified', 'uncorrelated', 'displayed', 'failed'])
test('cold ' + mode + ' replay survives ' + timing + ' receipt ' + status, async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async ({ mode, timing, status }) => {
    const { pages, control, bind, packet, send, lines } = window.pagesTest;
    const identity = mode === 'issue-run' ? { issue_run_id: 'fixture-issue' }
      : { repository_namespace: 'repo', task_number: '1', task_workload_id: '1' };
    const reference = { family: mode, ...identity };
    const recovery = control.recovery = { saved: { reference }, busy: true };
    pages.bind(control, undefined, true, () => {});
    recovery.pageReplay(reference);
    const history = [
      ...Array.from({ length: 30 }, (_, i) => 'Step ' + i),
      'D1: SCM admission failed', 'B2-R: SCM admission failed',
      'D1: ISSUE_RUN_CANDIDATE_EVIDENCE_CORRECTION_SCOPE_INVALID',
      'M2: ISSUE_RUN_ROLE_CHILD_FAILED (account_exhaustion)',
      'B3: ISSUE_RUN_ROLE_CHILD_FAILED (account_exhaustion)',
      'Suspended: /resume --work-group-id M2',
      'ISSUE_RUN_RETRY_AUTHORITY_MISMATCH',
      'M2: status=retry_in_progress;grant_status=consumed',
      'ISSUE_RUN_RETRY_AUTHORITY_MISMATCH',
      'B3: status=retry_in_progress;grant_status=consumed',
      'Operation: resume Work Group',
      'Inspect C:/fixture/terminal_result.json before retrying',
    ];
    await send(packet('history', '\x1b[1;31m' + history.join('\r\n') + '\x1b[0m',
      { start: false, end: false }).replace('"live"', '"replay"'));
    const before = await lines();
    const receipt = () => {
      Object.assign(recovery, { history: status, outcome: 'recovered', busy: false,
        connectedReference: reference, connectedRunMode: mode });
      pages.observe(control);
    };
    if (timing === 'early') receipt();
    const selector = { run_mode: mode, ...identity };
    await send(bind(1, 'resume', selector) + packet('resume', 'Recovery complete', { end: false }));
    if (timing === 'late') receipt();
    await send(bind(2, 'continue', selector) + packet('continue', 'User action required', { end: false })
      + packet('continue', 'Steering response', { end: false }));
    const after = await lines();
    await send(bind(2, 'next') + packet('next', 'Other task'));
    const next = await lines();
    pages.select(1);
    const previous = await lines();
    const cell = pages.viewer.terminal.buffer.normal.getLine(30)?.getCell(0);
    return { before, after, next, count: pages.count, previous, styled: !!cell?.isBold() && cell.getFgColor() === 1 };
  }, { mode, timing, status });
  expect(result.before).toHaveLength(42);
  expect(result.after).toEqual([...result.before, 'Recovery complete', 'User action required', 'Steering response']);
  expect(result.next).toEqual(['Other task']);
  expect(result.count).toBe(2);
  expect(result.styled).toBe(true);
  expect(result.previous).toEqual(['displayed', 'uncorrelated'].includes(status) ? result.after
    : [...result.after, 'Terminal history restoration could not be confirmed.']);
});

for (const existing of [true, false])
for (const timing of ['early', 'late']) test('Workload Management preserves Issue replay with ' + timing + ' receipt, existing=' + existing, async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async ({ timing, existing }) => {
    const { RunnerWorkloadAction } = await import('/src/hub/RunnerWorkloadAction.ts');
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { pages, control, bind, send, packet, lines } = window.pagesTest;
    const reference = { version: 1, family: 'issue-run', issue_run_id: 'ir-197',
      created_by_runner_session_id: 'fixture', creation_provenance_digest: 'a'.repeat(64) };
    const operation = 'recovery.adopt';
    const delivery = { operation, fields: { api_version: 1, reference } };
    if (existing) {
      await send(bind(1, 'a') + packet('a', 'Completed A') + bind(2, 'b') + packet('b', 'Completed B'));
      window.pagesTest.settle(1);
      window.pagesTest.settle(2);
    }
    const flow = new RunnerWorkloadAction({ action: 'recover', destination: existing ? { tab: 'selected' } : undefined,
      candidate: { eligible: true, delivery } }, () => {});
    control.recovery = new RunnerRecovery(undefined, false, {}, () => {});
    control.assignmentLocked = true;
    pages.bind(control, undefined, true, () => {});
    const features = control.snapshot.features = { generation: 1, results: [], recovery: { replay_history: true } };
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = (cmd, args) => cmd === 'runner_feature'
      ? { state: 'submitted', id: 71, generation: 1 } : original(cmd, args);
    const live = () => send(bind(1, 'resume', { run_mode: 'issue-run', issue_run_id: 'ir-197' })
      + packet('resume', 'Recovery complete\r\nUser action required', { end: false }));
    control.when = async read => {
      await send(packet('old', 'Earlier diagnosis', { start: false, end: false, origin: 'replay' }));
      pages.observe(control);
      if (existing && timing === 'late') await send(packet('unbound', 'Pending attribution', { end: false }));
      if (timing === 'late') await live();
      features.results.push({ id: 71, operation, feature: 'recovery', state: 'accepted', phase: 'completed',
        reply: { reference, run_mode: 'issue-run', recovery_status: 'recovered', outcome_unknown: false,
          historical_replay: { disposition: 'displayed', scope: 'issue_run', diagnostics: ['observed_only'] } } });
      return read();
    };
    const outcome = await flow.execute(control, () => true, () => {});
    control.assignmentLocked = false;
    pages.observe(control);
    if (timing === 'early') await live();
    const history = [];
    if (existing) {
      await send('Continued C\r\n');
      for (const index of [1, 2, 0]) {
        pages.select(index);
        await new Promise(resolve => setTimeout(resolve, 20));
        history.push(await lines());
      }
    }
    return [outcome.outcome, control.recovery.history, await lines(), pages.count, history];
  }, { timing, existing });
  const current = ['Earlier diagnosis', ...(existing && timing === 'late' ? ['Pending attribution'] : []),
    'Recovery complete', 'User action required', ...(existing ? ['Continued C'] : [])];
  expect(result).toEqual(['recovered', 'unverified', current, existing ? 3 : 1,
    existing ? [['Completed B'], ['Completed A'], current] : []]);
});

test('existing recovery keeps completed pages through cancellation and suppresses matching replay', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { pages, control, send, packet, bind, lines, settle } = window.pagesTest;
    const recovery = control.recovery = new RunnerRecovery(undefined, false, {}, () => {});
    pages.bind(control, undefined, false, () => {});
    await send(bind(1, 'a') + packet('a', 'A') + bind(2, 'b') + packet('b', 'B'));
    settle(1);
    settle(2);
    const request = id => recovery.replayOptions({ version: 1, family: 'task-run', repository_namespace: 'repo',
      task_number: id, task_workload_id: id }, { replay_history: true }, true);
    control.assignmentLocked = true;
    const other = request('3');
    control.assignmentLocked = false;
    pages.observe(control);
    const same = request('2');
    const live = await lines();
    pages.select(1);
    return { other, same, count: pages.count, live, previous: await lines() };
  });
  expect(result).toEqual({ other: { replay_history: true }, same: { replay_history: false },
    count: 2, live: ['B'], previous: ['A'] });
});

test('an unrelated opening keeps pending replay separate without claiming it', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, bind, send, packet, lines } = window.pagesTest;
    const reference = { family: 'issue-run', issue_run_id: 'ir-197' };
    const recovery = control.recovery = { saved: { reference }, busy: true };
    pages.bind(control, undefined, true, () => {});
    recovery.pageReplay(reference);
    await send(packet('history', 'Earlier output', { origin: 'replay', start: false, end: false }));
    await send(bind(1, 'other') + packet('other', 'Independent work'));
    Object.assign(recovery, { history: 'unverified', busy: false, outcome: 'recovered',
      connectedReference: reference, connectedRunMode: 'issue-run' });
    pages.observe(control);
    const current = await lines();
    pages.select(1);
    const { selector, reference: claimed } = pages.identity(1);
    return { current, previous: await lines(), claimed, selector };
  });
  expect(result).toEqual({ current: ['Independent work'], claimed: undefined, selector: undefined,
    previous: ['Earlier output', 'Terminal history restoration could not be confirmed.'] });
});

test('replacement preserves a bound Issue page before the Work observation arrives', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, bind, packet, send, restart, lines } = window.pagesTest;
    const selector = { run_mode: 'issue-run', issue_run_id: 'fixture' };
    const reference = { family: 'issue-run', issue_run_id: 'fixture',
      created_by_runner_session_id: 'original', creation_provenance_digest: 'proof' };
    control.recovery = { saved: { reference } };
    await send(bind(1, 'issue', selector) + packet('issue', 'Original suspension diagnostic', { end: false }));
    const before = await lines();
    restart({ reference, runMode: 'issue-run', state: 'eligible' });
    const replay = control.recovery.pageReplay(reference);
    await send(bind(1, 'resumed', selector) + packet('resumed', 'Retry failure', { end: false }));
    return { before, replay, after: await lines(), count: pages.count };
  });
  expect(result).toEqual({ before: ['Original suspension diagnostic'], replay: { intact: true },
    after: ['Original suspension diagnostic', 'Retry failure'], count: 1 });
});

test('replay coverage does not invalidate the current live work boundary', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, bind, packet, send, frame, lines, control } = window.pagesTest;
    const selector = { run_mode: 'issue-run', issue_run_id: 'fixture' };
    await send(bind(1, 'issue', selector) + packet('issue', 'Original work', { end: false }));
    control.recovery = {};
    await send(frame('coverage', { status: 'observed' })
      + packet('history', 'Earlier diagnostic', { start: false, end: false }).replace('"live"', '"replay"'));
    await send(packet('issue', '\x1b[1;31mISSUE_RUN_RETRY_AUTHORITY_MISMATCH\x1b[0m', { start: false }));
    const live = await lines();
    const limited = pages.liveCoverageLimited;
    await send(bind(2, 'next') + packet('next', 'Independent work'));
    pages.select(1);
    return { limited, live, previous: await lines() };
  });
  expect(result.live).toEqual(['Original work', 'Earlier diagnostic', 'ISSUE_RUN_RETRY_AUTHORITY_MISMATCH']);
  expect(result.limited).toBe(false);
  expect(result.previous).toEqual(result.live);
});

for (const combined of [false, true]) test('compacted replay stays deduplicated at the next work cut (combined=' + combined + ')', async ({ page }) => {
  await setup(page, false, false, false, true);
  const result = await page.evaluate(async combined => {
    const { pages, terminal, bind, packet, send, lines, events } = window.pagesTest;
    terminal.options.windowsPty = { backend: 'conpty' };
    const issue = { run_mode: 'issue-run', issue_run_id: 'fixture' };
    const diagnostic = 'ISSUE_RUN_RETRY_AUTHORITY_MISMATCH';
    const source = { owner: issue, binding: { issue_run_id: issue.issue_run_id },
      publication_identity: 'attempt-one', start_offset: 0, end_offset: diagnostic.length,
      final_fragment: true, acceptance_sequence: 1, journal_sequence: null };
    await send(bind(1, 'issue', issue) + packet('issue', diagnostic, { end: false, source }));
    await send(packet('issue', diagnostic, { start: false, end: false, origin: 'replay',
      source: { ...source, journal_sequence: 994 } }));
    const markdown = '# Diagnostic follow-up';
    events.push({ anchor: { stream_id: window.pagesTest.stream.streamId, writer_id: 'writer', batch: 4, index: 0 },
      execution_id: '1', turn_id: 't', content_id: 'follow-up', kind: 'agent_message',
      sequence: events.length + 1, type: 'content', text: markdown, start_offset: 0,
      end_offset: markdown.length, final_fragment: true });
    const output = packet('issue', diagnostic, { start: false, end: false,
      source: { ...source, publication_identity: 'attempt-two', acceptance_sequence: 2 } })
      + packet('issue', markdown, { start: false, end: false, source: { ...source,
        publication_identity: 'follow-up', acceptance_sequence: 3, end_offset: markdown.length } })
      + 'Details\r\n'.repeat(16);
    if (!combined) await send(output);
    const live = combined ? undefined : await lines();
    await send((combined ? output : '') + bind(2, 'next') + packet('next', 'Independent work'));
    pages.select(1);
    const { cells, mixed } = pages.searchSource(pages.identity(1));
    const previous = cells.lines.map(line => line.replace(/\x1b\[[\d;]*m/g, '')).filter(Boolean);
    return { live, previous, diagnostic, markdown, placement: mixed?.blocks[0]?.content.text };
  }, combined);
  expect(result.previous).toEqual([result.diagnostic, result.diagnostic, result.markdown, ...Array(16).fill('Details')]);
  if (!combined) expect(result.live).toEqual(result.previous);
  expect(result.placement).toBe(result.markdown);
});

test('generation startup cuts without a turn keep cold replay on the main page', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, bind, send, packet, lines } = window.pagesTest;
    const reference = { family: 'direct-run', session_id: 'prior', generation_id: 'gen' };
    const recovery = control.recovery = { saved: { reference }, busy: true };
    pages.bind(control, undefined, true, () => {});
    await send(packet('initial', 'Startup', { end: false }));
    recovery.pageReplay(reference);
    await send('First turn\r\nSecond turn\r\n' + packet('generation', 'Ready', { end: false }));
    Object.assign(recovery, { history: 'uncorrelated', outcome: 'recovered', busy: false,
      connectedReference: reference, connectedRunMode: 'direct-run' });
    pages.observe(control);
    const cold = [pages.count, pages.index, await lines(), recovery.pageReplay(reference)];
    await send(bind(1, 'new', { run_mode: 'direct-run', session_id: 'prior', direct_generation_id: 'gen',
      direct_turn_id: 'new' }) + packet('new', 'Next turn'));
    const next = await lines();
    pages.select(1);
    return { cold, next, count: pages.count, previous: await lines() };
  });
  expect(result.cold).toEqual([1, 0, ['Startup', 'First turn', 'Second turn', 'Ready'], { intact: true }]);
  expect(result.next).toEqual(['Next turn']);
  expect(result.count).toBe(2);
  expect(result.previous).toEqual(['First turn', 'Second turn', 'Ready']);
});

for (const mode of ['task-run', 'issue-run', 'direct-run', 'pure-direct-run']) {
  test('replacement keeps exact interrupted work for ' + mode, async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async mode => {
      const { pages, control, bind, packet, send, settle, restart, lines } = window.pagesTest;
      const direct = mode.endsWith('direct-run');
      const issue = mode === 'issue-run';
      const fields = direct ? { session_id: 'session', direct_generation_id: 'gen', direct_turn_id: 'semantic' }
        : issue ? { issue_run_id: 'semantic' }
        : { repository_namespace: 'repo', task_number: '7', task_workload_id: 'semantic' };
      const reference = { version: 1, family: direct ? 'direct-run' : mode,
        ...direct ? { session_id: 'session', generation_id: 'gen', source_exec_run_id: 'execution',
          thread_id: 'thread', resume_id: '' } : issue ? { ...fields, created_by_runner_session_id: 'original',
          creation_provenance_digest: 'proof' } : fields };
      const saved = { reference, runMode: mode, state: 'eligible' };
      control.recovery = { saved };
      pages.bind(control, undefined, false, () => {});
      const start = id => bind(id, id, { run_mode: mode, ...fields });
      const turn = id => direct ? { ...fields, run_mode: mode, direct_turn_id: id } : undefined;
      await send(bind(1, 'older', turn('older')) + packet('older', 'older') + start('first') + packet('first', 'original'));
      settle(2, 'interrupted', { run_mode: mode, execution_id: 'execution', terminal: false,
        work_id: { kind: direct ? 'direct_turn' : issue ? 'issue' : 'task', id: 'semantic' } });
      pages.select(1);
      const choices = [];
      const unrelated = control.recovery.pageReplay({ ...reference, ...(direct
        ? { generation_id: 'other' } : issue ? { creation_provenance_digest: 'other' } : { task_number: '8' }) });
      for (const id of ['second', 'third']) {
        if (direct && id === 'third') {
          control.recovery.connectedLifecycle = { reference, terminal: false, idleConversation: true };
          settle(2, 'succeeded', { run_mode: mode, execution_id: 'execution',
            work_id: { kind: 'direct_turn', id: 'semantic' } });
        }
        restart(saved);
        choices.push(control.recovery.pageReplay(reference));
        await send('boot\r\n' + start(id) + packet(id, id), true);
      }
      const reading = [pages.index, await lines()];
      pages.follow();
      const retained = await lines();
      pages.missingPrefix();
      const missing = control.recovery.pageReplay(reference);
      await send(bind(9, 'new', turn('next')) + packet('new', 'different'));
      return { choices, unrelated, reading, retained, missing, count: pages.count, current: await lines() };
    }, mode);
    expect(result.unrelated).toEqual({});
    expect(result.choices).toEqual([{ intact: true }, { intact: true }]);
    expect(result.reading).toEqual([1, ['older']]);
    expect(result.retained).toEqual(['original', 'boot', 'second', 'boot', 'third']);
    if (mode.endsWith('direct-run')) expect(result.missing.turn).toBe('semantic');
    expect(result.count).toBe(3);
    expect(result.current).toEqual(['different']);
  });
}

test('retained matches agree with inactive and historical wrapped terminal occurrences', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, packet, bind } = window.pagesTest;
    const { TerminalSearch } = await import('/src/hub/terminalSearch.ts');
    const body = 'z'.repeat(57) + '\x1b[31mneedle needle\x1b[0m';
    await send(bind(1, 'one') + packet('one', body) + bind(2, 'two') + packet('two', body));
    const scan = index => pages.matches(pages.identity(index), /needle/g);
    const inactive = scan(0), prior = scan(1), mounted = !!pages.viewer;
    pages.select(1);
    while (!pages.viewer.ready) await new Promise(requestAnimationFrame);
    const rendered = new TerminalSearch(pages.viewer.terminal).find(/needle/g);
    return { inactive, prior, mounted, rendered };
  });
  expect(result.mounted).toBe(false);
  expect(result.prior.map(hit => hit.start)).toEqual([57, 64]);
  expect(result.inactive).toEqual(result.prior);
  expect(result.rendered).toEqual(result.prior);
});

test('parser rotates before payload, preserves modes and styles and accepts delayed bindings', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, send, packet, bind, lines } = window.pagesTest;
    await send('\x1b[?2004h\x1b[31m' + packet('one', 'original') + 'partial');
    const next = packet('two', 'second');
    const slash = next.indexOf('\x1b\\') + 1;
    await send(next.slice(0, slash));
    const before = await lines();
    await send(next.slice(slash), true);
    const early = [pages.count, pages.selector(0), await lines(), !!pages.displayTerminal];
    await send(bind(1, 'one') + bind(2, 'two'));
    pages.select(1);
    return { before, early, prior: await lines(), color: terminal.buffer.normal.getLine(0).getCell(0).getFgColor(),
      mode: terminal.modes.bracketedPasteMode, id: pages.selector(1)?.task_number };
  });
  expect(result).toEqual({ before: ['original', 'partial'], early: [2, undefined, ['second'], false],
    prior: ['original', 'partial'], color: 1, mode: true, id: '1' });
});

test('resumed A rejoins its original page while independent B and C remain separate', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, send, packet, bind, lines } = window.pagesTest;
    await send(bind(1,'a') + packet('a','original') + bind(2,'b') + packet('b','other')
      + bind(1,'resume') + packet('resume','again') + bind(1,'follow')
      + packet('follow','later',{ occurrence:'resume' }) + 'outside\r\n');
    const resumed = pages.capture.snapshot();
    const prefix = resumed.lines.at(0).replace(/\x1b\[[\d;]*m/g, '');
    const direct = !pages.displayTerminal;
    pages.select(1);
    await send(bind(3,'c') + packet('c','latest'));
    const stable = [pages.index, await lines(), await lines(terminal)];
    const content = [];
    for (const i of [2,1,0]) {
      pages.select(i);
      content.push([pages.selector(i).task_number, await lines()]);
    }
    return { direct, stable, prefix, content, count: pages.count, live: !pages.viewer };
  });
  expect(result).toEqual({ direct:true, stable:[2,['other'],['latest']], prefix:'original', count:3, live:true,
    content:[['2',['other']],['1',['original','again','later','outside']],['3',['latest']]] });
});

test('malformed or absent occurrence and replay ranges cannot erase or create pages', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, packet, lines } = window.pagesTest;
    await send(packet('a','original'));
    await send(packet('bad','invalid',{ occurrence: 7 }) + packet('empty','missing',{ occurrence:' ' }));
    await send(packet('replay','history',{ start:false,end:false }).replace('"live"', '"replay"'));
    const bad = packet('split','unused');
    await send(bad.slice(0,bad.indexOf('\x1b\\')+1));
    await send('X');
    return [pages.count,await lines()];
  });
  expect(result).toEqual([1,['original','invalid','missing','history']]);
});

test('a rejected batch between valid starts only marks its own occurrence', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, lines } = window.pagesTest;
    await send(packet('first', 'before', { end: false }));
    const initial = pages.liveCoverageLimited;
    await send(packet('broken', 'damaged', { bad: true }) + packet('last', 'after'));
    const live = [pages.liveCoverageLimited, await lines()];
    await send(bind(1, 'first') + bind(3, 'last'));
    pages.select(1);
    const failed = [pages.selector(1), pages.removable(1), await lines()];
    pages.select(2);
    return { initial, live, failed, first: [pages.selector(2)?.task_number, await lines()],
      last: pages.selector(0)?.task_number };
  });
  expect(result).toEqual({ initial: false, live: [false, ['after']], last: '3', first: ['1', ['before']],
    failed: [undefined, false, ['damaged', 'Terminal history restoration could not be confirmed.']] });
});

// Captured from PresentationStream.content + PresentationAPI.read and
// frame_output with a synthetic final publication and controlled work binding.
const producer = JSON.parse(readFileSync(new URL('./runner-content.json', import.meta.url), 'utf8'));

async function imagePage(page, order, { delayed = false, invalid = false, fail = false, markdown = '# Result',
  references, split, characters, referenceVersion, art = false, issue = false, direct = false, inventorySize, fileBacked = false, cold = false } = {}) {
  const fixture = generatedFixture();
  const count = inventorySize ?? characters?.length ?? order.filter(Number.isInteger).length;
  fixture.generatedImages = Array.from({ length: count }, (_, i) => ({
    ...fixture.generatedImages[0], sourceSequence: i + 1,
  }));
  const large = PNG.sync.write({ width: 960, height: 480, data: Buffer.alloc(960 * 480 * 4, 150) });
  if (count > 1) Object.assign(fixture.generatedImages[1], { width: 960, height: 480,
    sha256: createHash('sha256').update(large).digest('hex'), byteLength: large.length });
  if (characters) {
    fixture.generatedPng = [...characters[0].bytes];
    characters.forEach(({ width, height, bytes, source }, i) => Object.assign(fixture.generatedImages[i],
      { source: source ?? fixture.generatedImages[i].source, width, height,
        byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
  }
  await setup(page, true, false, false, true, fixture, referenceVersion);
  const pty = await activePty(page);
  if (count) await expect(page.locator('.gallery-entry')).toHaveText(String(count));
  return page.evaluate(async ({ cold, pty, large, order, delayed, invalid, fail, markdown, references, split, portraits, art, issue, direct, fileBacked }) => {
    const session = window.__nativeFixture.sessions.get(pty);
    if (fileBacked) {
      session.control.generatedImageFiles = { retainedWorkPage: true };
      await window.__nativeFixture.publish(pty);
    }
    const { stream, events, send, bind, packet, frame } = window.pagesTest;
    // Establish a warm first resource explicitly for late placement and URL reuse checks.
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const source = fiber.memoizedProps.session.control.images;
    const first = source.collection.value.items[0];
    if (!cold && first && !first.url) {
      const hide = source.showGallery(first);
      await new Promise(resolve => {
        const release = source.collection.subscribe(() => {
          if (first.url || first.state === 'failed') { release(); resolve(); }
        });
      });
      hide();
    }
    const original = first?.url;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const reads = window.pagesTest.reads = [];
    let active = 0;
    window.pagesTest.peak = 0;
    const images = session.images;
    bridge.invoke = async (name, args) => {
      if (name !== 'runner_image_read' || args.id !== pty) return invoke(name, args);
      reads.push(args.imageId);
      window.pagesTest.peak = Math.max(window.pagesTest.peak, ++active);
      const result = await invoke(name, args).finally(() => active--);
      if (portraits) result.bytes = portraits[images.findIndex(item => item.imageId === args.imageId)];
      else if (args.imageId === images[1]?.imageId) {
        result.bytes = fail ? [] : large;
        fail = false;
      }
      return result;
    };
    const design = images[0]?.source === 'design-run.mockup';
    const owner = direct ? { run_mode: direct === 'pure' ? 'pure-direct-run' : 'direct-run', session_id: 's', direct_generation_id: 'g' }
      : issue ? { run_mode: 'issue-run' }
      : art ? { run_mode: 'art-run', role_id: 'art_surveyor',
      workload_name: 'inspection', subagent_run_id: 'run', original_session_id: 'session' }
      : design ? { run_mode: 'subagent-run', role_id: 'design_advisor',
      workload_name: 'design-1', subagent_run_id: 'run', original_session_id: 'session' }
      : { run_mode: 'task-run', repository_namespace: 'repo', task_number: '1' };
    const binding = direct ? { direct_turn_id: 't' }
      : issue ? { issue_run_id: 'ir-1' }
      : design || art ? { invocation_id: '1' } : { task_workload_id: '1' };
    let data = bind(1, 'one', { ...owner, ...binding }) + packet('one', 'begin', { end: false });
    const publications = [];
    for (const [i, index] of order.entries()) {
      const batch = i + 2;
      const anchor = { stream_id: stream.streamId, writer_id: 'writer', batch, index: 0 };
      const rich = typeof index === 'object' && index;
      const text = rich ? rich.raw ?? JSON.stringify(rich.data) : index === null ? markdown : '';
      const agent = index === null || rich?.kind === 'agent_message';
      const body = (rich && !agent ? 'Record ' + i : text.replaceAll('\n', '\r\n') || 'Completed ' + i) + '\r\n';
      const source = { owner, binding, publication_identity: 'output' + i, start_offset: 0,
        end_offset: body.length, final_fragment: true, acceptance_sequence: batch, journal_sequence: null };
      if (!i) {
        const prefix = agent ? '─'.repeat(60) + '\r\n' : 'publication\r\n';
        data += frame('range', { ...anchor, placed: true, origin: 'live',
          source: { ...source, end_offset: prefix.length, final_fragment: false } }) + prefix + frame('end', anchor);
        anchor.index++;
        source.start_offset = prefix.length;
        source.end_offset += prefix.length;
      }
      data += frame('range', { ...anchor, source, placed: true, origin: 'live' }) + body +
        frame('end', anchor) + frame('commit', { batch, count: anchor.index + 1 });
      packet('unused', '', { start: false, end: false });
      const publication = {
        anchor: invalid || rich?.misplaced ? { ...anchor, index: anchor.index + 1 } : anchor,
        execution_id: '1', turn_id: 't', type: 'content',
        content_id: rich ? 'rich-' + i : text ? 'markdown' : images[index].imageId,
        kind: rich ? rich.kind : text ? 'agent_message' : 'generated_image',
        text, start_offset: 0, end_offset: Array.from(text).length, final_fragment: !rich?.incomplete,
      };
      const spans = agent && (rich?.references ?? references);
      if (text && spans) {
        const chars = Array.from(text);
        const refs = spans.map(([start_offset, end_offset, index]) =>
          ({ start_offset, end_offset, image_id: images[index]?.imageId ?? index }));
        const fragment = (start, end) => ({
          ...publication, text: chars.slice(start, end).join(''), start_offset: start, end_offset: end,
          final_fragment: end === chars.length,
          image_references: refs.filter(ref => ref.start_offset >= start && ref.start_offset < end),
        });
        if (split) publications.unshift(fragment(0, split), fragment(split, chars.length));
        else publications.unshift(fragment(0, chars.length));
      } else if (rich?.split) {
        publications.unshift({ ...publication, text: text.slice(0, 8), end_offset: 8, final_fragment: false },
          { ...publication, text: text.slice(8), start_offset: 8 });
      } else publications.unshift(publication);
    }
    window.pagesTest.publishImages = () => {
      for (const event of publications) events.push({ ...event, sequence: events.length + 1 });
      return frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length });
    };
    await send(data + 'end\r\n' + (delayed ? '' : window.pagesTest.publishImages()));
    return { pty, original, second: images[1]?.imageId, size: large.length };
  }, { cold, pty, large: [...large], order, delayed, invalid, fail, markdown, references, split,
    portraits: characters?.map(image => [...image.bytes]), art, issue, direct, fileBacked });
}

const cards = { kind: 'cards', split: true, data: { title: 'Candidates', items: [
  { label: 'North', text: 'Ready for review' }, { label: 'West', text: 'Pending' },
] } };
const points = [{ label: 'Before', value: -2 }, { label: 'After', value: 5 }];
const nodes = [{ label: 'Start', parent: -1 }, { label: 'Allow', parent: 0 }, { label: 'Retry', parent: 0 }];
const richPage = [
  cards, null, 0,
  { kind: 'comparison', data: { title: 'Plans', columns: ['Level', 'Seats'], rows: [['Team', '24']] } },
  { kind: 'chart', data: { title: 'Delta', style: 'bar', points } },
  { kind: 'chart', data: { title: 'Trend', style: 'line', points } },
  { kind: 'diagram', data: { title: 'Steps', style: 'flow', nodes } },
  { kind: 'diagram', data: { title: 'Owners', style: 'structure', nodes } },
  { kind: 'svg', data: { title: 'Drawing', shapes: [
    { type: 'rect', x: 2, y: 5, width: 180, height: 64 },
    { type: 'circle', x: 30, y: 30, radius: 15 },
    { type: 'text', x: 60, y: 40, text: 'Status' },
  ] } },
  { kind: 'design', data: { title: 'Mockup', sections: cards.data.items } },
];

test('cold v2 transcript preserves progress, Markdown, and the mixed reader on demand', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await setup(page, true);
  await page.evaluate(async markdown => {
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const { pages } = fiber.memoizedProps.session.presentation;
    const item = (sequence, text, kind = 'agent_message', style = '', final_fragment = true, terminate_line = true) =>
      ({ sequence, text, kind, style, final_fragment, terminate_line });
    const items = [item(1, '**instruction**', 'instruction', 'runner-submitted-card'),
      item(2, 'VALIDATION_FAILED\n  Details: missing input\n\n  Try again', 'output', 'presentation-failure'),
      item(2, 'VALIDATION_FAILED\n  Details: different cause', 'output', 'presentation-failure'),
      item(2, '\n', undefined, '', false, false), item(2, 'marker', undefined, 'activity-marker', false, false),
      item(2, '\n\n' + markdown + '\n'),
      { ...item(2, markdown, 'markdown', '', true, false), content_id: 'msg', execution_id: 'first' },
      item(3, '# 한글 😊\n\n> quote\n\n---\n\n~~~js\nlet a\n~~~'),
      item(4, 'abcdef123456', 'published_revision'), item(4, 'Revision · abcdef123456', 'output'),
      item(5, '**done**', 'completion')];
    const read = items => readHistory({ run_mode: 'task-run' }, async () => ({
      state: 'accepted', phase: 'completed', reply: { items, coverage: 'observed', next_cursor: '',
        reference_contexts: [{ sequences: [2], kind: 'published', base: 'D:/history',
          directory_id: ['9007199254740993', '9007199254740994', '0'] }] },
    }), true);
    const { markdown: parser } = await import('/src/hub/agentImageReferences.ts');
    const lexer = parser.lexer;
    const cold = window.cold = { pages, parsed: 0, item, read };
    parser.lexer = function (...args) { cold.parsed++; return lexer.apply(this, args); };
    const history = await read(items);
    pages.records.unshift({ history, completed: true, links: [] });
    if (pages.viewer || cold.parsed) throw Error('Eager historical display');
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
    pages.select(1);
  }, completedMarkdown(false) + '\n\n[Restored file](D:/history/report.pdf) [Relative report](report.md)');
  const reader = page.locator('.mixed-output');
  await trackReferenceFiles(page);
  await reader.getByRole('button', { name: 'Restored file' }).click({ button: 'right' });
  await page.getByRole('menu').locator('[data-context-item=path]').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('D:/history/report.pdf');
  await reader.getByRole('button', { name: 'Relative report' }).click({ button: 'right' });
  await page.getByRole('menu').locator('[data-context-item=path]').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('D:\\history\\report.md');
  expect(await page.evaluate(() => window.fileCalls.at(-1).origin.directory_id))
    .toEqual(['9007199254740993', '9007199254740994', '0']);
  await expect(reader.locator('strong')).toHaveCount(2);
  await expect(reader.locator('th')).toHaveCount(3);
  await expect(reader.locator('h1')).toHaveText('한글 😊');
  await expect(reader.locator('.message-footer')).toHaveCount(2);
  await expect(reader.locator('blockquote')).toHaveText('quote');
  await expect(reader.locator('hr')).toHaveCount(1);
  await expect(reader.locator('pre')).toContainText('let a');
  await expect(reader.locator('li')).toHaveCount(2);
  await expect(reader.locator('.terminal-line').first()).toContainText('**instruction**');
  await expect(reader.locator('.terminal-line').first()).toContainText('Details: different cause');
  const transcript = await reader.textContent();
  expect(transcript.match(/VALIDATION_FAILED/g)).toHaveLength(2);
  expect(transcript.match(/abcdef123456/g)).toHaveLength(1);
  expect(transcript.replaceAll('\r\n', '\n')).toContain('missing input\n\n  Try again');
  await expect(reader.locator('.terminal-line').last()).toContainText('**done**');
  await expect(reader).not.toContainText('**WG4');
  await page.setViewportSize({ width: 900, height: 600 });
  await reader.press('Control+f');
  await page.locator('.runner-log-search input').fill('WG4');
  await expect(page.locator('.runner-log-search output')).toContainText('1');
  await page.keyboard.press('Escape');
  await reader.press('Control+a');
  await reader.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('한글 😊');
  await reader.press('Control+Home');
  const nav = page.locator('.work-pages');
  await nav.getByText('1', { exact: true }).click();
  await expect(reader).toBeHidden();
  await nav.getByText('2', { exact: true }).click();
  await expect(reader).toBeVisible();
  expect(await reader.evaluate(node => node.scrollTop)).toBe(0);
  expect(await page.evaluate(() => window.cold.parsed)).toBe(2);
  await page.evaluate(() => {
    const { pages } = window.cold;
    pages.follow();
    pages.trimHistory();
    if (pages.restoredViewer) throw Error('Stale reader');
    pages.select(1);
  });
  await expect.poll(() => page.evaluate(() => window.cold.parsed)).toBe(4);
  await page.evaluate(() => window.cold.pages.delete(1, false));
  await expect(reader).toHaveCount(0);
  await page.evaluate(async () => {
    const { pages, item, read } = window.cold;
    const history = await read([
      item(1, '**first** ![local](file:///ignored) <img src=x>'),
      item(2, '**too large** ' + 'x '.repeat(140000)),
      item(3, 'literal **instruction**', 'instruction'),
      item(4, '**after** ', undefined, '', false, false),
      item(4, 'one', undefined, 'presentation-inline-code', false, false),
      item(4, ' two', undefined, 'presentation-inline-code', false, false),
      item(4, '\n\n' + 'word '.repeat(800) + 'end'),
      item(5, 'done', 'completion'),
    ]);
    pages.records.unshift({ history, completed: true, links: [] });
    pages.select(1);
  });
  await expect(reader.locator('strong')).toHaveText(['first', 'after']);
  await expect(reader.locator('img,a')).toHaveCount(0);
  await expect(reader.locator('code')).toHaveText('one two');
  await expect(reader.locator('.terminal-line').first()).toContainText('**too large**');
  await expect(reader.locator('.terminal-line').first()).toContainText('literal **instruction**');
});

test('wide structured matches reveal horizontally in current and retained mixed output', async ({ page }) => {
  const columns = Array.from({ length: 8 }, (_, i) => 'Field ' + i);
  await imagePage(page, [null, { kind: 'comparison', data: {
    title: 'Wide', columns, rows: [[...columns.slice(0, -1), 'farneedle']] },
  }], { markdown: '# Bold **needle**\n\n~~~js\nconst needle = 2\n~~~' });
  const mixed = page.locator('.mixed-output:visible');
  const cell = mixed.locator('td').last();
  await expect(cell).toHaveText('farneedle');
  await mixed.evaluate(el => { el.style.width = '340px'; });
  const inside = () => cell.evaluate(td => {
    const range = new Range();
    range.selectNodeContents(td);
    const view = td.closest('.rich-body').getBoundingClientRect(), rect = range.getBoundingClientRect();
    return rect.left >= view.left && rect.right <= view.right;
  });
  expect(await inside()).toBe(false);
  await mixed.press('Control+f');
  const input = page.locator('.runner-log-search input');
  await input.fill('farneedle');
  await expect.poll(inside).toBe(true);
  await input.press('Escape');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'next log'));
  });
  await expect(mixed).toHaveCount(0);
  await page.keyboard.press('Control+Shift+f');
  await input.fill('needle');
  const rows = page.locator('.log-search-results button[aria-current]');
  await expect(rows).toHaveCount(3);
  await rows.last().click();
  await expect.poll(inside).toBe(true);
  const highlighted = () => page.evaluate(() => [...CSS.highlights.get('log-current') ?? []]
    .map(range => range.startContainer.parentElement.closest('td,code,strong')?.tagName));
  await expect.poll(highlighted).toEqual(['TD']);
  await input.press('Enter');
  await expect.poll(highlighted).toEqual(['STRONG']);
  await input.press('Enter');
  await expect.poll(highlighted).toEqual(['CODE']);
  await mixed.getByRole('button', { name: 'Wide' }).click();
  await expect(cell).toHaveCount(0);
  await rows.last().click();
  await expect.poll(highlighted).toEqual(['TD']);
  await expect.poll(inside).toBe(true);
});

test('queued mixed updates cannot follow a new page or outlive a closed tab', async ({ page }) => {
  await imagePage(page, richPage);
  await expect(page.locator('.mixed-output h1')).toHaveText('Result');
  await page.evaluate(() => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const { pages } = fiber.memoizedProps.session.presentation;
    const { bind, send, packet } = window.pagesTest;
    window.logPages = pages;
    return send('line\r\n'.repeat(1200) + bind(2, 'next') + packet('next', 'new page'));
  });
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('new page');
  const previous = page.locator('.work-pages').getByText('2', { exact: true });
  await previous.click();
  await expect(page.locator('.mixed-output h1')).toHaveText('Result');
  await previous.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(page.locator('.mixed-output')).toHaveCount(0);
  await tabAction(page.locator('.runner-row.active'), 'close');
  const dialog = page.locator('.tab-close-dialog');
  if (await dialog.isVisible()) await page.locator('.tab-close-actions button').last().click();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const pages = window.logPages;
    return !pages.viewer && !pages.displayTerminal && !pages.capture && !pages.connection &&
      !pages.listeners.size && pages.frame === undefined && !pages.records.length;
  })).toBe(true);
});

test('mixed text selection crosses the viewport and survives an incoming progress write', async ({ page }) => {
  await imagePage(page, [0, null]);
  const root = page.locator('.mixed-output');
  await expect(root.locator('h1')).toHaveText('Result');
  await page.evaluate(() => window.pagesTest.send(
    Array.from({ length: 250 }, (_, i) => 'line-' + i + '\r\n').join('') + 'progress'));
  await expect(root.locator('.terminal-line').last()).toHaveText('progress');
  const bounds = await root.boundingBox();
  const x = bounds.x + 14;
  await page.mouse.move(x, bounds.y + bounds.height - 85);
  await page.mouse.down();
  await page.mouse.move(x, bounds.y + 20, { steps: 8 });
  const top = await root.evaluate(node => node.scrollTop);
  await page.mouse.wheel(0, -bounds.height);
  await expect.poll(() => root.evaluate(node => node.scrollTop)).toBeLessThan(top - 50);
  await page.mouse.move(x + 35, bounds.y + 8, { steps: 3 });
  await page.mouse.up();
  const selected = () => page.evaluate(() => getSelection().toString());
  const text = await selected();
  expect(text.split('line-').length).toBeGreaterThan(20);
  await page.evaluate(() => window.pagesTest.send('\rfinished'));
  await expect(root.locator('.terminal-line').last()).toHaveText('finished');
  expect(await selected()).toBe(text);
});

test('live chunks retain confirmed rows while progress and earlier screen cells change', async ({ page }) => {
  await imagePage(page, richPage);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('h1')).toHaveText('Result');
  await page.evaluate(() => window.pagesTest.send('prefix\r\n'.repeat(2100) + 'previous\r\nprogress'));
  await expect(mixed.locator('.terminal-line').last()).toHaveText('progress');
  await mixed.evaluate(root => {
    const row = root.querySelector('.terminal-line');
    const chart = root.querySelector('.rich-chart');
    const selection = getSelection();
    selection.selectAllChildren(row);
    window.stable = { row, chart, text: selection.toString() };
    root.scrollTop = 20;
  });
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await page.evaluate(() => window.pagesTest.send('\x1b[A\rnew line\x1b[B\rcomplete'));
  await expect(mixed.locator('.terminal-line').last()).toHaveText('complete');
  await expect(mixed.locator('.terminal-line').nth(-2)).toHaveText('new line');
  expect(await mixed.evaluate(root => {
    const { row, chart, text } = window.stable;
    return row.isConnected && chart.isConnected && text && getSelection().toString() === text && root.scrollTop === 20;
  })).toBe(true);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('continue the work');
  await input.press('Enter');
  await expect.poll(() => mixed.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(2);
});

test('page capture shares confirmed ranges and trims on physical scrollback boundaries', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, send } = window.pagesTest;
    const { PageCells, logScrollback } = await import('/src/hub/runnerPageCells.ts');
    const capture = new PageCells(terminal, 0);
    const total = logScrollback + terminal.rows;
    await send(Array.from({ length: total }, (_, i) => String(i)).join('\r\n'));
    const before = capture.snapshot();
    await send('\rnext');
    const next = capture.snapshot();
    await send('\rnext');
    const same = capture.snapshot();
    await send('\r\nnew'.repeat(1100));
    const end = capture.finish();
    return [before.lines.groups[0] === next.lines.groups[0], same === next,
      before.lines.at(total - 1), end.first, end.lines[0], end.lines[1], end.lines.at(-1), end.lines.length];
  });
  // The ring evicts row data before the following hard separator.
  expect(result).toEqual([true, true, '\x1b[0m10009', 1099, '', '\x1b[0m1100', '\x1b[0mnew', 10011]);
});

test('IssueRun Plan Reviewer messages remain readable live and after recovery', async ({ page }) => {
  const messages = [
    '## Agent · Plan Reviewer\n\nChecking scope\n\nExecution result · revise\n\nUsage · 115 tokens',
    '## Agent · Plan Reviewer\n\nSecond review\n\nDecision · approve',
    '## Agent · Plan Reviewer\n\nExecution-time replan\n\nDecision · request changes',
  ];
  const { pty } = await imagePage(page, messages.map(raw => ({ kind: 'agent_message', raw, split: true })),
    { issue: true, delayed: true });
  await page.evaluate(async id => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = window.__nativeFixture, { control, feature } = fixture.sessions.get(id);
    const work = terminalWork(7, 7, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-1' },
      execution_id: '1', owner: 'issue_lifecycle', owner_revision: 1, interruption_event_id: 0 });
    feature.observations.set(work.observation_id, work);
    feature.config.current.run_mode = control.observation.run_mode = 'issue-run';
    control.activity = 'running';
    fixture.notify(id, 'work.changed', { work, change: 'created' });
    await fixture.publish(id);
    await window.pagesTest.send(window.pagesTest.publishImages());
  }, pty);
  await expect(page.locator('.runner-row.active .status-dot')).toHaveAccessibleName('Running');
  const reader = page.locator('.mixed-output');
  async function check() {
    await expect(reader.locator('h2')).toHaveText(messages.map(() => 'Agent · Plan Reviewer'));
    await expect(reader.locator('.message-footer')).toHaveCount(messages.length);
    const rows = messages.flatMap(message => message.split('\n\n').slice(1));
    await expect(reader.locator('p')).toHaveText(rows);
    for (const item of await reader.locator('h2, p').all()) await expect(item).toBeVisible();
  }
  await check();
  await page.evaluate(id => window.__nativeFixture.exit(id, 23, undefined, { error: 'Fixture crash' }), pty);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await page.locator('.work-pages').getByText('2', { exact: true }).click();
  await check();
});

test('manual stop preserves browsable mixed pages and draft through startup', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { pty, original } = await imagePage(page, richPage);
  const mixed = page.locator('.mixed-output'), row = page.locator('.runner-row.active');
  const input = page.locator('textarea[data-instruction]');
  await expect(mixed.locator('figure img')).toHaveAttribute('src', original);
  await input.fill('unsent draft');
  await mixed.press('End');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  const select = number => page.locator('.work-pages').getByText(number, { exact: true }).click();
  await select('2');
  const compare = async () => {
    await expect(mixed.locator('h1')).toHaveText('Result');
    await expect(mixed.locator('figure img')).toHaveAttribute('src', original);
    await expect(mixed.locator('.rich-table td')).toHaveText('24');
    await expect(input).toHaveValue('unsent draft');
    await expect.poll(() => mixed.evaluate(node => node.scrollTop)).toBe(127);
  };
  await mixed.evaluate(node => { node.scrollTop = 127; });
  await compare();
  await tabAction(row, 'stop');
  await expect(row.locator('.status-dot.stopped')).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toContain(pty);
  await expect(input).toBeDisabled();
  await compare();
  await select('1');
  await select('2');
  await mixed.locator('figure img').click();
  await expect(page.locator('.focused-image-viewport')).toBeVisible();
  await page.keyboard.press('Escape');
  await mixed.press('Control+f');
  await page.locator('.runner-log-search input').fill('Result');
  await expect(page.locator('.runner-log-search output')).toContainText('1');
  await page.keyboard.press('Escape');
  await mixed.press('Control+a');
  await mixed.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Result');
  await mixed.evaluate(node => { node.scrollTop = 127; });
  await tabAction(row, 'start');
  await expect(input).toBeEnabled();
  await expect(row.locator('.status-dot.idle')).toBeVisible();
  await compare();
});

test('verified inline preview, table and chart survive process replacement in retained history', async ({ page }) => {
  const { pty, original } = await imagePage(page, richPage);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('figure img')).toHaveAttribute('src', original);
  await page.evaluate(id => window.__nativeFixture.exit(id, 23, undefined, { error: 'Fixture crash' }), pty);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await page.locator('.work-pages').getByText('2').click();
  await expect(mixed.locator('figure img')).toHaveAttribute('src', original);
  await expect(mixed.locator('.rich-table td')).toHaveText('24');
  await expect(mixed.locator('.rich-chart polyline')).toHaveAttribute('points', '40,110 120,10');
  await expect(mixed.locator('h1')).toHaveText('Result');
});

// Three synthetic pixel portraits make ordering and rendered size observable.
function portrait(index) {
  const width = 240 + index * 32, height = 240;
  const data = Buffer.alloc(width * height * 4);
  const accent = [0xf67942ff, 0x42cabaff, 0xa281ffff][index];
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const x = Math.floor(Math.abs(col - width / 2) / 10), y = Math.floor(row / 10);
    const ears = [y >= 3 && x >= 7 - (y - 3) && x <= 7, y >= 2 && x >= 3 && x <= 5,
      y >= 5 && x + y >= 12 && x <= 8];
    let color = y > 19 ? 0x263753ff : 0x152034ff;
    if ((ears[index] && y < 10) || (x * x + (y - 13) ** 2 < 66)) color = accent;
    if (x * x + (y - 14) ** 2 < 36) color = 0xffedcfff;
    if ((x === 3 && y >= 12 && y <= 14) || (x <= 1 && y === 16)) color = 0x152034ff;
    if (x < 5 && y >= 20 && y <= 21) color = accent;
    data.writeUInt32BE(color, (row * width + col) * 4);
  }
  return { width, height, bytes: PNG.sync.write({ width, height, data }) };
}

function occurrences(text, expression, index) {
  return text.split(expression).slice(0, -1).map((_, i, parts) => {
    const start = Array.from(parts.slice(0, i + 1).join(expression)).length;
    return [start, start + Array.from(expression).length, index];
  });
}

const mockup = index => ({ ...portrait(index), source: 'design-run.mockup' });

async function trackRevocations(page) {
  await page.addInitScript(() => {
    const revoke = URL.revokeObjectURL.bind(URL);
    window.revoked = [];
    URL.revokeObjectURL = url => { window.revoked.push(url); revoke(url); };
  });
}

test('Design Run single inline mockup distinguishes expiry from connection loss', async ({ page }) => {
  await trackRevocations(page);
  const expr = '![1](<D:/drafts/render.png>)';
  const markdown = '1. 시안 — 크림 배경\n\n' + expr;
  const { pty, original } = await imagePage(page, [null], {
    markdown, references: occurrences(markdown, expr, 0), characters: [mockup(0)],
  });
  const inline = page.locator('.output-message .output-image');
  await expect(inline.locator('img')).toHaveAttribute('src', original);
  await page.evaluate(id => {
    const fixture = window.__nativeFixture;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (name, args) => {
      if (name === 'runner_image_read' && args.id === id)
        throw { state: 'unavailable', code: 'GENERATED_IMAGE_UNAVAILABLE', detail: 'Expired image handle' };
      return invoke(name, args);
    };
    fixture.notify(id, 'generated_images.changed', { images: [], incomplete: null });
  }, pty);
  await expect(inline.locator('img')).toHaveCount(0);
  await page.evaluate(id => window.__nativeFixture.notify(id, 'generated_images.changed',
    { images: window.__nativeFixture.sessions.get(id).images, incomplete: null }), pty);
  await expect(inline).toContainText('Expired image handle');
  expect(await page.evaluate(url => window.revoked.includes(url), original)).toBe(true);
  await page.evaluate(id => {
    window.__nativeFixture.sessions.get(id).control.state = 'disconnected';
    return window.__nativeFixture.publish(id);
  }, pty);
  await expect(inline).toContainText('Runner image connection is unavailable');
});

test('Design Run keeps labeled mockups and their refinement together across remounts', async ({ page }) => {
  const characters = [0, 1, 2].map(mockup);
  const candidate = (position, caption, id) =>
    `\n\n${position}. ${caption}\n\n![${position}](<D:/시안 & drafts/${id}.png>)`;
  const first = '시안 비교 ✨\n\n|안|색|\n|---|---|\n|1|크림|\n\n```txt\nA & B\n```'
    + candidate(1, 'Quiet editorial — 크림 배경', 'a')
    + candidate(2, 'Neo Brutalism — 보라색', 'b');
  const revision = '수정안 🎨' + candidate(1, 'Neo Brutalism on cream — 둥근 버튼', 'c');
  const message = (raw, start) => ({ kind: 'agent_message', raw,
    references: [...raw.matchAll(/!\[\d+\]\(<[^>]+>\)/g)].flatMap(([expr], i) => occurrences(raw, expr, start + i)) });
  await imagePage(page, [message(first, 0), message(revision, 2)], { characters });
  const articles = page.locator('.output-message');
  await expect(articles).toHaveCount(2);
  await expect(articles.first().locator('table')).toContainText('크림');
  await expect(articles.first().locator('pre')).toContainText('A & B');
  await expect(articles.locator('li')).toHaveText(['Quiet editorial — 크림 배경', 'Neo Brutalism — 보라색',
    'Neo Brutalism on cream — 둥근 버튼']);
  await expect(articles.first().locator('img')).toHaveCount(2);
  await expect(articles.last().locator('img')).toHaveCount(1);
  await expect(page.locator('.generated-images')).toHaveCount(0);
  const inspect = () => articles.locator('img').evaluateAll(nodes => nodes.map(n => [n.src, n.naturalWidth]));
  await expect.poll(async () => (await inspect()).map(row => row[1])).toEqual([240, 272, 304]);
  const initial = await inspect();
  await articles.last().locator('.output-image-open').click();
  await expect(page.locator('.focused-image-viewport img')).toHaveAttribute('src', initial[2][0]);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (name, args, options) => {
      if (name !== 'image_output') return invoke(name, args, options);
      const meta = JSON.parse(atob(options.headers['x-image']));
      window.imageResult = { ...meta, bytes: args.byteLength };
    };
  });
  await page.locator('.focused-image-viewport').click({ button: 'right' });
  await expect(page.locator('.focused-viewer [role=menuitem]')).toHaveCount(15);
  await expect(page.locator('[data-context-item=copyFile]')).toBeDisabled();
  await page.locator('[data-context-item=info]').click();
  const panel = page.locator('.image-panel');
  await expect(panel).toContainText('304 ×');
  await expect(panel).toContainText('PNG');
  await expect(panel).not.toContainText(/Filename|Source path/);
  await page.keyboard.press('F1');
  await expect(panel.locator('h4')).toHaveCount(4);
  await expect(panel).not.toContainText('← / →');
  await page.keyboard.press('Escape');
  await page.locator('.focused-image-viewport').click({ button: 'right' });
  await page.locator('[data-context-item=save]').click();
  await expect.poll(() => page.evaluate(() => window.imageResult)).toMatchObject({ action: 'save', mime: 'image/png' });
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => window.imageResult)).toMatchObject({ action: 'copy', width: 304 });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => page.evaluate(() => window.imageResult)).toMatchObject({ action: 'save', crop: true, mime: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.focused-image-viewport')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 910, height: 630 });
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await page.locator('.work-pages').getByText('2').click();
  await expect.poll(inspect).toEqual(initial);
  await create(page);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect.poll(inspect).toEqual(initial);
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(2);
});

test('whole Agent message exports offscreen placements and standalone formatting', async ({ page }, testInfo) => {
  const generated = '![generated](C:/bound.png)';
  const ordinary = Array.from({ length: 9 }, (_, i) => '![local](C:/local' + i + '.png)');
  const markdown = ['## 한글 🌐', generated, ...ordinary, ordinary[0], '![missing](C:/missing.png)',
    '> *quote*', '- **bold**', '[Link](https://example.com/path)', '[blocked](javascript:alert)',
    '<script>inert</script>', '|a|b|\n|---|---|\n|1|2|', '~~~js\nok()\n~~~',
    'Long message. '.repeat(700) + 'End'].join('\n\n');
  await imagePage(page, [null], { markdown, references: occurrences(markdown, generated, 0),
    inventorySize: 1, delayed: true, cold: true, direct: true });
  await recordMessages(page);
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publishImages()));
  await expect(page.locator('.message-footer')).toBeVisible();
  expect(await page.evaluate(() => window.exportsTest.drafts)).toEqual([]);
  await checkMessage(page, markdown, testInfo);
});

test('Agent images follow exact fragmented Unicode spans and share completion previews', async ({ page }) => {
  const names = ['솔', '미라', '루나'];
  const traits = ['햇빛을 모으는 숲의 수호자', '별을 따라 길을 찾는 탐험가', '달빛으로 상처를 돌보는 치유사'];
  const portraits = ['![sun](C:/a.png)', '![moon](<C:/b b.png>)', '![star](/tmp/c(3).png)'];
  const unbound = '![unbound](file:///C:/a.png)';
  const markdown = names.map((name, i) => [
    '## ⭐ ' + name, '', portraits[i], '', '> **설명** ' + traits[i], '', '- 💪 공격', '',
    '| 능력 | 점수 |', '| --- | --- |', '| 속도 | ' + i + ' |',
  ].join('\n')).join('\n\n') + '\n\n|비교|최고|\n|---|---|\n|속도|루나|\n\n' + portraits[0] + '\n\n' + unbound;
  const references = portraits.flatMap((expr, index) => occurrences(markdown, expr, index)).reverse();
  await imagePage(page, [2, null, 0, 1], { markdown, references, split: references.at(-2)[0] + 4,
    characters: [0, 1, 2].map(portrait) });
  const article = page.locator('.output-message');
  await expect(article).toContainText(unbound);
  const placements = article.locator('.output-image');
  await expect(placements).toHaveCount(4);
  for (const placement of await placements.all()) {
    await placement.scrollIntoViewIfNeeded();
    await expect(placement.locator('img')).toBeVisible();
  }
  await expect(article.locator('img')).toHaveCount(4);
  await expect.poll(() => article.locator('h2 + p img').evaluateAll(nodes =>
    nodes.map(img => img.getBoundingClientRect().width))).toEqual([240, 272, 304]);
  await expect(article.locator('table')).toHaveCount(4);
  await expect(article.locator('blockquote strong')).toHaveCount(3);
  for (const expression of portraits) await expect(article).not.toContainText(expression);
  await recordMessages(page);
  await article.getByRole('button', { name: 'Copy message' }).click();
  await expect.poll(() => page.evaluate(() => window.exportsTest.drafts[0]?.markdown)).toBe(markdown);
  await expect.poll(() => page.evaluate(() => window.exportsTest.results[0]?.split('data:image/').length)).toBe(5);
  const urls = await page.locator('figure img').evaluateAll(nodes => nodes.map(n => n.src));
  const inspect = () => article.locator('img').evaluateAll(nodes => nodes.map(n => n.src));
  expect(await inspect()).toEqual([urls[1], urls[2], urls[0], urls[1]]);
  await article.locator('button.output-image-open').nth(1).click();
  await expect(page.locator('.focused-image-viewport')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.focused-image-viewport')).toHaveCount(0);
  await page.setViewportSize({ width: 910, height: 630 });
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await page.locator('.work-pages').getByText('2').click();
  await expect.poll(inspect).toEqual([urls[1], urls[2], urls[0], urls[1]]);
  await page.evaluate(async source => {
    const { markdown } = await import('/src/hub/agentImageReferences.ts');
    const lexer = markdown.lexer;
    window.remountLexes = 0;
    markdown.lexer = function (text, ...args) {
      if (text === source) window.remountLexes++;
      return lexer.call(this, text, ...args);
    };
  }, markdown);
  await create(page);
  const tabs = page.locator('.runner-row .nav-row');
  for (let i = 0; i < 3; i++) {
    await expect(article).toHaveCount(0);
    await tabs.first().click();
    await expect.poll(inspect).toEqual([urls[1], urls[2], urls[0], urls[1]]);
    if (i < 2) await tabs.last().click();
  }
  expect(await page.evaluate(() => window.remountLexes)).toBe(0);
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(2);
});

test('Agent images keep a visible sibling when a placement leaves before inventory', async ({ page }) => {
  const { pty } = await imagePage(page, [0]);
  await page.evaluate(async id => {
    const { RunnerImages } = await import('/src/hub/runnerImages.ts');
    const owner = new RunnerImages(() => {});
    const image = window.__nativeFixture.sessions.get(id).images[0];
    const contentId = image.imageId;
    owner.start(id);
    const leave = owner.place({ kind: 'generated_image', contentId });
    const drop = owner.place({ images: new Map([[0, { contentId }]]) });
    const unmount = owner.mount();
    const hide = owner.show(contentId);
    const last = owner.show(contentId);
    hide();
    leave();
    owner.observe(true, true, false);
    window.inspectShared = () => owner.resource(contentId)?.url;
    window.dropShared = () => { last(); drop(); unmount(); owner.stop(); };
  }, pty);
  await expect.poll(() => page.evaluate(() => window.inspectShared())).toMatch(/^blob:/);
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(1);
  await page.evaluate(() => window.dropShared());
  expect(await page.evaluate(() => window.inspectShared())).toBeUndefined();
});

test('file-backed Work placements survive the workspace round trip and read on demand', async ({ page }) => {
  const expression = '![portrait](C:/fixture/original.png)';
  const ordinary = '![Ordinary photo](<D:/outside/photo.png>)';
  const markdown = '# Saved result\n\n' + expression + '\n\n' + ordinary + '\n\n[Saved notes](<D:/outside/saved notes.txt>)';
  const { pty } = await imagePage(page, [null, 0], {
    markdown, references: occurrences(markdown, expression, 0), fileBacked: true,
  });
  await expect(page.locator('.output-message img')).toBeVisible();
  const key = 'agent-runner-hub.workspace.v1';
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).tabs[0]
    .pageImages?.[0]?.placements.length, key)).toBe(2);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).not.toContain('C:/fixture/original.png');
  await page.evaluate(async ({ markdown, pty, bytes }) => {
    const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
    const { page: selector, placements } = new RunnerWorkspace().load()[0].pageImages[0];
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const { pages } = fiber.memoizedProps.session.presentation;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.retainedReads = [];
    bridge.invoke = (name, args) => {
      if (name === 'local_file_preview' && args.path === 'D:/outside/saved notes.txt')
        return { kind: 'text', path: args.path, text: 'Reopened from the original reference' };
      if (name === 'agent_reference_image' && args.path === 'D:/outside/photo.png') {
        const body = new Uint8Array(bytes.length + 8);
        body.set(bytes);
        return body.buffer;
      }
      if (name !== 'runner_image_read' || args.id !== pty || !args.retained) return invoke(name, args);
      window.retainedReads.push(args.retained);
      return Promise.resolve({ image: args.expected, bytes, originalPath: 'D:\\기록\\과거.image' });
    };
    const history = { text: markdown, incomplete: false, messages: [{ start: 0, end: markdown.length }] };
    const record = { selector, history, completed: true, links: [], imageRecords: placements };
    pages.records.unshift(record);
    await pages.projectImages(record);
    if (window.retainedReads.length) throw Error('Retained images read before viewport demand');
    pages.select(1);
  }, { markdown, pty, bytes: generatedFixture().generatedPng });
  const restored = page.locator('.mixed-output');
  await expect(restored.locator('.output-message img').first()).toHaveJSProperty('naturalWidth', 2);
  await expect(restored.getByAltText('Ordinary photo')).toHaveJSProperty('naturalWidth', 2);
  await restored.locator('figure .output-image-open').first().click();
  await page.keyboard.press('i');
  const details = page.locator('.image-details');
  await expect(details).toContainText('과거.image');
  await expect(details).toContainText('D:\\기록\\과거.image');
  await expect(details).toContainText('PNG');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).not.toContain('과거.image');
  await recordMessages(page);
  await restored.getByRole('button', { name: 'Copy message' }).click();
  await expect.poll(() => page.evaluate(() => window.exportsTest.results[0]?.split('data:image/').length)).toBe(3);
  expect(await page.evaluate(() => window.exportsTest.reads)).toEqual([]);
  await expect(restored.locator('figure img')).toHaveJSProperty('naturalWidth', 2);
  await restored.getByRole('button', { name: 'Saved notes' }).click();
  await expect(page.locator('dialog[open]')).toContainText('Reopened from the original reference');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.retainedReads)).toEqual([{
    executionId: '1', page: { run_mode: 'task-run', repository_namespace: 'repo', task_number: '1', task_workload_id: '1' },
  }]);
});

test('Agent images drop stream associations while completion retains its verified Blob', async ({ page }) => {
  const expr = '![portrait](C:/a.png)';
  const markdown = '# Result\n\n' + expr;
  const { pty, original } = await imagePage(page, [0, null], { markdown, references: occurrences(markdown, expr, 0) });
  const article = page.locator('.output-message');
  await expect(article.locator('img')).toHaveAttribute('src', original);
  await page.evaluate(id => window.__nativeFixture.exit(id, 23, undefined, { error: 'Fixture crash' }), pty);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await page.locator('.work-pages').getByText('2').click();
  await expect(article.locator('h1')).toHaveText('Result');
  await expect(article.locator('img')).toHaveCount(0);
  await expect(article).toContainText(expr);
  await expect(page.locator('figure img')).toHaveAttribute('src', original);
});

test('Agent images fall back locally after inventory removal', async ({ page }) => {
  const expr = '![portrait](C:/a.png)';
  const markdown = '# Result\n\n' + expr + '\n\n**After**';
  const { pty } = await imagePage(page, [0, null], { markdown, references: occurrences(markdown, expr, 0) });
  const article = page.locator('.output-message');
  await expect(article.locator('img')).toBeVisible();
  await page.evaluate(id => window.__nativeFixture.notify(id, 'generated_images.changed',
    { images: [], incomplete: null }), pty);
  await expect(article.locator('img')).toHaveCount(0);
  await expect(article.getByRole('status')).toContainText('Image unavailable');
  await expect(article.locator('strong')).toHaveText('After');
});

test('Agent images leave identical code, ambiguous and unsupported nodes inert', async ({ page }) => {
  const expr = '![same](C:/a.png)', remote = '![bad](https://example.invalid/a.png)';
  const markdown = ['**Safe**', '`' + expr + '`', expr, expr, expr, remote, expr,
    '```', expr, '```', '> ' + expr, '- ' + expr].join('\n\n');
  const [code, first, second, conflict, partial, fence, quote, list] = occurrences(markdown, expr, 0);
  const references = [code, second, conflict, [...conflict.slice(0, 2), 1], ...occurrences(markdown, remote, 0),
    [partial[0], partial[1] - 1, 0], fence, quote, list, [...first.slice(0, 2), 'invalid']];
  await imagePage(page, [0, null, 1], { markdown, references, delayed: true });
  await page.evaluate(async () => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.unverifiedImageReads = [];
    bridge.invoke = (name, args) => {
      if (name === 'agent_reference_image' || name === 'local_file_preview') window.unverifiedImageReads.push(args.path);
      return invoke(name, args);
    };
    await window.pagesTest.send(window.pagesTest.publishImages());
  });
  const article = page.locator('.output-message');
  await expect(article.locator('strong')).toHaveText('Safe');
  await expect(article.locator('img')).toHaveCount(3);
  await expect(article.locator('blockquote img, li img')).toHaveCount(2);
  await expect(article.locator('code')).toHaveCount(2);
  await expect(article).toContainText(remote);
  expect((await article.textContent()).split(expr).length - 1).toBe(5);
  expect(await page.evaluate(() => window.unverifiedImageReads)).toEqual([]);
});

async function trackReferenceFiles(page) {
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.fileCalls = [];
    bridge.invoke = (name, args) => {
      if (name === 'original_file') {
        window.fileCalls.push(args);
        if (args.action === 'save') return new Promise(resolve => { window.cancelSave = resolve; });
        if (args.source.path.endsWith('missing.txt')) return Promise.reject('unavailable');
        return Promise.resolve({ byteLength: 24, canOpen: true, canCopy: true });
      }
      if (name === 'plugin:clipboard-manager|write_text') return navigator.clipboard.writeText(args.text);
      if (name === 'local_file_preview') {
        window.fileCalls.push({ preview: args.path });
        return Promise.resolve({ kind: 'archive', path: args.path,
          entries: [{ name: 'docs/readme.txt', directory: false, size: '24' }] });
      }
      return invoke(name, args);
    };
  });
}

test('relative Agent report, folder and inline image use their live origin', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const report = readFileSync(new URL('../../reports/report_1008.md', import.meta.url), 'utf8');
  const markdown = ['## 작업 결과', '[Task report](reports/report_1008.md) · [압축 파일](./reports/result.zip) · [폴더](reports)',
    '[한글](<결과 요약.md>) · [상위](../notes.txt) · [누락](missing.txt) · [이미지](images/result.png)',
    '![미리 보기](images/result.png)'].join('\n\n');
  const raw = '[이전 기록](reports/report_1008.md)';
  await imagePage(page, [{ kind: 'agent_message', raw: markdown, split: true }, { kind: 'agent_message', raw }],
    { direct: true, delayed: true, referenceVersion: 1 });
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await trackReferenceFiles(page);
  await page.evaluate(({ report, png }) => {
    const { send, publishImages, events } = window.pagesTest;
    const data = publishImages();
    const first = events.find(row => row.content_id === 'rich-0' && !row.start_offset);
    window.locationGroups = [{ kind: 'direct', base: 'D:\\작업', sequences: [first.sequence] }];
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => {
      if (name === 'agent_reference_image') {
        window.fileCalls.push({ image: args.path });
        const bytes = new Uint8Array(png.length + 8);
        bytes.set(png);
        new DataView(bytes.buffer).setBigUint64(png.length, 1n, true);
        return Promise.resolve(bytes.buffer);
      }
      if (name === 'local_file_preview' && !args.path.endsWith('.zip')) {
        window.fileCalls.push({ preview: args.path });
        const path = args.path;
        return Promise.resolve(path.endsWith('missing.txt') ? { kind: 'unavailable', path, reason: 'unreadable' }
          : { kind: 'text', path, text: path.endsWith('report_1008.md') ? report : path });
      }
      if (name === 'original_file' && args.source.path === 'D:\\작업\\reports') return Promise.reject('directory');
      if (name === 'agent_reference_open') return Promise.resolve(window.fileCalls.push(args.reference));
      return invoke(name, args);
    };
    return send(data);
  }, { report, png: [...portrait(1).bytes] });
  const link = name => page.locator('.output-message').getByRole('button', { name, exact: true });
  const menu = page.getByRole('menu'), dialog = page.locator('dialog[open]');
  const calls = () => page.evaluate(() => window.fileCalls);
  const capture = async name => {
    const path = info.outputPath(name + '.png');
    await page.screenshot({ path });
    await info.attach(name, { path, contentType: 'image/png' });
  };
  await expect(page.locator('.agent-local-image img')).toBeVisible();
  expect(await calls()).toEqual([{ image: 'D:\\작업\\images\\result.png' }]);
  expect(await page.evaluate(() => window.pagesTest.requests.filter(r => r.operation === 'presentation.read')
    .every(r => r.reference_context_version === 1))).toBe(true);
  await capture('relative-image');
  await recordMessages(page);
  const footer = page.locator('.message-footer').first();
  await footer.getByLabel('메시지 복사').click();
  await expect.poll(() => page.evaluate(() => window.exportsTest.drafts[0]?.markdown)).toBe(markdown);
  await footer.getByLabel('메시지 저장').click();
  await page.locator('.message-save-menu').getByRole('menuitem').first().click();
  await expect.poll(() => page.evaluate(() => window.exportsTest.results.at(-1))).toBe(markdown);
  const file = link('Task report');
  await file.click({ button: 'right' });
  const items = menu.getByRole('menuitem');
  await expect(items.first()).toBeEnabled();
  await expect(items).toHaveText(['파일 열기', '파일 위치 열기', '파일 복사', '경로 복사', '다른 이름으로 저장…']);
  await capture('relative-file');
  await items.nth(3).click();
  const path = 'D:\\작업\\reports\\report_1008.md';
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(path);
  await file.click();
  await expect(dialog).toContainText('Task Number: 1008');
  expect((await calls()).at(-1)).toEqual({ preview: path });
  await dialog.getByText('MD 보기', { exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Task Report', exact: true })).toBeVisible();
  await capture('relative-preview');
  await page.keyboard.press('Escape');
  await link('폴더').click({ button: 'right' });
  await expect(items).toHaveText(['폴더 열기', '경로 복사']);
  await capture('relative-folder');
  await items.first().click();
  await expect.poll(async () => (await calls()).at(-1)).toEqual({ kind: 'local', target: 'D:\\작업\\reports' });
  await link('폴더').click();
  await expect.poll(async () => (await calls()).filter(r => r.target === 'D:\\작업\\reports').length).toBe(2);
  for (const [label, text] of [['한글', '결과 요약.md'], ['상위', 'notes.txt'], ['압축 파일', 'readme.txt'],
    ['누락', 'D:\\작업\\missing.txt'], ['이전 기록', '기준 폴더가 없습니다']]) {
    await link(label).click();
    await expect(dialog).toContainText(text);
    if (label === '이전 기록') await capture('relative-fallback');
    await page.keyboard.press('Escape');
  }
  expect(await calls()).toEqual(expect.arrayContaining([{ preview: 'D:\\notes.txt' },
    { preview: 'D:\\작업\\reports\\result.zip' }, { preview: 'D:\\작업\\결과 요약.md' }]));
});

test('ambiguous and retired live references retain their Markdown and fall back to original paths', async ({ page }) => {
  const row = name => ({ kind: 'agent_message', raw: '[' + name + '](report.md)', split: true });
  await imagePage(page, [row('First'), row('Second'), row('Conflict')], { direct: true, delayed: true, referenceVersion: 1 });
  await page.evaluate(() => {
    const { send, publishImages, events } = window.pagesTest;
    const data = publishImages();
    const group = (index, base) => ({ kind: 'execution', base, directory_id: ['123', '456', '0'],
      sequences: [events.find(row => row.content_id === 'rich-' + index && row.start_offset === 0).sequence] });
    window.locationGroups = [group(0, '/a'), group(1, '/b'), group(2, '/a'), group(2, '/b')];
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.paths = [];
    bridge.invoke = (name, args) => {
      if (name !== 'local_file_preview') return invoke(name, args);
      window.paths.push(args.path);
      return Promise.resolve(args.origin?.base === '/a' ? { kind: 'unavailable', path: args.path, reason: 'referenceBase' }
        : { kind: 'text', path: args.path, text: 'Second report' });
    };
    return send(data);
  });
  const link = name => page.locator('.output-message').getByRole('button', { name, exact: true });
  const dialog = page.locator('dialog[open]');
  await expect(link('First')).toBeVisible();
  expect(await page.evaluate(() => window.paths)).toEqual([]);
  await create(page);
  await page.locator('.runner-row .nav-row').first().click();
  for (const name of ['Conflict', 'First', 'First', 'Second']) {
    await link(name).click();
    await expect(dialog).toContainText(name === 'Second' ? 'Second report' : 'no folder for resolving');
    await page.keyboard.press('Escape');
  }
  expect(await page.evaluate(() => window.paths)).toEqual(['/a/report.md', '/b/report.md']);
});

test('Pure Direct Agent artifacts bind menus to the invoked target', async ({ page }, info) => {
  const markdown = 'Validation complete.\n\n- [**Validation ZIP**](D:/result/check.zip)\n' +
    '- [Browser report](D:/result/index.html)\n- [Report](D:/result/check.txt) [Report](D:/result/check.png)\n' +
    '- [Screenshots](D:/result/shots)\n- [Syntax `![`](D:/result/syntax.txt)';
  await imagePage(page, [null], { direct: 'pure', markdown, delayed: true });
  await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Pure Direct Run');
  await trackReferenceFiles(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => {
      if (name === 'agent_reference_open') return Promise.resolve(window.fileCalls.push(args.reference));
      if (name === 'original_file' && args.source.path === 'D:/result/shots') {
        window.fileCalls.push(args);
        return Promise.reject('directory');
      }
      if (name === 'original_file' && args.source.path === 'D:/result/index.html')
        return new Promise((_, reject) => { window.finishInspection = () => reject('directory'); });
      return invoke(name, args);
    };
    return window.pagesTest.send(window.pagesTest.publishImages());
  });
  const article = page.locator('.output-message');
  const zip = article.locator('strong');
  const menu = page.getByRole('menu');
  const items = menu.getByRole('menuitem');
  const right = { button: 'right' };
  const calls = () => page.evaluate(() => window.fileCalls);
  await expect(zip).toBeVisible();
  await create(page);
  await page.locator('.runner-row .nav-row').first().click();
  await expect(zip).toBeVisible();
  expect(await article.locator('p').first().evaluate(node => node.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true);
  expect(await calls()).toEqual([]);
  const box = await zip.boundingBox();
  await zip.click({ ...right, position: { x: box.width - 1, y: box.height - 1 } });
  await expect(items.first()).toBeEnabled();
  await expect(items).toHaveText(['Open File', 'Show in Folder', 'Copy File', 'Copy Path', 'Save As…']);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await info.attach('pure-direct-zip', { body: await page.screenshot(), contentType: 'image/png' });
  await zip.click();
  await expect(menu).toHaveCount(0);
  expect.soft(await calls()).toEqual([{ action: 'inspect', source: { path: 'D:/result/check.zip' } }]);
  await page.keyboard.press('Escape');
  await article.getByText('Browser report').click(right);
  await expect(menu).toHaveAccessibleName('index.html');
  await page.waitForFunction(() => !!window.finishInspection);
  await page.keyboard.press('Escape');
  const reports = article.getByText('Report', { exact: true });
  await reports.last().click(right);
  await page.evaluate(() => window.finishInspection());
  await expect(menu).toHaveAccessibleName('check.png');
  await items.first().click();
  expect((await calls()).at(-1).source.path).toBe('D:/result/check.png');
  await reports.first().click(right);
  await expect(menu).toHaveAccessibleName('check.txt');
  await page.keyboard.press('Escape');
  await article.locator('code').click(right);
  await expect(menu).toHaveAccessibleName('syntax.txt');
  await page.keyboard.press('Escape');
  const folder = article.getByText('Screenshots');
  const bounds = await folder.boundingBox();
  await folder.click({ ...right, position: { x: bounds.width - 1, y: bounds.height - 1 } });
  await expect(items).toHaveText(['Open Folder', 'Copy Path']);
  await info.attach('pure-direct-folder', { body: await page.screenshot(), contentType: 'image/png' });
  await items.first().click();
  await folder.click();
  expect((await calls()).slice(-2)).toEqual(Array(2).fill({ kind: 'local', target: 'D:/result/shots' }));
});

test('Agent file menu targets only the invoked reference', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const archive = 'D:/자료/Review archive.zip';
  const photo = 'D:/outside/photo.png';
  const notes = 'D:/outside/notes.txt';
  await imagePage(page, [
    { kind: 'agent_message', raw: '[Photo](' + photo + ')\n\nSee ' + notes, split: true },
    { kind: 'agent_message', raw: '[**Review archive**](<' + archive + '>)\n\n[Missing](D:/missing.txt)' +
      '\n\n[HTTP](http://example.invalid) [HTTPS](https://example.invalid) [Relative](file.md)' },
  ], { delayed: true });
  await trackReferenceFiles(page);
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publishImages()));
  const link = name => page.locator('.output-message').getByRole('button', { name, exact: true });
  const menu = page.getByRole('menu');
  const calls = () => page.evaluate(() => window.fileCalls);
  for (const name of ['HTTP', 'HTTPS', 'Relative']) {
    expect(await link(name).evaluate(node => node.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true);
    await expect(menu).toHaveCount(0);
  }
  expect(await calls()).toEqual([]);
  const zip = link('Review archive');
  const right = { button: 'right' };
  const items = menu.getByRole('menuitem');
  await page.evaluate(() => document.addEventListener('contextmenu', event => {
    window.lastContext = event;
  }, { capture: true, once: true }));
  const label = zip.locator('strong');
  const bounds = await label.boundingBox();
  await label.click({ ...right, position: { x: bounds.width - 2, y: bounds.height - 1 } });
  expect(await page.evaluate(() => window.lastContext.defaultPrevented)).toBe(true);
  await expect(items.first()).toBeEnabled();
  await expect(items).toHaveText(['Open File', 'Show in Folder', 'Copy File', 'Copy Path', 'Save As…']);
  await expect(menu.locator('svg')).toHaveCount(5);
  await expect(menu.getByRole('separator')).toHaveCount(2);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await info.attach('reference-menu', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(zip).toBeFocused();
  await link('Photo').click(right);
  await expect(menu).toHaveAccessibleName('photo.png');
  // The photo menu covers the middle of the following link.
  await zip.click({ ...right, position: { x: 2, y: 6 } });
  await expect(menu).toHaveAccessibleName('Review archive.zip');
  await items.first().click();
  expect(await calls()).toEqual([
    ...[archive, photo, archive].map(path => ({ action: 'inspect', source: { path } })),
    { action: 'open', source: { path: archive, byteLength: 24 } },
  ]);
  for (const [name, path, id, action] of [
    ['Photo', photo, 'reveal', 'reveal'], [notes, notes, 'copyFile', 'copy'],
    ['Review archive', archive, 'saveAs', 'save'],
  ]) {
    await link(name).click(right);
    await menu.locator('[data-context-item=' + id + ']').click();
    expect((await calls()).slice(-2)).toEqual([
      { action: 'inspect', source: { path } }, { action, source: { path, byteLength: 24 } },
    ]);
    if (action === 'copy') await expect(page.locator('.agent-file-notice')).toHaveText('File copied');
  }
  await expect(page.getByText('Processing original file…')).toBeVisible();
  await page.evaluate(() => window.cancelSave(null));
  await expect(page.getByText('Processing original file…')).toHaveCount(0);
  await zip.click(right);
  await expect(menu).toHaveAccessibleName('Review archive.zip');
  await page.keyboard.press('Escape');
  await link('Missing').click(right);
  await expect(items.first()).toHaveAttribute('title', 'The original file is unavailable.');
  await expect(menu.locator('button:disabled')).toHaveCount(4);
  await menu.locator('[data-context-item=path]').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('D:/missing.txt');
  await zip.click();
  await expect(page.locator('dialog[open]')).toContainText('readme.txt');
  expect((await calls()).at(-1)).toEqual({ preview: archive });
});

test('Agent references open local previews and dispatch only explicit system actions', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const image = 'D:\\외부 자료\\사진 (1) & #50%.png';
  const document = 'D:\\외부 자료\\보고서 #50%.txt';
  const missing = 'D:\\외부 자료\\누락 (1).txt';
  const markdown = [
    '[**Report**](<' + document + '>)',
    '[Photo](file:///D:/%EC%99%B8%EB%B6%80%20%EC%9E%90%EB%A3%8C/%EC%82%AC%EC%A7%84%20(1)%20%26%20%2350%25.png)',
    '[Folder](<D:\\외부 자료>)',
    '[Office document](D:/outside/Office%20report.docx)',
    '[Missing](<' + missing + '>)',
    '[Relative](report.md)',
    '[HTTPS](https://example.invalid), [HTTP](http://example.invalid/page)',
    '[Unsafe](javascript:alert(1))',
    '[Unsupported](D:/outside/unknown.xyz)',
    'See D:\\outside\\notes.txt.',
    'notepad D:\\outside\\example.txt',
    'Ordinary prose mentions example.txt.',
    'See ' + '\u0060D:\\outside\\inline.txt\u0060',
    '\u0060\u0060\u0060ps1\nD:\\outside\\fenced.txt\n\u0060\u0060\u0060',
    '![Remote](https://example.invalid/remote.png)',
    'Details. '.repeat(40), ...Array.from({ length: 110 }, (_, index) => 'Line ' + index),
    '![First photo](<' + image + '>)',
    '![Second photo](<' + image.replaceAll('\\', '/') + '>)',
    'Tail. '.repeat(40), ...Array.from({ length: 110 }, (_, index) => 'Tail ' + index),
  ].join('\n\n');
  await imagePage(page, [null], { markdown, delayed: true });
  await page.evaluate(async ({ image, document, missing, png }) => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.referenceCalls = { previews: [], opens: [], images: [] };
    bridge.invoke = (name, args) => {
      if (name === 'agent_reference_image' && args.path.replaceAll('/', '\\') === image) {
        const unchanged = args.knownRevision === '1';
        window.referenceCalls.images.push({ path: args.path, bytes: unchanged ? 0 : png.length });
        if (unchanged) return new ArrayBuffer(0);
        const body = new Uint8Array(png.length + 8);
        body.set(png);
        new DataView(body.buffer).setBigUint64(png.length, 1n, true);
        return body.buffer;
      } else if (name === 'local_file_preview') {
        window.referenceCalls.previews.push(args);
        if (args.path === document || args.path.endsWith('notes.txt'))
          return { path: args.path, kind: 'text', text: 'Verified local report' };
        if (args.path === missing) return { path: args.path, kind: 'unavailable', reason: 'unreadable' };
      } else if (name === 'agent_reference_open') {
        window.referenceCalls.opens.push(args.reference);
        if (args.reference.target.endsWith('.xyz')) return Promise.reject('unsupported');
        return;
      } else if (name === 'plugin:clipboard-manager|write_text') return navigator.clipboard.writeText(args.text);
      return invoke(name, args);
    };
    await window.pagesTest.send(window.pagesTest.publishImages());
  }, { image, document, missing, png: [...generatedFixture().generatedPng] });
  const article = page.locator('.output-message');
  const actions = (label) => article.getByRole('button', { name: label, exact: true });
  const dialog = page.locator('dialog[open]');
  const requests = () => page.evaluate(() => window.referenceCalls);
  await expect(actions('Report').locator('strong')).toHaveText('Report');
  await expect(actions('D:\\outside\\notes.txt')).toHaveCount(1);
  await expect(article.getByRole('button', { name: /Unsafe|example\.txt|inline\.txt|fenced\.txt|Remote/ })).toHaveCount(0);
  await expect(article.locator('img')).toHaveCount(0);
  expect(await requests()).toEqual({ previews: [], opens: [], images: [] });

  await actions('Report').click();
  await expect(dialog).toContainText('Verified local report');
  await page.keyboard.press('Escape');
  await actions('D:\\outside\\notes.txt').press('Enter');
  await expect(dialog).toContainText('Verified local report');
  await page.keyboard.press('Escape');
  for (const name of ['Folder', 'Office document', 'HTTPS', 'HTTP', 'Unsupported']) await actions(name).click();
  await expect(dialog).toContainText('Could not open the reference');
  await page.keyboard.press('Escape');
  expect((await requests()).opens).toEqual([
    { kind: 'local', target: 'D:\\외부 자료' },
    { kind: 'local', target: 'D:/outside/Office report.docx' },
    { kind: 'web', target: 'https://example.invalid/' },
    { kind: 'web', target: 'http://example.invalid/page' },
    { kind: 'local', target: 'D:/outside/unknown.xyz' },
  ]);
  await actions('Missing').click();
  await dialog.getByRole('button', { name: 'Copy path' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(missing);
  await page.keyboard.press('Escape');
  await actions('Relative').click();
  await expect(dialog).toContainText('no folder for resolving the relative path');
  await page.keyboard.press('Escape');

  await actions('Open preview for First photo').scrollIntoViewIfNeeded();
  const first = article.locator('img[alt="First photo"]');
  await expect(first).toHaveJSProperty('naturalWidth', 2);
  const url = await first.getAttribute('src');
  await trackReferenceFiles(page);
  await first.click({ button: 'right' });
  await page.getByRole('menu').locator('[data-context-item=path]').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(image);
  await first.click();
  await expect(dialog.locator('img')).toHaveAttribute('src', url);
  await page.keyboard.press('Escape');
  await actions('Photo').click();
  await expect(dialog.locator('img')).toHaveAttribute('src', url);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 920, height: 640 });
  await expect(first).toHaveAttribute('src', url);
  await actions('Open preview for Second photo').scrollIntoViewIfNeeded();
  await expect(article.locator('img[alt="Second photo"]')).toHaveAttribute('src', url);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.locator('.agent-local-image img')).toHaveCount(0);
  const inactive = (await requests()).images.length;
  await page.setViewportSize({ width: 960, height: 680 });
  expect((await requests()).images.length).toBe(inactive);
  await page.locator('.runner-row .nav-row').first().click();
  await actions('Open preview for First photo').scrollIntoViewIfNeeded();
  await expect(first).toHaveAttribute('src', url);
  const { previews, images } = await requests();
  expect(previews.every(({ path }) => path !== image)).toBe(true);
  expect(images.filter(({ bytes }) => bytes > 0).map(({ path }) => path.replaceAll('/', '\\'))).toEqual([image]);
});

test('converted Agent image retains its source size after replacement before first details', async ({ page }) => {
  await imagePage(page, [null], { markdown: '![Diagram](D:/outside/diagram.svg)', delayed: true });
  await page.evaluate(async png => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.inspections = [];
    bridge.invoke = (name, args) => {
      if (name === 'agent_reference_image') {
        if (args.knownRevision === 'a') return new ArrayBuffer(0);
        const body = new Uint8Array(png.length + 12);
        body.set(png);
        const view = new DataView(body.buffer);
        view.setUint32(png.length, 1536, true);
        view.setBigUint64(png.length + 4, 10n, true);
        return body.buffer;
      }
      if (name === 'original_file') {
        window.inspections.push(args);
        if (args.source.byteLength !== undefined && args.source.byteLength !== window.diskSize)
          return Promise.reject('changed');
        return { byteLength: window.diskSize, canOpen: true, canCopy: true };
      }
      return invoke(name, args);
    };
    window.diskSize = 1536;
    await window.pagesTest.send(window.pagesTest.publishImages());
  }, [...generatedFixture().generatedPng]);
  await page.getByAltText('Diagram').click();
  const viewport = page.locator('.focused-image-viewport');
  await expect(viewport.locator('img')).toHaveJSProperty('naturalWidth', 2);
  await expect(page.locator('.focused-viewer')).toHaveAccessibleName('diagram.svg');
  await expect(viewport.locator('img')).toHaveAccessibleName('diagram.svg');
  await page.evaluate(() => { window.diskSize = 4096; });
  await page.keyboard.press('i');
  const size = page.locator('.image-details [title="1536 bytes"]');
  await expect(size).toHaveText('1.5 KiB');
  expect(await page.evaluate(() => window.inspections)).toEqual([]);
  await page.keyboard.press('Escape');
  await viewport.click({ button: 'right' });
  await expect(page.locator('[data-context-item=copyFile]')).toBeDisabled();
  expect(await page.evaluate(() => window.inspections)).toEqual([
    { action: 'inspect', source: { path: 'D:/outside/diagram.svg', byteLength: 1536 } },
  ]);
  await page.locator('[data-context-item=info]').click();
  await expect(size).toHaveText('1.5 KiB');
});

test('ordinary Markdown images share resident bytes and recover under encoded pressure', async ({ page }) => {
  const count = 24;
  const paths = Array.from({ length: count }, (_, index) => `D:/outside/photo-${index}.png`);
  const context = Array.from({ length: 16 }, (_, row) => `- Image context ${row + 1}`).join('\n');
  const tail = Array.from({ length: 80 }, (_, row) => `- Final notes ${row + 1}`).join('\n');
  const markdown = [...paths.map((path, index) => `![Local ${index}](<${path}>)\n\n${context}`), tail].join('\n\n');
  await imagePage(page, [null], { markdown, delayed: true });
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const side = canvas.width = canvas.height = 1792;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(side, side);
    for (let i = 0; i < pixels.data.length; i += 65536)
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    const body = new Uint8Array(png.size + 8);
    body.set(new Uint8Array(await png.arrayBuffer()));
    const stamp = new DataView(body.buffer);
    stamp.setBigUint64(png.size, 1n, true);
    const live = new Map(), reads = [], times = [];
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob.size === png.size) live.set(url, blob.size);
      return url;
    };
    URL.revokeObjectURL = url => { live.delete(url); revoke(url); };
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => {
      if (name !== 'agent_reference_image') return invoke(name, args);
      const revision = args.path.endsWith('photo-2.png') && window.replaceImage ? 2n : 1n;
      const unchanged = args.knownRevision === revision.toString(16);
      reads.push({ path: args.path, bytes: unchanged ? 0 : png.size });
      times.push(performance.now());
      if (unchanged) return new ArrayBuffer(0);
      stamp.setBigUint64(png.size, revision, true);
      return body.buffer;
    };
    window.localPressure = { live, reads, times };
    await window.pagesTest.send(window.pagesTest.publishImages());
    return png.size;
  });
  expect(bytes).toBeGreaterThan(8 * 1024 ** 2);
  expect(bytes).toBeLessThanOrEqual(16 * 1024 ** 2);
  const slots = page.locator('.output-message .agent-local-image');
  await expect(slots).toHaveCount(count);
  const inspect = async index => {
    const slot = slots.nth(index);
    await slot.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await expect(slot.locator('img')).toHaveJSProperty('naturalWidth', 1792);
    return slot.locator('img').getAttribute('src');
  };
  const usage = () => page.evaluate(() => {
    const { live, reads } = window.localPressure;
    return { bytes: [...live.values()].reduce((total, size) => total + size, 0), reads };
  });
  const first = await inspect(0), second = await inspect(1), third = await inspect(2);
  for (let index = 3; index < 11; index++) await inspect(index);
  const warm = await usage();
  expect(warm.bytes).toBeGreaterThan(64 * 1024 ** 2);
  expect(warm.reads.find(({ path }) => path.endsWith('photo-15.png'))).toBeUndefined();
  await page.evaluate(() => { window.replaceImage = true; });
  await inspect(2);
  await expect(slots.nth(2).locator('img')).not.toHaveAttribute('src', third);
  expect(await inspect(0)).toBe(first);
  await slots.first().locator('button').click();
  const viewer = page.locator('.focused-image-viewport img');
  await expect(viewer).toHaveAttribute('src', first);
  for (let index = 11; index < count; index++) await inspect(index);
  await expect(viewer).toHaveAttribute('src', first);
  const full = await usage();
  expect(new Set(full.reads.filter(read => read.bytes).map(read => read.path)).size).toBe(count);
  expect(count * bytes).toBeGreaterThan(256 * 1024 ** 2);
  expect(full.bytes).toBeLessThanOrEqual(256 * 1024 ** 2);
  expect(await page.evaluate(url => window.localPressure.live.has(url), second)).toBe(false);
  await page.keyboard.press('Escape');
  expect(await inspect(1)).not.toBe(second);
  expect((await usage()).reads.filter(read => read.path === paths[1] && read.bytes)).toHaveLength(2);
  const reacquireMs = await page.evaluate(path => {
    const { reads, times } = window.localPressure;
    return performance.now() - times[reads.findLastIndex(read => read.path === path && read.bytes)];
  }, paths[1]);
  console.log('Ordinary Markdown cache (simulated transport)', { bytes, warm: warm.bytes, retained: full.bytes, reacquireMs });
});

test('live mixed placements follow terminal reflow without releasing images', async ({ page }) => {
  const markdown = [
    '# Result', '', '## 작업 😀', '', '### Details', '',
    'A long paragraph with 한국어 and **emphasis**. '.repeat(9).trimEnd(), '',
    '| ID | Description |', '| --- | --- |', '| 1 | Wide column |', '',
    '- outer', '  - *nested*', '', '> quote', '', '```js', 'const value = 42;', '```',
  ].join('\n');
  await imagePage(page, [0, null, cards, 1], { markdown });
  const mixed = page.locator('.mixed-output');
  const photos = mixed.locator('figure img');
  await expect(photos).toHaveCount(2);
  await expect(mixed.locator('h1')).toHaveText('Result');
  const resources = () => photos.evaluateAll(nodes => [nodes.map(img => img.src), window.pagesTest.reads]);
  const before = await resources();
  const resize = (cols, rows) => page.evaluate(([cols, rows]) => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.session) fiber = fiber.return;
    const presentation = fiber.memoizedProps.session.presentation;
    presentation.resize(cols, rows);
    return [presentation.terminal.cols, presentation.terminal.rows];
  }, [cols, rows]);
  const bottom = () => mixed.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
  for (const [cols, rows] of [[81, 40], [80, 40], [80, 39], [44, 12], [180, 55], [81, 24]]) {
    expect(await resize(cols, rows)).toEqual([cols, rows]);
    await expect(mixed.locator('h1')).toHaveText('Result');
    await expect(mixed.locator('h2')).toHaveText('작업 😀');
    await expect(mixed.locator('h3')).toHaveText('Details');
    await expect(mixed.locator('td')).toHaveText(['1', 'Wide column']);
    await expect(mixed.locator('li li em')).toHaveText('nested');
    await expect(mixed.locator('blockquote')).toHaveText('quote');
    await expect(mixed.locator('pre')).toContainText('const value');
    await expect.poll(bottom).toBeLessThan(2);
    await expect(mixed.locator('.rich-output')).toHaveCount(1);
    await expect(photos).toHaveCount(2);
    expect(await resources()).toEqual(before);
  }
  await mixed.press('Home');
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await page.setViewportSize({ width: 930, height: 610 });
  await resize(58, 18);
  await page.evaluate(() => window.pagesTest.send('tool: done\r\n'));
  await expect(mixed).toContainText(/begin.*Result.*Candidates.*end.*tool: done/s);
  expect(await mixed.evaluate(node => node.scrollTop)).toBe(0);
  await mixed.press('End');
  await expect.poll(bottom).toBeLessThan(2);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await page.locator('.work-pages').getByText('2').click();
  await resize(47, 16);
  await expect(mixed.locator('h1')).toHaveText('Result');
  await expect(photos).toHaveCount(2);
  expect(await resources()).toEqual(before);
});

test('Art Surveyor shares Markdown, structured reports and image previews', async ({ page }) => {
  const { original } = await imagePage(page, richPage, { art: true });
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('figure img')).toHaveAttribute('src', original);
  await expect(mixed.locator('h1')).toHaveText('Result');
  await expect(mixed.locator('.rich-output')).toHaveCount(8);
  await expect(mixed.locator('.rich-table td')).toHaveText('24');
});

test('WG6 mixed publications follow committed page order across themes, resize and navigation', async ({ page }) => {
  await imagePage(page, richPage);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('figure img')).toBeVisible();
  await expect(mixed.locator('.rich-output')).toHaveCount(8);
  await expect(mixed.locator('h1')).toHaveText('Result');
  await expect(mixed).toContainText(/begin.*Record 0.*Candidates.*Result.*Completed 2.*2 × 1.*Plans.*Delta.*Trend.*Steps.*Owners.*Drawing.*Mockup.*end/s);
  await expect(mixed.locator('.rich-table td')).toHaveText('24');
  await expect(mixed.locator('.rich-chart rect').first()).toHaveAttribute('y', /^81\./);
  await expect(mixed.locator('.rich-chart polyline')).toHaveAttribute('points', '40,110 120,10');
  await expect(mixed.locator('.rich-flow li li')).toHaveText(['Allow', 'Retry']);
  await expect(mixed.locator('.rich-structure li li')).toHaveCount(2);
  await expect(mixed.locator('.rich-vector text')).toHaveText('Status');
  await expect(mixed.locator('.rich-design strong')).toHaveText(['North', 'West']);
  for (const theme of ['black', 'light']) {
    await chooseAppPreference(page, 'view', 'theme', theme);
    await expect(mixed.locator('.rich-output').first()).toHaveCSS('background-color',
      theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(17, 18, 20)');
  }
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 940, height: 620 });
  await mixed.evaluate(el => { el.style.width = '340px'; });
  await expect(mixed.locator('.rich-vector')).toBeVisible();
  expect(await mixed.evaluate(el => el.clientWidth === el.scrollWidth)).toBe(true);
  expect(await mixed.locator('.rich-vector').evaluate(el => el.parentElement.scrollWidth >
    el.parentElement.clientWidth)).toBe(true);
  await mixed.locator('figure img').click();
  await expect(page.locator('.focused-image-viewport')).toBeVisible();
  await page.keyboard.press('Escape');
  await mixed.press('End');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await expect(mixed).toHaveCount(0);
  await page.locator('.work-pages').getByText('2').click();
  await expect(mixed.locator('.rich-output')).toHaveCount(8);
  await expect(mixed.locator('figure img')).toBeVisible();
});

test('WG6 controls preserve local choices, terminal search and keyboard copy', async ({ page, context }) => {
  await imagePage(page, richPage);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
  });
  const mixed = page.locator('.mixed-output');
  const block = mixed.getByRole('region', { name: 'Candidates' });
  const north = block.getByRole('button', { name: 'North' });
  await north.click();
  await expect(north).toHaveAttribute('aria-pressed', 'true');
  await block.getByRole('button', { name: 'Copy text' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^North\r?\nReady for review$/);
  const toggle = block.getByRole('button', { name: 'Candidates' });
  await toggle.press('Enter');
  await expect(north).toHaveCount(0);
  await expect(toggle).toBeInViewport();
  await toggle.press('Space');
  await expect(north).toHaveAttribute('aria-pressed', 'true');
  const plans = mixed.getByRole('region', { name: 'Plans' });
  await plans.getByRole('button', { name: 'Team' }).click();
  await plans.getByRole('button', { name: 'Copy text' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Level\tSeats\r?\nTeam\t24$/);
  await expect(north).toHaveAttribute('aria-pressed', 'true');
  await north.press('Control+f');
  await page.locator('.runner-log-search input').fill('Record 0');
  await expect(page.locator('.runner-log-search output')).toContainText('1');
  await page.keyboard.press('Escape');
  await mixed.press('Control+a');
  await mixed.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Completed 2');
});

test('WG6 rejects unsupported, unsafe, incomplete and unplaced content without losing terminal rows', async ({ page }) => {
  await imagePage(page, [0, { ...cards, kind: 'unknown' }, { ...cards, incomplete: true },
    { ...cards, misplaced: true }, { kind: 'chart', raw: '{' },
    { kind: 'comparison', data: { title: 'Invalid', columns: ['A', 'B'], rows: [['missing']] } },
    { kind: 'diagram', data: { title: 'Cycle', style: 'flow', nodes: [{ label: 'Self', parent: 0 }] } },
    { kind: 'svg', data: { title: 'Unsafe', shapes: [{ type: 'foreignObject', html: '<script>' }] } },
    { kind: 'svg', data: { title: 'Extra', shapes: [{ type: 'circle', radius: 4, x: 30, y: 40, onload: 'alert()' }] } },
    { kind: 'design', data: { title: 'Oversize', sections: Array(13).fill(cards.data.items[0]) } },
    { kind: 'cards', data: { title: 'Safe', items: [{ label: 'Text', text: '<iframe src="data:,">' }] } },
  ]);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('.rich-output')).toHaveCount(1);
  await expect(mixed.locator('.rich-output p')).toHaveText('<iframe src="data:,">');
  await expect(mixed.locator('iframe, script, foreignObject')).toHaveCount(0);
  await expect(mixed.locator('.terminal-line').filter({ hasText: /^Record/ }))
    .toHaveText(Array.from({ length: 10 }, (_, i) => 'Record ' + (i + 1)));
});

test('cold inline output shares All with earlier landscape across log pages', async ({ page }) => {
  const markdown = '![repeat](C:/fixture/repeat.png)';
  await imagePage(page, [null, 1, 0], { cold: true, markdown, references: occurrences(markdown, markdown, 0) });
  const photos = page.locator('.output-image img');
  await expect(photos).toHaveCount(3);
  const urls = await photos.evaluateAll(nodes => nodes.map(n => n.src));
  expect(urls[0]).toBe(urls[2]);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'second') + packet('second', 'another work'));
  });
  await expect(photos).toHaveCount(0);
  const entry = page.locator('.gallery-entry');
  await expect(entry).toHaveText('2');
  for (const number of [1, 2]) {
    if (number === 2) await page.locator('.work-pages').getByText('2').click();
    await entry.click();
    await expect(page.locator('.gallery-tile img')).toHaveCount(2);
    await expect(page.locator('.gallery-tile img').last()).toHaveJSProperty('naturalWidth', 960);
    await page.keyboard.press('Escape');
    await expect(photos).toHaveCount(number === 1 ? 0 : 3);
  }
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(2);
});

test('WG5 inline images use publication order, retain completion and share the viewer', async ({ page }) => {
  const { original, second, size } = await imagePage(page, [1, null, 0]);
  const mixed = page.locator('.mixed-output');
  const photos = mixed.locator('figure img');
  await expect(photos).toHaveCount(2);
  await expect(mixed).toContainText(/Completed 0\s*960 × 480.*Result.*Completed 2\s*2 × 1.*end/s);
  await expect(photos.last()).toHaveAttribute('src', original);
  await expect(photos.last()).toHaveCSS('width', '2px');
  await expect(page.locator('.generated-images')).toHaveCount(0);
  const caption = mixed.locator('figcaption').first();
  await expect(caption).toHaveText('960 × 480 · PNG · ' + size.toLocaleString('en-US') + ' B');
  await expect(caption).toHaveCSS('font-size', '12px');
  const photo = photos.first();
  await expect(photo).toHaveCSS('width', '480px');
  await expect(photo).toHaveCSS('height', '240px');
  await expect(photo).toHaveCSS('border-radius', '8px');
  await photo.hover();
  await expect(photo).toHaveCSS('cursor', 'zoom-in');
  await expect(mixed.locator('figure span').first()).toHaveCSS('opacity', '1');
  await photo.click();
  const viewer = page.locator('.focused-image-viewport');
  await expect(viewer.locator('img')).toHaveAttribute('src', await photo.getAttribute('src'));
  await viewer.hover();
  await page.mouse.wheel(0, -300);
  await expect(viewer).not.toHaveAttribute('data-scale', '1');
  await page.mouse.down();
  await page.mouse.move(300, 300);
  await page.mouse.up();
  await expect(viewer).not.toHaveAttribute('data-x', '0');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await mixed.evaluate(node => { node.style.width = '350px'; });
  await expect.poll(() => photo.evaluate(img => img.width)).toBeLessThan(350);
  expect(await photo.evaluate(img => img.width / img.height)).toBeCloseTo(2, 1);
  expect(await page.evaluate(() => window.pagesTest.reads)).toEqual([second]);
});


test('WG5 images-only output retries just the mismatched image', async ({ page }) => {
  const { original, second } = await imagePage(page, [0, 1], { fail: true });
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('img')).toHaveAttribute('src', original);
  await expect(mixed).toContainText('did not match');
  await mixed.getByRole('button', { name: 'Retry image' }).click();
  await expect(mixed.locator('img')).toHaveCount(2);
  await expect(mixed.locator('img').first()).toHaveAttribute('src', original);
  expect(await page.evaluate(() => window.pagesTest.reads)).toEqual([second, second]);
});

test('WG5 delayed placement follows the retained work page and retires on deletion', async ({ page }) => {
  const { original } = await imagePage(page, [0], { delayed: true });
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('Completed 0');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('second');
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publishImages()));
  await expect(page.locator('.generated-images')).toHaveCount(0);
  await expect(page.locator('.output-image')).toHaveCount(0);
  await page.locator('.work-pages').getByText('2').click();
  await expect(page.locator('.output-image img')).toHaveAttribute('src', original);
  await page.locator('.work-pages').getByText('2').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(page.locator('.output-image')).toHaveCount(0);
  await page.locator('.gallery-entry').click();
  const tile = page.locator('.gallery-tile img');
  await expect(tile).toBeVisible();
  await expect(tile).not.toHaveAttribute('src', original);
});

test('WG5 missing receipt leaves completion text and separate image access', async ({ page }) => {
  const { original } = await imagePage(page, [0], { invalid: true });
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('Completed 0');
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile img')).toHaveAttribute('src', original);
  await expect(page.locator('.mixed-output')).toHaveCount(0);
});


test('WG5 shares refresh behind a held inline read and drains remaining images', async ({ page }) => {
  const { pty } = await imagePage(page, [0, 1, 2, 3], { delayed: true });
  await page.evaluate(id => {
    const session = window.__nativeFixture.sessions.get(id);
    session.imageReadGate = new Promise(resolve => { session.releaseImage = resolve; });
    const probe = window.pagesTest;
    probe.lists = session.imageLists;
    return probe.send(probe.publishImages());
  }, pty);
  await expect.poll(() => page.evaluate(() => window.pagesTest.reads.length)).toBe(1);
  const result = await page.evaluate(id => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.session) fiber = fiber.return;
    const { images } = fiber.memoizedProps.session.control;
    const session = window.__nativeFixture.sessions.get(id);
    const first = images.refresh();
    const shared = first === images.refresh();
    const queued = session.imageLists === window.pagesTest.lists;
    session.releaseImage();
    return { shared, queued };
  }, pty);
  expect(result).toEqual({ shared: true, queued: true });
  await expect(page.locator('.mixed-output figure img')).toHaveCount(4);
  expect(await page.evaluate(id => {
    const { reads, peak, lists } = window.pagesTest;
    return [peak, reads.length, new Set(reads).size, window.__nativeFixture.sessions.get(id).imageLists - lists];
  }, pty)).toEqual([1, 3, 3, 1]);
});

for (const search of ['closed', 'empty', 'no match']) test(`mixed output keeps following through staggered previews with search ${search}`, async ({ page }) => {
  await imagePage(page, [0, 1, 2]);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('figure img')).toHaveCount(3);
  const input = page.locator('.runner-log-search input');
  if (search !== 'closed') {
    await mixed.press('Control+f');
    await expect(input).toBeVisible();
    if (search === 'no match') await input.fill('absent-needle');
  }
  const gap = () => mixed.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
  await mixed.evaluate(node => {
    node.querySelector('figure').style.height = '900px';
  });
  await expect.poll(gap).toBeLessThan(2);
  if (search === 'no match') {
    // No scroll followed this gesture. Its intent must expire before a late resize.
    await mixed.dispatchEvent('wheel', { deltaY: -100 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  await mixed.evaluate(node => {
    const figures = node.querySelectorAll('figure');
    figures[0].style.height = '750px';
    // Resolve the first change before the second preview is ready in the same frame.
    void node.scrollHeight;
    figures[2].style.height = '330px';
  });
  await expect.poll(gap).toBeLessThan(2);
  await page.evaluate(() => window.pagesTest.send('continued progress\r\n'.repeat(30)));
  await expect(mixed).toContainText('continued progress');
  await expect.poll(gap).toBeLessThan(2);
  if (search !== 'closed') {
    await input.fill('Completed');
    await input.press('Enter');
    await expect.poll(gap).toBeGreaterThan(100);
    const position = await mixed.evaluate(node => node.scrollTop);
    await mixed.evaluate(node => node.querySelectorAll('figure')[2].style.height = '550px');
    await page.evaluate(() => window.pagesTest.send('after navigation\r\n'));
    await expect(mixed).toContainText('after navigation');
    await input.press('Escape');
    await expect(input).toBeHidden();
    expect(await mixed.evaluate(node => node.scrollTop)).toBeCloseTo(position, 0);
    await mixed.press('End');
    await expect.poll(gap).toBeLessThan(2);
  }
  await mixed.press('Home');
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await mixed.evaluate(node => node.querySelector('figure').style.removeProperty('height'));
  await page.evaluate(() => window.pagesTest.send('while reading history\r\n'));
  await expect(mixed).toContainText('while reading history');
  expect(await mixed.evaluate(node => node.scrollTop)).toBe(0);
});

test('WG2 scroll restores verified Markdown under shared encoded pressure', async ({ page }) => {
  const expressions = Array.from({ length: 26 }, (_, i) => `![result ${i}](C:/result-${i}.png)`);
  const markdown = expressions.join('\n\n');
  const references = expressions.flatMap((expr, i) => occurrences(markdown, expr, i));
  const { pty } = await imagePage(page, [null], { markdown, references, delayed: true, inventorySize: expressions.length + 1 });
  const slots = page.locator('.output-message .output-image');
  const bytes = await page.evaluate(async id => {
    // Generate one high-entropy PNG locally. Each verified inventory identity
    // requires its own Blob even though the fixture reuses the transport buffer.
    const canvas = document.createElement('canvas');
    const side = canvas.width = canvas.height = 1792;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(side, side);
    for (let i = 0; i < pixels.data.length; i += 65536)
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    const data = new Uint8Array(await png.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const sha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    const images = session.images.map(image => ({ ...image, width: side, height: side, sha256, byteLength: data.length }));
    const live = new Map(), reads = [], times = [];
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob.size === data.length) live.set(url, blob.size);
      return url;
    };
    URL.revokeObjectURL = url => { live.delete(url); revoke(url); };
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (name, args) => {
      if (name !== 'runner_image_read' || args.id !== id) return invoke(name, args);
      reads.push(args.imageId);
      times.push(performance.now());
      const image = images.find(i => i.imageId === args.imageId);
      return { image, bytes: data };
    };
    window.pressure = { live, reads, times, images };
    session.images = images;
    fixture.notify(id, 'generated_images.changed', { images, incomplete: null });
    return data.length;
  }, pty);
  expect(bytes).toBeLessThanOrEqual(16 * 1024 ** 2);
  await expect(page.locator('.gallery-entry')).toHaveText(String(expressions.length + 1));
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publishImages()));
  await expect(slots).toHaveCount(expressions.length);
  const inspect = async index => {
    const slot = slots.nth(index);
    await slot.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await expect(slot.locator('img')).toHaveJSProperty('naturalWidth', 1792);
    return slot.locator('img').getAttribute('src');
  };
  const usage = () => page.evaluate(() => {
    const { live, reads } = window.pressure;
    return { count: live.size, bytes: [...live.values()].reduce((a, b) => a + b, 0),
      reads: reads.length, heap: performance.memory?.usedJSHeapSize };
  });
  const first = await inspect(0);
  for (let i = 1; i < 10; i++) await inspect(i);
  const warm = await usage();
  expect(warm.count).toBeGreaterThan(8);
  expect(warm.bytes).toBeGreaterThan(64 * 1024 ** 2);
  expect(warm.bytes).toBeLessThan(256 * 1024 ** 2);
  expect(warm.reads).toBe(warm.count);
  expect(await page.evaluate(url => window.pressure.live.has(url), first)).toBe(true);
  for (let i = 10; i < expressions.length; i++) await inspect(i);
  const full = await usage();
  expect(full.reads * bytes).toBeGreaterThan(256 * 1024 ** 2);
  expect(full.bytes).toBeLessThanOrEqual(256 * 1024 ** 2);
  expect(full.bytes + bytes).toBeGreaterThan(256 * 1024 ** 2);
  expect(await page.evaluate(url => window.pressure.live.has(url), first)).toBe(false);
  const restored = await inspect(0);
  expect(restored).not.toBe(first);
  const evidence = await page.evaluate(() => {
    const { reads, times, images } = window.pressure;
    const id = images[0].imageId;
    return { unique: new Set(reads).size, firstReads: reads.filter(key => key === id).length,
      restoreMs: performance.now() - times[reads.lastIndexOf(id)] };
  });
  console.log('WG2 encoded', { bytes, warm, full, evidence });
  expect(evidence.firstReads).toBe(2);
  expect(evidence.unique).toBe(expressions.length);
  await expect(slots).toHaveCount(expressions.length);
  await slots.first().locator('button').click();
  await expect(page.locator('.focused-image-viewport img')).toHaveAttribute('src', restored);
  await page.evaluate(() => document.querySelector('.mixed-output').scrollTop = 1e7);
  await expect(slots.last().locator('img')).toHaveJSProperty('naturalWidth', 1792);
  await expect(page.locator('.focused-image-viewport img')).toHaveAttribute('src', restored);
  await page.keyboard.press('Escape');
  await create(page);
  await expect(page.locator('.gallery-entry')).toHaveText(String(expressions.length + 1));
  await page.locator('.runner-row .nav-row').first().click();
  await expect(page.locator('.gallery-entry')).toHaveText(String(expressions.length + 1));
  await expect(slots).toHaveCount(expressions.length);
  await inspect(0);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  for (let i = 0; i < 2; i++) {
    await page.locator('.work-pages').getByText('2', { exact: true }).click();
    await expect(slots).toHaveCount(expressions.length);
    await inspect(0);
    await inspect(25);
    if (!i) await page.locator('.work-pages').getByText('1', { exact: true }).click();
  }
  await inspect(0);
  const settled = await usage();
  await inspect(0);
  expect((await usage()).reads).toBe(settled.reads);
  // Count raw transfers without creating a second, encoded 300+ MiB test document.
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const stats = window.pressure.exported = { images: 0, bytes: 0 };
    bridge.invoke = async (name, args, options) => {
      if (name === 'message_begin') { stats.start = performance.now(); return 1; }
      if (name === 'message_append') {
        if (options.headers.has('x-image')) { stats.images++; stats.bytes += args.byteLength; }
        return;
      }
      if (name === 'message_finish') {
        stats.ms = performance.now() - stats.start;
        stats.commit = args.commit;
        return;
      }
      return invoke(name, args, options);
    };
  });
  await page.locator('.mixed-output[aria-hidden=false] .message-footer button').first().evaluate(el => el.click());
  await expect.poll(() => page.evaluate(() => window.pressure.exported.commit), { timeout: 30000 }).toBe(true);
  const exported = await page.evaluate(() => window.pressure.exported);
  console.log('Export binary transfers', exported);
  expect(exported.images).toBe(expressions.length);
  expect(exported.bytes).toBe(bytes * expressions.length);
  expect((await usage()).bytes).toBeLessThanOrEqual(256 * 1024 ** 2);
  await page.evaluate(id => window.__nativeFixture.notify(id, 'generated_images.changed',
    { images: [], incomplete: null }), pty);
  await expect.poll(async () => (await usage()).bytes).toBe(0);
});

for (const mode of ['direct', 'issue']) test('WG2 ' + mode + ' placements share one verified resource through exit', async ({ page }) => {
  const expression = '![shared](C:/shared.png)';
  const markdown = expression + '\n\n' + expression;
  const { pty, original } = await imagePage(page, [null, 0], {
    [mode]: true, markdown, references: occurrences(markdown, expression, 0),
  });
  const urls = () => page.locator('.mixed-output img').evaluateAll(nodes => nodes.map(node => node.src));
  await expect.poll(urls).toEqual([original, original, original]);
  await page.evaluate(({ pty, interrupted }) => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(pty).control.state = 'disconnected';
    fixture.publish(pty);
    fixture.exit(pty, interrupted ? 23 : 0);
  }, { pty, interrupted: mode === 'issue' });
  await expect.poll(urls).toEqual([original, original, original]);
  await page.locator('figure button').click();
  await expect(page.locator('.focused-image-viewport img')).toHaveAttribute('src', original);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(0);
});

test('WG2 live owners share capacity, release overflow and preserve a stopped last copy', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { RunnerImages, imagePlacement } = await import('/src/hub/runnerImages.ts');
    const { Preview } = await import('/src/hub/runnerImageCache.ts');
    const MiB = 1024 ** 2;
    const bytes = new Uint8Array(16 * MiB);
    const images = Array.from({ length: 10 }, (_, i) => ({
      imageId: String(i).padStart(32, '0'), sourceSequence: i, source: 'codex.imageGeneration', outputIndex: 0,
      byteLength: bytes.length, width: 2, height: 1, sha256: 'a'.repeat(64), mimeType: 'image/png',
    }));
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const reads = [];
    // Synthetic maximum-size transfers exercise accounting only. No decoding.
    bridge.invoke = async (name, args) => {
      if (name !== 'runner_image_read') return invoke(name, args);
      reads.push([args.id, args.imageId]);
      return { image: images.find(image => image.imageId === args.imageId), bytes };
    };
    const open = id => {
      const owner = new RunnerImages(() => {});
      owner.start(id);
      owner.observe(true, true, false);
      owner.receive({ images, incomplete: null });
      const contents = images.map(image => ({ kind: 'generated_image', contentId: image.imageId }));
      const drops = contents.map(content => owner.place(content));
      const leave = owner.mount();
      const hides = images.map(image => owner.show(image.imageId));
      return { owner, contents, drops, leave, hides, count: () => images.filter(image => owner.resource(image.imageId)?.url).length };
    };
    const drain = async (...tabs) => {
      for (let i = 0; i < 100 && tabs.some(tab => tab.owner.busy); i++) await Promise.resolve();
      if (tabs.some(tab => tab.owner.busy)) throw Error('read loop');
    };
    const a = open('a'), b = open('b');
    await drain(a, b);
    const overflow = [a.count(), b.count(), reads.length];
    const sameId = images[0].imageId;
    const original = a.owner.resource(sameId).url;
    const isolated = original !== b.owner.resource(sameId).url;
    const unpin = a.owner.resource(sameId).preview.pin();
    a.leave();
    const reduced = [a.count(), b.count(), a.owner.resource(sameId).url === original];
    unpin();
    a.owner.stop();
    const last = imagePlacement(a.contents[0]).resource;
    const c = open('c');
    await drain(b, c);
    const retained = last.url === original;
    for (const tab of [a, b, c]) {
      tab.hides.forEach(hide => hide());
      tab.drops.forEach(drop => drop());
      tab.owner.stop();
    }
    const released = !last.url;
    const big = new Preview(() => 'required', () => {});
    const part = new Blob([bytes]);
    big.publish(new Blob(Array(17).fill(part)));
    const oversized = big.size / MiB;
    big.live = () => 'offscreen';
    const hide = big.pin();
    hide();
    return { overflow, isolated, reduced, retained, released, oversized, after: big.size, reads: reads.length };
  });
  expect(result).toEqual({ overflow: [10, 10, 20], isolated: true, reduced: [6, 10, true],
    retained: true, released: true, oversized: 272, after: 0, reads: 30 });
});

test('Claude Pure Direct message footer confirms copy and reports failure', async ({ page }) => {
  const markdown = '## 안녕하세요 🌐\n\n**details**\n\n~~~\nok()\n~~~';
  const { pty } = await imagePage(page, [null], { direct: 'pure', delayed: true, markdown });
  await recordMessages(page);
  await page.evaluate(async id => {
    const session = window.__nativeFixture.sessions.get(id);
    session.control.observation.selection.agent_id = 'claude';
    await window.__nativeFixture.publish(id);
    await window.pagesTest.send(window.pagesTest.publishImages());
  }, pty);
  const copy = page.getByRole('button', { name: 'Copy message' });
  await expect(copy).toBeVisible();
  const path = copy.locator('path');
  const original = await path.getAttribute('d');
  await copy.click();
  await expect(path).not.toHaveAttribute('d', original);
  expect(await page.evaluate(() => window.exportsTest.drafts[0].markdown)).toBe(markdown);
  await expect(path).toHaveAttribute('d', original);
  await page.evaluate(() => window.exportsTest.fail = true);
  await copy.click();
  await expect(page.locator('.message-footer')).toContainText('Couldn’t copy');
  await page.evaluate(async () => (await import('/src/hub/i18n.ts')).initializeHubLanguage('ko'));
  await expect(page.locator('.message-footer button').first()).toHaveAttribute('title', '메시지 복사');
  await page.getByRole('button', { name: '메시지 저장' }).click();
  const menu = page.locator('.message-save-menu');
  await expect(menu.locator('button')).toHaveText([
    'Markdown으로 저장.md · 원문과 이미지 경로', '서식 포함 문서로 저장.html · 이미지 포함, 파일 1개',
  ]);
  const box = await menu.boundingBox(), reader = await page.locator('.mixed-output').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(reader.y);
  expect(box.y + box.height).toBeLessThanOrEqual(reader.y + reader.height);
  await page.keyboard.press('Escape');
});

test('WG2 empty sessions do not create preview work', async ({ page }) => {
  await page.addInitScript(() => {
    window.emptyImages = { reads: 0, observers: 0, urls: 0 };
    const observe = IntersectionObserver.prototype.observe;
    IntersectionObserver.prototype.observe = function (node) {
      if (node.matches('.output-image')) window.emptyImages.observers++;
      return observe.call(this, node);
    };
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob.type?.startsWith('image/')) window.emptyImages.urls++;
      return create(blob);
    };
  });
  await imagePage(page, [null], { markdown: '# Plain message\n\nNo images.' });
  await expect(page.locator('.output-message h1')).toHaveText('Plain message');
  await page.evaluate(() => window.pagesTest.send('normal output\r\n'.repeat(40)));
  await expect(page.locator('.mixed-output')).toContainText('normal output');
  expect(await page.evaluate(() => ({ ...window.emptyImages, reads: window.pagesTest.reads.length })))
    .toEqual({ reads: 0, observers: 0, urls: 0 });
});

test('WG2 gallery reuses bytes across tabs', async ({ page }) => {
  const fixture = generatedFixture();
  fixture.generatedImages = Array.from({ length: 10 }, (_, index) =>
    ({ ...fixture.generatedImages[0], sourceSequence: index + 1 }));
  await transport(page, undefined, fixture);
  await configure(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.tabReads = [];
    bridge.invoke = (name, args) => {
      if (name === 'runner_image_read') window.tabReads.push([args.id, args.imageId]);
      return invoke(name, args);
    };
  });
  const tiles = page.locator('.gallery-tile');
  const browse = async () => {
    await page.locator('.gallery-entry').click();
    await expect(tiles).toHaveCount(10);
    for (const tile of await tiles.all()) {
      await tile.scrollIntoViewIfNeeded();
      await expect(tile.locator('img')).toHaveJSProperty('naturalWidth', 2);
    }
    await page.keyboard.press('Escape');
  };
  for (let i = 0; i < 2; i++) {
    await create(page);
    await browse();
  }
  for (let i = 0; i < 4; i++) {
    await page.locator('.runner-row .nav-row').nth(i % 2).click();
    await browse();
  }
  const reads = await page.evaluate(() => window.tabReads);
  expect(reads.length).toBe(20);
  expect(new Set(reads.map(([tab]) => tab)).size).toBe(2);
});

test('WG2 keeps ten previews, follows output and discards retired URLs', async ({ page }) => {
  await trackRevocations(page);
  const { pty, original } = await imagePage(page, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('figure')).toHaveCount(10);
  await mixed.press('Home');
  await expect(mixed.locator('figure img').first()).toHaveAttribute('src', original);
  await mixed.press('End');
  await expect(mixed.locator('img')).toHaveCount(10);
  await expect(mixed).not.toContainText('Image released from memory');
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(9);
  expect(await page.evaluate(() => window.pagesTest.peak)).toBe(1);
  expect(await page.evaluate(url => window.revoked.includes(url), original)).toBe(false);
  const urls = await mixed.locator('img').evaluateAll(imgs => imgs.map(img => img.src));
  const bottom = () => mixed.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight);
  await expect.poll(bottom).toBeLessThan(2);
  await mixed.press('Home');
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await page.evaluate(() => window.pagesTest.send('more\r\n'.repeat(30)));
  await expect(mixed).toContainText('more');
  expect(await bottom()).toBeGreaterThan(100);
  await page.locator('.runner-log-latest').click();
  await expect.poll(bottom).toBeLessThan(2);
  await page.evaluate(id => {
    window.__nativeFixture.sessions.get(id).control.generatedImagesSupported = false;
    return window.__nativeFixture.publish(id);
  }, pty);
  await expect(mixed.locator('img')).toHaveCount(0);
  expect(await page.evaluate(list => list.every(url => window.revoked.includes(url)), urls)).toBe(true);
});


test('WG5 waits for inventory and shares pending reads across tab switches and invalidation', async ({ page }) => {
  const { pty, original } = await imagePage(page, [0]);
  const photo = page.locator('.output-image img');
  await expect(photo).toHaveAttribute('src', original);
  await page.evaluate(id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.imageReadGate = new Promise(resolve => { session.releaseImage = resolve; });
    fixture.notify(id, 'generated_images.changed', { images: [], incomplete: null });
    window.pagesTest.inventory = () =>
      fixture.notify(id, 'generated_images.changed', { images: session.images, incomplete: null });
  }, pty);
  await expect(photo).toHaveCount(0);
  await expect(page.locator('.output-image')).toContainText('Waiting');
  await page.evaluate(() => window.pagesTest.inventory());
  await expect(page.locator('.output-image')).toContainText(/verifying/i);
  await create(page);
  await page.locator('.gallery-entry').click();
  const independent = page.locator('.gallery-tile img').first();
  await expect(independent).toBeVisible();
  const other = await independent.getAttribute('src');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.pagesTest.inventory());
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.locator('.generated-images')).toHaveCount(0);
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).releaseImage(), pty);
  await expect(photo).toBeVisible();
  await expect(photo).not.toHaveAttribute('src', original);
  await expect(photo).not.toHaveAttribute('src', other);
  expect(await page.evaluate(() => window.pagesTest.reads.length)).toBe(1);
});


test('WG4 consumes producer packets across split OSC and Unicode boundaries', async ({ page }) => {
  await setup(page, false, false, false, true);
  const result = await page.evaluate(async ({ events, pty }) => {
    const fixture = window.pagesTest;
    fixture.events.push(...events, ...events.slice(1),
      ...events.slice(1).map((event, i) => ({ ...event, sequence: i + 4 })));
    await fixture.send(pty, true);
    const view = fixture.pages.mixed();
    return [fixture.requests[0].types, view?.blocks.length, view?.blocks[0].content.text];
  }, producer);
  expect(result).toEqual([['log', 'work', 'content'], 1, producer.events.slice(1).map(e => e.text).join('')]);
});

for (const variant of ['valid', 'wrong workload', 'missing body line', 'changed body line']) {
  test('late work binding for ' + variant, async ({ page }) => {
    await setup(page, false, false, false, true);
    const result = await page.evaluate(async ({ fixture: { pty, events }, variant }) => {
      const { events: delivered, pages, send, frame } = window.pagesTest;
      const [work, ...parts] = events;
      if (variant === 'wrong workload') work.page.task_workload_id = 'another';
      if (variant === 'missing body line') pty = pty.replace('<script>42</script>\r\n', '');
      if (variant === 'changed body line') pty = pty.replace('<script>42</script>', '<script>43</script>');
      delivered.push(...parts.map((event, i) => ({ ...event, sequence: i + 1 })));
      await send(pty);
      const before = !!pages.mixed();
      delivered.push({ ...work, sequence: delivered.length + 1 });
      await send(frame('work_ready', { presentation_stream_id: 'stream', sequence: delivered.length }));
      return [before, !!pages.mixed()];
    }, { variant, fixture: producer });
    expect(result).toEqual([false, variant === 'valid']);
  });
}

test('page Markdown rebuilds after eviction or receipt replacement', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { PageContent } = await import('/src/hub/pageContent.ts');
    const { markdown } = await import('/src/hub/agentImageReferences.ts');
    const owner = new PageContent();
    const source = { key: 'body', acceptance: 1, start: 0, final: true, page: {} };
    const validity = { valid: true };
    const lines = Array.from({ length: 33 }, (_, i) => '# Message ' + i);
    let reads = 0;
    lines.at = function (i) { reads++; return Array.prototype.at.call(this, i); };
    function bind(index, text, guard = validity) {
      owner.witness({ stream_id: 'stream', writer_id: 'writer', batch: 1, index },
        index + 1, 1, guard, source)('work');
      owner.resolve({ stream: 'stream', bindings: new Map([['work', { after: 0, page: {} }]]),
        content: { epoch: 1, take: () => ({ id: 'item' + index, kind: 'agent_message', sequence: 1, text }) } },
      [{ stream: 'stream', boundary: 'work' }]);
    }
    lines.forEach((line, i) => bind(i, line));
    const snapshot = { first: 0, lines };
    const blocks = owner.project(snapshot).blocks;
    reads = 0;
    owner.project(snapshot);
    const repeatedReads = reads;
    owner.project({ ...snapshot });
    const freshSnapshotReads = reads - repeatedReads;
    let lexes = 0;
    const lexer = markdown.lexer;
    markdown.lexer = function (...args) { lexes++; return lexer.apply(this, args); };
    try {
      const original = blocks[0].readMarkdown();
      const reused = original === blocks[0].readMarkdown();
      for (const block of blocks.slice(1)) block.readMarkdown();
      const reconstructed = blocks[0].readMarkdown();
      const afterEviction = lexes;
      const last = lines.length - 1;
      const replacement = { first: 0, lines: [...lines.slice(0, last), '# Replacement'] };
      const newGuard = { valid: true };
      bind(last, replacement.lines[last], newGuard);
      const changed = owner.project(replacement).blocks.at(-1);
      const replacementText = changed.readMarkdown()[0].text;
      newGuard.valid = false;
      const retired = !owner.project(replacement)?.blocks.some(block => block.start === last);
      const surviving = blocks[1].readMarkdown();
      owner.clear();
      const released = surviving !== blocks[1].readMarkdown() && !owner.project(replacement);
      return { freshSnapshotReads, repeatedReads, reused, afterEviction, replacementText, retired, released,
        reconstructed: original !== reconstructed && reconstructed[0].text === 'Message 0' };
    } finally {
      markdown.lexer = lexer;
    }
  });
  expect(result).toEqual({ freshSnapshotReads: 99, repeatedReads: 0, reused: true, afterEviction: 34,
    replacementText: 'Replacement', retired: true, released: true, reconstructed: true });
});

test('WG4 incomplete, wrong and unavailable anchors keep ordinary text', async ({ page }) => {
  await setup(page, false, false, false, true);
  const result = await page.evaluate(async ({ events, pty }) => {
    const fixture = window.pagesTest;
    events[2].anchor.index++;
    fixture.events.push(...events);
    await fixture.send(pty);
    return [!!fixture.pages.mixed(), (await fixture.lines()).join('')];
  }, producer);
  expect(result[0]).toBe(false);
  expect(result[1]).toContain('# Producer');
});


test('WG4 presents inert GFM from a producer receipt, then retires on a gap', async ({ page }) => {
  await setup(page, true, false, false, true);
  await page.evaluate(({ events, pty }) => {
    window.pagesTest.events.push(...events);
    return window.pagesTest.send(pty);
  }, producer);
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('blockquote')).toHaveText('verified');
  await expect(mixed.locator('input')).toBeChecked();
  await expect(mixed.locator('td')).toHaveCount(2);
  await expect(mixed.locator('hr')).toHaveCount(1);
  await expect(mixed.locator('script')).toHaveCount(0);
  await expect(mixed).toContainText('<script>42</script>');
  await page.evaluate(() => {
    const { events, send, frame } = window.pagesTest;
    events.push({ type: 'gap', sequence: events.length + 1 });
    return send(frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length }));
  });
  await expect(mixed).toHaveCount(0);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('<script>42</script>');
});


async function completedAnswer(page, combined, delayed, text = completedMarkdown(!combined)) {
  await setup(page, true, false, false, true);
  if (!combined) {
    expect(text.length).toBe(1296);
    expect(Buffer.byteLength(text)).toBe(1298);
  }
  await page.evaluate(async ({ text, combined, delayed }) => {
    const { stream, events, send, bind, packet, frame } = window.pagesTest;
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const view = window.pagesTest.mounted = fiber.memoizedProps.session.presentation;
    view.resize(86, 25);
    const start = bind(1, 'one') + packet('one', 'begin', { end: false });
    const parts = [];
    const range = (message, index) => {
      const anchor = { stream_id: stream.streamId, writer_id: 'writer', batch: 2, index };
      for (let offset = 0; offset < message.length; offset += 512) {
        const end = Math.min(offset + 512, message.length);
        parts.push({ anchor, execution_id: '1', turn_id: 't', content_id: 'item' + index, kind: 'agent_message',
          type: 'content', text: message.slice(offset, end), start_offset: offset, end_offset: end,
          final_fragment: end === message.length });
      }
      const body = '─'.repeat(60) + '\n\n' + message.replace(/`([^`]+)`/g, '\x1b[36m$1\x1b[0m') + '\n\n';
      const source = { owner: { run_mode: 'task-run', repository_namespace: 'repo', task_number: '1' },
        binding: { task_workload_id: '1' }, publication_identity: 'body' + index,
        start_offset: 0, end_offset: body.replace(/\x1b\[\d+m/g, '').length,
        final_fragment: true, acceptance_sequence: 3297 - Number(combined) + index, journal_sequence: null };
      if (!combined && source.end_offset !== 1356) throw Error('Wrong styled contribution length');
      return frame('range', { ...anchor, source, placed: true, origin: 'live' }) +
        body.replaceAll('\n', '\r\n') + frame('end', anchor);
    };
    const bytes = (combined ? range('Earlier message', 0) : '') + range(text, Number(combined)) +
      frame('commit', { batch: 2, count: combined ? 2 : 1 });
    packet('unused', '', { start: false, end: false });
    const publish = list => {
      for (const part of list) events.push({ ...part, sequence: events.length + 1 });
      return frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length });
    };
    const tail = delayed ? parts.pop() : undefined;
    await send(start + publish([...parts, parts.at(-1)]));
    await view.drained();
    await send(bytes + (delayed ? '\x1b[2A' : ''));
    await view.drained();
    if (tail) {
      await send(publish([tail]));
    }
  }, { text, combined, delayed });
}

test('Agent file menu retains the final answer target on an older page', async ({ page }) => {
  await completedAnswer(page, true, false, '[Final file](D:/final/notes.txt)');
  await trackReferenceFiles(page);
  const reveal = async () => {
    await page.getByRole('button', { name: 'Final file' }).click({ button: 'right' });
    await page.getByRole('menu').locator('[data-context-item=reveal]').click();
  };
  await reveal();
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(packet('one', 'done', { start: false }) + bind(2, 'two') + packet('two', 'next'));
  });
  await page.locator('.work-pages').getByText('2', { exact: true }).click();
  await reveal();
  expect(await page.evaluate(() => window.fileCalls.filter(call => call.action === 'reveal')))
    .toEqual(Array(2).fill({ action: 'reveal', source: { path: 'D:/final/notes.txt', byteLength: 24 } }));
});

for (const scenario of ['combined', 'standalone', 'delayed']) test('completed Task Markdown ' + scenario, async ({ page }) => {
  const combined = scenario === 'combined';
  const delayed = scenario === 'delayed';
  await completedAnswer(page, combined, delayed);
  const mixed = page.locator('.mixed-output');
  const verify = async () => {
    await expect(mixed.locator('strong')).toHaveText(['WG4 Runner is implemented and partially verified.',
      'Authenticated validation remains incomplete.']);
    await expect(mixed.locator('th')).toHaveText(['Execution', 'Observed tokens', 'Outcome']);
    await expect(mixed.locator('tbody tr').first().locator('td')).toHaveCount(3);
    await expect(mixed).not.toContainText('|---|');
    await expect(mixed).not.toContainText('**');
    await expect(mixed.locator('code')).toHaveText(['sample.txt', 'sample_setting']);
    await expect(mixed.locator('tbody')).toContainText('Codex visual processing');
    if (combined) await expect(mixed.locator('article').first()).toHaveText('Earlier message');
    await expect(mixed.locator('.message-footer')).toHaveCount(combined ? 2 : 1);
  };
  await verify();
  if (!delayed) {
    await page.evaluate(async () => {
      const { send, mounted } = window.pagesTest;
      await send('\x1b[2A');
      await mounted.drained();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await verify();
  }
  await page.evaluate(() => window.pagesTest.send('\x1b[2Bthread notice\r\nordinary output\r\n'));
  await expect(mixed).toContainText('ordinary output');
  await page.evaluate(() => window.pagesTest.mounted.resize(53, 17));
  await verify();
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(packet('one', 'done', { start: false }) + bind(2, 'two') + packet('two', 'next'));
  });
  for (const n of ['2', '1', '2']) {
    await page.locator('.work-pages').getByText(n, { exact: true }).click();
    if (n === '2') await verify();
    else await expect(mixed).toHaveCount(0);
  }
  if (combined) {
    await recordMessages(page);
    await page.evaluate(() => window.exportsTest.pause = true);
    await mixed.locator('.message-footer').last().locator('button').first().click();
    await expect.poll(() => page.evaluate(() => window.exportsTest.drafts[0]?.markdown)).toBe(completedMarkdown(false));
    await page.locator('.work-pages').getByText('1', { exact: true }).click();
    await expect(mixed).toHaveCount(0);
    await page.evaluate(() => window.exportsTest.resume());
    await expect.poll(() => page.evaluate(() => window.exportsTest.discarded)).toBe(true);
    await page.locator('.work-pages').getByText('2', { exact: true }).click();
    await verify();
    await expect(mixed.locator('.message-footer [role=status]')).toHaveCount(0);
  }
});

test('completed Markdown status lines remain readable when revisited after resize', async ({ page }) => {
  await completedAnswer(page, false, false);
  const mixed = page.locator('.mixed-output');
  const statuses = mixed.locator('article strong');
  const expected = ['WG4 Runner is implemented and partially verified.', 'Authenticated validation remains incomplete.'];
  await expect(statuses).toHaveText(expected);
  await page.evaluate(async () => {
    const { send, mounted } = window.pagesTest;
    await send('ordinary output\r\n'.repeat(220));
    await mounted.drained();
    mounted.resize(53, 17);
  });
  await expect.poll(() => mixed.evaluate(node => node.scrollTop)).toBeGreaterThan(2000);
  await expect(statuses.first()).not.toBeInViewport();
  await expect(statuses).toHaveText(expected);
  await mixed.press('Control+Home');
  await expect(statuses.first()).toBeInViewport();
  await expect(statuses).toHaveText(expected, { useInnerText: true });
});

async function message(page, delayed = false, physical = 'single', mounted = true, issue = false) {
  await setup(page, mounted, false, false, true);
  await page.evaluate(async ({ delayed, physical, issue }) => {
    const { stream, events, send, bind, packet, frame } = window.pagesTest;
    const parts = ['# Hello 😀', '\n\n**same** 界 \u0060x\u0060\n\n\u0060\u0060\u0060js\nconst a = 3;\n\u0060\u0060\u0060'];
    const plain = parts.join('').replace('\u0060x\u0060', 'x').replaceAll('\n', '\r\n');
    const selector = issue ? { run_mode: 'issue-run', issue_run_id: 'ir-1' } : undefined;
    const start = bind(1, 'one', selector) + packet('one', '\x1b[31msame\x1b[0m', { end: false });
    const anchor = { stream_id: stream.streamId, writer_id: 'writer', batch: 2, index: 0 };
    const source = { owner: { run_mode: 'task-run', repository_namespace: 'repo', task_number: '1' },
      binding: { task_workload_id: '1' }, publication_identity: 'body',
      start_offset: 0, end_offset: 100, final_fragment: true, acceptance_sequence: 1, journal_sequence: null };
    if (issue) Object.assign(source, { owner: { run_mode: 'issue-run' }, binding: { issue_run_id: 'ir-1' },
      publication_identity: 'issue-run-discussion:ir-1:1' });
    const separator = '─'.repeat(60) + '\r\n\r\n';
    const payload = plain + '\r\n\r\n  └ 3s\r\n';
    const extent = (at, text, fields) => frame('range', {
      ...at, source: { ...source, ...fields }, placed: true, origin: 'live',
    }) + text + frame('end', at);
    let range;
    if (physical === 'single') {
      range = extent(anchor, separator + payload, {}) + frame('commit', { batch: 2, count: 1 });
    } else {
      const sameBatch = physical === 'same batch';
      const split = sameBatch || physical === 'complete' ? payload.indexOf('\r\n') + 2 : 0;
      const prefix = separator + payload.slice(0, split);
      const offset = Array.from(prefix).length;
      const first = extent(anchor, prefix, { end_offset: offset, final_fragment: false });
      if (sameBatch) anchor.index++;
      else anchor.batch++;
      const final = extent(anchor, payload.slice(split), {
        start_offset: physical === 'overlap' ? offset - 1 : offset,
        end_offset: Array.from(separator + payload).length,
        publication_identity: physical === 'conflict' ? 'other' : source.publication_identity,
        acceptance_sequence: physical === 'fifo' ? 2 : 1,
      });
      if (sameBatch) {
        range = first + final + frame('commit', { batch: 2, count: 2 });
      } else {
        range = (physical === 'missing' ? separator : first) +
          (physical === 'uncommitted' ? '' : frame('commit', { batch: 2, count: physical === 'missing' ? 0 : 1 })) +
          final + (physical === 'no final commit' ? '' : frame('commit', { batch: 3, count: 1 }));
        packet('unused', '', { start: false, end: false });
      }
    }
    range += 'tail same\r\n';
    const publish = () => {
      let offset = 0;
      for (const text of parts) {
        events.push({ anchor, execution_id: '1', turn_id: 't', content_id: 'item', kind: 'agent_message',
          sequence: events.length + 1, type: 'content', text, start_offset: offset,
          end_offset: offset += Array.from(text).length, final_fragment: text === parts[1] });
      }
      return frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length });
    };
    packet('unused', '', { start: false, end: false });
    window.pagesTest.publish = publish;
    window.pagesTest.range = range;
    await send(start + (delayed ? range : publish()));
  }, { delayed, physical, issue });
}

test('Issue Interpreter answer retains delayed Agent Message Markdown on the bound Issue', async ({ page }) => {
  await message(page, true, 'complete', true, true);
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publish()));
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await expect(mixed.locator('strong')).toHaveText('same');
  await expect(mixed).toContainText('tail same');
});

async function sampleRunnerSwitches(page, tabs) {
  const samples = [];
  for (const index of [1, 0, 1, 0, 1, 0, 1]) {
    await tabs.nth(index).evaluate((tab, index) => {
      tab.addEventListener('click', event => {
        window.switchSample = new Promise(resolve => {
          let selection;
          const read = () => {
            if (tab.getAttribute('aria-current') === 'page') selection ??= performance.now() - event.timeStamp;
            const node = [...document.querySelectorAll(index ? '.xterm-rows' : '.mixed-output')]
              .find(node => node.checkVisibility({ visibilityProperty: true }));
            if (selection === undefined || !node?.textContent.includes(index ? 'ordinary tail' : 'mixed tail')) return;
            observer.disconnect();
            const dom = performance.now() - event.timeStamp;
            requestAnimationFrame(() => resolve({ selection, dom, frame: performance.now() - event.timeStamp,
              reused: !index && node.querySelector('h1') === window.firstMixedRow }));
          };
          const observer = new MutationObserver(read);
          observer.observe(document.querySelector('.shell-body'), { subtree: true, attributes: true, childList: true });
          read();
        });
      }, { capture: true, once: true });
    }, index);
    await tabs.nth(index).click();
    samples.push(await page.evaluate(() => window.switchSample));
  }
  return samples;
}

test('repeated Runner switches expose the selected populated log', async ({ page }) => {
  await message(page);
  await page.evaluate(async () => {
    const { send, range } = window.pagesTest;
    await send(range + '\x1b[36mmixed row\x1b[0m\r\n'.repeat(1200) + 'mixed tail');
  });
  const mixed = page.locator('.mixed-output:visible');
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await expect(mixed).toContainText('mixed tail');
  await create(page);
  const ordinary = await activePty(page);
  await page.evaluate(id => {
    window.__nativeFixture.emit(id, '\x1b[33mordinary row\x1b[0m\r\n'.repeat(1200) + 'ordinary tail');
  }, ordinary);
  await expect(page.locator('.xterm-rows:visible')).toContainText('ordinary tail');
  const tabs = page.locator('.runner-row .nav-row');
  await tabs.first().click();
  await expect(mixed).toContainText('mixed tail');
  await page.evaluate(() => {
    window.firstMixedRow = document.querySelector('.mixed-output h1');
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.session) fiber = fiber.return;
    window.mixedOwner = fiber.memoizedProps.session;
  });
  const active = await sampleRunnerSwitches(page, tabs);
  await page.evaluate(id => window.__nativeFixture.exit(id, 23, undefined, { error: 'Fixture crash' }), ordinary);
  await expect(page.locator('.xterm-rows:visible')).toContainText('ordinary tail');
  const exited = await sampleRunnerSwitches(page, tabs);
  console.log(JSON.stringify({ active, exited }));
  for (const series of [active, exited])
    expect(series.filter((_, index) => index % 2 === 1).every(sample => sample.reused)).toBe(true);

  await tabs.first().click();
  await mixed.press('Home');
  const composer = page.locator('textarea[data-instruction]');
  await composer.fill('Mixed Runner draft');
  await mixed.press('Control+f');
  await page.locator('.runner-log-search input').fill('Hello');
  await tabs.last().click();
  await expect(page.locator('.runner-log-search')).toHaveCount(0);
  await expect(composer).not.toHaveValue('Mixed Runner draft');
  await expect(mixed).toHaveCount(0);
  await expect(page.locator('.mixed-output')).toHaveCount(1);
  await expect(page.locator('.terminal-host')).toHaveCount(1);
  expect(await page.evaluate(() => {
    const { pages, logViewport } = window.mixedOwner.presentation;
    return [pages.listeners.size, pages.frame, !!logViewport.search.changes, !!window.mixedOwner.geometry.fitTimer];
  })).toEqual([0, undefined, false, false]);
  const acks = () => page.evaluate(() => window.__nativeFixture.acknowledgements.length);
  const before = await acks();
  await page.evaluate(() => window.pagesTest.send('\r\nbackground mixed output'));
  await expect.poll(acks).toBeGreaterThan(before);
  await expect(page.locator('.mixed-output')).not.toContainText('background mixed output');
  await tabs.first().click();
  await expect(mixed).toContainText('background mixed output');
  await expect(composer).toHaveValue('Mixed Runner draft');
  await expect(page.locator('.runner-log-search input')).toHaveValue('Hello');
  await expect(page.locator('.runner-log-search input')).not.toBeFocused();
  expect(await mixed.evaluate(node => node.scrollTop)).toBe(0);
  await mixed.press('Escape');
  await mixed.press('End');
  await expect(page.locator('.runner-log-latest')).toHaveCount(0);
  await tabs.last().click();
  await page.evaluate(() => window.pagesTest.send('\r\nlatest while away'));
  await tabs.first().click();
  await expect(mixed).toContainText('latest while away');
  await expect.poll(() => mixed.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(2);

  await tabs.last().click();
  await create(page);
  expect(await page.evaluate(() => window.firstMixedRow.isConnected)).toBe(false);
  await expect(page.locator('.mixed-output')).toHaveCount(0);
  await tabs.first().click();
  await expect(mixed).toContainText('latest while away');
  await tabs.last().click();
  await expect(page.locator('.mixed-output')).toHaveCount(1);
  await tabAction(page.locator('.runner-row').first(), 'close');
  const dialog = page.locator('.tab-close-dialog');
  if (await dialog.isVisible()) await dialog.locator('.tab-close-actions button').last().click();
  await expect(page.locator('.runner-row')).toHaveCount(2);
  await expect(page.locator('.mixed-output')).toHaveCount(0);
});

// Reads the rows once the first frame after the click has been painted.
async function firstFrameRows(page, target) {
  await target.evaluate(node => node.addEventListener('click', () => {
    window.firstFrame = new Promise(resolve => requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => resolve([...document.querySelectorAll('.terminal-host .xterm-rows')]
        .filter(rows => rows.checkVisibility({ visibilityProperty: true })).map(rows => rows.textContent).join('\n'));
      port2.postMessage(0);
    }));
  }, { capture: true, once: true }));
  await target.click();
  return page.evaluate(() => window.firstFrame);
}

test('a covered or inactive terminal builds no rows and returns with current output', async ({ page }) => {
  await setup(page, true);
  const host = page.locator('.terminal-host'), nav = page.locator('.work-pages');
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    await send(bind(1, 'a') + packet('a', 'archived') + bind(2, 'b') + packet('b', 'before'));
  });
  await nav.getByText('2').click();
  await expect(host.locator('.work-page-output')).toContainText('archived');
  await page.evaluate(() => {
    const rows = document.querySelector('.terminal-host .xterm:not(.work-page-output) .xterm-rows');
    window.rowChanges = 0;
    new MutationObserver(records => { window.rowChanges += records.length; })
      .observe(rows, { subtree: true, childList: true, characterData: true });
  });
  // The intersection report for the cover may still be pending.
  const frames = () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  });
  const emit = async text => {
    const acks = () => page.evaluate(() => window.__nativeFixture.acknowledgements.length);
    const before = await acks();
    await page.evaluate(text => window.pagesTest.send('streamed row\r\n'.repeat(80) + text), text);
    await expect.poll(acks).toBeGreaterThan(before);
    await frames();
  };
  await frames();
  await page.evaluate(() => { window.rowChanges = 0; });
  await emit('covered tail');
  await page.setViewportSize({ width: 1100, height: 720 });
  await emit('\r\nresized tail');
  expect(await page.evaluate(() => window.rowChanges)).toBe(0);
  expect(await firstFrameRows(page, nav.getByText('1'))).toContain('resized tail');
  await expect(page.locator('.runner-log-latest')).toHaveCount(0);
  await emit('\r\nvisible tail');
  await expect(host.locator('.xterm-rows')).toContainText('visible tail');

  await create(page);
  await frames();
  await page.evaluate(() => { window.rowChanges = 0; });
  await emit('\r\ninactive tail');
  expect(await page.evaluate(() => window.rowChanges)).toBe(0);
  expect(await firstFrameRows(page, page.locator('.runner-row .nav-row').first())).toContain('inactive tail');
});

test('terminal selection follows output while visible and after a return', async ({ page }) => {
  await setup(page, true);
  const id = await activePty(page);
  const emit = text => page.evaluate(([id, text]) => window.__nativeFixture.emit(id, text), [id, text]);
  await emit('\r\n'.repeat(40) + 'selected words\r\n' + 'row\r\n'.repeat(4));
  const rows = page.locator('.terminal-host .xterm-rows'), selection = page.locator('.terminal-host .xterm-selection > div');
  await expect(rows).toContainText('selected words');
  await page.evaluate(() => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.session) fiber = fiber.return;
    const terminal = window.selectedTerminal = fiber.memoizedProps.session.terminal;
    const buffer = terminal.buffer.active;
    for (let y = 0; y < buffer.length; y++)
      if (buffer.getLine(y).translateToString(true) === 'selected words') terminal.select(0, y, 8);
  });
  const offset = () => page.evaluate(() => {
    const box = document.querySelector('.terminal-host .xterm-selection > div')?.getBoundingClientRect();
    const row = [...document.querySelectorAll('.terminal-host .xterm-rows > div')]
      .find(node => node.textContent.includes('selected words'))?.getBoundingClientRect();
    return box && row ? Math.round(box.top - row.top) : undefined;
  });
  await expect.poll(offset).toBe(0);
  await emit('row\r\n'.repeat(3));
  await expect.poll(offset).toBe(0);
  await create(page);
  await emit('row\r\n'.repeat(3) + 'after switch');
  await page.locator('.runner-row .nav-row').first().click();
  await expect(rows).toContainText('after switch');
  await expect.poll(offset).toBe(0);
  expect(await page.evaluate(() => window.selectedTerminal.getSelection())).toBe('selected');
  await page.evaluate(() => window.selectedTerminal.clearSelection());
  await expect(selection).toHaveCount(0);
});

test('replacing an inactive Runner releases its parked text log', async ({ page }) => {
  await message(page);
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.range));
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await create(page);
  const other = await activePty(page);
  await expect(mixed).toHaveCount(1);
  await expect(mixed).toBeHidden();
  await page.evaluate(() => {
    window.__nativeFixture.exit(window.pagesTest.pty, 23, undefined, { error: 'Fixture crash' });
  });
  await tabAction(page.locator('.runner-row').first(), 'recover');
  await expect(mixed).toHaveCount(0);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText(other + ':');
  await expect(page.locator('.runner-row')).toHaveCount(2);
});

test('WG4 committed message replaces only its exact body and survives rotation', async ({ page, context }) => {
  await message(page);
  await expect.poll(() => page.evaluate(() => window.pagesTest.requests.at(-1)?.operation)).toBe('presentation.read');
  const mixed = page.locator('.mixed-output');
  await expect(mixed).toHaveCount(0);
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.range));
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await expect(mixed.locator('strong')).toHaveText('same');
  await expect(mixed.locator('pre .preview-token-keyword')).toHaveCSS('color', 'rgb(101, 54, 160)');
  await expect(mixed).toContainText('└ 3s');
  await expect(mixed).not.toContainText('**same**');
  await expect(mixed.locator('.terminal-line span').first()).toHaveCSS('color', 'rgb(168, 36, 53)');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
  });
  await mixed.locator('.code-copy').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('const a = 3;');
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-completion-url').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  await page.locator('.runner-log-viewport > .work-url-bookmark').click();
  await expect(page.locator('.work-url-dialog[open] input')).toBeFocused();
  await page.keyboard.press('Escape');
  await mixed.press('Control+f');
  const query = page.locator('.runner-log-search input');
  await query.fill('SAME');
  await page.locator('.log-search-controls button', { hasText: 'Aa' }).click();
  await expect(page.locator('.runner-log-search output')).not.toContainText('3');
  await query.press('Escape');
  await mixed.locator('strong').dblclick();
  const selected = await page.evaluate(() => window.getSelection().toString());
  expect(selected.trim()).toBe('same');
  await mixed.press('Control+f');
  await expect(query).toHaveValue(selected);
  await query.fill('same');
  await expect(page.locator('.runner-log-search output')).toContainText('3');
  await page.locator('.log-search-header [aria-pressed]').click();
  await page.locator('.log-search-results button').nth(1).click();
  const activeMatch = () => page.evaluate(() =>
    [...CSS.highlights.get('log-current')][0].startContainer.parentElement.tagName);
  await expect.poll(activeMatch).toBe('STRONG');
  await page.keyboard.press('F3');
  await expect.poll(activeMatch).not.toBe('STRONG');
  await page.keyboard.press('Escape');
  const strong = mixed.locator('strong');
  await strong.dblclick();
  const dragged = await page.evaluate(() => window.getSelection().toString());
  expect(dragged.trim()).toBe('same');
  await page.evaluate(() => document.addEventListener('dragstart', event => {
    window.pageDrag = [event.dataTransfer.getData('text/plain'), event.dataTransfer.effectAllowed];
  }, { once: true }));
  const rect = await strong.boundingBox();
  await page.mouse.move(rect.x + 4, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 25, { steps: 18 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.pageDrag)).toEqual([dragged, 'copy']);
  await mixed.press('Control+a');
  await mixed.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('tail same');
  await page.evaluate(() => window.pagesTest.send('row\r\n'.repeat(80) + 'bottom'));
  await expect(mixed).toContainText('bottom');
  await page.setViewportSize({ width: 1050, height: 690 });
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await mixed.press('Home');
  await expect(mixed.locator('h1')).toBeInViewport();
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await page.locator('.runner-log-latest').click();
  await expect(page.locator('.runner-log-latest')).toHaveCount(0);
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await expect(mixed).toHaveCount(0);
  await page.locator('.work-pages').getByText('2').click();
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await page.setViewportSize({ width: 930, height: 600 });
  await expect(mixed.locator('strong')).toHaveText('same');
  await page.locator('.work-pages').getByText('2').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(mixed).toHaveCount(0);
});

test('WG4 delayed Markdown spans committed publication ranges on the original work page', async ({ page }) => {
  await message(page, true, 'complete');
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('tail same');
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publish()));
  const mixed = page.locator('.mixed-output');
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
  await expect(mixed.locator('strong')).toHaveText('same');
  await expect(mixed).toContainText('└ 3s');
  await expect(mixed).toContainText('tail same');
  await expect(mixed).not.toContainText('# Hello');
  await expect(mixed).not.toContainText('**same**');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(2, 'two') + packet('two', 'second'));
  });
  await expect(mixed).toHaveCount(0);
  await page.locator('.work-pages').getByText('2').click();
  await expect(mixed.locator('h1')).toHaveText('Hello 😀');
});

test('replacement retains a verified Markdown block and rejects a different Task identity', async ({ page }) => {
  await message(page, false, 'same batch', false);
  const result = await page.evaluate(async () => {
    const { pages, control, send, range, settle, restart, lines } = window.pagesTest;
    const { RunnerImages } = await import('/src/hub/runnerImages.ts');
    control.images = new RunnerImages(() => {});
    const reference = { version: 1, family: 'task-run', repository_namespace: 'repo',
      task_number: '1', task_workload_id: '1' };
    control.recovery = { saved: { reference } };
    pages.bind(control, undefined, false, () => {});
    await send(range, true);
    settle(1, 'suspended', { terminal: false });
    if (!pages.mixed()) throw Error('Missing initial verified content');
    const original = pages.mixed().blocks[0].content;
    restart({ reference });
    await send('Recovery progress\r\n');
    pages.missingPrefix();
    const retained = pages.liveCoverageLimited && pages.mixed().blocks[0].content === original;
    restart({ reference: { ...reference, repository_namespace: 'different' } });
    await send('New prompt\r\n');
    const prompt = await lines();
    pages.select(1);
    return { retained, prompt, count: pages.count, history: pages.mixed()?.blocks[0].content === original };
  });
  expect(result).toEqual({ retained: true, prompt: ['New prompt'], count: 2, history: true });
});

test('open, uncommitted and delayed ranges survive reflow and still detect identical writes', async ({ page }) => {
  await message(page, false, 'same batch', false);
  const result = await page.evaluate(async () => {
    const { send, range, pages, presentation, terminal } = window.pagesTest;
    presentation.resize(60, 30);
    const open = range.indexOf('─') + 52;
    const commit = range.lastIndexOf('\x1b]6975;');
    await send(range.slice(0, open));
    presentation.resize(36, 30);
    await send(range.slice(open, commit));
    const continued = terminal.buffer.normal.getLine(2)?.translateToString(true);
    presentation.resize(72, 31);
    await send(range.slice(commit));
    const heading = () => pages.mixed()?.blocks[0].content.text;
    const first = heading();
    presentation.resize(31, 30);
    const wrapped = heading();
    const buffer = terminal.buffer.normal;
    const row = Array.from({ length: terminal.rows }, (_, y) => buffer.getLine(y))
      .findIndex(line => line?.isWrapped && line.translateToString(true).startsWith('─'));
    await send('\x1b[' + (row + 1) + ';1H─');
    return { first, wrapped, row, continued, after: heading() };
  });
  expect(result.continued).toBe('─'.repeat(24));
  expect(result.first).toContain('Hello 😀');
  expect(result.wrapped).toBe(result.first);
  expect(result.row).toBeGreaterThan(0);
  expect(result.after).toBeUndefined();
});

test('a delayed content event still resolves after the capture crosses a wrapped line', async ({ page }) => {
  await message(page, true, 'complete', false);
  const text = await page.evaluate(async () => {
    const { pages, presentation, send, publish } = window.pagesTest;
    presentation.resize(27, 9);
    await send('tool\r\n');
    presentation.resize(84, 26);
    await send(publish());
    return pages.mixed()?.blocks[0].content.text;
  });
  expect(text).toContain('Hello 😀');
});

test('WG4 uses the final index for multiple ranges committed together', async ({ page }) => {
  await message(page, false, 'same batch', false);
  const blocks = await page.evaluate(async () => {
    const { send, range, pages } = window.pagesTest;
    await send(range, true);
    return pages.mixed()?.blocks.map(block => block.content.text);
  });
  expect(blocks).toEqual([expect.stringContaining('Hello 😀\n\n**same** 界')]);
});

for (const fault of ['missing', 'conflict', 'fifo', 'overlap', 'uncommitted', 'no final commit']) {
  test('WG4 keeps an independently matching final body ordinary for ' + fault, async ({ page }) => {
    await message(page, true, fault, false);
    const result = await page.evaluate(async () => {
      const { send, publish, pages, lines } = window.pagesTest;
      await send(publish());
      return { rich: !!pages.mixed(), text: (await lines()).join('\n') };
    });
    expect(result.rich).toBe(false);
    expect(result.text).toContain('# Hello');
    expect(result.text).toContain('**same**');
    expect(result.text).toContain('tail same');
  });
}

test('WG4 earlier range rewrite retires the complete message', async ({ page }) => {
  await message(page, false, 'complete');
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.range));
  await expect(page.locator('.mixed-output h1')).toHaveText('Hello 😀');
  await page.evaluate(() => window.pagesTest.send('\x1b[4;1H#'));
  await expect(page.locator('.mixed-output')).toHaveCount(0);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('# Hello');
});

test('WG4 delayed content binds once', async ({ page }) => {
  await message(page, true);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('tail same');
  await page.evaluate(() => window.pagesTest.send(window.pagesTest.publish()));
  await expect(page.locator('.mixed-output h1')).toHaveCount(1);
  // Even an identical rewrite of a guarded cell invalidates the attribution.
  await page.evaluate(() => window.pagesTest.send('\x1b[4;1H#'));
  await expect(page.locator('.mixed-output')).toHaveCount(0);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('Hello');
});

test('failed commit warns on its unbound page and retains captured output', async ({ page }) => {
  await setup(page, true);
  const nav = page.locator('.work-pages');
  const warning = nav.getByRole('status');
  const rows = page.locator('.terminal-host .xterm-rows');
  await page.evaluate(async () => {
    const { send, packet } = window.pagesTest;
    await send(packet('bad', 'visible output', { bad: true }));
  });
  await expect(rows).toContainText('visible output');
  await expect(warning).toBeVisible();
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    await send(bind(2, 'next') + packet('next', 'independent'));
  });
  await expect(rows).toContainText('independent');
  await expect(warning).toHaveCount(0);
  await nav.getByText('2').click();
  const history = page.locator('.work-page-output .xterm-rows');
  await expect(history).toContainText('visible output');
  await expect(history).toContainText('Terminal history restoration could not be confirmed.');
  await nav.getByText('1').click();
  await expect(rows).toContainText('independent');
});

test('commit still owns attribution, and a new writer scopes the occurrence', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, lines } = window.pagesTest;
    await send(bind(1, 'bad') + packet('bad', 'unsettled', { bad: true }));
    const state = [pages.count, pages.selector(0), await lines()];
    await send((bind(2, 'second') + packet('second', 'new writer', { occurrence: 'bad' }))
      .replaceAll('"writer_id":"writer"', '"writer_id":"replacement"'));
    await send(packet('retired', 'ordinary'));
    return [state, pages.count, pages.selector(0)?.task_number, await lines()];
  });
  expect(result).toEqual([[1, undefined, ['unsettled']], 2, '2', ['new writer', 'ordinary']]);
});

test('rotation keeps visible cells after the retained cursor moves back', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, lines } = window.pagesTest;
    await send(bind(1, 'first') + packet('first', 'one', { end: false }) +
      'two\r\nthree\x1b[A\r' + bind(2, 'second') + packet('second', 'next'));
    pages.select(1);
    return lines();
  });
  expect(result).toEqual(['one', 'two', 'three']);
});

test('mixed page keeps one ordered scroll surface across resize and navigation', async ({ page }) => {
  await setup(page, false, false, true);
  const expected = Array.from({ length: 60 }, (_, i) => 'terminal row ' + i);
  expected[8] = expected[7];
  expected[9] = '';
  await page.evaluate(async rows => {
    const { send, packet, bind, pages } = window.pagesTest;
    const { mount } = await import('/tests/e2e/rich-page.jsx');
    await send(bind(1, 'first') + packet('first', rows.join('\r\n')), true);
    const key = pages.identity(0).key;
    await send(bind(2, 'second') + packet('second', 'live only'));
    pages.select(1);
    mount(window.pagesTest, { key, after: 4, markdown:
      'A **verified** result. ' + 'This description wraps with the reader. '.repeat(10) +
      '\n\n| Check | State |\n| --- | --- |\n| Order | Ready |' });
  }, expected);
  const reader = page.locator('.mixed-reader');
  const card = reader.locator('.preview-markdown');
  const rows = reader.locator('[data-row]');
  const nav = page.locator('.mixed-reader + .work-pages');
  await expect(card.locator('td').last()).toHaveText('Ready');
  const wide = await card.boundingBox();
  await page.setViewportSize({ width: 820, height: 600 });
  await expect.poll(async () => (await card.boundingBox()).height).toBeGreaterThan(wide.height);
  const checkText = async () => {
    await expect(rows.first()).toHaveText(expected[0]);
    const source = await page.evaluate(() => {
      const buffer = window.pagesTest.pages.viewer.terminal.buffer.normal;
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true));
    });
    expect(source.slice(0, expected.length)).toEqual(expected);
    expect(source.slice(expected.length).every(line => !line)).toBe(true);
    expect(await rows.allTextContents()).toEqual(source);
  };
  await checkText();
  const selection = await reader.evaluate(el => {
    const rows = el.querySelectorAll('[data-row]');
    const range = document.createRange();
    range.setStartBefore(rows[4]);
    range.setEndAfter(rows[5]);
    const selected = window.getSelection();
    selected.removeAllRanges();
    selected.addRange(range);
    const text = selected.toString();
    selected.removeAllRanges();
    return text;
  });
  expect(selection).toMatch(/terminal row 4[\s\S]*verified[\s\S]*Ready[\s\S]*terminal row 5/);
  const block = await card.boundingBox();
  const prior = await rows.nth(4).boundingBox();
  expect(prior.y + prior.height).toBeLessThanOrEqual(block.y);
  expect((await rows.nth(5).boundingBox()).y).toBeGreaterThanOrEqual(block.y + block.height);
  await card.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await card.boundingBox()).y).toBeLessThan(block.y);
  await rows.nth(59).scrollIntoViewIfNeeded();
  await expect(rows.nth(59)).toBeInViewport();
  await expect(card).not.toBeInViewport();

  await nav.getByText('1', { exact: true }).click();
  await expect(rows.first()).toHaveText('live only');
  await expect(card).toHaveCount(0);
  await nav.getByText('2', { exact: true }).click();
  await expect(card).toHaveCount(1);
  await checkText();
});

test('bulk history rows match xterm replay through wrap, resize and selection', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { loadHistoryRows } = await import('/src/hub/runnerHistoryRows.ts');
    const { terminal } = window.pagesTest;
    const make = () => new terminal.constructor({ cols: 20, rows: 6, scrollback: 50, allowProposedApi: true });
    const actual = make(), expected = make();
    for (const term of [actual, expected]) term.open(document.body.appendChild(document.createElement('div')));
    const lines = Array.from({ length: 80 }, (_, i) => [
      '\x1b[0m' + 'x'.repeat(19) + '가e\u0301😀界',
      '\x1b[0;1;3;4;38;5;45m' + i + ' 완료 🚀\x1b[0;38;2;2;4;6;48;5;86mRGB',
      '', '\x1b[0;2;7;9;53mwide ' + '가'.repeat(18), '\x1b[0mend'
    ][i % 5]);
    await new Promise(resolve => expected.write('\x1b[?25l' + lines.join('\r\n'), resolve));
    if (!await loadHistoryRows(actual, lines, () => false)) throw Error('Unexpected fallback');
    function compare() {
      for (const term of [actual, expected]) term.selectAll();
      if (actual.getSelection() !== expected.getSelection()) throw Error('Selection mismatch');
      const a = actual.buffer.normal, b = expected.buffer.normal;
      for (const key of ['length', 'baseY', 'viewportY', 'cursorX', 'cursorY'])
        if (a[key] !== b[key]) throw Error('Mismatch ' + key);
      for (let y = 0; y < b.length; y++) {
        const left = a.getLine(y), right = b.getLine(y);
        if (left.isWrapped !== right.isWrapped) throw Error('Wrap mismatch ' + y);
        for (let x = 0; x < expected.cols; x++) {
          const l = left.getCell(x), r = right.getCell(x);
          for (const key of ['getChars', 'getWidth', 'getFgColor', 'getBgColor', 'getFgColorMode',
            'getBgColorMode', 'isBold', 'isDim', 'isItalic', 'isUnderline', 'isInverse', 'isStrikethrough', 'isOverline'])
            if (l[key]() !== r[key]()) throw Error(key + ' mismatch at ' + x + ',' + y);
        }
      }
    }
    compare();
    for (const cols of [32, 15]) {
      actual.resize(cols, 10);
      expected.resize(cols, 10);
      compare();
    }
    const selected = actual.getSelection();
    actual.dispose();
    expected.dispose();
    return selected;
  });
  expect(result).toContain('완료 🚀RGB');
});

test('historical selection and palette survive resize and search', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, presentation, send, bind, packet } = window.pagesTest;
    await send(bind(1, 'a') + packet('a', '\x1b[32mneedle 한글\x1b[0m\r\n' + 'other\r\n'.repeat(64)));
    await send(bind(2, 'b') + packet('b', 'live'));
    pages.select(1);
    const { terminal, logViewport } = pages.viewer;
    terminal.open(document.body.appendChild(document.createElement('div')));
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await paint();
    logViewport.search.open();
    logViewport.search.setQuery('needle');
    const count = logViewport.search.snapshot().resultCount;
    logViewport.search.close();
    terminal.select(0, 0, 11);
    presentation.resize(37, 12);
    const colors = [];
    for (const theme of ['light', 'dark']) {
      presentation.setTheme(theme);
      await paint();
      colors.push(getComputedStyle(terminal.element.querySelector('.xterm-fg-2')).color);
    }
    return { count, text: terminal.getSelection(), colors };
  });
  expect(result).toEqual({ count: 1, text: 'needle 한글', colors: ['rgb(23, 97, 55)', 'rgb(115, 201, 141)'] });
});

test('historical soft wraps reflow at the reader width without replaying the PTY', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, presentation, send, bind, packet, lines } = window.pagesTest;
    const wide = 'x'.repeat(59) + '가' + 'y'.repeat(60);
    await send(bind(1, 'first') + packet('first', '\x1b[32m' + wide + '\x1b[0m'));
    await send(bind(2, 'second') + packet('second', 'later'));
    presentation.resize(35, 11);
    pages.select(1);
    const text = (await lines()).join('');
    const color = pages.viewer.terminal.buffer.normal.getLine(1).getCell(1).getFgColor();
    return { text, wide, color };
  });
  expect(result.text).toBe(result.wide);
  expect(result.color).toBe(2);
});

const scrollbarTest = test.extend({ launchOptions: [{ ignoreDefaultArgs: ['--hide-scrollbars'] }, { scope: 'worker' }] });
test.describe('Runner spacing', () => {

  scrollbarTest('balances pagination and instruction actions', async ({ page }, info) => {
    await setup(page, true, true, false, true, { generatedImages: [], clipboard: true });
    await expect(page.locator('.workspace-context, .gallery-entry')).toHaveCount(0);
    await expect(page.locator('.work-pages')).toBeVisible();
    const input = page.locator('.runner-composer textarea[data-instruction]');
    for (const [width, height] of [[1252, 909], [820, 580], [1600, 1000]]) {
      await page.setViewportSize({ width, height });
      for (const draft of ['', 'short', 'first\nsecond', 'line\n'.repeat(100)]) {
        await input.fill(draft);
        await input.press('Control+End');
        const metrics = await input.evaluate(el => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const pages = rect('.work-pages'), settings = rect('.runner-quick-settings');
          const editor = el.getBoundingClientRect(), send = rect('.instruction-send');
          const log = rect('.runner-log-viewport');
          const track = rect('.terminal-host .xterm-scrollable-element > .scrollbar.vertical');
          return { above: settings.top - pages.bottom, below: rect('.composer').top - settings.bottom,
            right: editor.right - send.right, bottom: editor.bottom - send.bottom,
            gutter: el.offsetWidth - el.clientWidth, overflow: el.scrollHeight > el.clientHeight,
            center: pages.left + pages.width / 2 - (log.left + track.left) / 2 };
        });
        if (!draft || metrics.overflow)
          await page.screenshot({ path: info.outputPath(width + '-' + draft.length + '.png') });
        expect(metrics.center).toBeCloseTo(0, 0);
        expect(metrics.overflow).toBe(draft.length > 100);
        expect(metrics.above).toBeCloseTo(metrics.below, 0);
        expect(metrics.below).toBe(6);
        expect(metrics.right - metrics.gutter).toBeCloseTo(metrics.bottom, 0);
        expect(metrics.bottom).toBe(6);
        if (metrics.overflow && metrics.gutter) {
          const box = await input.boundingBox();
          await page.mouse.click(box.x + box.width - metrics.gutter / 2, box.y + 24);
          await expect.poll(() => input.evaluate(n => n.scrollTop + n.clientHeight < n.scrollHeight - 1)).toBe(true);
        }
      }
    }
    await input.press('Control+End');
    await input.press('Shift+ArrowLeft');
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => command === 'plugin:clipboard-manager|read_text'
        ? 'paste' : invoke(command, args);
    });
    await page.locator('.instruction-actions button').first().click();
    await expect(input).toHaveValue(/linepaste$/);
    await page.locator('.instruction-send').click();
    await expect(input).toHaveValue('');
    await input.press('Control+z');
    await expect(input).toHaveValue(/linepaste$/);
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect(page.locator('.work-pages')).toBeHidden();
    await expect(page.locator('.instruction-actions')).toHaveCSS('right', '24px');
    await page.locator('.runner-row .nav-row').first().click();
    await expect(page.locator('.work-pages')).toBeVisible();
  });
});

test('explicit account and command input leave history while background output stays live', async ({ page }) => {
  await setup(page, true, true);
  const nav = page.locator('.work-pages');
  const current = nav.locator('[aria-current]');
  await expect(current).toHaveText('1');
  await page.evaluate(() => {
    const { send, bind, packet } = window.pagesTest;
    return send(bind(1, 'a') + packet('a', 'archive') + bind(2, 'b') + packet('b', 'live'));
  });
  for (const action of ['account', '/status', '/help']) {
    await nav.getByText('2').click();
    await page.evaluate(() => window.pagesTest.send('background\r\n'));
    await expect(page.locator('.work-page-output')).toContainText('archive');
    await expect(current).toHaveText('2');
    if (action === 'account') {
      await chooseQuick(page, 'Account', 'second');
      await expect(quickField(page, 'Account')).toHaveAccessibleName('Account · second');
    } else {
      const input = page.locator('textarea[data-instruction]');
      await input.fill(action);
      await input.press('Enter');
    }
    await expect(current).toHaveText('1');
    await expect(page.locator('.terminal-host .xterm-rows')).toContainText('background');
  }
});

test('revisits reuse completed output and closing the tab releases every history terminal', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet, terminal } = window.pagesTest;
    const prototype = Object.getPrototypeOf(terminal);
    const { open, write, dispose } = prototype;
    const terminals = new Set();
    prototype.open = function (...args) {
      terminals.add(this);
      return open.apply(this, args);
    };
    const stats = window.historyStats = { terminals, released: [], writes: 0 };
    prototype.write = function (data, callback) {
      if (typeof data === 'string' && data.includes('retained row')) stats.writes++;
      return write.call(this, data, callback);
    };
    prototype.dispose = function () {
      if (terminals.delete(this)) {
        stats.released.push(new WeakRef(this));
        if (this.element) stats.released.push(new WeakRef(this.element));
      }
      return dispose.call(this);
    };
    for (let i = 1; i <= 4; i++)
      await send(bind(i, String(i)) + packet(String(i), 'retained row\r\n'.repeat(300) + 'tail' + i));
  });
  const open = async number => {
    await page.locator('.work-pages').getByText(String(number)).click();
    await expect(page.locator('.work-page-output')).toContainText('tail' + (5 - number));
  };
  await open(2);
  await open(3);
  expect(await page.evaluate(() => window.historyStats.terminals.size)).toBe(2);
  const writes = await page.evaluate(() => window.historyStats.writes);
  expect(writes).toBe(0);
  for (const n of [2, 3, 2, 3]) await open(n);
  expect(await page.evaluate(() => window.historyStats.writes)).toBe(writes);
  await open(4);
  expect(await page.evaluate(() => window.historyStats.terminals.size)).toBeLessThanOrEqual(2);
  const row = page.locator('.runner-row.active');
  await tabAction(row, 'close');
  const dialog = page.locator('.tab-close-dialog');
  if (await dialog.isVisible()) await dialog.locator('.tab-close-actions button').last().click();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.historyStats.terminals.size)).toBe(0);
  await expect.poll(async () => {
    await page.requestGC();
    return page.evaluate(() => window.historyStats.released.filter(ref => ref.deref()).length);
  }).toBe(0);
});

test('leaving an unfinished historical parse cannot scroll a later page', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    const line = '\x1b[32m' + '가😀abc'.repeat(10) + '\x1b[m\r\n';
    await send(bind(1, 'one') + packet('one', line.repeat(4000) + 'older end'));
    await send(bind(2, 'two') + packet('two', 'newer\r\n'.repeat(60) + 'newer end'));
    await send(bind(3, 'three') + packet('three', 'live'));
  });
  const nav = page.locator('.work-pages');
  await expect(nav.getByText('3')).toBeVisible();
  await nav.evaluate(async node => {
    node.querySelectorAll('button')[4].click();
    await Promise.resolve();
    node.querySelectorAll('button')[3].click();
  });
  const rows = page.locator('.work-page-output .xterm-rows');
  await expect(rows).toContainText('newer end');
  await nav.getByText('3').click();
  await expect(rows).toContainText('older end');
  await expect(rows).toContainText('가😀abc');
  await nav.getByText('2').click();
  await expect(rows).toContainText('newer end');
});

test('alternating completed pages restores each reader and supersedes rapid selections', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    for (let i = 1; i <= 4; i++) {
      const body = Array.from({ length: 250 }, (_, n) => 'work' + i + ' line' + n).join('\r\n');
      await send(bind(i, String(i)) + packet(String(i), body));
    }
  });
  const nav = page.locator('.work-pages'), output = page.locator('.work-page-output');
  await nav.getByText('2').click();
  await expect(output).toContainText('work3 line249');
  await output.locator('textarea').press('PageUp');
  await expect(output).not.toContainText('work3 line249');
  const top = await output.locator('.xterm-rows > div').first().textContent();
  await page.evaluate(async () => {
    const { RunnerLogViewportState: viewport } = await import('/src/hub/runnerLogViewportState.ts');
    const scroll = viewport.scrollTo;
    window.restores = [];
    viewport.scrollTo = (terminal, line) => {
      const start = performance.now();
      scroll(terminal, line);
      if (terminal.element?.classList.contains('work-page-output'))
        window.restores.push({ line, elapsed: performance.now() - start });
    };
  });
  await nav.getByText('3').click();
  await expect(output).toContainText('work2 line249');
  await nav.evaluate(node => {
    for (const number of [4, 1, 3, 4, 2]) node.querySelectorAll('button')[number + 1].click();
  });
  await expect(output.locator('.xterm-rows > div').first()).toHaveText(top);
  await expect(nav.locator('[aria-current]')).toHaveText('2');
  expect(await page.evaluate(() => window.restores)).toEqual([]);
  for (const n of [3, 4]) {
    await nav.getByText(String(n)).click();
    await expect(output).toContainText('work' + (5 - n) + ' line249');
  }
  await nav.getByText('2').click();
  await expect(output.locator('.xterm-rows > div').first()).toHaveText(top);
  const restores = await page.evaluate(() => window.restores);
  expect(restores).toHaveLength(1);
  console.log('Restored evicted history', restores);
  await nav.getByText('1').click();
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('work4 line249');
});

test('inactive Runner keeps parsing behind one stable historical viewer', async ({ page }) => {
  await setup(page, true);
  const host = page.locator('.terminal-host');
  const nav = page.locator('.work-pages');
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    await send(bind(1,'a') + packet('a','archived') + bind(2,'b') + packet('b','before'));
  });
  await expect(host.locator('.xterm')).toHaveCount(1);
  await nav.getByText('2').click();
  await expect(host.locator('.work-page-output')).toContainText('archived');
  await create(page);
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    await send(bind(3,'c') + packet('c','received off tab'));
  });
  const markers = page.locator('.runner-row .status-dot');
  for (const activity of ['running', 'suspended', 'running']) {
    await page.evaluate(async activity => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').control.activity = activity;
      fixture.sessions.get('pty-2').control.activity = 'running';
      await Promise.all(['pty-1', 'pty-2'].map(id => fixture.publish(id)));
    }, activity);
    await expect(markers.first()).toHaveClass('status-dot ' + activity);
    await expect(markers.nth(1)).toHaveClass('status-dot running');
  }
  await page.locator('.runner-row .nav-row').first().click();
  await expect(markers.first()).toHaveClass('status-dot running');
  await expect(nav.locator('[aria-current]')).toHaveText('3');
  await expect(host.locator('.work-page-output')).toContainText('archived');
  await nav.getByText('1').click();
  await expect(host.locator('.xterm')).toHaveCount(1);
  await expect(host.locator('.xterm-rows')).toContainText('received off tab');
});

test('page cut preserves the reader and new live output follows the bottom', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, send, bind, packet, lines } = window.pagesTest;
    await send(bind(1,'old') + packet('old', 'long\r\n'.repeat(40)));
    terminal.scrollLines(-12);
    const top = terminal.buffer.normal.viewportY;
    await send(bind(2,'new') + packet('new', 'another\r\n'.repeat(40)));
    await lines();
    const selected = [pages.index, pages.viewer.terminal.buffer.normal.viewportY];
    pages.select(0);
    return [selected, top, terminal.buffer.normal.viewportY === terminal.buffer.normal.baseY];
  });
  expect(result[0]).toEqual([1,result[1]]);
  expect(result[2]).toBe(true);
});

test('wheel history in a live page stays put until composer submission', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { bind, packet, send } = window.pagesTest;
    await send(bind(7, 'wheel') + packet('wheel',
      Array.from({ length: 150 }, (_, i) => 'entry ' + i).join('\r\n'), { end: false }));
  });
  const output = page.locator('.terminal-host > .xterm');
  const rows = output.locator('.xterm-rows');
  const latest = page.locator('.runner-log-latest');
  await expect(rows).toContainText('entry 149');
  await output.locator('.xterm-screen').hover();
  await page.mouse.wheel(0, -1600);
  await expect(latest).toBeVisible();
  const first = rows.locator(':scope > div').first();
  const top = await first.textContent();
  await page.evaluate(async () => {
    const { send } = window.pagesTest;
    await send('initial progress');
    await new Promise(requestAnimationFrame);
    await send('\r\x1b[Kupdated\r\nsubmitted tail\r\n');
  });
  await expect(rows).toContainText(top);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('continue the work');
  await expect(first).toHaveText(top);
  await expect(latest).toBeVisible();
  await input.press('Enter');
  await expect(latest).toHaveCount(0);
  await expect(rows).toContainText('submitted tail');
  await page.evaluate(() => window.pagesTest.send('after submit\r\n'));
  await expect(rows).toContainText('after submit');
});

test('mounted page groups, search and log navigation stay local', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { bind, packet, send } = window.pagesTest;
    for (let i = 1; i <= 7; i++) await send(bind(i, String(i)) + packet(String(i),
      ('row ' + i + '\r\n').repeat(80) + 'bottom ' + i));
  });
  const nav = page.locator('.work-pages'), output = page.locator('.work-page-output');
  await expect(nav).toHaveText('«‹12345›»');
  await expect(nav.locator('[aria-current]')).toHaveText('1');
  await nav.locator('button').last().click();
  await expect(nav).toHaveText('«‹67›»');
  await expect(output.locator('.xterm-rows')).toContainText('bottom 2');
  const row = await output.locator('.xterm-rows > div').filter({ hasText: 'row 2' }).first().boundingBox();
  await page.mouse.move(row.x + 1, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 90, row.y + row.height / 2, { steps: 8 });
  await page.mouse.up();
  const selection = await output.locator('.xterm-selection > div').first().boundingBox();
  await page.evaluate(() => document.addEventListener('dragstart', event => {
    window.pageDrag = [event.dataTransfer.getData('text/plain'), event.dataTransfer.effectAllowed];
  }, { once: true }));
  await page.mouse.move(selection.x + 10, selection.y + selection.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 25, { steps: 18 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.pageDrag)).toEqual(['row 2', 'copy']);
  const input = output.locator('textarea');
  await input.press('Control+f');
  await page.locator('.runner-log-search input').fill('bottom 2');
  await expect(page.locator('.runner-log-search output')).toContainText('1');
  await page.locator('.runner-log-search input').press('Escape');
  await input.press('PageUp');
  await page.locator('.runner-log-latest').click();
  await expect(output.locator('.xterm-rows')).toContainText('bottom 2');
  await expect(nav.locator('[aria-current]')).toHaveText('6');
  await nav.getByText('6').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(output.locator('.xterm-rows')).toContainText('bottom 3');
  await nav.getByText('3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete All Earlier Pages' }).click();
  await expect(nav).toHaveText('«‹123›»');
  await nav.getByText('1').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete Page', exact: true })).toBeDisabled();
});

test('an invalid split commit terminator warns only after the failure', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, packet, bind, lines } = window.pagesTest;
    await send(packet('broken', 'captured').slice(0, -1));
    const waiting = pages.liveCoverageLimited;
    await send('[0m');
    const failed = [pages.liveCoverageLimited, pages.selector(0), await lines()];
    await send(bind(2, 'valid') + packet('valid', 'recovered'));
    return [waiting, failed, pages.liveCoverageLimited, pages.selector(0)?.task_number, await lines()];
  });
  expect(result).toEqual([false, [true, undefined, ['captured']], false, '2', ['recovered']]);
});

test('a split commit survives resize and independent work recovers after a prefix gap', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, presentation, send, packet, bind, lines } = window.pagesTest;
    const bytes = bind(1, 'split') + packet('split', 'styled');
    await send(bytes.slice(0, -1));
    const before = pages.count;
    presentation.resize(40, 11);
    await send(bytes.slice(-1));
    const direct = await lines();
    pages.missingPrefix();
    presentation.terminal.reset();
    await send(bind(2, 'later') + packet('later', 'independent'));
    const after = await lines();
    // The reset left no captured rows. Its observed selector still owns the
    // historical page and its warning must be shown on that page.
    pages.select(1);
    if (!pages.viewer || pages.count !== 2 || pages.index !== 1) throw Error('Observed historical page lost');
    const missing = await lines();
    window.pagesTest.settle(1);
    pages.delete(1, false);
    return { before, direct, count: pages.count, after, missing };
  });
  expect(result).toMatchObject({ before: 1, direct: ['styled'], count: 1, after: ['independent'] });
  expect(result.missing.join('')).toBe('Terminal history restoration could not be confirmed.');
});

test('late Task completion supersedes a prefix before follow and after page rotation', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, send, bind, packet, settle, lines } = window.pagesTest;
    Object.assign(control.work, { historyReady: true, supports: () => true,
      history: async () => ({ text: 'PID 79134', incomplete: true, retrievalFailure: 'unverified' }) });
    pages.bind(control, undefined, false, () => {});
    await send(bind(100, 'task') + packet('task', 'PID', { end: false }));
    settle(100);
    await new Promise(resolve => setTimeout(resolve, 0));
    const prefix = await lines();
    control.work.historyReady = false;
    await send(packet('task', '79134 command body\r\nTask 100 succeeded 12m 51s', { start: false }));
    const before = await lines();
    pages.follow();
    const followed = await lines();
    await send(bind(101, 'next') + packet('next', 'New task', { end: false }));
    const next = await lines();
    pages.select(1);
    return { prefix, before, followed, next, retained: await lines(), number: pages.selector(1).task_number };
  });
  const complete = ['PID', '79134 command body', 'Task 100 succeeded 12m 51s'];
  const warning = 'Terminal history restoration could not be confirmed.';
  expect(result).toEqual({ prefix: ['PID 79134', warning], before: complete, followed: complete,
    next: ['New task'], retained: [...complete, warning], number: '100' });
});

test('the final PTY rows and next opening can share a single parsed write', async ({ page }) => {
  await setup(page);
  const rows = await page.evaluate(async () => {
    const { pages, control, send, bind, packet, settle, lines } = window.pagesTest;
    Object.assign(control.work, { historyReady: true, supports: () => true,
      history: async () => ({ text: 'PID 79134', incomplete: true }) });
    pages.bind(control, undefined, false, () => {});
    await send(bind(100, 'task') + packet('task', 'PID', { end: false }));
    settle(100);
    await new Promise(resolve => setTimeout(resolve, 0));
    pages.follow();
    await send(packet('task', '79134 command body\r\nTask 100 succeeded 12m 51s', { start: false })
      + bind(101, 'next') + packet('next', 'New task', { end: false }));
    pages.select(1);
    return lines();
  });
  expect(rows.slice(0, 3)).toEqual(['PID', '79134 command body', 'Task 100 succeeded 12m 51s']);
  expect(rows.slice(3).join('')).toBe('Runner reports incomplete history coverage. Some log entries may be missing.');
});

test('broken continuation keeps live and sealed output until a successful selection', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, send, bind, packet, settle, lines } = window.pagesTest;
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    let valid = false, attempts = 0;
    Object.assign(control.work, { historyReady: true, supports: () => true, history(selector) {
      attempts++;
      return readHistory(selector, async cursor => {
        if (cursor && !valid) throw Error('Continuation lost');
        const item = { sequence: 51, kind: 'output', style: '', text: cursor ? 'reconciled' : 'command ',
          final_fragment: !!cursor, terminate_line: !!cursor };
        return { state: 'accepted', phase: 'completed', reply: {
          coverage: 'observed', items: [item], next_cursor: cursor ? '' : 'more' } };
      });
    } });
    pages.bind(control, undefined, false, () => {});
    await send(bind(1, 'first') + packet('first', 'command body'));
    await send(packet('first', 'later output', { start: false, end: false }));
    settle(1);
    const live = await lines();
    const warning = pages.liveCoverageLimited;
    pages.observe(control);
    await send(bind(2, 'next') + packet('next', 'independent', { end: false }));
    const initial = attempts;
    pages.select(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    const retained = await lines();
    valid = true;
    pages.select(0);
    pages.select(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    const final = await lines();
    return { live, warning, retained, initial, attempts, final };
  });
  expect(result).toEqual({ live: ['command body', 'later output'], warning: true,
    retained: ['command body', 'later output', 'Terminal history restoration could not be confirmed.'],
    initial: 1, attempts: 3, final: ['command reconciled'] });
});

test('independent work follows the restored page and capacity retires the old selector', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, bind, packet, send, lines } = window.pagesTest;
    const control = { sessionId: 'fixture', observationFresh: true,
      snapshot: { state: 'ready', observation: { execution: {}, attention: { suspension_status: 'inactive' } } },
      recovery: { contextReconciled: true },
      work: { presentedAttempts: [], historyReady: true, restartEvidence: 'settled',
        supports: () => true, history: async () => ({ text: 'retained', incomplete: true }) } };
    pages.bind(control, { run_mode: 'issue-run', issue_run_id: 'old' }, true, () => {});
    pages.observe(control);
    await Promise.resolve();
    if (pages.index !== 0 || pages.viewer || pages.count !== 2) throw Error('Expected idle live and history');
    pages.select(1);
    const restored = await lines();
    const viewer = pages.viewer;
    await send(bind(2, 'new') + packet('new', 'second', { end: false }));
    if (pages.index !== 1 || pages.viewer !== viewer) throw Error('First occurrence displaced history');
    pages.select(0);
    const selected = [pages.count, pages.index, await lines()];
    pages.setCapacity(1);
    return { restored, selected, latest: !!pages.latest, count: pages.count };
  });
  expect(result.restored[0]).toBe('retained');
  expect(result.restored.slice(1).join('')).toBe(
    'Runner reports incomplete history coverage. Some log entries may be missing.');
  expect(result.selected).toEqual([2, 0, ['second']]);
  expect(result.latest).toBe(false);
  expect(result.count).toBe(1);
});

test('late cold history cannot replace a historical selection after rotation', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, lines } = window.pagesTest;
    let finish;
    const control = { sessionId: 'fixture', observationFresh: true,
      snapshot: { state: 'ready', observation: { execution: {}, attention: { suspension_status: 'inactive' } } },
      recovery: { contextReconciled: true },
      work: { presentedAttempts: [], historyReady: true, restartEvidence: 'settled',
        supports: () => true, history: () => new Promise(resolve => { finish = resolve; }) } };
    pages.bind(control, { run_mode: 'issue-run', issue_run_id: 'old' }, true, () => {});
    pages.observe(control);
    await send(bind(1, 'first') + packet('first', 'one') + bind(2, 'second') + packet('second', 'two'));
    pages.select(1);
    const viewer = pages.viewer;
    finish({ text: 'late', incomplete: false });
    await Promise.resolve();
    return [pages.count, pages.index, pages.viewer === viewer, await lines()];
  });
  expect(result).toEqual([2, 1, true, ['one']]);
});

test('an observed active selector survives eviction and additional input', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, send, bind, packet } = window.pagesTest;
    const saved = [];
    control.recovery = {};
    pages.bind(control, undefined, false, () => saved.push(pages.savedWorkPages));
    await send(bind(1, 'original') + packet('original', 'initial request', { end: false }));
    const active = saved.at(-1)[0];
    pages.connection.bindings.clear();
    await send('  steering text\r\n' + 'continuing work\r\n'.repeat(1300));
    const whileRunning = [pages.count, pages.selector(0) === active.selector];
    await send(bind(2, 'other') + packet('other', 'independent request'));
    return { active: active.completed, whileRunning, saved: saved.at(-1).map(row => row.selector.task_number),
      pages: [pages.selector(0).task_number, pages.selector(1).task_number] };
  });
  expect(result).toEqual({ active: false, whileRunning: [1, true], saved: ['1', '2'], pages: ['2', '1'] });
});

test('workspace persists active pages and the latest surviving selector and clears the last deletion', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
    const { pages, send, bind, packet, settle } = window.pagesTest;
    const workspace = new RunnerWorkspace();
    workspace.load();
    const tab = { id: crypto.randomUUID(), name: 'Runner', createdOrder: 1, installationRoot: '/runner', launchOnOpen: true };
    const saved = [];
    pages.bind(window.pagesTest.control, undefined, false, () => {
      if (!workspace.save([{ ...tab, lastPage: pages.latest, workPages: pages.savedWorkPages }])) throw Error('save failed');
      const restored = new RunnerWorkspace().load()[0];
      saved.push([restored.lastPage?.task_number ?? null,
        restored.workPages?.map(row => [row.selector.task_number, row.completed]) ?? []]);
    });
    for (const id of [1, 2]) {
      await send(bind(id, String(id)) + packet(String(id), 'private page ' + id));
      settle(id);
    }
    pages.delete(0, false);
    if (pages.index !== 0 || pages.removable(0) || pages.selector(1)?.task_number !== '1')
      throw Error('Deleting the last live occurrence must expose an idle slot');
    pages.delete(0, false);
    if (pages.count !== 2) throw Error('Deleting idle removed history');
    pages.delete(0, true);
    return saved;
  });
  expect(result).toEqual([
    [null, [['1', false]]], ['1', [['1', true]]],
    ['1', [['1', true], ['2', false]]], ['2', [['1', true], ['2', true]]],
    ['1', [['1', true]]], [null, []],
  ]);
});

test('selected work survives renumbering and completed marker eviction', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, settle, lines } = window.pagesTest;
    terminal.options.scrollback = 3;
    for (const id of ['A', 'B', 'C']) {
      await send(bind(id, id) + packet(id, '\x1b[31m' + id + '\x1b[0m\r\n' + 'line\r\n'.repeat(25) + id + ' end'));
      settle(id);
    }
    const order = [0, 1, 2].map(i => pages.selector(i).task_number);
    pages.select(2);
    await send(bind('D', 'D') + packet('D', 'fourth'));
    const index = pages.index;
    pages.select(1);
    await lines();
    pages.select(index);
    const content = await lines();
    return { order, index, content, color: pages.viewer.terminal.buffer.normal.getLine(0).getCell(0).getFgColor() };
  });
  expect(result).toEqual({ order: ['C', 'B', 'A'], index: 3, content: ['A', ...Array(25).fill('line'), 'A end'], color: 1 });
});

test('open and closed content survives source scrollback eviction', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, lines } = window.pagesTest;
    terminal.options.scrollback = 3;
    await send(bind(1, 'long') + packet('long', 'begin', { end: false }));
    const marker = terminal.registerMarker();
    await send('scroll\r\n'.repeat(30));
    await new Promise(requestAnimationFrame);
    const live = [marker.isDisposed, !!pages.viewer, pages.liveCoverageLimited];
    await send('still visible\r\n');
    await new Promise(requestAnimationFrame);
    const tail = (await lines()).at(-1);
    await send(packet('long', 'closed', { start: false }));
    await send(bind(2, 'next') + packet('next', 'independent'));
    const next = [pages.index, pages.liveCoverageLimited, await lines()];
    pages.select(1);
    return { live, tail, next, history: await lines() };
  });
  expect(result.live).toEqual([true, false, false]);
  expect(result.tail).toBe('still visible');
  expect(result.next).toEqual([0, false, ['independent']]);
  expect(result.history).toEqual(['begin', ...Array(30).fill('scroll'), 'still visible', 'closed']);
});

test('terminal Work stays removable across recovery refresh and replacement of earlier observations', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, settle, send, bind, packet } = window.pagesTest;
    const recovery = control.recovery = {};
    pages.bind(control, undefined, false, () => {});
    for (let i = 1; i <= 5; i++) {
      const id = 'ir-' + i, selector = { run_mode: 'issue-run', issue_run_id: id };
      await send(bind(i, id, selector) + packet(id, id));
      recovery.saved = { reference: { family: 'issue-run', issue_run_id: id } };
      settle(i, i % 2 ? 'incomplete' : 'succeeded', { run_mode: 'issue-run', work_id: { kind: 'issue', id },
        owner: i === 3 ? 'workload_detach' : 'issue_lifecycle' });
      control.work.presentedAttempts.length = 0;
    }
    const eligibility = pages.savedWorkPages.map(row => row.completed);
    pages.setCapacity(3);
    return [eligibility, pages.savedWorkPages.map(row => row.selector.issue_run_id)];
  });
  expect(result).toEqual([[true, true, true, true, true], ['ir-3', 'ir-4', 'ir-5']]);
});

test('restored overflow uses committed history once and preserves detached and unreadable records', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control } = window.pagesTest;
    const rows = ['detached', 'unknown', 'partial', 'older', 'last'].map(issue_run_id =>
      ({ selector: { run_mode: 'issue-run', issue_run_id }, completed: false }));
    const reference = { family: 'issue-run', issue_run_id: 'detached' };
    control.recovery = { lastDetached: { reference }, contextReconciled: true };
    control.observationFresh = true;
    control.snapshot.observation = { execution: {}, attention: { suspension_status: 'inactive' } };
    const calls = [];
    Object.assign(control.work, { historyReady: true, supports: () => true, restartEvidence: 'settled',
      history: async ({ issue_run_id: id }) => {
        calls.push(id);
        if (id === 'unknown') throw Error('unavailable');
        return { text: id, incomplete: id === 'partial' };
      } });
    pages.bind(control, undefined, true, () => {}, undefined, rows);
    pages.setCapacity(3);
    pages.observe(control);
    await new Promise(resolve => setTimeout(resolve, 0));
    const kept = pages.savedWorkPages.map(row => row.selector.issue_run_id);
    pages.select(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    const eligibility = [0, 1, 2, 3].map(i => pages.removable(i));
    pages.delete(0, true);
    return { calls, kept, eligibility, count: pages.count, detached: control.recovery.lastDetached.reference.issue_run_id };
  });
  expect(result).toEqual({ calls: ['unknown', 'partial', 'older', 'last'], kept: ['detached', 'unknown', 'last'],
    eligibility: [false, true, false, false], count: 3, detached: 'detached' });
});

test('later start owns the page despite late terminal delivery and recovers after detach', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, control, settle, send, bind, packet } = window.pagesTest;
    control.recovery = {};
    pages.bind(control, undefined, false, () => {});
    await send(bind(1, 'one') + packet('one', 'captured'));
    settle(1, 'pending', { state: 'active', started_event_id: 5, event_id: 5, terminal: false });
    settle(1, 'succeeded', { started_event_id: 1, event_id: 6 });
    const states = [pages.removable(0)];
    const reference = { family: 'task-run', ...pages.selector(0) };
    control.recovery.lastDetached = { reference };
    settle(1, 'interrupted', { owner: 'workload_detach', terminal: false, state: 'suspended', event_id: 7 });
    states.push(pages.removable(0));
    control.recovery.lastDetached = undefined;
    control.recovery.connectedLifecycle = { reference, terminal: false };
    settle(1, 'pending', { state: 'active', event_id: 8, terminal: false });
    states.push(pages.removable(0));
    control.recovery.connectedLifecycle.terminal = true;
    settle(1, 'succeeded', { event_id: 9 });
    return [...states, pages.removable(0), pages.count];
  });
  expect(result).toEqual([false, false, false, true, 1]);
});

test('finalized partial Issue survives incomplete coverage and replaces only eligible references', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle } = window.pagesTest;
    await send(bind(1, 'done') + packet('done', 'success'));
    settle(1);
    const issue = { run_mode: 'issue-run', issue_run_id: 'partial' };
    await send(bind(2, 'partial', issue) + packet('partial', 'report', { end: false }));
    pages.gap();
    const fields = { run_mode: issue.run_mode, owner: 'issue_lifecycle', work_id: { kind: 'issue', id: 'partial' } };
    settle(2, 'incomplete', { ...fields, terminal: false });
    const before = [pages.removable(0), pages.latest.task_number];
    settle(2, 'incomplete', fields);
    const after = [pages.removable(0), pages.latest];
    await send(bind(3, 'active') + packet('active', 'running', { end: false }));
    pages.setCapacity(2);
    const retained = pages.latest;
    pages.delete(1, false);
    return [before, after, retained, pages.count, !!pages.latest];
  });
  const issue = { run_mode: 'issue-run', issue_run_id: 'partial' };
  expect(result).toEqual([[false, '1'], [true, issue], issue, 1, false]);
});

test('only exact non-resumable work can be deleted alongside suspended or uncertain work', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    pages.bind(control, undefined, false, () => {});
    for (let i = 1; i <= 4; i++) await send(bind(i, String(i)) + packet(String(i), 'body'));
    settle(1, 'failed', { owner: 'task_suspension', state: 'suspended', terminal: false });
    const reference = { family: 'task-run', ...pages.selector(2) };
    control.recovery = { connectedLifecycle: { reference, terminal: false, disposition: 'suspended' } };
    settle(2, 'interrupted', { owner: 'task_termination' });
    settle(3, 'interrupted', { owner: 'task_termination' });
    settle(4, 'unknown', { owner: 'task_termination', terminal: false });
    const before = [0, 1, 2, 3].map(i => pages.removable(i));
    pages.delete(0, true);
    const remaining = pages.state().pages.map(p => p.selector.task_number);
    control.recovery.connectedLifecycle = { reference, terminal: true, disposition: 'discarded' };
    pages.observe(control);
    return [before, remaining, pages.latest?.task_number];
  });
  expect(result).toEqual([[false, true, false, false], ['1', '2', '4'], '2']);
});

test('terminal Subagent invocation needs exact settlement without a correction boundary', async ({ page }) => {
  await setup(page);
  const states = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    const role = { role_id: 'research', workload_name: 'research-1', original_session_id: 'session' };
    const selector = { run_mode: 'subagent-run', ...role, subagent_run_id: 'run', invocation_id: 'turn' };
    await send(bind(1, 'sub', selector) + packet('sub', 'result'));
    control.observationFresh = true;
    control.snapshot.runnerSessionId = 'runner';
    settle(1, 'failed', { run_mode: selector.run_mode, owner: 'subagent_settlement',
      work_id: { kind: 'subagent_turn', id: 'run', ...role }, execution_id: 'turn' });
    const results = [pages.removable(0)];
    for (const session_state of ['result_rejected', 'output_correction_required', 'interrupted_ready', 'execution_failed']) {
      control.snapshot.observation = { run_mode: selector.run_mode,
        subagent_run: { ...selector, runner_session_id: 'runner', session_state } };
      pages.observe(control);
      results.push(pages.removable(0));
    }
    return results;
  });
  expect(states).toEqual([false, false, false, false, true]);
});

test('Direct recovery protects its turn while an independent settled turn remains removable', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    pages.bind(control, undefined, false, () => {});
    const mode = 'direct-run';
    const reference = { family: mode, generation_id: 'g', session_id: 's', source_exec_run_id: 'second' };
    control.recovery = { contextReconciled: true, connectedLifecycle: { reference, terminal: false } };
    for (const id of ['first', 'second']) {
      await send(bind(id, id, { run_mode: mode, session_id: 's', direct_generation_id: 'g', direct_turn_id: id })
        + packet(id, 'failed'));
      settle(id, 'failed', { owner: 'direct_settlement', run_mode: mode, work_id: { kind: 'direct_turn', id } });
    }
    const before = [pages.removable(0), pages.removable(1), pages.latest.direct_turn_id];
    pages.setCapacity(1);
    const kept = pages.selector(0).direct_turn_id;
    control.recovery.connectedLifecycle = { reference, terminal: true, disposition: 'discarded' };
    pages.observe(control);
    return [before, kept, pages.latest?.direct_turn_id];
  });
  expect(result).toEqual([[false, true, 'first'], 'second', 'second']);
});

test('a saved selector is cleared when that exact page is live again', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, settle, control } = window.pagesTest;
    const selector = { run_mode: 'task-run', repository_namespace: 'repo', task_number: '2', task_workload_id: '2' };
    const saved = [];
    pages.bind(control, selector, false, () => saved.push(pages.latest?.task_number ?? null));
    await send(bind(1, 'other') + packet('other', 'unresolved'));
    const prior = pages.latest?.task_number;
    await send(bind(2, 'same') + packet('same', 'continued', { end: false }));
    settle(2, 'failed', { state: 'suspended', terminal: false, owner: 'task_suspension' });
    settle(2);
    return [prior, saved];
  });
  // The first active selector is checkpointed while the older fallback still applies.
  expect(result).toEqual(['2', ['2', null, '2']]);
});

test('incomplete intervals are evicted only after settlement', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, settle } = window.pagesTest;
    pages.setCapacity(1);
    await send(bind(1, 'gap') + packet('gap', 'incomplete', { end: false }));
    pages.gap();
    settle(1, 'interrupted');
    await send(bind(2, 'live') + packet('live', 'running', { end: false }));
    const protectedCount = pages.count;
    settle(1);
    return [protectedCount, pages.count, pages.selector(0).task_number, pages.removable(0)];
  });
  expect(result).toEqual([2, 1, '2', false]);
});

test('bounded page inventory, protected work and browsing while output advances', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, lines, settle, terminal } = window.pagesTest;
    pages.setCapacity(10);
    for (let i = 1; i <= 11; i++) {
      await send(bind(i, String(i)) + packet(String(i), 'work ' + i));
      settle(i, i === 3 ? 'interrupted' : 'succeeded');
    }
    const first = pages.state().pages[0].selector.task_number;
    pages.select(8);
    await send(bind(12, 'active') + packet('active', 'running', { end: false }));
    const historical = await lines();
    pages.delete(9, false);
    pages.setCapacity(1);
    const protectedCount = pages.count;
    settle(3);
    return { first, historical, protectedCount, remaining: pages.state().pages.map(p => p.selector.task_number),
      latest: (await lines(terminal)).at(-1) };
  });
  expect(result).toEqual({ first: '2', historical: ['work 3'], protectedCount: 2, remaining: ['12'], latest: 'running' });
});

test('Activity height preserves mixed page, Markdown, images and scroll anchor', async ({ page }) => {
  await imagePage(page, [1, null, 0], { markdown: '# Result\n\n' + 'Body paragraph.\n\n'.repeat(65) });
  const mixed = page.locator('.mixed-output');
  await mixed.locator('figure').first().scrollIntoViewIfNeeded();
  await expect(mixed.locator('h1')).toHaveText('Result');
  await expect(mixed.locator('figure img')).toHaveCount(2);
  await page.evaluate(() => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.session) fiber = fiber.return;
    const { pages } = fiber.memoizedProps.session.presentation;
    const records = new Map();
    for (const id of ['task', 'specialist']) records.set(id, {
      activity_id: id, kind: id, status: 'paused', name: 'Researcher', detail: '', associations: { task_number: '903' },
      parentage: id === 'task' ? 'root' : 'known', parent_id: id === 'task' ? null : 'task',
      order: records.size, elapsed: null, received: performance.now(),
    });
    pages.activity.publish({ version: 1, stream: 'mixed', coverage: 'complete', reasons: [], records });
    const output = document.querySelector('.mixed-output');
    const elements = Array.from(output.querySelectorAll('h1, figure img'));
    window.inspectMixed = () => [pages.index, output.scrollTop, elements.every(e => e.isConnected),
      ...elements.map(e => e.src || e.textContent), window.pagesTest.reads.length];
  });
  const read = () => page.evaluate(() => window.inspectMixed());
  await mixed.press('Control+Home');
  await expect(page.locator('.runner-log-latest')).toBeVisible();
  await mixed.evaluate(el => { el.scrollTop = 130; });
  await expect.poll(async () => (await read())[1]).toBe(130);
  const initial = await read();
  await page.locator('.execution-activity > button').click();
  const grip = page.locator('.execution-resize');
  await grip.press('End');
  await expect(page.locator('.work-pages')).toBeInViewport({ ratio: 1 });
  expect(await read()).toEqual(initial);
  await grip.press('Enter');
  await expect.poll(read).toEqual(initial);
  await page.evaluate(async () => {
    const { send, bind, packet } = window.pagesTest;
    await send(bind(2, 'two') + packet('two', 'new page'));
  });
  const previous = page.locator('.work-pages').getByText('2', { exact: true });
  await expect(previous).toBeVisible();
  await grip.press('End');
  await previous.click();
  await expect(mixed.locator('h1')).toHaveText('Result');
  await expect(mixed.locator('figure img')).toHaveCount(2);
});
