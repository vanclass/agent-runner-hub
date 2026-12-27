import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';
import { quickField, chooseQuick } from './quick-settings-actions.mjs';
import { appItem, chooseAppPreference } from './application-menu.mjs';
import { domain, ids, presentation, selectedPty, display, publish } from './runner-navigation-fixture.mjs';
import { hoverDrop, expectDragCleared, observeSameListMove } from './runner-drag-fixture.mjs';

useRunnerTestSettings();

const modes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run'];

test('tab menu offers only displayed modes and rejects changed destination membership', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  for (const mode of ['issue-run', 'direct-run', 'task-run']) {
    await create(page);
    await publish(page, await selectedPty(page), mode);
  }
  const selected = await selectedPty(page);
  await display(page, 'run-mode');
  const source = domain(page, 'issue-run'), target = domain(page, 'direct-run');
  const row = source.locator('.runner-row');
  const [moved] = await ids(source);
  const move = page.locator('[data-context-item="move"]');
  const children = page.locator('.hub-context-flyout [role="menuitem"]');
  await row.click({ button: 'right' });
  await move.press('ArrowRight');
  await expect(children).toHaveText(['Direct Run', 'Task Run']);
  await expect(children.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(move).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await publish(page, selected, 'direct-run');
  await expect(target.locator('.runner-row')).toHaveCount(2);
  const peers = await ids(target);
  await children.first().press('Enter');
  await expect(move).toHaveCount(0);
  expect(await ids(source)).toEqual([moved]);
  await row.click({ button: 'right' });
  await move.press('ArrowRight');
  await expect(children).toHaveText(['Direct Run']);
  await expect(children).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(source).toHaveCount(0);
  await expect.poll(() => ids(target)).toEqual([...peers, moved]);
  expect(await selectedPty(page)).toBe(selected);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await target.locator('.runner-row').last().click({ button: 'right' });
  await expect(page.getByRole('group', { name: '탭 관리' }).getByRole('menuitem'))
    .toHaveText(['러너 이름 변경', /도메인 이동/, '탭 복사']);
  await expect(move).toBeDisabled();
  await page.keyboard.press('Escape');
});

test('run-mode end drag appends the background tab and hides its empty source', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  for (const mode of ['issue-run', 'direct-run', 'direct-run']) {
    await create(page);
    await publish(page, await selectedPty(page), mode);
  }
  const selected = await selectedPty(page);
  await display(page, 'run-mode');
  const source = domain(page, 'issue-run'), target = domain(page, 'direct-run');
  const [moved] = await ids(source), peers = await ids(target);
  await hoverDrop(page, source.locator('.runner-row'), target.locator('.runner-row').last(), true);
  await page.mouse.up();
  await expect(source).toHaveCount(0);
  await expect.poll(() => ids(target)).toEqual([...peers, moved]);
  expect(await selectedPty(page)).toBe(selected);
});

test('tab menu and end drop preserve Custom order and the selected peer', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await create(page);
  const [moved, selected] = await ids(page);
  const row = page.locator(`.runner-row[data-runner-id="${moved}"]`);
  const move = page.locator('[data-context-item="move"]');
  await row.click({ button: 'right' });
  await expect(page.locator('[data-context-item="rename"]')).toBeVisible();
  await expect(move).toHaveCount(0);
  await page.keyboard.press('Escape');
  await display(page, 'custom');
  await row.click({ button: 'right' });
  await move.press('ArrowRight');
  const flyout = page.locator('.hub-context-flyout');
  await expect(flyout.getByRole('menuitem')).toHaveAccessibleName('Move to New Domain');
  await expect(flyout.getByRole('separator')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(move).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('.custom-domain-label').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  await page.getByRole('textbox', { name: 'Domain name' }).fill('Empty destination');
  await page.keyboard.press('Enter');
  const [primary, secondary] = (await presentation(page)).customDomains;
  const from = domain(page, primary.id), to = domain(page, secondary.id);
  const active = page.locator('.runner-row.active');
  const editor = page.locator('.composer textarea');
  await editor.fill('keep this peer draft');
  async function transfer(destination) {
    await row.click({ button: 'right' });
    await expect(page.getByRole('group', { name: 'Tab Management' }).getByRole('menuitem'))
      .toHaveText(['Rename', /Move to Domain/, 'Duplicate Runner tab']);
    await move.hover();
    const child = page.locator('.hub-context-flyout [role="menuitem"]');
    await expect(child.first()).toHaveAccessibleName(await destination.locator('.custom-domain-label').innerText());
    await expect(child.nth(1)).toHaveAccessibleName('Move to New Domain');
    await child.first().click();
    await expect(destination.locator(row)).toBeVisible();
    await expect(active).toHaveAttribute('data-runner-id', selected);
    await expect(editor).toHaveValue('keep this peer draft');
  }
  await transfer(to);
  await hoverDrop(page, row, from.locator('.runner-row'), true);
  await page.mouse.up();
  await expect.poll(() => ids(from)).toEqual([selected, moved]);
  await expect(active).toHaveAttribute('data-runner-id', selected);
  await transfer(to);
  await transfer(from);
  expect(await ids(from)).toEqual([selected, moved]);
  await expect(to).toBeVisible();
  await page.reload();
  await expect.poll(() => ids(from)).toEqual([selected, moved]);
  await expect(to).toBeVisible();
});

