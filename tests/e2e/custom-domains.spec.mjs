import { drop } from './composer-drop.mjs';
import { appItem, chooseAppPreference, openAppMenu, openAppEntry } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';
import { ids, presentation, selectedPty, display as selectDomainDisplay, publish } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();

const sections = page => page.locator('.runner-domains > .runner-domain');

const titles = page => page.locator('.runner-domains .custom-domain-label');

const active = page => page.locator('.runner-row.active');

const tabIds = section => section.locator('.runner-row').evaluateAll(rows => rows.map(row => row.dataset.runnerId));

const layout = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.customDomains);

const heading = (page, name) => page.getByRole('button', { name, exact: true });

const prompt = page => page.getByRole('dialog', { name: 'Delete domain?' });

const closed = page => page.evaluate(() => window.__nativeFixture.closed);

async function deleteItem(page, name) {
  await heading(page, name).press('Shift+F10');
  return page.getByRole('menu', { name, exact: true }).getByRole('menuitem', { name: 'Delete', exact: true });
}

async function activePty(page) {
  const output = page.locator('.xterm-rows');
  await expect(output).toContainText(/pty-\d+:/);
  return (await output.innerText()).match(/pty-\d+(?=:)/)[0];
}

async function setRunning(page, id, running) {
  await page.evaluate(async ([id, running]) => {
    const fixture = window.__nativeFixture, { control } = fixture.sessions.get(id);
    control.observation.execution.owned_execution_alive = running;
    control.activity = running ? 'running' : 'idle';
    await fixture.publish(id);
  }, [id, running]);
}

async function display(page, value) {
  await chooseAppPreference(page, 'view', 'domain', value);
  if (await appItem(page, 'domain').isVisible()) await page.keyboard.press('Escape');
}

async function addDomain(page, heading, name) {
  await heading.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  const input = page.getByRole('textbox', { name: 'Domain name' });
  await input.fill(name);
  await input.press('Enter');
}

async function dragTo(page, source, target, edge = 'center') {
  const [from, to] = await Promise.all([source.boundingBox(), target.boundingBox()]);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const y = edge === 'end' ? to.y + to.height - 3 : edge === 'start' ? to.y + 3 : to.y + to.height / 2;
  await page.mouse.move(to.x + to.width / 2, y);
}

test('navigation moves a Runner to a new Custom domain before inline naming', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await create(page);
  await selectDomainDisplay(page, 'custom');
  const [peer, selected] = await ids(page);
  const pty = await selectedPty(page);
  const draft = page.locator('.composer textarea');
  await draft.fill('Custom domain draft');
  await drop(page, ['/fixture/one.txt']);
  const attachment = page.locator('.attachment-chip .attachment-open');
  await expect(attachment).toHaveAttribute('title', '/fixture/one.txt');
  await setRunning(page, pty, true);
  const move = page.locator('[data-context-item="move"]');
  const flyout = page.locator('.hub-context-flyout');
  const action = flyout.getByRole('menuitem', { name: 'Move to New Domain' });
  const input = page.locator('.domain-rename input');
  await active(page).click({ button: 'right' });
  await move.press('ArrowRight');
  await expect(action).toBeFocused();
  await expect(action.locator('.hub-context-menu-icon')).toHaveText('+');
  await expect(action).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('New Domain');
  expect(await tabIds(sections(page).first())).toEqual([peer]);
  expect(await tabIds(sections(page).nth(1))).toEqual([selected]);
  await expect(active(page).locator('.status-dot.running')).toBeVisible();
  expect(await selectedPty(page)).toBe(pty);
  await expect(draft).toHaveValue('Custom domain draft');
  await expect(attachment).toHaveAttribute('title', '/fixture/one.txt');
  await input.fill('Projects');
  await input.press('Enter');
  await expect(heading(page, 'Projects')).toBeFocused();
  await setRunning(page, pty, false);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await sections(page).first().locator('.runner-row').click({ button: 'right' });
  await move.hover();
  const createNew = flyout.getByRole('menuitem', { name: '새 도메인으로 이동' });
  await expect(flyout.getByRole('menuitem').first()).toHaveAccessibleName('Projects');
  await expect(flyout.locator('[role="separator"] + button')).toHaveAccessibleName('새 도메인으로 이동');
  await expect(createNew).toBeInViewport({ ratio: 1 });
  await createNew.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('새 도메인');
  await input.fill('Discard');
  await input.press('Escape');
  await expect(heading(page, '새 도메인')).toBeFocused();
  await expect(active(page)).toHaveAttribute('data-runner-id', selected);
  await expect(draft).toHaveValue('Custom domain draft');
  const names = ['Default Domain', '새 도메인', 'Projects'];
  await expect(titles(page)).toHaveText(names);
  await active(page).click({ button: 'right' });
  await move.press('ArrowRight');
  await expect(flyout.getByRole('menuitem')).toHaveText(['Default Domain', '새 도메인', '+새 도메인으로 이동']);
  await expect(flyout.getByRole('separator')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(createNew).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(move).toBeFocused();
  await page.keyboard.press('Escape');
  const saved = await layout(page);
  expect(saved.map(d => d.tabs)).toEqual([[], [peer], [selected]]);
  await page.reload();
  await expect(titles(page)).toHaveText(names);
  expect(await layout(page)).toEqual(saved);
  for (const [i, domain] of saved.entries()) expect(await tabIds(sections(page).nth(i))).toEqual(domain.tabs);
});

