import { appItem, chooseAppPreference } from './application-menu.mjs';

export function registerCustomDomains({ test, expect, transport, configure, create }) {
  const sections = page => page.locator('.runner-domains > .runner-domain');
  const titles = page => page.locator('.runner-domains .custom-domain-label');
  const active = page => page.locator('.runner-row.active');
  const tabIds = section => section.locator('.runner-row').evaluateAll(rows => rows.map(row => row.dataset.runnerId));
  const layout = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.customDomains);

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
    expect(await tabIds(page)).toEqual([...original[0].tabs, ...original[1].tabs]);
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
    const result = [{ ...original[1], tabs: merged }];
    expect(await layout(page)).toEqual(result);
    await display(page, 'run-mode');
    expect(await tabIds(page)).toEqual([...original[0].tabs, ...original[1].tabs, allocated]);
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
    expect(await layout(page)).toEqual([initial[2], { ...initial[1], tabs: initial[0].tabs }]);
    await chooseAppPreference(page, 'settings', 'language', 'en');
    await page.keyboard.press('Escape');
    await display(page, 'unified');
    await create(page);
    const allocated = await active(page).getAttribute('data-runner-id');
    expect((await layout(page))[0]).toEqual({ ...initial[2], tabs: [allocated] });
  });
}