test('Task Run alone transfers its reordered tabs into an existing single Custom domain', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  await create(page);
  await display(page, 'custom');
  const [first, second] = await ids(page);
  const [{ id }] = (await presentation(page)).customDomains;
  await display(page, 'run-mode');
  const task = domain(page, 'task-run');
  expect(await ids(task)).toEqual([first, second]);
  const rows = task.locator('.runner-row');
  await hoverDrop(page, rows.last(), rows.first(), false);
  await page.mouse.up();
  await expect.poll(() => ids(task)).toEqual([second, first]);
  await display(page, 'custom');
  expect(await ids(domain(page, id))).toEqual([second, first]);
});

function expectPeerSettlement({ before, frames }, initial, expected, dragged) {
  for (const [index, id] of expected.entries()) {
    if (id === dragged) continue;
    const start = initial.find(row => row.id === id).y, destination = initial[index].y;
    const samples = [before, ...frames].map(frame => frame.rows.find(row => row.id === id).y);
    const direction = Math.sign(destination - start);
    for (const [frame, y] of samples.entries()) {
      expect(y).toBeGreaterThanOrEqual(Math.min(start, destination) - 1);
      expect(y).toBeLessThanOrEqual(Math.max(start, destination) + 1);
      if (frame && direction) expect((y - samples[frame - 1]) * direction).toBeGreaterThanOrEqual(-1);
    }
    expect(Math.abs(samples.at(-1) - destination)).toBeLessThan(1);
    if (Math.abs(samples[0] - destination) > 5) {
      expect(samples.slice(1).some(y => Math.abs(y - destination) > 1)).toBe(true);
    }
  }
}

async function sweepDown(page, rows, order, info) {
  const boxes = await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().toJSON()));
  const [first, second, last] = boxes;
  const grab = 5;
  const x = first.x + first.width / 2;
  const slot = page.locator('.runner-drop-space');
  await page.mouse.move(x, first.y + grab);
  await page.mouse.down();
  await page.mouse.move(x + 8, first.y + grab);
  const observed = [];
  for (const [position, before] of [[1, order[2]], [2, ''], [1, order[2]], [0, order[1]], [1, order[2]], [2, '']]) {
    const target = boxes[position];
    await page.mouse.move(x, target.y + grab - (position === 0 ? 0 : first.height / 4));
    observed.push(await slot.evaluate(element => ({
      before: element.dataset.before, y: element.getBoundingClientRect().y,
    })));
  }
  await info.attach('navigation-insertion-sweep', { body: JSON.stringify(observed), contentType: 'application/json' });
  expect(observed).toEqual([
    { before: order[2], y: second.y }, { before: '', y: last.y },
    { before: order[2], y: second.y }, { before: order[1], y: first.y },
    { before: order[2], y: second.y }, { before: '', y: last.y },
  ]);
  await page.mouse.up();
  expect((await rows.nth(2).boundingBox()).y).toBe(last.y);
  await expectDragCleared(page);
}

