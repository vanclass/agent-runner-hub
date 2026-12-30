import { test, expect, configure, launchProduct, transport } from './runner-test-setup.mjs';
import { tabAction, activeFixtureSession } from './runner-tab-actions.mjs';
import { openAppEntry } from './application-menu.mjs';
import { quickField, chooseQuick, quickMenu } from './quick-settings-actions.mjs';
import { display, domain, ids } from './runner-navigation-fixture.mjs';

async function mainWindow(page, startupConfig) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true, startupConfig,
    extraTargetProjects: ['Game', 'Flat'], design: { ids: {
      Game: 'a'.repeat(32), Other: 'b'.repeat(32), Flat: 'c'.repeat(32),
    } } });
  await configure(page);
}

async function connect(manager) {
  const main = await manager.context().newPage();
  await mainWindow(main);
  await main.exposeFunction('receipt', payload => manager.evaluate(value =>
    window.managementFixture.emit(value, 'project-product-run-receipt'), payload));
  await main.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (method, args, ...rest) => args?.event === 'project-product-run-receipt' && method.endsWith('emit_to')
      ? window.receipt(args.payload) : invoke(method, args, ...rest);
  });
  await manager.exposeFunction('productEntry', payload => main.evaluate(value =>
    window.__nativeFixture.nativeEvent('project-product-run', value), payload));
  return main;
}

const launch = async (manager, mode) => {
  await manager.locator('.management-projects [aria-current]').click({ button: 'right' });
  await manager.getByRole('menuitem', { name: mode, exact: true }).click();
  await expect(manager.getByRole('menu')).toHaveCount(0);
  await expect(manager.locator('.product-run-feedback')).toContainText('Check setup');
};