test('navigation Custom domain deletion preserves the last domain and removes empty domains immediately', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page); await display(page, 'custom');
  const first = heading(page, 'Default Domain');
  const last = await deleteItem(page, 'Default Domain');
  await expect(last).toBeDisabled();
  await expect(last).toHaveAccessibleDescription('At least one custom domain must remain.');
  await expect(page.getByRole('menuitem').last()).toHaveText('Delete');
  await expect(page.getByRole('menu', { name: 'Default Domain' }).getByRole('separator')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await addDomain(page, first, 'Next');
  await (await deleteItem(page, 'Default Domain')).click();
  await expect(titles(page)).toHaveText(['Next']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await closed(page)).toEqual([]);
  await page.reload();
  await expect(titles(page)).toHaveText(['Next']);
  await create(page);
  await expect(sections(page).first().locator('.runner-row')).toHaveCount(1);
  expect((await layout(page))[0].tabs).toEqual(await tabIds(sections(page).first()));
});

test('navigation Custom domain deletion responds to work stopping, moving and starting during confirmation', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page); await create(page); await display(page, 'custom');
  const name = 'Default Domain', pty = await activePty(page);
  await addDomain(page, heading(page, name), 'Next');
  await setRunning(page, pty, true);
  const disabled = await deleteItem(page, name);
  await expect(disabled).toBeDisabled();
  await expect(disabled).toHaveAccessibleDescription('This domain contains a Runner with active work.');
  await page.keyboard.press('Escape');
  await setRunning(page, pty, false);
  await (await deleteItem(page, name)).click();
  await expect(prompt(page)).toBeVisible();
  await setRunning(page, pty, true);
  await expect(prompt(page).getByRole('button', { name: 'Delete' })).toBeDisabled();
  await expect(prompt(page).getByRole('status')).toHaveText('This domain contains a Runner with active work.');
  await prompt(page).getByRole('button', { name: 'Cancel' }).click();
  expect(await closed(page)).toEqual([]);
  await dragTo(page, sections(page).first().locator('.runner-row .nav-row'), sections(page).last());
  await page.mouse.up();
  await expect(sections(page).last().locator('.runner-row')).toHaveCount(1);
  await (await deleteItem(page, name)).click();
  await expect(titles(page)).toHaveText(['Next']);
  expect(await closed(page)).toEqual([]);
  expect(await activePty(page)).toBe(pty);
});