async function mouseMove(page, from, to, after, info) {
  const name = await from.locator('.runner-name').innerText();
  const id = await from.getAttribute('data-runner-id');
  const margin = await from.evaluate(row => parseFloat(getComputedStyle(row).marginBottom));
  // A previous drop can clear its drag markers before the rows finish moving.
  await expect(from).toHaveCSS('transform', 'none');
  await expect(to).toHaveCSS('transform', 'none');
  const { from: baseline, target, x, y } = await hoverDrop(page, from, to, after);
  const preview = page.locator('.runner-drag-preview');
  const slot = page.locator('.runner-drop-space');
  await expect(slot).toHaveCount(1);
  await expect(preview).toContainText(name);
  await expect(preview.locator('.status-dot')).toHaveCount(1);
  await expect(preview).toHaveCSS('pointer-events', 'none');
  await expect(slot).toHaveCSS('pointer-events', 'none');
  await expect(from).toHaveAttribute('data-drag-origin', 'true');
  await expect(from.locator('.nav-row')).toHaveCSS('opacity', '0');
  await expect(from.locator('button.nav-row')).toHaveCount(1);
  await expect(preview.locator('.provider-icon')).toHaveCount(await from.locator('.provider-icon').count());
  await expect(preview.locator('.account-avatar')).toHaveCount(await from.locator('.account-avatar').count());
  await expect(preview.locator('button')).toHaveCount(0);
  await expect(page.locator('.sidebar')).toHaveAttribute('data-tab-drag', 'move');
  await expect(to.locator('.nav-row')).toHaveCSS('cursor', 'move');
  const ghost = await preview.boundingBox();
  expect(ghost).toMatchObject({ width: baseline.width, height: baseline.height });
  expect(Math.abs(ghost.x - (x - baseline.width / 2))).toBeLessThan(2);
  expect(Math.abs(ghost.y - (y - baseline.height / 2))).toBeLessThan(2);
  const anchor = await slot.getAttribute('data-before');
  const sameList = await slot.getAttribute('data-same-list') === 'true';
  if (!after) expect(anchor).toBe(await to.getAttribute('data-runner-id'));
  const pitch = baseline.height + margin;
  await expect.poll(async () => (await to.boundingBox()).y).toBe(target.y + (after ? -pitch : pitch));
  await page.mouse.move(x + 1, y);
  await expect(slot).toHaveAttribute('data-before', anchor);
  const slotY = target.y;
  await expect.poll(() => slot.boundingBox()).toMatchObject({ y: slotY, width: baseline.width, height: baseline.height });
  await info.attach('navigation-dragging', { body: await page.screenshot(), contentType: 'image/png' });
  await page.mouse.up();
  await expectDragCleared(page);
  if (sameList) await expect.poll(() => page.locator(`[data-runner-id="${id}"]`).boundingBox())
    .toMatchObject({ y: slotY });
}

async function setOwnedExecution(page, pty, active) {
  await page.evaluate(async ({ pty, active }) => {
    const fixture = window.__nativeFixture;
    const session = fixture.sessions.get(pty);
    session.control.observation.execution.owned_execution_alive = active;
    session.feature.config.availability.run_mode = !active;
    await fixture.publish(pty);
  }, { pty, active });
  const field = quickField(page, 'Run Mode');
  await expect(field).toBeEnabled();
}

test('navigation same-list peers settle through pointer release', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  await publish(page, await selectedPty(page), 'task-run');
  await display(page, 'run-mode');
  const task = domain(page, 'task-run'), rows = task.locator('.runner-row');
  for (let count = 2; count <= 5; count++) {
    await task.locator('.add-runner').click();
    await expect(rows).toHaveCount(count);
  }
  const original = await ids(task);
  const initial = await presentation(page);
  const long = await observeSameListMove(page, task, 0, 4, 'five-tab-downward', info, true);
  expect(long.expected).toEqual([...original.slice(1), original[0]]);
  const short = await observeSameListMove(page, task, 2, 3, 'short-task-run-downward', info);
  const upward = await observeSameListMove(page, task, 4, 0, 'upward', info);
  for (const move of [long, short, upward]) {
    expectPeerSettlement(move.observed, move.initial, move.expected, move.dragged);
  }
  const noOp = await observeSameListMove(page, task, 2, 2, 'same-list-no-op', info);
  expect(noOp.expected).toEqual(upward.expected);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await observeSameListMove(page, task, 0, 4, 'reduced-motion-downward', info);
  expectPeerSettlement(reduced.observed, reduced.initial, reduced.expected, reduced.dragged);
  expect(reduced.observed.frames.every(frame => frame.rows.every(row => row.transform === 'none'))).toBe(true);
  const settled = await presentation(page);
  expect(settled.order).toEqual(reduced.expected);
  expect(settled.executedModes).toEqual(initial.executedModes);
  expect(settled.affinities).toEqual(initial.affinities);
});