export function productCases(openManagement, multi) {
  test('Background Product captures membership and retains the edited Project after dismissal', async ({ page }) => {
    await multi(page);
    await page.getByRole('button', { name: 'Convert' }).click();
    await page.getByLabel('Shared directories').fill('Pending');
    const before = await page.evaluate(() => {
      window.productEntry = payload => { window.launch = payload; };
      return window.managementFixture.requests;
    });
    const other = page.getByRole('button', { name: 'Other', exact: true });
    await other.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Art Run' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.launch?.run)).toEqual({
      mode: 'art-run', product: 'Other', registration: 'b'.repeat(32), members: ['Game', 'Other'],
    });
    await other.press('Shift+F10');
    await expect(page.getByRole('menuitem').first()).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.managementFixture.emit({ id: window.launch.id, tab: 'Runner 8' },
      'project-product-run-receipt'));
    await expect(page.locator('.product-run-feedback')).toContainText('Runner 8');
    await expect(page.locator('.management-projects [aria-current]')).toHaveText('Game');
    await expect(page.getByLabel('Shared directories')).toHaveValue('Pending');
    expect(await page.evaluate(() => window.managementFixture.requests)).toEqual(before);
  });
  test('Language Product entry preserves unsaved Settings on older Runner', async ({ page }, info) => {
    test.setTimeout(90000);
    const main = await connect(page);
    await openManagement(page, 'settings-controls');
    await page.getByRole('button', { name: 'Game', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Pending 🚀 | 원고');
    const row = page.locator('.management-projects [aria-current]');
    await row.press('Shift+F10');
    await expect(page.getByRole('menuitem')).toHaveText(['Design Run', 'Art Run', 'Language Run']);
    const button = page.getByRole('menuitem', { name: 'Language Run', exact: true });
    await button.focus();
    await page.screenshot({ path: info.outputPath('product.png') });
    await button.press('Enter');
    await main.locator('.quick-grid [name=product]').click();
    await expect(main.locator('.quick-popover')).toContainText('Restart Runner');
    await expect(name).toHaveValue('Pending 🚀 | 원고');
    await page.setViewportSize({ width: 980, height: 700 });
    await page.evaluate(() => window.managementFixture.language('ko'));
    await row.press('Shift+F10');
    await expect(page.getByRole('group', { name: '제품 실행' }).getByRole('menuitem'))
      .toHaveText(['디자인 실행', '아트 실행', '언어 실행']);
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
    await expect(page.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('Pending 🚀 | 원고');
    await page.screenshot({ path: info.outputPath('product-ko.png') });
  });

  for (const close of [true, false]) test('Delayed Product plan ' + (close ? 'cancelled by closure' : 'finishes out of order'),
    async ({ page }) => {
      test.setTimeout(60000);
      await mainWindow(page, { 'pty-1': { holdOperation: 'session_config.plan' } });
      await launchProduct(page, 'design-run');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.config.requests
        .some(request => request.operation === 'session_config.plan'))).toBe(true);
      const settings = page.locator('.runner-quick-settings');
      await expect(settings).toBeInViewport();
      await expect(settings).toHaveAttribute('aria-busy', 'true');
      await expect(settings.locator('.quick-grid > button[aria-disabled=true]')).toHaveCount(7);
      await expect(page.locator('.runner-quick-settings + .runner-composer textarea')).toBeDisabled();
      const geometry = () => settings.evaluate(node => [node.offsetTop, node.offsetHeight, node.nextElementSibling.offsetTop]);
      const starting = await geometry();
      await settings.locator('[name=mode]').press('Enter');
      await expect(settings.locator('.quick-popover')).toHaveCount(0);
      await launchProduct(page, 'art-run', 'Game', ['Game'], 'a'.repeat(32));
      await expect(quickField(page, 'Run Mode')).toHaveText('Art Run');
      await expect(settings.locator('[name=design]')).toBeVisible();
      expect(await geometry()).toEqual(starting);
      const first = page.locator('.runner-row').first();
      if (close) {
        await first.locator('.nav-row').click({ button: 'middle' });
        await page.locator('.tab-close-confirm').click();
        await expect(page.locator('.runner-row')).toHaveCount(1);
      }
      await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.config.complete());
      if (!close) await expect(first.locator('.status-dot.idle')).toBeVisible();
      await expect(quickField(page, 'Project / Target')).toContainText('Game');
      await expect(quickField(page, 'Run Mode')).toHaveText('Art Run');
      expect(await page.evaluate(() => window.__nativeFixture.commands.map(row => row.command)))
        .toEqual(close ? ['/subject product Game'] : ['/subject product Game', '/subject product Exact']);
      if (!close) {
        await first.locator('.nav-row').click();
        await expect(quickField(page, 'Run Mode')).toHaveText('Design Run');
        await expect(settings).toHaveAttribute('aria-busy', 'false');
        await expect(settings.locator('[name=design]')).toBeVisible();
        await expect(page.locator('.runner-quick-settings + .runner-composer textarea')).toBeEnabled();
        expect(await geometry()).toEqual(starting);
      }
    });

  test('Product launch and closure leave name, folder, navigation and draft untouched', async ({ page }) => {
    const main = await connect(page);
    await openManagement(page, 'settings-controls');
    const selected = page.getByRole('button', { name: 'Game', exact: true });
    await selected.click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    const folder = page.getByRole('textbox', { name: 'Folder', exact: true });
    await name.fill('Pending title');
    await folder.fill('C:/pending');
    const before = await page.evaluate(() => window.managementFixture.requests);
    await launch(page, 'Design Run');
    await expect(quickField(main, 'Project / Target')).toContainText('Game');
    await chooseQuick(main, 'Design', 'web-app-ui New');
    const tab = main.locator('.runner-row');
    await expect(tab.locator('.nav-row')).toHaveAttribute('title', /Game · web-app-ui/);
    await tab.locator('.nav-row').click({ button: 'middle' });
    await main.locator('.tab-close-confirm').click();
    await expect(tab).toHaveCount(0);
    await expect(name).toHaveValue('Pending title');
    await expect(folder).toHaveValue('C:/pending');
    await expect(selected).toHaveAttribute('aria-current', 'true');
    expect(await page.evaluate(() => window.managementFixture.requests)).toEqual(before);
  });

  test('Product tabs share an owner while keeping independent subjects, repeated entries and modes', async ({ page }) => {
    test.setTimeout(90000);
    const main = await connect(page);
    await multi(page);
    for (const product of ['Game', 'Other', 'Other', 'Flat']) {
      await page.getByRole('button', { name: product, exact: true }).click();
      await launch(page, 'Design Run');
      await expect(quickField(main, 'Project / Target')).toContainText(product === 'Flat' ? 'Flat' : 'Game');
      await chooseQuick(main, 'Design', 'web-app-ui New');
      await expect(main.locator('.runner-row.active .nav-row')).toHaveAttribute('title', new RegExp(product + ' · web-app-ui'));
    }
    await page.getByRole('button', { name: 'Other', exact: true }).click();
    await launch(page, 'Art Run');
    await chooseQuick(main, 'Design', 'Store UI');
    await chooseQuick(main, 'Design', 'Full inspection');
    await display(main, 'run-mode');
    const design = domain(main, 'design-run');
    await expect(design.locator('.runner-row')).toHaveCount(4);
    expect(new Set(await ids(design)).size).toBe(4);
    await expect(domain(main, 'art-run').locator('.runner-row .nav-row')).toHaveAttribute('title', /Other · shop · Full inspection/);
    await expect(design.locator('.add-runner')).toHaveCount(0);
    await display(main, 'custom');
    await expect(main.locator('.runner-row')).toHaveCount(5);
    await display(main, 'unified');
    await main.keyboard.press('Control+1');
    await expect(main.locator('.runner-row.active .nav-row')).toHaveAttribute('title', /Game · web-app-ui/);
    const id = await activeFixtureSession(main);
    await tabAction(main.locator('.runner-row.active'), 'ready');
    await expect.poll(() => activeFixtureSession(main)).not.toBe(id);
    await expect(main.locator('.runner-row.active .nav-row')).toHaveAttribute('title', /Game · web-app-ui/);
    const next = await activeFixtureSession(main);
    await openAppEntry(main, 'runner', 'restart-all');
    await expect.poll(() => activeFixtureSession(main)).not.toBe(next);
    for (const [index, expected] of ['Game', 'Other', 'Other', 'Flat', 'Other'].entries()) {
      await expect(main.locator('.runner-row .nav-row').nth(index)).toHaveAttribute('title',
        new RegExp(expected + (index === 4 ? ' · shop · Full inspection' : ' · web-app-ui')));
    }
  });

  test('A mismatched Product receipt never enables submission or changes another tab', async ({ page }) => {
    await mainWindow(page);
    await quickField(page, 'Run Mode').click();
    await expect(quickMenu(page)).not.toContainText(/Design Run|Art Run/);
    await page.keyboard.press('Escape');
    await launchProduct(page, 'design-run', 'Game', ['Game'], 'wrong');
    const failure = page.locator('.quick-grid [name=product]');
    await expect(failure).toContainText('Could not verify');
    await expect(page.locator('.runner-quick-settings + .runner-composer textarea')).toBeDisabled();
    await launchProduct(page, 'art-run', 'Absent');
    await expect(failure).toContainText('Could not verify');
    await launchProduct(page, 'art-run', 'Game', ['Game'], 'a'.repeat(32));
    await expect(quickField(page, 'Run Mode')).toHaveText('Art Run');
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  });
}