for (const outcome of ['all Runner terminations', 'partial failure and retry', 'late exit after dismissal'])
test(`navigation Custom domain deletion waits for ${outcome}`, async ({ page }) => {
  const fails = outcome !== 'all Runner terminations';
  const dismiss = outcome === 'late exit after dismissal';
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page); await create(page); const first = await activePty(page);
  await create(page); const second = await activePty(page);
  await display(page, 'custom');
  const name = 'Default Domain';
  await addDomain(page, heading(page, name), 'Keep');
  await sections(page).last().locator('.add-runner').click();
  const other = await activePty(page);
  await sections(page).first().locator('.runner-row .nav-row').last().click();
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'removal')).toBeChecked();
  await appItem(page, 'removal').click();
  await page.keyboard.press('Escape');
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(id).control.unverified = true;
    await fixture.publish(id);
  }, second);
  await (await deleteItem(page, name)).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(prompt(page).locator('dd')).toHaveText([name, '2']);
  await expect(prompt(page)).toContainText('terminate its Runner processes');
  await expect(prompt(page)).toContainText('current work state of some Runners could not be verified');
  await prompt(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(sections(page).first().locator('.runner-row')).toHaveCount(2);
  expect(await closed(page)).toEqual([]);
  await page.evaluate(([second, fails]) => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => command === 'pty_close' && args.id === second
      ? new Promise((resolve, reject) => { window.releaseDomainClose = () => {
        native.invoke = invoke;
        if (fails) reject({ code: 'termination-failed', detail: 'fixture domain close denied' });
        else resolve(invoke(command, args));
      }; }) : invoke(command, args);
  }, [second, fails]);
  await (await deleteItem(page, name)).click();
  await prompt(page).getByRole('button', { name: 'Delete' }).click();
  await expect(prompt(page)).toHaveCount(0);
  await expect.poll(() => closed(page)).toEqual([first]);
  await expect(titles(page)).toHaveText([name, 'Keep']);
  await expect(active(page)).toHaveText(/Runner 3/);
  expect(await activePty(page)).toBe(other);
  await page.evaluate(() => window.releaseDomainClose());
  if (fails) {
    const failure = page.locator('.termination-failures button');
    await expect(failure).toHaveCount(1);
    await expect(await deleteItem(page, name)).toHaveAccessibleDescription('Retry the failed Runner termination before deleting this domain.');
    await page.keyboard.press('Escape');
    await failure.click();
    await expect(page.locator('.runner-output-diagnostic').last()).toContainText('fixture domain close denied');
    await failure.click({ button: 'right' });
    const retry = page.getByRole('menuitem', { name: 'Retry Runner Termination' });
    await expect(page.getByRole('button', { name: 'Dismiss retained log' })).toHaveCount(0);
    await expect(retry).toBeEnabled();
    if (dismiss) {
      await page.getByRole('menuitem', { name: 'Close Tab' }).click();
      const closeTab = page.getByRole('dialog', { name: 'Close Tab' });
      await expect(closeTab).toContainText('process may continue running');
      await expect(closeTab.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await closeTab.getByRole('button', { name: 'Cancel' }).click();
      await expect(failure).toBeFocused();
      expect(await closed(page)).toEqual([first]);
      await failure.press('Shift+F10');
      await page.getByRole('menuitem', { name: 'Close Tab' }).click();
      await closeTab.getByRole('button', { name: 'Close Tab' }).click();
      await expect(failure).toHaveCount(0);
      await expect(await deleteItem(page, name)).toHaveAccessibleDescription(
        'This domain cannot be deleted until Runner termination is confirmed.');
      await page.keyboard.press('Escape');
      expect(await closed(page)).toEqual([first]);
      await page.evaluate(id => window.__nativeFixture.exit(id, 0), second);
    } else await retry.click();
    await expect(failure).toHaveCount(0);
    await expect(titles(page)).toHaveText([name, 'Keep']);
    const deleteDomain = await deleteItem(page, name);
    await expect(deleteDomain).toBeEnabled();
    await deleteDomain.click();
  }
  await expect(titles(page)).toHaveText(['Keep']);
  await expect.poll(() => closed(page)).toEqual(dismiss ? [first] : [first, second]);
  expect((await layout(page)).map(({ name }) => name)).toEqual(['Keep']);
});