test('navigation Custom moves working tabs, preserves settings and applies local and default placement', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await create(page);
  const [peer, moved] = await ids(page), pty = await selectedPty(page);
  const row = page.locator(`.runner-row[data-runner-id="${moved}"]`);
  const editor = page.locator('.composer textarea');
  await editor.fill('Custom domain draft');
  await display(page, 'custom');
  const [primary] = (await presentation(page)).customDomains;
  const from = domain(page, primary.id);
  await hoverDrop(page, row, from.locator('.runner-row').first(), false);
  await page.mouse.up();
  await expect.poll(() => ids(from)).toEqual([moved, peer]);
  await from.locator('.sidebar-label').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  await page.getByRole('textbox', { name: 'Domain name' }).press('Enter');
  const [, destination] = (await presentation(page)).customDomains;
  const to = domain(page, destination.id);
  const observeWork = active => page.evaluate(async ({ pty, active }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = window.__nativeFixture;
    const { control, feature } = fixture.sessions.get(pty);
    const work = terminalWork(1, active ? 1 : 2, { started_event_id: 1, state: active ? 'active' : 'succeeded',
      terminal: !active, outcome: active ? 'pending' : 'succeeded' });
    feature.observations.set(work.observation_id, work);
    feature.push(work, active ? 'created' : 'updated');
    control.activity = active ? 'running' : 'idle';
    control.observation.execution.owned_execution_alive = active;
    await fixture.publish(pty);
  }, { pty, active });
  await observeWork(true);
  await expect(row.locator('.status-dot.running')).toBeVisible();
  const ownership = () => page.evaluate(pty => {
    const fixture = window.__nativeFixture;
    const session = fixture.sessions.get(pty);
    return { native: [...fixture.sessions.keys()], closed: fixture.closed, work: [...session.feature.observations.values()],
      settings: session.feature.config.current, writes: session.feature.config.requests.filter(r => /\.(plan|apply)$/.test(r.operation)) };
  }, pty);
  const beforeMove = await ownership();
  await hoverDrop(page, row, to.locator('.add-runner'), false);
  await expect(to.locator('.runner-drop-space')).toBeVisible();
  await page.mouse.up();
  await expect(to.locator(row)).toHaveClass(/active/);
  await expect(to.locator('.status-dot.running')).toBeVisible();
  expect(await ownership()).toEqual(beforeMove);
  expect(await selectedPty(page)).toBe(pty);
  await expect(editor).toHaveValue('Custom domain draft');
  await observeWork(false);
  await expect(row.locator('.status-dot.running')).toHaveCount(0);
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Direct Run');
  expect(await ids(to)).toEqual([moved]);
  expect(await selectedPty(page)).toBe(pty);
  await expect(editor).toHaveValue('Custom domain draft');
  await to.locator('.add-runner').click();
  const added = await to.locator('.runner-row.active').getAttribute('data-runner-id');
  expect(await ids(to)).toEqual([moved, added]);
  await display(page, 'unified');
  expect(await ids(page)).toEqual([peer, moved, added]);
  await create(page);
  const regular = await page.locator('.runner-row.active').getAttribute('data-runner-id');
  await display(page, 'run-mode');
  await expect(domain(page, 'direct-run').locator(row)).toBeVisible();
  await display(page, 'custom');
  expect(await ids(from)).toEqual([peer, regular]);
  expect(await ids(to)).toEqual([moved, added]);
  await page.keyboard.press('Control+3');
  await expect(row.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await expect(editor).toHaveValue('Custom domain draft');
  await row.locator('.nav-row').click({ button: 'middle' });
  await page.getByRole('dialog', { name: 'Close Runner tab' }).locator('.tab-close-confirm').click();
  await expect(row).toHaveCount(0);
  await expect(to.locator('.runner-row.active')).toHaveAttribute('data-runner-id', added);
  expect((await presentation(page)).customDomains.map(d => d.tabs)).toEqual([[peer, regular], [added]]);
});

