import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { test, expect, transport, configure, create, useRunnerTestSettings } from './runner-test-setup.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';

useRunnerTestSettings();

test('gallery follows work identity and visible demand in the mounted Runner log', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await transport(page, undefined, generatedFixture());
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1',
    JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {},
      workCompletionUrlEnabled: true, shortcuts: { assign: 'Enter', entry: 'F3', runner: 'Ctrl+Digit' } })));
  await configure(page);
  await create(page);
  const entry = page.locator('.gallery-entry');
  await expect(entry).toHaveText('2');
  const fixture = generatedFixture();
  const portrait = PNG.sync.write({ width: 60, height: 120, data: Buffer.alloc(60 * 120 * 4, 170) });
  const pixels = Buffer.alloc(480 * 240 * 4);
  for (let y = 0; y < 240; y++) for (let x = 0; x < 480; x++) {
    const edge = Math.min(x, y, 479 - x, 239 - y) < 4;
    pixels.set(edge ? [245, 190, 100, 255] : [30, 60 + y / 2, 135 + x / 4, 255], (y * 480 + x) * 4);
  }
  const landscape = PNG.sync.write({ width: 480, height: 240, data: pixels });
  Object.assign(fixture.generatedImages[0], { width: 480, height: 240,
    byteLength: landscape.length, sha256: createHash('sha256').update(landscape).digest('hex') });
  const data = { ...fixture, generatedPng: [...landscape], portrait: [...portrait],
    hash: createHash('sha256').update(portrait).digest('hex') };
  await page.evaluate(async data => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const { images } = fiber.memoizedProps.session.control;
    const pages = new Map();
    const selector = n => ({ run_mode: 'task-run', repository_namespace: 'repo', task_number: String(n), task_workload_id: String(n) });
    const row = (id, n) => ({ page: n ? selector(n) : null, executionId: 'e' + n,
      image: { ...data.generatedImages[0], sourceSequence: id, imageId: String(id).padStart(32, '0'),
        ...(id % 2 ? { width: 60, height: 120, byteLength: data.portrait.length, sha256: data.hash } : {}) } });
    const live = Array.from({ length: 26 }, (_, i) => row(i + 1, 2));
    live.push(row(1, 2), row(28, 1), row(29, null));
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.reads = [];
    window.fullscreen = false;
    bridge.invoke = async (name, args, options) => {
      if (name === 'image_output') {
        window.exported = JSON.parse(atob(options.headers['x-image']));
        return;
      }
      if (name === 'plugin:window|is_fullscreen') return window.fullscreen;
      if (name === 'plugin:window|set_fullscreen') {
        window.fullscreen = args.value;
        return;
      }
      if (name === 'runner_images_inventory') {
        if (args.page?.task_number === '4') throw Error('no journal');
        return { images: args.page ? [] : live, revision: String(live.length) };
      }
      if (name === 'runner_image_read') {
        window.reads.push(args.imageId);
        const folder = Number(args.imageId) === 30 ? '겨울 여행 사진 모음\\'.repeat(10) : '';
        const path = 'C:\\' + folder + '원본 폴더\\' + Number(args.imageId) + '.image';
        return new Uint8Array([...(args.expected.width === 60 ? data.portrait : data.generatedPng),
          0, ...new TextEncoder().encode(path)]).buffer;
      }
      if (name === 'original_file') {
        if (args.action === 'inspect') {
          if (!window.delayed) await new Promise(resolve => { window.delayed = resolve; });
          return { canOpen: false, canCopy: true, byteLength: args.source.byteLength };
        }
        window.originalAction = args;
        throw 'unavailable';
      }
      return invoke(name, args);
    };
    window.syncGallery = numbers => images.syncPages(numbers.map((n, i) => {
      if (!pages.has(n)) pages.set(n, {});
      return { identity: pages.get(n), number: i + 1, selector: selector(n), completed: true };
    }));
    window.updateGallery = remove => {
      if (remove) live.splice(1, 1);
      else live.push(row(30, 2));
      images.inventoryChanged(String(live.length));
    };
    const session = window.__nativeFixture.sessions.get('pty-1');
    session.control.generatedImageInventory = session.control.generatedImageFiles = { retainedWorkPage: true };
    const snapshot = await invoke('runner_observe', { id: 'pty-1' });
    snapshot.coverage = snapshot.coverage.filter(name => name !== 'generated_images.changed');
    snapshot.coverage.push('generated_images.inventory_changed');
    snapshot.subscription = 2;
    session.channel.onmessage({ type: 'control', id: 'pty-1', update: { kind: 'snapshot', snapshot } });
    window.syncGallery([4, 3, 2, 1]);
  }, data);
  await expect(entry).toHaveText('28');
  expect(await page.evaluate(() => window.reads)).toEqual([]);
  await expect(page.locator('.workspace-context, .generated-images')).toHaveCount(0);
  await page.locator('.work-url-bookmark').click();
  await expect(page.locator('.work-url-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  const gallery = page.locator('.image-gallery');
  const grid = gallery.locator('.gallery-grid');
  const tiles = gallery.locator('.gallery-tile');
  const filter = async name => {
    await gallery.locator('summary').click();
    await gallery.locator('details button').filter({ hasText: name }).click();
  };
  const capture = async name => {
    const path = info.outputPath(name + '.png');
    await page.screenshot({ path });
    await info.attach(name, { path, contentType: 'image/png' });
  };
  await page.mouse.move(5, 5);
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 1080 });
    const icon = await entry.boundingBox(), bookmark = await page.locator('.work-url-bookmark').boundingBox();
    expect([icon.width, icon.height, icon.y]).toEqual([bookmark.width, bookmark.height, bookmark.y]);
    expect(icon.x + icon.width).toBeLessThan(bookmark.x);
    console.log('closed', width, icon, bookmark, await page.locator('.output').boundingBox());
    await capture('closed-' + width);
  }
  const start = Date.now();
  await entry.click();
  await expect(tiles).toHaveCount(28);
  await expect(tiles.first().locator('img')).toHaveJSProperty('naturalHeight', 120);
  console.log('cold thumbnail ms', Date.now() - start);
  await expect(tiles.nth(1).locator('img')).toHaveCSS('object-fit', 'contain');
  expect(await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(4);
  expect(await page.evaluate(() => window.reads.length)).toBeLessThan(28);
  await expect(tiles.first().locator('small')).toHaveText('3P');
  await expect(tiles.nth(26).locator('small')).toHaveText('4P');
  await expect(tiles.last().locator('small')).toHaveCount(0);
  await capture('all');
  await gallery.locator('summary').click();
  await expect(gallery.locator('details button')).toHaveText(['All 28', '1P 0', '2P 0', '3P 26', '4P 1']);
  await capture('pages');
  await page.keyboard.press('Escape');
  await filter('1P');
  await expect(grid).toHaveText('Image list unavailable');
  await filter('2P');
  await expect(grid).toHaveText('No images on this page');
  await filter('3P');
  await expect(tiles).toHaveCount(26);
  await expect(tiles.locator('small')).toHaveCount(0);
  await page.evaluate(() => { window.syncGallery([5, 4, 3, 2, 1]); window.updateGallery(false); });
  await expect(gallery.locator('summary')).toHaveText('4P');
  await expect(tiles).toHaveCount(27);
  await page.setViewportSize({ width: 820, height: 680 });
  await expect.poll(() => grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(3);
  await grid.evaluate(node => node.scrollTop = node.scrollHeight);
  await expect(tiles.last().locator('img')).toBeVisible();
  await capture('filtered');
  const scroll = await grid.evaluate(node => node.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await tiles.last().locator('button').click();
  const viewer = page.locator('.generated-image-dialog');
  await expect(viewer).toContainText('27 / 27');
  await expect(viewer.locator('img')).toBeVisible();
  await page.keyboard.press('r');
  await page.keyboard.press('Control+Shift+Equal');
  await expect(viewer.locator('output')).toHaveText('120%');
  await page.keyboard.press('F11');
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(true);
  await expect(viewer).toHaveAttribute('data-image-fullscreen', 'true');
  await viewer.locator('.focused-image-viewport').click({ button: 'right' });
  await expect(viewer.getByRole('menuitem')).toHaveCount(15);
  await expect(viewer.locator('[data-context-item=copyFile]')).toBeDisabled();
  await viewer.locator('[data-context-item=help]').click();
  await expect(viewer.locator('.image-panel')).toContainText('← / →');
  await page.keyboard.press('Tab');
  await expect(viewer.locator('[data-image-panel=help]')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(viewer.locator('.image-panel')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(viewer).toContainText('27 / 27');
  await page.keyboard.press('Shift+F10');
  await expect(viewer.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer.locator('.image-panel')).toBeVisible();
  const shellBounds = () => viewer.evaluate(node => [node, ...node.querySelectorAll('header button, footer, footer button')]
    .map(el => el.getBoundingClientRect().toJSON()));
  const fixed = await shellBounds();
  await viewer.locator('[data-image-panel=info]').click();
  expect(await shellBounds()).toEqual(fixed);
  const nav = await viewer.locator('.gallery-navigation').boundingBox();
  expect(nav.x + nav.width / 2).toBeCloseTo(fixed[0].x + fixed[0].width / 2, 1);
  await expect(viewer.locator('.preview-transform')).toContainText('120% 90°');
  await expect(viewer.locator('.image-details')).not.toContainText('90°');
  await expect(viewer.locator('.image-details')).not.toContainText('120%');
  await expect(viewer.locator('.image-details')).toContainText('원본 폴더\\30.image');
  await expect(viewer).toHaveAccessibleName('30.image');
  await expect(viewer.locator('img')).toHaveAccessibleName('30.image');
  await expect(viewer.locator('.image-details')).toContainText('PNG');
  await capture('fullscreen-information');
  await page.keyboard.press('Escape');
  await expect(viewer.getByRole('menu')).toBeHidden();
  await expect(viewer).toHaveAttribute('data-image-fullscreen', 'true');
  await page.keyboard.press('Control+c');
  const rotated = await viewer.locator('img').evaluate(img => ({ width: img.naturalHeight, height: img.naturalWidth }));
  await expect.poll(() => page.evaluate(() => window.exported)).toEqual({ action: 'copy', ...rotated });
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.exported)).toEqual({ action: 'save', mime: 'image/png' });
  const transformed = () => viewer.locator('img').evaluate(image => {
    const bounds = image.getBoundingClientRect();
    return [image.src, bounds.width, bounds.height];
  });
  const current = await transformed();
  await page.keyboard.press('Control+a');
  const selection = viewer.locator('.selection-size');
  await expect(selection).toHaveText(rotated.width + ' × ' + rotated.height + ' px');
  await page.keyboard.press('F11');
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(false);
  await expect.poll(transformed).toEqual([current[0], expect.closeTo(current[1], 2), expect.closeTo(current[2], 2)]);
  await expect(selection).toBeVisible();
  await page.keyboard.press('F11');
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(true);
  await page.keyboard.press('i');
  const expand = viewer.locator('.detail-value button');
  await expand.click();
  await expect(expand).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(expand).toHaveCount(0);
  await expect(viewer.locator('.image-panel')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer).toContainText('26 / 27');
  await expect(viewer.locator('.image-details')).toContainText('26.image');
  await expect(viewer.locator('.preview-properties')).toContainText('Runner-generated image');
  expect(await shellBounds()).toEqual(fixed);
  await page.keyboard.press('Escape');
  await expect(viewer.locator('.image-panel')).toBeHidden();
  await expect(selection).toHaveCount(0);
  await expect(viewer.locator('img')).toHaveJSProperty('naturalWidth', 480);
  await expect(viewer.locator('.focused-image-viewport')).toHaveAttribute('data-scale', '1');
  await expect.poll(async () => (await viewer.locator('img').boundingBox()).width).toBe(480);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(false);
  await expect(viewer).toBeVisible();
  await page.evaluate(() => window.delayed());
  const beforeDetails = await shellBounds();
  const readsBeforeDetails = await page.evaluate(() => window.reads);
  const toggle = viewer.locator('[data-image-panel=info]');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.hover();
  await capture('generated-default');
  await page.mouse.down();
  await page.mouse.up();
  await expect(viewer.locator('.image-details')).toContainText('C:\\원본 폴더\\26.image');
  await expect(viewer.locator('.image-details')).not.toContainText('30.image');
  expect(await shellBounds()).toEqual(beforeDetails);
  await capture('generated-details');
  await page.mouse.down();
  await page.mouse.up();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await shellBounds()).toEqual(beforeDetails);
  expect(await page.evaluate(() => window.reads)).toEqual(readsBeforeDetails);
  await viewer.locator('.focused-image-viewport').click({ button: 'right' });
  await expect(viewer.locator('[data-context-item=open]')).toBeDisabled();
  await expect(viewer.locator('[data-context-item=copyFile]')).toBeEnabled();
  await capture('generated-menu');
  await viewer.locator('[data-context-item=copyFile]').click();
  await expect(viewer.getByRole('alert')).toContainText('accessible');
  expect(await page.evaluate(() => window.originalAction)).toMatchObject({
    action: 'copy', source: { path: 'C:\\원본 폴더\\26.image', generated: {
      expected: { imageId: '26'.padStart(32, '0') },
    } },
  });
  await viewer.locator('.focused-image-viewport').click({ button: 'right' });
  await expect(viewer.locator('[data-context-item=copyFile]')).toBeDisabled();
  await expect(viewer.locator('[data-context-item=path]')).toBeEnabled();
  await page.keyboard.press('Escape');
  await capture('enlarged');
  await page.keyboard.press('Escape');
  await expect(tiles.last().locator('button')).toBeFocused();
  expect(await grid.evaluate(node => node.scrollTop)).toBe(scroll);
  await grid.evaluate(node => node.scrollTop = 0);
  await tiles.nth(1).locator('button').click();
  await page.keyboard.press('F11');
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(true);
  await page.evaluate(() => window.updateGallery(true));
  await expect.poll(() => page.evaluate(() => window.fullscreen)).toBe(false);
  await expect(viewer).toHaveCount(0);
  await page.evaluate(() => window.syncGallery([5, 4, 3, 1]));
  await expect(gallery.locator('summary')).toHaveText('All');
  await expect(tiles).toHaveCount(2);
  await filter('4P');
  await page.evaluate(() => window.syncGallery([6, 5, 4, 3]));
  await expect(gallery.locator('summary')).toHaveText('All');
  await expect(tiles).toHaveCount(1);
  await filter('2P');
  await page.mouse.click(3, 3);
  await expect(entry).toBeFocused();
  await entry.click();
  await expect(gallery.locator('summary')).toHaveText('All');
  await gallery.getByRole('button', { name: 'Close gallery' }).click();
  await expect(entry).toBeFocused();
});