for (const interaction of ['menu', 'drag']) test('navigation Custom domain move and merge via ' + interaction, async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await create(page);
  await display(page, 'custom');
  const first = page.getByRole('button', { name: 'Default Domain', exact: true });
  await addDomain(page, first, 'Destination');
  const destination = page.getByRole('button', { name: 'Destination', exact: true });
  const targetSection = sections(page).filter({ has: destination });
  await targetSection.locator('.add-runner').click();
  await addDomain(page, destination, 'Empty');
  const empty = page.getByRole('button', { name: 'Empty', exact: true });
  const original = await layout(page);
  const sourceSection = sections(page).filter({ has: first });
  const sourceTab = sourceSection.locator('.runner-row').last();
  await sourceTab.locator('.nav-row').click();
  const selected = await active(page).getAttribute('data-runner-id');
  const output = page.locator('.xterm-rows');
  await expect(output).toContainText(/pty-\d+:/);
  const pty = (await output.innerText()).match(/pty-\d+/)[0];
  const editor = page.locator('.composer textarea');
  await editor.fill('Draft retained during domain changes');
  const connections = () => page.evaluate(() => ({
    sessions: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed,
  }));
  const before = await connections();

  if (interaction === 'menu') {
    await first.press('Shift+F10');
    const parent = page.getByRole('menu', { name: 'Default Domain' });
    for (const [index, name] of ['Add Domain', 'Rename', 'Move', 'Merge'].entries()) {
      await expect(parent.getByRole('menuitem').nth(index)).toHaveAccessibleName(name);
    }
    const move = parent.getByRole('menuitem', { name: 'Move' });
    const merge = parent.getByRole('menuitem', { name: 'Merge' });
    await merge.hover();
    const mergeMenu = page.getByRole('menu', { name: 'Merge', exact: true });
    await expect(mergeMenu.getByRole('menuitem')).toHaveText(['Destination', 'Empty']);
    await page.keyboard.press('Escape');
    await expect(merge).toBeFocused();
    await move.press('ArrowRight');
    const flyout = page.getByRole('menu', { name: 'Move', exact: true });
    await expect(flyout.getByRole('menuitem')).toHaveText(['Top', 'Below Destination', 'Below Empty', 'Bottom']);
    expect((await flyout.boundingBox()).x).toBeGreaterThan((await parent.boundingBox()).x);
    await expect(flyout.getByRole('menuitem', { name: 'Top' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(move).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(first).toBeFocused();
  } else {
    const normalCursor = await destination.evaluate(node => getComputedStyle(node).cursor);
    await dragTo(page, first, destination);
    await expect(destination).toHaveCSS('cursor', 'move');
    await page.mouse.move(page.viewportSize().width - 10, 50);
    await expect(destination).toHaveCSS('cursor', 'not-allowed');
    await page.keyboard.press('Escape');
    await expect(destination).toHaveCSS('cursor', normalCursor);
    await page.mouse.up();
    await expect(titles(page)).toHaveText(['Default Domain', 'Destination', 'Empty']);
    const peerTop = (await targetSection.boundingBox()).y;
    await dragTo(page, first, page.locator('.runner-domains'), 'end');
    await expect(page.locator('.domain-drag-preview')).toHaveText('Default Domain');
    await expect(page.locator('.domain-drop-space')).toBeVisible();
    await expect.poll(async () => (await targetSection.boundingBox()).y).toBeLessThan(peerTop);
    await expect(page.locator('[data-domain-merge-target]')).toHaveCount(0);
    await page.mouse.up();
  }
  await expect(titles(page)).toHaveText(['Destination', 'Empty', 'Default Domain']);
  expect(await layout(page)).toEqual([original[1], original[2], original[0]]);
  await expect(active(page)).toHaveAttribute('data-runner-id', selected);
  expect(await connections()).toEqual(before);

  // Ordinary allocation in another projection still uses the reordered custom top.
  await display(page, 'unified');
  expect(await tabIds(page)).toEqual([...original[1].tabs, ...original[0].tabs]);
  await create(page);
  const allocated = await active(page).getAttribute('data-runner-id');
  await display(page, 'custom');
  await sourceTab.locator('.nav-row').click();
  await expect(editor).toHaveValue('Draft retained during domain changes');
  expect(await tabIds(targetSection)).toEqual([...original[1].tabs, allocated]);

  async function mergeInto(source, target) {
    await source.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Merge', exact: true }).click();
    await page.getByRole('menu', { name: 'Merge', exact: true }).getByRole('menuitem', { name: target }).click();
  }
  if (interaction === 'menu') {
    await mergeInto(first, 'Destination');
    await expect(destination).toBeFocused();
  } else {
    await dragTo(page, first, destination);
    const highlight = page.locator('[data-domain-merge-target]');
    await expect(highlight).toHaveAttribute('data-domain', original[1].id);
    await expect(highlight.getByRole('status')).toHaveText('Merge into Destination');
    await expect(page.locator('.domain-drop-space')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(highlight).toHaveCount(0);
    await expect(page.locator('.domain-drag-preview')).toHaveCount(0);
    await expect(titles(page)).toHaveText(['Destination', 'Empty', 'Default Domain']);
    await dragTo(page, first, destination);
    await page.mouse.up();
  }
  await expect(titles(page)).toHaveText(['Destination', 'Empty']);
  await expect(active(page)).toHaveAttribute('data-runner-id', selected);
  await expect(editor).toHaveValue('Draft retained during domain changes');
  await expect(output).toContainText(pty + ':');
  const merged = [...original[1].tabs, allocated, ...original[0].tabs];
  expect(await tabIds(targetSection)).toEqual(merged);
  if (interaction === 'menu') await mergeInto(empty, 'Destination');
  else {
    await dragTo(page, empty, destination);
    await expect(page.locator('[data-domain-merge-target]')).toHaveCount(1);
    await page.mouse.up();
  }
  await expect(titles(page)).toHaveText(['Destination']);
  await destination.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Merge', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  const result = [{ ...original[1], tabs: merged,
    names: [...original[1].names, 'Runner 4', ...original[0].names] }];
  expect(await layout(page)).toEqual(result);
  await display(page, 'run-mode');
  expect(await tabIds(page)).toEqual(merged);
  await display(page, 'custom');
  await page.reload();
  await expect(titles(page)).toHaveText(['Destination']);
  await expect.poll(() => tabIds(targetSection)).toEqual(merged);
  expect(await layout(page)).toEqual(result);
});

test('navigation Custom domain boundary drop and merge into an empty domain', async ({ page }) => {
  await transport(page, undefined, { auto: true });
  await configure(page);
  await create(page);
  await display(page, 'custom');
  const first = page.getByRole('button', { name: 'Default Domain', exact: true });
  await addDomain(page, first, 'Empty');
  const empty = page.getByRole('button', { name: 'Empty', exact: true });
  await addDomain(page, empty, 'Spare');
  const spare = page.getByRole('button', { name: 'Spare', exact: true });
  const initial = await layout(page);
  await dragTo(page, spare, sections(page).filter({ has: empty }), 'start');
  await expect(page.locator('.domain-drop-space')).toBeVisible();
  await page.mouse.up();
  await expect(titles(page)).toHaveText(['Default Domain', 'Spare', 'Empty']);

  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await dragTo(page, first, empty);
  await expect(page.locator('[data-domain-merge-target]')).toHaveAttribute('data-domain', initial[1].id);
  await expect(page.locator('[data-domain-merge-target]').getByRole('status')).toHaveText('Empty에 병합');
  await page.mouse.up();
  await expect(titles(page)).toHaveText(['Spare', 'Empty']);
  expect(await layout(page)).toEqual([initial[2], { ...initial[1], tabs: initial[0].tabs, names: initial[0].names }]);
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await page.keyboard.press('Escape');
  await display(page, 'unified');
  await create(page);
  const allocated = await active(page).getAttribute('data-runner-id');
  expect((await layout(page))[0]).toEqual({ ...initial[2], tabs: [allocated] });
});

test('navigation Custom creates peer domains, renames them and preserves the displayed seed order', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  await publish(page, await selectedPty(page), 'issue-run');
  await create(page);
  const unified = await ids(page);
  await selectDomainDisplay(page, 'run-mode');
  await expect.poll(() => ids(page)).toEqual([...unified].reverse());
  await openAppEntry(page, 'view', 'domain');
  const displayOptions = page.getByRole('menu', { name: 'Domain display' }).getByRole('menuitemradio');
  for (const [i, name] of ['Unified', 'By execution mode', 'Custom'].entries()) {
    await expect(displayOptions.nth(i)).toHaveAccessibleName(name);
  }
  await appItem(page, 'custom').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const headings = page.locator('.runner-domain > .sidebar-label');
  await expect(headings).toHaveText(['Default Domain']);
  await expect(headings).toHaveCSS('font-size', '10px');
  expect(await ids(page)).toEqual([...unified].reverse());
  const original = (await presentation(page)).customDomains[0].id;
  await headings.first().dblclick();
  const input = page.getByRole('textbox', { name: 'Domain name' });
  await expect(input).toBeFocused();
  await input.fill('Primary'); await input.press('Enter');
  await headings.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  await expect(input).toBeFocused();
  await input.fill('Projects'); await input.press('Enter');
  await headings.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(headings).toHaveText(['Primary', 'New Domain', 'Projects']);
  await headings.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(input).toBeFocused();
  await input.fill('Empty'); await input.press('Enter');
  const layout = (await presentation(page)).customDomains;
  expect(layout.map(d => d.name)).toEqual(['Primary', 'Empty', 'Projects']);
  expect(layout[0].id).toBe(original);
  await expect(page.locator('[data-empty-custom-domain] .add-runner')).toHaveCount(2);
  for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
    await chooseAppPreference(page, 'settings', 'language', language);
    await chooseAppPreference(page, 'view', 'theme', theme);
    await expect(appItem(page, 'domain').locator('.menu-value')).toHaveText(language === 'en' ? 'Custom' : '사용자 지정');
    await page.keyboard.press('Escape');
    await expect(page.locator('.hub')).toHaveAttribute('data-theme', theme);
    await headings.nth(1).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: language === 'en' ? 'Add Domain' : '도메인 추가' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: language === 'en' ? 'Rename' : '도메인 이름 변경' })).toBeVisible();
    await info.attach(`custom-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
  }
  await page.reload();
  await expect(headings).toHaveText(['Primary', 'Empty', 'Projects']);
  expect((await presentation(page)).customDomains).toEqual(layout);
  expect(await ids(page)).toEqual([...unified].reverse());
});