test('navigation production domains observe starts, persist, add and reorder without changing ownership', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page);
  await expect(domain(page, 'runner')).toBeVisible(); await expect(domain(page, 'runner').locator('.runner-row')).toHaveCount(0);
  await display(page, 'run-mode');
  await expect(page.locator('.runner-domain, .add-runner')).toHaveCount(0);
  await expect(page.locator('.single-entry')).toBeVisible();
  await display(page, 'unified');
  await create(page);
  const firstPty = await selectedPty(page);
  await display(page, 'run-mode');
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(domain(page, 'runner')).toHaveCount(0);
  await publish(page, firstPty, 'issue-run', false);
  await page.waitForTimeout(2100);
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await publish(page, firstPty, modes[0]);
  await expect(domain(page, modes[0])).toBeVisible();
  for (let i = 1; i < modes.length; i++) {
    await display(page, 'unified'); await create(page); await publish(page, await selectedPty(page), modes[i]);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes.length)).toBe(i + 1);
  }
  await display(page, 'run-mode');
  for (const mode of modes) await expect(domain(page, mode).locator('.runner-row')).toHaveCount(1);
  const headings = page.locator('.runner-domain > .sidebar-label');
  const measure = () => headings.evaluateAll(labels => labels.map(label => {
    const { x, y } = label.getBoundingClientRect();
    const tab = label.parentElement.querySelector('.runner-row .nav-row').getBoundingClientRect();
    const previous = label.parentElement.previousElementSibling?.querySelector('.add-runner')
      ?? document.querySelector('.single-entry');
    const { fontFamily, fontSize, fontWeight, color, letterSpacing, textAlign } = getComputedStyle(label);
    return { x, y, tabX: tab.x, tabY: tab.y, gap: y - previous.getBoundingClientRect().bottom,
      tabOffset: tab.y - y, style: { fontFamily, fontSize, fontWeight, color, letterSpacing, textAlign } };
  }));
  await expect(headings).toHaveText(['Pure Direct Run', 'Direct Run', 'Task Run', 'Issue Run']);
  const byModeIds = await ids(page.locator('.runner-domains'));
  const byMode = await measure();
  await info.attach('navigation-by-mode-layout', { body: await page.screenshot(), contentType: 'image/png' });
  await display(page, 'unified');
  await expect(headings).toHaveText(['Runner']);
  expect((await ids(page.locator('.runner-domains')))).toEqual(byModeIds);
  const unified = await measure();
  expect(unified[0]).toEqual(byMode[0]);
  for (const layout of [...unified, ...byMode]) {
    expect(layout).toMatchObject({ x: unified[0].x, tabX: unified[0].tabX,
      gap: 12, tabOffset: unified[0].tabOffset, style: unified[0].style });
  }
  await info.attach('navigation-unified-layout', { body: await page.screenshot(), contentType: 'image/png' });
  await info.attach('navigation-domain-geometry', { body: JSON.stringify({ unified, byMode }), contentType: 'application/json' });
  await display(page, 'run-mode');
  const beforeAdd = await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length);
  await domain(page, 'task-run').locator('.add-runner').click();
  await expect(domain(page, 'task-run').locator('.runner-row')).toHaveCount(2);
  const addedTaskId = await domain(page, 'task-run').locator('.runner-row.active').getAttribute('data-runner-id');
  await domain(page, 'task-run').locator('.add-runner').click();
  await expect(domain(page, 'task-run').locator('.runner-row')).toHaveCount(3);
  const task = domain(page, 'task-run'), rows = task.locator('.runner-row');
  const original = await ids(task), selected = await page.locator('.runner-row.active').getAttribute('data-runner-id');
  await page.locator('.composer textarea').fill('navigation draft');
  const ownership = await page.evaluate(() => ({ tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs,
    native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
  const preferences = () => page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'));
  await expect(quickField(page, 'Run Mode')).toBeEnabled();
  const requestedBefore = await preferences();
  const configWrites = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(s => s.feature?.config.requests ?? []).filter(r => r.operation !== 'session_config.inspect').length);
  const writesBefore = await configWrites();
  const activePty = await selectedPty(page);
  await setOwnedExecution(page, activePty, true);
  await mouseMove(page, rows.nth(2), rows.nth(0), false, info);
  await expect.poll(() => ids(task)).toEqual([original[2], original[0], original[1]]);
  await setOwnedExecution(page, activePty, false);
  await sweepDown(page, rows, [original[2], original[0], original[1]], info);
  await expect.poll(() => ids(task)).toEqual(original);
  await mouseMove(page, rows.nth(0), rows.nth(1), true, info);
  await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
  expect(await preferences()).toBe(requestedBefore);
  expect(await configWrites()).toBe(writesBefore);
  await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', selected);
  await expect(page.locator('.composer textarea')).toHaveValue('navigation draft');
  const after = await page.evaluate(() => ({ tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs,
    native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
  expect(after).toEqual(ownership);
  for (const d of await page.locator('.runner-domain').all()) {
    const add = await d.locator('.add-runner').boundingBox(), last = await d.locator('.runner-row').last().boundingBox();
    expect(add.y).toBeGreaterThanOrEqual(last.y + last.height);
    expect(add.height).toBe(36);
    expect(last.height).toBe(36);
    expect(add.x).toBe(last.x);
    expect(add.width).toBe(last.width);
    await expect(d.locator('.add-runner')).toHaveCSS('background-color', 'rgb(214, 239, 223)');
  }
  await expect(page.locator('.runner-management')).toHaveCount(0);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.keyboard.press('Control+3');
  await expect(task.locator('.runner-row').first().locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  const stored = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
  expect(stored).not.toMatch(/observation_id|submission_request|navigation draft|pty-|generation|unread/);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length)).toBe(beforeAdd);
  await page.reload();
  for (const mode of modes) await expect(domain(page, mode)).toBeVisible();
  await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
  await info.attach('navigation-restored', { body: await page.screenshot(), contentType: 'image/png' });
  for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
    await chooseAppPreference(page, 'settings', 'language', language);
    await chooseAppPreference(page, 'view', 'theme', theme);
    await expect(appItem(page, 'domain').locator('.menu-value')).toHaveText(language === 'ko' ? '실행 모드별' : 'By execution mode');
    await page.keyboard.press('Escape');
    await expect(page.locator('.runner-domain')).toHaveCount(4);
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', theme);
    const add = page.locator('.add-runner').first();
    await expect(add).toHaveCSS('height', '36px');
    await expect(add).toHaveCSS('font-size', '22px');
    await expect(add).toHaveCSS('border-radius', '6px');
    await expect(add).toHaveCSS('color', theme === 'light' ? 'rgb(23, 101, 59)' : 'rgb(161, 237, 190)');
    await expect(add).toHaveCSS('border-color', theme === 'light' ? 'rgb(138, 197, 161)' : 'rgb(57, 121, 82)');
    await expect(add).toHaveCSS('background-color', theme === 'light' ? 'rgb(214, 239, 223)' : 'rgb(25, 59, 41)');
    await add.hover();
    await expect(add).toHaveCSS('background-color', theme === 'light' ? 'rgb(189, 228, 205)' : 'rgb(36, 83, 57)');
    await page.mouse.move(700, 20);
    await info.attach(`navigation-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  const startHover = async () => {
    await hoverDrop(page, rows.last(), rows.first(), false);
    await expect(page.locator('.runner-drop-space')).toHaveCount(1);
  };
  const cursorTarget = rows.first().locator('.nav-row');
  const normalCursor = await cursorTarget.evaluate(node => getComputedStyle(node).cursor);
  await startHover();
  await expect(cursorTarget).toHaveCSS('cursor', 'move');
  await page.mouse.move(page.viewportSize().width - 10, 50);
  await expect(cursorTarget).toHaveCSS('cursor', 'not-allowed');
  await page.keyboard.press('Escape');
  await expect(cursorTarget).toHaveCSS('cursor', normalCursor);
  await page.mouse.up();
  await expectDragCleared(page);
  const savedOrder = (await presentation(page)).order;
  const settledRows = await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().y));
  await startHover();
  await expect.poll(async () => (await rows.first().boundingBox()).y).toBe(settledRows[1]);
  await info.attach('navigation-dragging-black', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expectDragCleared(page);
  await startHover();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up();
  await expectDragCleared(page);
  await page.evaluate(() => document.addEventListener('gotpointercapture', event => {
    window.releaseTabCapture = () => event.target.releasePointerCapture(event.pointerId);
  }, { once: true }));
  await startHover();
  await page.evaluate(() => window.releaseTabCapture());
  const firstRow = await rows.first().boundingBox();
  await page.mouse.move(firstRow.x + 51, firstRow.y + 2);
  await expectDragCleared(page);
  await page.mouse.up();
  await page.evaluate(() => document.addEventListener('gotpointercapture', event => {
    window.cancelTabPointer = () => event.target.dispatchEvent(new PointerEvent('pointercancel', {
      bubbles: true, pointerId: event.pointerId, pointerType: event.pointerType,
    }));
  }, { once: true }));
  await startHover();
  await page.evaluate(() => window.cancelTabPointer());
  await page.mouse.up();
  await expectDragCleared(page);
  expect(await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().y))).toEqual(settledRows);
  await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
  await task.locator(`[data-runner-id="${addedTaskId}"] .nav-row`).click();
  const restoredPty = await selectedPty(page);
  await startHover(); await publish(page, restoredPty, 'issue-run');
  await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveCount(2);
  await expect(domain(page, 'issue-run').locator(`[data-runner-id="${addedTaskId}"]`)).toBeVisible();
  await expectDragCleared(page); await page.mouse.up();
  expect((await presentation(page)).order).toEqual(savedOrder);
});
