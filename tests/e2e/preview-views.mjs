import { appTrigger, chooseAppPreference, openAppEntry } from './application-menu.mjs';
import { PNG } from 'pngjs';
import { readFileSync } from 'node:fs';
import { imageBackdrop, registerOrdinaryBackdrops } from './dialog-backdrops.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';
import { testBrowser } from './test-browser.mjs';
import { animationFrames, animatedFixture } from '../native/webdriver/attachment-preview.mjs';
const png = [...PNG.sync.write({ width: 640, height: 320, data: Buffer.alloc(640 * 320 * 4, 180) })];
const pdf = readFileSync(new URL('../../src-tauri/test-fixtures/preview-sample.pdf', import.meta.url)).toString('base64');
const markdown = readFileSync(new URL('../../src-tauri/test-fixtures/preview-sample.md', import.meta.url), 'utf8')
  + '\n\n' + ['| Header '.repeat(9) + '|', '| --- '.repeat(9) + '|', '| Cell '.repeat(9) + '|'].join('\n')
  + '\n\n```\n' + 'wide line '.repeat(25) + '\n```\n';
const original = '  첫 번째 줄\n# 원문 <script>window.previewExecuted=true</script>\n{"값": "한글"}\n  ';
const source = '\tconst start = "Find.Me";\r\n' + '// 공백 유지\r\n'.repeat(64)
  + 'const end = "find.me"; // ' + 'long line '.repeat(30) + '\r\n  ';
const json = '\uFEFF {\r\n  "9": 900719925474099312345, "2": 1.234567890123456789e+400,\r\n'
  + '  "9": -0, "nested": {"values": [true, null, "한글", {}, []]}\r\n}\t\r\n';
const records = '{"id":900719925474099312345,"data":[false]}\r\n{"bad":}\n\n'
  + '"a\\nb"\rnull\n' + '0\n'.repeat(100) + '{"last":true}\n';
const csv = '\uFEFF0007,"two,items","said ""hello""","line\r\nbreak",,900719925474099312345,  padded  ,\r\n'
  + '=1+2,<b>literal</b>\n' + 'short\r'.repeat(98) + ','.repeat(26) + 'last,';
const tsv = '0008\t"two\titems"\t"say ""hi"""\t"line\nbreak"\t\t  padded  \t\rnext\tvalue';
const malformedCsv = 'first,row\r\n"unterminated,field';
const diff = [
  'diff --git a/file.txt b/file.txt', 'index 123..456 100644',
  '--- a/file.txt', '+++ b/file.txt', '@@ -4,2 +7,2 @@ example',
  ' context', '-\told  ', '+\t<script>literal</script>  ',
  '@@ -10 +13 @@', '-last', '\\ No newline at end of file', '+' + 'long line '.repeat(40),
  'diff --git a/new.txt b/new.txt', 'new file mode 100644',
  '--- /dev/null', '+++ b/new.txt', '@@ -0,0 +1 @@', '+created',
  'diff --git a/deleted.txt b/deleted.txt', 'deleted file mode 100644',
  '--- a/deleted.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-deleted', '',
].join('\r\n');
const patch = '--- old.txt\t2026-01-01\n+++ new.txt\t2026-01-02\n@@ -1 +1 @@\n-old\n+new\n';
const badPatch = patch.replace('@@ -1 +1 @@', '@@ -1 +1,2 @@');

async function rotatedGestures(page, expect, viewport, image) {
  const host = await viewport.boundingBox();
  const cx = host.x + host.width / 2, cy = host.y + host.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy - 20);
  await page.mouse.up();
  const pointerY = Math.floor(cy - 100);
  await page.mouse.move(cx + 120, pointerY);
  await page.mouse.wheel(0, -350);
  await expect.poll(async () => (await image.boundingBox()).height).toBeGreaterThan(640);
  const result = await image.boundingBox();
  expect(result.x + result.width * .75).toBeCloseTo(cx + 120, 1);
  const fractionY = .5 + (pointerY - (cy - 20)) / 640;
  expect(result.y + result.height * fractionY).toBeCloseTo(pointerY, 1);
  const badge = viewport.locator('output');
  const box = await badge.boundingBox();
  expect(box.x + box.width / 2).toBeCloseTo(cx, 1);
  expect(host.y + host.height - box.y - box.height).toBeCloseTo(12, 1);
  await expect(badge).toHaveText('169.05%');
  await expect(badge).toBeHidden();
  await page.mouse.click(cx, cy, { button: 'middle' });
  const fit = Math.min(640, host.height, host.width * 2);
  await expect.poll(async () => (await image.boundingBox()).height).toBeCloseTo(fit, 1);
  await expect(viewport).toHaveAttribute('data-x', '0');
  await page.mouse.dblclick(cx, cy);
  await expect.poll(async () => (await image.boundingBox()).height).toBeCloseTo(640, 2);
  await page.mouse.dblclick(cx, cy);
  await expect.poll(async () => (await image.boundingBox()).height).toBeCloseTo(fit, 1);
}

export async function imageGestures(page, expect, width = 640) {
  const viewport = page.locator('.focused-image-viewport'), image = viewport.locator('img');
  await expect(image).toHaveJSProperty('naturalWidth', width);
  const source = await image.getAttribute('src'), initial = await image.boundingBox();
  const host = await viewport.boundingBox();
  await page.mouse.move(host.x + host.width / 2, host.y + host.height / 2);
  await page.mouse.wheel(0, -350);
  await expect.poll(async () => (await image.boundingBox()).width).toBeGreaterThan(initial.width);
  const zoomed = await image.boundingBox();
  expect(zoomed.width / zoomed.height).toBeCloseTo(2, 2);
  await page.mouse.down(); await page.mouse.move(host.x + host.width / 2 + 60, host.y + host.height / 2 + 35); await page.mouse.up();
  await expect.poll(async () => (await image.boundingBox()).x).toBeGreaterThan(zoomed.x + 40);
  await page.mouse.wheel(0, 350);
  await expect.poll(async () => (await image.boundingBox()).width).toBeLessThan(zoomed.width);
  expect(await image.getAttribute('src')).toBe(source);
  await page.keyboard.press('Control+0');
  await expect(viewport).toHaveAttribute('data-x', '0');
  await page.keyboard.press('Control+Equal');
  await expect.poll(async () => (await image.boundingBox()).width).toBeGreaterThan(initial.width);
  await page.keyboard.press('Control+Minus');
  await expect.poll(async () => (await image.boundingBox()).width).toBeCloseTo(initial.width, 2);
  await page.keyboard.press('r');
  await page.keyboard.press('Control+1');
  await expect.poll(async () => (await image.boundingBox()).height).toBeCloseTo(width, 2);
  await expect(viewport.locator('output')).toHaveText('100%');
  if (width === 640) await rotatedGestures(page, expect, viewport, image);
  await page.keyboard.press('Shift+r');
  await page.keyboard.press('Control+0');
  await expect.poll(async () => (await image.boundingBox()).width).toBeCloseTo(initial.width, 2);
  await page.keyboard.press('Escape'); await expect(page.locator('.focused-viewer[open]')).toHaveCount(0);
}

export function registerPreviewViews({ test, expect, ready, drop }) {
  test('image coordinates round trip after rotation, pan and anchored zoom', async ({ page }) => {
    await ready(page);
    const result = await page.evaluate(async () => {
      const { geometry, rotate, resetRotation, zoomBy, initialView } = await import('/src/hub/imageGeometry.ts');
      const frame = { width: 600, height: 400, image: { width: 1200, height: 800 } };
      const point = { x: 900, y: 200 };
      const view = { ...rotate(frame, initialView, 1), x: 30, y: -10, zoom: 1 };
      const screen = geometry(frame, view).imageToViewport(point);
      const enlarged = zoomBy(frame, view, 1.5, screen);
      const local = geometry(frame, enlarged).viewportToImage(screen);
      const back = geometry(frame, rotate(frame, initialView, -1));
      const reset = resetRotation(frame, enlarged);
      return { screen: [screen.x, screen.y], local: [local.x, local.y], fit: back.fit,
        left: back.imageToViewport(point).y, reset: reset.turns, zoom: reset.zoom };
    });
    expect(result.screen).toEqual([530, 490]);
    expect(result.local[0]).toBeCloseTo(900, 8);
    expect(result.local[1]).toBeCloseTo(200, 8);
    expect(result.fit).toBeCloseTo(1 / 3, 8);
    expect(result.left).toBeCloseTo(100, 4);
    expect(result.reset).toBe(0);
    expect(result.zoom).toBe(1.5);
  });

  registerOrdinaryBackdrops({ test, expect, ready });
  async function captureClipboardInput(page) {
    await page.evaluate(() => {
      const clipboard = navigator.clipboard;
      const write = clipboard.writeText.bind(clipboard);
      clipboard.writeText = text => {
        window.previewClipboardInput = text;
        return write(text);
      };
    });
  }
  async function setup(page, entry = false) {
    await ready(page);
    await page.evaluate(({ png, gif, original, source, pdf, json, records, markdown, tables, changes }) => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command !== 'local_file_preview') return invoke(command, args);
        const change = changes[args.path];
        if (change !== undefined) {
          window.changePreviewReads = (window.changePreviewReads ?? 0) + 1;
          return { kind: 'text', path: args.path, text: change };
        }
        const table = tables[args.path];
        if (table !== undefined) {
          window.tablePreviewReads = (window.tablePreviewReads ?? 0) + 1;
          return { kind: 'text', path: args.path, text: table };
        }
        if (args.path.endsWith('/preview-sample.pdf')) return { kind: 'pdf', path: args.path, base64: pdf };
        if (args.path.endsWith('/malformed.pdf')) return { kind: 'pdf', path: args.path, base64: btoa('%PDF-1.4\ninvalid') };
        if (args.path.endsWith('/listing.ZIP')) return { kind: 'archive', path: args.path, entries: [
          { name: 'empty/', directory: true, size: '0' },
          { name: 'docs/nested/notes.txt', directory: false, size: '1536' },
          { name: 'docs/<script>.txt', directory: false, size: '25' },
          { name: '../literal.txt', directory: false, size: '0' },
          ...Array.from({ length: 35 }, (_, index) => ({ name: 'file-' + index, directory: false, size: '1048576' })),
        ] };
        if (args.path.endsWith('/malformed.zip')) return { kind: 'unavailable', path: args.path, reason: 'decoding' };
        if (args.path.endsWith('.png')) return { kind: 'image', path: args.path, mime: 'image/png', base64: btoa(String.fromCharCode(...png)) };
        if (args.path.endsWith('.gif')) return { kind: 'image', path: args.path, mime: 'image/gif', base64: btoa(String.fromCharCode(...gif)) };
        if (args.path.endsWith('/structured.JSON')) {
          window.structuredPreviewReads = (window.structuredPreviewReads ?? 0) + 1;
          return { kind: 'text', path: args.path, text: json };
        }
        if (args.path.endsWith('/records.jsonl')) return { kind: 'text', path: args.path, text: records };
        if (args.path.endsWith('/preview-sample.md')) {
          window.markdownPreviewReads = (window.markdownPreviewReads ?? 0) + 1;
          return { kind: 'text', path: args.path, text: markdown };
        }
        if (args.path.endsWith('/large.md')) return { kind: 'text', path: args.path, text: 'x'.repeat(300_000) + '\nLast line  ' };
        if (/\.(txt|md|json)$/.test(args.path) && !args.path.includes('missing')) return { kind: 'text', path: args.path, text: original };
        if (args.path.endsWith('.ts')) return { kind: 'text', path: args.path, text: source };
        if (args.path.endsWith('/.gitignore') || args.path.endsWith('.log')) return { kind: 'text', path: args.path, text: '  # exact\n/dist/\n' };
        return { kind: 'unavailable', path: args.path, reason: 'unsupported' };
      };
    }, { png, gif: animatedFixture().bytes, original, source, pdf, json, records, markdown,
      changes: { '/fixture/source.DIFF': diff, '/fixture/source.patch': patch, '/fixture/bad.patch': badPatch },
      tables: { '/fixture/data.CSV': csv, '/fixture/data.tsv': tsv, '/fixture/malformed.csv': malformedCsv } });
    if (entry) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  }
  async function verifyLocalizedArchive(page, expect, info, viewer) {
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const opener = page.getByRole('button', { name: '첨부 파일 listing.ZIP 열기' });
    await opener.click();
    await expect(viewer.getByRole('region', { name: '압축 파일 내용' })).toBeVisible();
    await expect(viewer.getByRole('button', { name: '닫기' })).toBeVisible();
    await expect(viewer).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await info.attach('archive-korean-black', { body: await viewer.screenshot(), contentType: 'image/png' });
    await viewer.getByText('docs', { exact: true }).click();
    const folder = viewer.locator('summary').filter({ hasText: 'nested' });
    await folder.click({ button: 'right' });
    const menu = viewer.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText([
      '이름 복사', '압축파일 내 경로 복사', '파일 열기', '파일 위치 열기', '파일 복사', '경로 복사', '다른 이름으로 저장…', '파일 정보',
    ]);
    await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['nested', 'listing.ZIP']);
    await expect(menu.getByRole('separator')).toHaveCount(3);
    await info.attach('zip-menu-ko', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(folder).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    const malformed = page.getByRole('button', { name: '첨부 파일 malformed.zip 열기' });
    await malformed.click();
    await expect(page.getByRole('dialog', { name: 'malformed.zip' })).toContainText('첨부는 유지됩니다');
    await page.keyboard.press('Escape');
    await expect(malformed).toBeFocused();
    await expect(page.locator('.attachment-chip')).toHaveCount(2);
  }
  async function verifyTablePaging(page, expect, viewer, table, info) {
    const region = viewer.getByRole('region', { name: 'Table View' });
    expect(await region.evaluate(node => {
      const dialog = node.closest('dialog').getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      node.scrollTo(node.scrollWidth, node.scrollHeight);
      const cell = node.querySelector('td');
      const heading = node.querySelectorAll('thead th')[1];
      return bounds.right <= dialog.right && bounds.bottom <= dialog.bottom
        && node.scrollLeft > 0 && node.scrollTop > 0
        && cell.getBoundingClientRect().left === heading.getBoundingClientRect().left
        && getComputedStyle(cell).borderRightStyle === 'solid';
    })).toBe(true);
    await region.evaluate(node => node.scrollTo(0, 0));
    await info.attach('csv-light', { body: await viewer.screenshot(), contentType: 'image/png' });
    await expect(table.locator('tbody tr')).toHaveCount(100);
    await expect(table.getByRole('columnheader', { name: 'A', exact: true })).toBeVisible();
    await viewer.getByRole('button', { name: 'Next rows' }).click();
    await viewer.getByRole('button', { name: 'Next columns' }).click();
    await expect(table.getByRole('columnheader', { name: 'AA', exact: true })).toBeVisible();
    await expect(table.getByRole('rowheader')).toHaveText('101');
    expect(await table.locator('td').allTextContents()).toEqual(['', '', 'last', '']);
  }
  test('image region gestures and rotated transparent output', async ({ page }, info) => {
    await setup(page);
    const width = 240, height = 160;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const light = x < 120 ? 255 : 0;
      if (x !== 100) data.set([light, light, light, 255], (y * width + x) * 4);
    }
    data.set([255, 0, 0, 128], (50 * width + 60) * 4);
    data.set([0, 0, 255, 255], (109 * width + 169) * 4);
    await page.evaluate(base64 => {
      const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
      window.outputs = [];
      bridge.invoke = async (name, args, options) => {
        if (name === 'local_file_preview') return { kind: 'image', mime: 'image/png', path: args.path, base64 };
        if (name === 'image_output') {
          window.outputs.push({ ...JSON.parse(atob(options.headers['x-image'])), data: [...args] });
          return;
        }
        return invoke(name, args, options);
      };
    }, PNG.sync.write({ width, height, data }).toString('base64'));
    await drop(page, ['/fixture/region.png']);
    const open = page.getByRole('button', { name: 'Open attachment region.png', exact: true });
    await open.click();
    const viewport = page.locator('.focused-image-viewport'), label = viewport.locator('.selection-size');
    const menu = page.getByRole('menu'), image = viewport.locator('img');
    await expect(image).toHaveJSProperty('naturalWidth', width);
    const box = await image.boundingBox();
    const point = (x, y) => [box.x + x, box.y + y];
    const drag = async (a, b) => {
      await page.mouse.move(...point(...a));
      await page.mouse.down();
      await page.mouse.move(...point(...b));
      await page.mouse.up();
    };
    const context = (x, y) => page.mouse.click(...point(x, y), { button: 'right' });
    const border = viewport.locator('[stroke-dasharray]');
    for (const [w, h, zoom] of [[4, 40, false], [40, 6, false], [6, 30, true]]) {
      await page.keyboard.down('Shift');
      await drag([80, 60], [80 + w, 60 + h]);
      await page.keyboard.up('Shift');
      if (zoom) await page.keyboard.press('Control+Minus');
      const rect = await border.boundingBox();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 12, y + 12);
      await page.mouse.up();
      await expect(label).toHaveText(w + ' × ' + h + ' px');
      const moved = await border.boundingBox();
      expect(moved.x).toBeGreaterThan(rect.x + 10);
      await page.mouse.move(moved.x + moved.width, moved.y + moved.height / 2);
      await page.mouse.down();
      await page.mouse.move(moved.x + moved.width + 12, moved.y + moved.height / 2);
      await page.mouse.up();
      expect((await border.boundingBox()).width).toBeGreaterThan(rect.width + 10);
      await page.keyboard.press('Escape');
      if (zoom) await page.keyboard.press('Control+0');
    }
    await page.keyboard.down('Shift');
    await drag([160, 100], [60, 40]);
    await page.keyboard.up('Shift');
    await expect(label).toHaveText('100 × 60 px');
    await page.mouse.move(...point(160, 70));
    await page.mouse.down();
    await page.mouse.move(...point(175, 70));
    await expect(label).toHaveText('115 × 60 px');
    await page.keyboard.press('F1');
    await page.keyboard.press('Escape');
    await expect(label).toHaveText('115 × 60 px');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(label).toHaveText('100 × 60 px');
    await context(10, 10);
    await menu.locator('[data-context-item=selectRegion]').click();
    await drag([60, 40], [150, 90]);
    await expect(label).toHaveText('90 × 50 px');
    await drag([100, 65], [110, 75]);
    await drag([160, 100], [170, 110]);
    await drag([70, 80], [60, 80]);
    await expect(label).toHaveText('110 × 60 px');
    const handles = viewport.locator('rect[fill=white]');
    await expect(handles).toHaveCount(8);
    expect((await handles.first().boundingBox()).width).toBe(6);
    const ants = viewport.locator('[stroke-dasharray]');
    await expect(ants).toHaveCSS('stroke-width', '1px');
    const offset = () => ants.evaluate(node => getComputedStyle(node).strokeDashoffset);
    const before = await offset();
    await expect.poll(offset).not.toBe(before);
    await info.attach('selection', { body: await page.screenshot({ clip: box }), contentType: 'image/png' });
    for (const [x, y] of [[100, 80], [60, 75], [58, 48]]) {
      await context(x, y);
      await expect(menu.getByRole('menuitem')).toHaveCount(6);
      expect(await menu.getByRole('menuitem').evaluateAll(items => items.map(i => i.dataset.contextItem)))
        .toEqual(['copySelection', 'exportSelection', 'deselect', 'selectAll', 'copy', 'save']);
      await page.keyboard.press('Escape');
      await expect(label).toBeVisible();
    }
    await context(20, 20);
    await expect(menu).toContainText('Copy Full Image');
    await page.keyboard.press('Escape');
    await page.mouse.move(...point(100, 80));
    await page.mouse.down();
    await page.mouse.move(...point(140, 120));
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await drag([20, 20], [51, 31]);
    await expect(viewport).toHaveAttribute('data-x', '31');
    await page.keyboard.press('r');
    await page.keyboard.press('Control+Equal');
    await expect(label).toHaveText('60 × 110 px');
    await page.keyboard.press('Control+h');
    await expect(label).toHaveCount(0);
    await expect(viewport.locator('.selection-hidden')).toBeVisible();
    await page.keyboard.press('i');
    await expect(page.locator('.image-details')).toContainText('60 × 110 px');
    await page.keyboard.press('Escape');
    await expect(viewport.locator('.selection-hidden')).toBeVisible();
    await page.keyboard.press('Control+c');
    await expect(viewport).toContainText('Image copied');
    await page.keyboard.press('Control+Shift+s');
    await expect.poll(() => page.evaluate(() => window.outputs.length)).toBe(2);
    const [copy, png] = await page.evaluate(() => window.outputs);
    const expected = [];
    for (let x = 60; x < 170; x++) for (let y = 109; y >= 50; y--) {
      const index = (y * width + x) * 4;
      expected.push(...data.subarray(index, index + 4));
    }
    expect(copy).toMatchObject({ action: 'copy', width: 60, height: 110 });
    expect(Buffer.from(copy.data).equals(Buffer.from(expected))).toBe(true);
    expect(png).toMatchObject({ action: 'save', mime: 'image/png', crop: true, path: '/fixture/region.png' });
    const saved = PNG.sync.read(Buffer.from(png.data));
    expect([saved.width, saved.height]).toEqual([60, 110]);
    expect(saved.data.equals(Buffer.from(expected))).toBe(true);
    await page.keyboard.press('Control+s');
    await expect.poll(() => page.evaluate(() => window.outputs.length)).toBe(3);
    const full = PNG.sync.read(Buffer.from(await page.evaluate(() => window.outputs[2].data)));
    expect([full.width, full.height]).toEqual([160, 240]);
    await viewport.click({ button: 'right', position: { x: 5, y: 5 } });
    await menu.locator('[data-context-item=show]').click();
    await expect(label).toBeVisible();
    const rotated = await image.boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(rotated.x + 60, rotated.y + 72);
    await page.mouse.down();
    await page.mouse.move(rotated.x + 132, rotated.y + 204);
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(label).toHaveText('60 × 110 px');
    expect((await handles.last().boundingBox()).width).toBe(6);
    await page.keyboard.press('Control+c');
    await expect.poll(() => page.evaluate(() => window.outputs.length)).toBe(4);
    const redrawn = await page.evaluate(() => window.outputs[3].data);
    expect(Buffer.from(redrawn).equals(Buffer.from(expected))).toBe(true);
    await viewport.click({ position: { x: 3, y: 3 } });
    await expect(label).toHaveCount(0);
    await page.keyboard.press('Control+a');
    await expect(label).toHaveText('160 × 240 px');
    await page.keyboard.press('Escape');
    await expect(label).toHaveCount(0);
    await page.keyboard.press('Escape');
    await open.click();
    await expect(viewport).toBeVisible();
    await expect(label).toHaveCount(0);
  });
  test('compact image menu in Korean Black', async ({ page }, info) => {
    await setup(page);
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1080, height: 680 });
    await drop(page, ['/fixture/result.png']);
    await page.locator('.attachment-open').first().click();
    const viewport = page.locator('.focused-image-viewport');
    await expect(page.locator('.preview-resolution')).toContainText('640 × 320');
    const open = () => viewport.click({ button: 'right', position: { x: 180, y: 110 } });
    const menu = page.locator('.focused-viewer .hub-context-menu:not(.hub-context-flyout)');
    const capture = name => page.screenshot({ path: info.outputPath(name + '.png') });
    await open();
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    info.annotations.push({ type: 'menu height', description: bounds.height + 'px' });
    expect(bounds.height).toBeLessThan(540);
    expect(await menu.locator('[role=presentation]').evaluateAll(groups =>
      groups.map(group => [...group.querySelectorAll('button')].map(row => row.dataset.contextItem))))
      .toEqual([['open', 'reveal'], ['copyFile', 'path', 'saveAs', 'info'], ['copy', 'save'],
        ['selectRegion', 'selectAll', 'rotate', 'zoom'], ['help', 'fullscreen', 'close']]);
    await expect(menu.getByRole('separator')).toHaveCount(4);
    await expect(menu.locator('button svg')).toHaveCount(15);
    await expect(menu.locator('.hub-context-menu-detail')).toHaveText(['Ctrl+C', 'Ctrl+S', 'Ctrl+A', 'F1', 'F11', 'Escape']);
    const row = id => page.locator(`[data-context-item="${id}"]`);
    await expect(row('saveAs')).toHaveText('원본 파일 다른 이름으로 저장');
    await expect(row('save')).toContainText('이미지 다른 이름으로 저장');
    await capture('normal');
    const flyout = page.locator('.hub-context-flyout');
    await row('rotate').hover();
    await expect(flyout.locator('.hub-context-menu-detail')).toHaveText(['R', 'Shift+R']);
    await expect(flyout.locator('button svg')).toHaveCount(3);
    await capture('rotate');
    await row('clockwise').hover();
    await row('rotate').hover();
    await row('clockwise').click();
    const transform = page.locator('.preview-transform');
    await expect(transform).toContainText('90°');
    await open();
    await page.keyboard.press('End');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await expect(row('zoomIn')).toBeFocused();
    await expect(flyout.locator('button svg')).toHaveCount(4);
    await expect(flyout.locator('.hub-context-menu-detail')).toHaveText(['Ctrl++', 'Ctrl+−', 'Ctrl+0', 'Ctrl+1']);
    await capture('zoom');
    await page.keyboard.press('Escape');
    await expect(row('zoom')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(viewport).toHaveAttribute('data-scale', '1.2');
    const choose = async (group, command) => {
      await open();
      await row(group).hover();
      await row(command).click();
    };
    await choose('zoom', 'zoomOut');
    await expect(viewport).toHaveAttribute('data-scale', '1');
    await choose('zoom', 'actual');
    await expect(transform).toContainText('100%');
    await choose('zoom', 'fit');
    await expect(viewport).toHaveAttribute('data-scale', '1');
    await choose('rotate', 'counterclockwise');
    await expect(transform).toContainText('0°');
    await page.keyboard.press('r');
    await choose('rotate', 'reset');
    await expect(transform).toHaveText('100% 0°');
    const box = await viewport.boundingBox();
    await viewport.click({ button: 'right', position: { x: box.width - 10, y: box.height - 10 } });
    await row('zoom').hover();
    const child = await flyout.boundingBox();
    expect(child.x + child.width).toBeLessThanOrEqual((await menu.boundingBox()).x + 1);
    expect(child.y + child.height).toBeLessThanOrEqual(680);
    await page.keyboard.press('ArrowLeft');
    await expect(row('zoom')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.focused-viewer')).toBeFocused();
    await page.keyboard.press('Control+a');
    await viewport.click({ button: 'right' });
    await expect(menu.locator('button svg')).toHaveCount(6);
    await expect(menu.locator('.hub-context-menu-detail')).toHaveText(['Ctrl+C', 'Ctrl+Shift+S', 'Escape', 'Ctrl+A', 'Ctrl+S']);
    await capture('selection');
    await page.keyboard.press('Escape');
    await viewport.click({ button: 'right', position: { x: 10, y: 10 } });
    await expect(row('copy').locator('.hub-context-menu-detail')).toHaveCount(0);
    await expect(row('close').locator('.hub-context-menu-detail')).toHaveCount(0);
    await expect(row('hide')).toContainText('Ctrl+H');
    await row('hide').click();
    await expect(viewport.locator('.selection-hidden')).toBeVisible();
    await page.keyboard.press('Escape');
    await open();
    await row('selectRegion').click();
    await open();
    await expect(row('close').locator('.hub-context-menu-detail')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await open();
    await expect(row('close')).toContainText('Escape');
  });

  test('image information separates a converted source in Korean Black', async ({ page }, info) => {
    await setup(page);
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (name, args) => {
        if (name === 'plugin:clipboard-manager|write_text') { window.copiedValue = args.text; return; }
        if (name === 'original_file' || name === 'local_file_preview') window.sourceCalls = (window.sourceCalls || 0) + 1;
        if (name !== 'local_file_preview') return invoke(name, args);
        const result = await invoke(name, { path: '/fixture/result.png' });
        return { ...result, path: args.path, original_size: 1234 };
      };
    });
    const filename = '겨울 풍경과 여행 사진 '.repeat(4) + 'Seoul.svg';
    const path = '/fixture/디자인 자료/2026 Winter/' + 'original'.repeat(6) + '/' + filename;
    await drop(page, [path]);
    await page.locator('.attachment-open').first().click();
    const dialog = page.locator('.focused-viewer');
    const toggle = dialog.getByRole('button', { name: '파일 정보' });
    const bounds = () => dialog.evaluate(node => [node, ...node.querySelectorAll('header button, footer')]
      .map(el => el.getBoundingClientRect().toJSON()));
    await expect(dialog.locator('.preview-resolution')).toContainText('640 × 320');
    await expect(dialog.locator('.gallery-navigation')).toHaveCount(0);
    await expect(dialog.locator('.image-panel')).toHaveCount(0);
    const icon = await dialog.locator('.attachment-icon').boundingBox();
    const label = await dialog.locator('header strong').boundingBox();
    expect(icon.x + icon.width).toBeLessThanOrEqual(label.x);
    const image = await dialog.locator('img').elementHandle();
    await image.evaluate(node => node.addEventListener('load', () => { window.reloaded = true; }));
    const before = await bounds();
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const feedback = () => toggle.evaluate(button => ({
      background: getComputedStyle(button).backgroundColor,
      stroke: getComputedStyle(button.querySelector('svg')).stroke,
    }));
    await page.mouse.move(0, 0);
    const rest = await feedback();
    expect(rest.background).toBe('rgba(0, 0, 0, 0)');
    await toggle.hover();
    await expect(toggle).toHaveAttribute('title', '파일 정보 (I)');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const hovered = await feedback();
    expect(hovered.background).not.toBe(rest.background);
    expect(hovered.stroke).not.toBe(rest.stroke);
    await info.attach('info-hover', { body: await dialog.screenshot(), contentType: 'image/png' });
    await toggle.click();
    const panel = dialog.locator('.image-panel');
    await expect(panel).toContainText('SVG');
    await expect(panel).toContainText('PNG');
    await expect(panel).toContainText('1.21 KiB');
    await expect(panel.getByTitle('1234바이트')).toBeVisible();
    await expect(panel).toContainText('.svg');
    await expect(panel).toContainText('미리보기 크기');
    await expect(panel).toContainText(filename);
    expect(await bounds()).toEqual(before);
    const content = dialog.locator('.preview-content');
    const wide = await content.boundingBox();
    expect(wide.x + wide.width).toBeLessThanOrEqual((await panel.boundingBox()).x);
    await expect(dialog).toHaveAccessibleName(filename);
    await expect(dialog.locator('img')).toHaveAccessibleName(filename);
    const fields = panel.locator('.detail-value');
    const toggles = fields.locator('button');
    const copies = panel.locator('dd > button');
    const lineCounts = () => fields.locator('bdi').evaluateAll(nodes => nodes.map(node =>
      Math.round(node.clientHeight / parseFloat(getComputedStyle(node).lineHeight))));
    const checkCopies = async () => {
      for (const [index, value] of [filename, path].entries()) {
        await copies.nth(index).click();
        await expect.poll(() => page.evaluate(() => window.copiedValue)).toBe(value);
      }
    };
    await expect(toggles).toHaveCount(2);
    expect(await lineCounts()).toEqual([2, 3]);
    const calls = await page.evaluate(() => window.sourceCalls);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('collapsed.png') });
    await checkCopies();
    await toggles.first().click();
    expect((await lineCounts())[0]).toBeGreaterThan(2);
    expect((await lineCounts())[1]).toBe(3);
    await toggles.last().click();
    await info.attach('black-info', { body: await dialog.screenshot(), contentType: 'image/png' });
    expect((await lineCounts())[1]).toBeGreaterThan(3);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('expanded.png') });
    await checkCopies();
    await toggles.first().click();
    expect((await lineCounts())[0]).toBe(2);
    expect((await lineCounts())[1]).toBeGreaterThan(3);
    await toggles.last().click();
    expect(await lineCounts()).toEqual([2, 3]);
    expect(await page.evaluate(() => window.sourceCalls)).toBe(calls);
    expect(await bounds()).toEqual(before);
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 730, height: 800 });
    await expect(fields.first().locator('button')).toHaveCount(0);
    await expect(fields.last().locator('button')).toBeVisible();
    await page.setViewportSize(desktop);
    await expect(toggles).toHaveCount(2);
    await toggle.click();
    await expect(panel).toBeHidden();
    await page.setViewportSize({ width: 380, height: 640 });
    const narrow = await bounds();
    await toggle.click();
    const top = await content.boundingBox();
    expect(top.y + top.height).toBeLessThanOrEqual((await panel.boundingBox()).y);
    expect(await panel.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth === node.clientWidth)).toBe(true);
    expect(await bounds()).toEqual(narrow);
    await info.attach('narrow-info', { body: await dialog.screenshot(), contentType: 'image/png' });
    await page.setViewportSize({ width: 380, height: 760 });
    await page.screenshot({ path: info.outputPath('narrow.png') });
    await page.setViewportSize({ width: 380, height: 640 });
    await toggles.first().click();
    await toggles.last().click();
    await checkCopies();
    await panel.locator('.preview-properties').scrollIntoViewIfNeeded();
    expect(await panel.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await toggle.click();
    await expect(panel).toBeHidden();
    expect(await bounds()).toEqual(narrow);
    expect(await image.evaluate(node => node.isConnected && !window.reloaded)).toBe(true);
    await page.keyboard.press('F1');
    await expect(panel).toContainText('단축키 도움말');
    await info.attach('black-help', { body: await dialog.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('F1');
    await expect(panel).toBeHidden();
  });

  test('image actions keep full pixels and source independent of viewport', async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page);
    const pixels = Buffer.alloc(6 * 4);
    pixels.set([255, 0, 0, 128]);
    pixels.set([0, 0, 255, 255], 20);
    const original = PNG.sync.write({ width: 3, height: 2, data: pixels });
    await page.evaluate(base64 => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      window.outputs = [];
      window.files = [];
      native.invoke = async (command, args, options) => {
        if (command === 'local_file_preview') return { kind: 'image', mime: 'image/png', path: args.path, base64 };
        if (command === 'original_file') {
          if (args.action === 'inspect') return { byteLength: 128, canOpen: true, canCopy: true };
          if (args.action === 'save') {
            if (window.deleted) throw 'unreadable';
            window.fileSave = args.source;
            return null;
          }
          window.files.push(args.source.path);
          return;
        }
        if (command === 'plugin:clipboard-manager|write_text') { window.files.push(args.text); return; }
        if (command === 'image_output') {
          if (window.failCopy) throw Error('clipboard unavailable');
          window.outputs.push({ ...JSON.parse(atob(options.headers['x-image'])), data: [...args] });
          return;
        }
        return invoke(command, args, options);
      };
    }, original.toString('base64'));
    const sourcePath = '/fixture/원본 폴더/photographs-from-the-winter-field-trip/edited images/사진.png';
    await drop(page, [sourcePath]);
    await page.getByRole('button', { name: 'Open attachment 사진.png', exact: true }).click();
    const viewport = page.locator('.focused-image-viewport');
    const menu = page.getByRole('menu');
    await expect(viewport.locator('img')).toHaveJSProperty('naturalWidth', 3);
    const header = page.locator('.preview-header');
    await header.getByRole('button', { name: 'Copy File' }).click();
    await header.getByRole('button', { name: 'Show in Folder' }).click();
    await expect.poll(() => page.evaluate(() => window.files)).toEqual([sourcePath, sourcePath]);
    await page.evaluate(() => window.files.splice(0));
    await page.keyboard.press('i');
    const details = page.locator('.image-details');
    await expect(details).toContainText('3 × 2 px');
    await expect(details).toContainText('3:2');
    await details.getByRole('button', { name: 'Copy filename' }).click();
    const pathRow = details.locator('dd').filter({ has: page.getByRole('button', { name: 'Copy File Path' }) });
    await expect(pathRow.locator('bdi')).toHaveText(sourcePath);
    const disclosure = pathRow.locator('.detail-value button');
    if (await disclosure.isVisible()) await disclosure.click();
    const layout = await pathRow.evaluate(row => {
      const range = document.createRange();
      range.selectNodeContents(row.querySelector('bdi'));
      const fragments = [...range.getClientRects()];
      const bounds = row.getBoundingClientRect();
      const button = row.querySelector(':scope > button').getBoundingClientRect();
      return {
        wrapped: fragments.some(rect => rect.top >= fragments[0].bottom),
        contained: fragments.every(rect => rect.left >= bounds.left && rect.right <= button.left &&
          rect.top >= bounds.top && rect.bottom <= bounds.bottom),
        buttonInside: button.right <= bounds.right && button.bottom <= bounds.bottom,
      };
    });
    expect(layout.wrapped).toBe(true);
    expect(layout.contained).toBe(true);
    expect(layout.buttonInside).toBe(true);
    await info.attach('wrapped-path', { body: await details.screenshot(), contentType: 'image/png' });
    await pathRow.getByRole('button', { name: 'Copy File Path' }).click();
    await details.locator('bdi').first().selectText();
    await page.keyboard.press('Control+c');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('사진.png');
    expect(await page.evaluate(() => window.outputs)).toEqual([]);
    expect(await page.evaluate(() => window.files.splice(0))).toEqual(['사진.png', sourcePath]);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-image-panel=info]')).toBeFocused();
    await viewport.click({ button: 'right', position: { x: 5, y: 6 } });
    await expect(menu.getByRole('menuitem')).toHaveCount(15);
    await expect(menu.locator('[data-context-item=saveAs]')).toHaveText('Save Original File As');
    await expect(menu.locator('[data-context-item=save]')).toHaveText('Save Image AsCtrl+S');
    expect(await menu.getByRole('menuitem').evaluateAll(items => items.slice(0, 6).map(i => i.dataset.contextItem)))
      .toEqual(['open', 'reveal', 'copyFile', 'path', 'saveAs', 'info']);
    for (const id of ['open', 'reveal', 'path']) {
      await menu.locator('[data-context-item=' + id + ']').click();
      await viewport.click({ button: 'right' });
    }
    expect(await page.evaluate(() => window.files)).toEqual(Array(3).fill(sourcePath));
    await menu.locator('[data-context-item=saveAs]').click();
    await expect.poll(() => page.evaluate(() => window.fileSave)).toMatchObject({ path: sourcePath, byteLength: 128 });
    await expect(viewport.locator('.image-notice')).toHaveCount(0);
    await page.evaluate(() => { window.deleted = true; });
    await viewport.click({ button: 'right' });
    await menu.locator('[data-context-item=saveAs]').click();
    await expect(viewport.getByRole('alert')).toContainText('accessible');
    await page.keyboard.press('i');
    await expect(details).toContainText('128 B');
    await expect(details).toContainText(sourcePath);
    await expect(details.getByRole('button', { name: 'Copy File Path' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await viewport.click({ button: 'right' });
    await expect(menu.locator('[data-context-item=saveAs]')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(menu).toBeHidden();
    await expect(viewport).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect.poll(() => page.evaluate(() => window.outputs.length)).toBe(1);
    expect(await page.evaluate(() => window.outputs[0])).toMatchObject({
      action: 'save', path: sourcePath, mime: 'image/png', data: [...original],
    });
    await page.keyboard.press('r');
    await page.keyboard.press('Control+Equal');
    await viewport.hover();
    await page.mouse.down();
    await page.mouse.move(150, 140);
    await page.mouse.up();
    const x = await viewport.getAttribute('data-x');
    expect(Number(x)).not.toBe(0);
    await viewport.click({ button: 'right' });
    await menu.locator('[data-context-item=copy]').click();
    await expect(viewport).toContainText('Image copied');
    const rotated = [0,0,0,0, 255,0,0,128, 0,0,0,0, 0,0,0,0, 0,0,255,255, 0,0,0,0];
    expect(await page.evaluate(() => window.outputs[1])).toMatchObject({
      action: 'copy', width: 2, height: 3, data: rotated,
    });
    await page.keyboard.press('Control+s');
    await expect.poll(() => page.evaluate(() => window.outputs.length)).toBe(3);
    const saved = PNG.sync.read(Buffer.from(await page.evaluate(() => window.outputs[2].data)));
    expect([saved.width, saved.height, ...saved.data]).toEqual([2, 3, ...rotated]);
    await page.evaluate(() => { window.failCopy = true; });
    await page.keyboard.press('Control+c');
    await expect(viewport.getByRole('alert')).toContainText('clipboard access');
    await expect(viewport).toHaveAttribute('data-x', x);
  });
  for (const entry of [false, true]) {
    const label = entry ? 'Single Entry' : 'Runner';
    test('focused preview ' + label + ' animates GIF thumbnails and focused images', async ({ page }) => {
      await setup(page, entry);
      await drop(page, ['/fixture/two-frames.gif']);
      const opener = page.getByRole('button', { name: 'Open attachment two-frames.gif', exact: true });
      const thumbnail = opener.locator('img');
      await expect(thumbnail).toHaveJSProperty('naturalWidth', 2);
      expect(await thumbnail.evaluate(async img => (await (await fetch(img.src)).blob()).type)).toBe('image/gif');
      const browser = testBrowser(page, expect);
      await animationFrames(browser, '.attachment-chip img');
      await opener.click();
      await expect(page.locator('.focused-image-viewport img')).toHaveJSProperty('naturalWidth', 2);
      await animationFrames(browser, '.focused-image-viewport img');
      await page.keyboard.press('r');
      for (let step = 0; step < 8; step++) await page.keyboard.press('Control+Shift+Equal');
      await animationFrames(browser, '.focused-image-viewport img');
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    });
    test('dialog backdrop attachment ' + label + ' protects gestures and returns focus', async ({ page }) => {
      await setup(page, entry); await drop(page, ['/fixture/backdrop.png']);
      const opener = page.getByRole('button', { name: 'Open attachment backdrop.png', exact: true });
      await opener.click();
      await expect(page.locator('.focused-image-viewport img')).toHaveJSProperty('naturalWidth', 640);
      await imageBackdrop(page, expect, opener);
    });
    test('focused preview ' + label + ' local image header, rendered gestures and reset', async ({ page }, info) => {
      await setup(page, entry); await drop(page, ['/fixture/first.png','/fixture/second.png']);
      const open = page.getByRole('button', { name: 'Open attachment first.png', exact: true });
      await open.locator('img').click();
      await expect(page.getByRole('dialog', { name: 'first.png', exact: true })).toBeVisible();
      await expect(page.locator('.focused-viewer header')).toHaveText('first.png');
      const buttons = page.locator('.focused-viewer[open] header button');
      await expect(buttons).toHaveCount(5);
      expect(await buttons.evaluateAll(nodes => nodes.map(node => node.ariaLabel))).toEqual([
        'Shortcut Help', 'Copy File', 'Show in Folder', 'File Information', 'Close',
      ]);
      const first = await buttons.first().boundingBox();
      expect(first.width).toBe(32);
      expect(first.height).toBe(32);
      expect((await buttons.nth(1).boundingBox()).x - first.x).toBe(38);
      expect((await buttons.first().locator('svg').boundingBox()).width).toBe(18);
      await buttons.first().click();
      const panel = page.locator('.image-panel');
      await expect(panel).toContainText('Ctrl+Shift+S');
      await info.attach('help', { body: await page.screenshot(), contentType: 'image/png' });
      await buttons.nth(3).click();
      await expect(panel).toContainText('640 × 320 px');
      await page.keyboard.press('r');
      await page.keyboard.press('Control+1');
      await page.keyboard.press('Control+Equal');
      await expect(page.locator('.preview-transform')).toContainText('120% 90°');
      await expect(panel).not.toContainText('120%');
      await expect(panel).not.toContainText('90°');
      await expect(panel.locator('.detail-value button')).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('ordinary.png') });
      expect(await buttons.first().boundingBox()).toEqual(first);
      await page.mouse.click(1, 1);
      await expect(panel).toBeHidden();
      await page.keyboard.press('Shift+r');
      await page.keyboard.press('Control+0');
      const bounds = await page.locator('.focused-viewer[open]').boundingBox();
      expect(bounds.width).toBeGreaterThan(640);
      expect(bounds.x).toBeGreaterThan(0);
      await info.attach('local-contained-focus', { body: await page.screenshot(), contentType: 'image/png' });
      await imageGestures(page, expect);
      await expect(open).toBeFocused();
      await open.click(); await expect(page.locator('.focused-image-viewport')).toHaveAttribute('data-scale','1');
      await expect(page.locator('.focused-image-viewport')).toHaveAttribute('data-x','0');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Open attachment second.png', exact: true }).click();
      await expect(page.locator('.focused-image-viewport')).toHaveAttribute('data-scale','1');
      await expect(page.locator('.focused-viewer header')).toHaveText('second.png');
    });
    test('focused preview ' + label + ' exact original txt md json and retained failures', async ({ page }) => {
      await setup(page, entry);
      const paths = ['original.txt','original.md','original.json','.gitignore','build.log','missing.txt','unsupported.rar','folder'];
      await drop(page, paths.map(name => '/fixture/' + name));
      const { attachments } = new HubActions(testBrowser(page, expect));
      for (const [index, name] of paths.entries()) {
        await attachments.openPreview(entry ? 'single-entry' : 'runner', index);
        await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible();
        if (name.startsWith('original')) {
          await expect(page.locator('.focused-text')).toHaveJSProperty('textContent', original);
          expect(await page.evaluate(() => window.previewExecuted)).toBeUndefined();
        } else if (name === '.gitignore' || name === 'build.log') {
          const text = page.locator('.focused-text');
          await expect(text).toHaveJSProperty('textContent', '  # exact\n/dist/\n');
          await expect(text.locator('[class^="preview-token-"]')).toHaveCount(name === 'build.log' ? 0 : 1);
        } else await expect(page.locator('.focused-viewer[open] [role=status]')).toContainText('cannot be previewed');
        await page.keyboard.press('Escape');
        await expect(page.locator('.attachment-chip')).toHaveCount(paths.length);
      }
    });
  }
  test('focused ZIP preview lists implicit folders and sizes, scrolls and returns focus', async ({ page }, info) => {
    await setup(page);
    await drop(page, ['/fixture/listing.ZIP', '/fixture/malformed.zip']);
    const opener = page.getByRole('button', { name: 'Open attachment listing.ZIP' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'listing.ZIP', exact: true });
    const contents = viewer.getByRole('region', { name: 'Archive contents' });
    const docs = contents.locator('details').filter({ has: page.locator('summary', { hasText: /^docs$/ }) }).first();
    const notes = contents.getByText('notes.txt', { exact: true });
    await expect(notes).toBeHidden();
    await docs.locator('summary').first().press('Enter');
    await docs.getByText('nested', { exact: true }).click();
    await expect(notes).toBeVisible();
    await expect(notes.locator('..')).toContainText('1.5 KiB');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => {
      const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
      window.zipCommands = [];
      bridge.invoke = async (name, args) => {
        if (name === 'original_file') {
          window.zipCommands.push([args.action, args.source.path]);
          return { byteLength: 512, canCopy: true, canOpen: true };
        }
        if (name === 'plugin:clipboard-manager|write_text') return navigator.clipboard.writeText(args.text);
        return invoke(name, args);
      };
      document.addEventListener('contextmenu', event => {
        window.lastMenuEvent = event;
      }, true);
    });
    const folder = docs.getByText('nested', { exact: true });
    const menu = viewer.getByRole('menu');
    const right = async node => {
      await node.click({ button: 'right' });
      await expect(menu).toBeVisible();
      expect(await page.evaluate(() => window.lastMenuEvent.defaultPrevented)).toBe(true);
    };
    const choose = id => menu.locator('[data-context-item=' + id + ']').click();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    for (const [node, name, path] of [[folder, 'nested', 'docs/nested'], [notes, 'notes.txt', 'docs/nested/notes.txt']]) {
      await right(node);
      await expect(menu.locator('.hub-context-menu-heading')).toHaveText([name, 'listing.ZIP']);
      await choose('entryName');
      await expect.poll(clipboard).toBe(name);
      await right(node);
      await choose('entryPath');
      await expect.poll(clipboard).toBe(path);
    }
    for (const id of ['open', 'reveal', 'copyFile', 'saveAs', 'path', 'info']) {
      await right(notes);
      await choose(id);
    }
    await expect.poll(clipboard).toBe('/fixture/listing.ZIP');
    expect(await page.evaluate(() => window.zipCommands)).toEqual(
      ['inspect', 'open', 'reveal', 'copy', 'save'].map(id => [id, '/fixture/listing.ZIP']));
    await expect(viewer.locator('.preview-properties dd')).toHaveText(['38', '4']);
    await page.keyboard.press('Escape');
    await right(viewer.locator('header strong'));
    await expect(menu.getByRole('menuitem')).toHaveCount(6);
    await page.mouse.click(2, 2);
    await expect(menu).toBeHidden();
    await contents.evaluate(node => {
      window.suppressed = !node.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: innerWidth - 1, clientY: innerHeight - 1,
      }));
    });
    expect(await page.evaluate(() => window.suppressed)).toBe(true);
    await expect(menu.getByRole('menuitem')).toHaveCount(6);
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(contents.getByText('<script>.txt', { exact: true }).locator('..')).toContainText('25 B');
    await contents.getByText('..', { exact: true }).click();
    await expect(contents.getByText('literal.txt', { exact: true }).locator('..')).toContainText('0 B');
    await contents.getByText('empty', { exact: true }).click();
    await expect(contents.getByText('Empty', { exact: true })).toBeVisible();
    await info.attach('archive-light', { body: await viewer.screenshot(), contentType: 'image/png' });
    await docs.locator('summary').first().click();
    await expect(notes).toBeHidden();
    await contents.focus();
    await contents.press('End');
    await expect.poll(() => contents.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(contents.getByText('file-34', { exact: true })).toBeInViewport();
    await expect(viewer.getByRole('button', { name: 'Close' })).toBeVisible();
    const frame = await viewer.boundingBox();
    await page.mouse.click(frame.x / 2, frame.y + frame.height / 2);
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();
    await verifyLocalizedArchive(page, expect, info, viewer);
  });

  test('focused PDF preview renders, navigates, zooms and releases the local document', async ({ page }, info) => {
    await setup(page);
    await page.evaluate(() => {
      const NativeWorker = window.Worker;
      window.pdfWorkers = { started: 0, terminated: 0 };
      window.Worker = class extends NativeWorker {
        constructor(...args) { super(...args); window.pdfWorkers.started++; }
        terminate() { super.terminate(); window.pdfWorkers.terminated++; }
      };
    });
    await drop(page, ['/fixture/preview-sample.pdf', '/fixture/malformed.pdf']);
    const opener = page.getByRole('button', { name: 'Open attachment preview-sample.pdf' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'preview-sample.pdf', exact: true });
    const number = viewer.getByRole('textbox', { name: 'Page number' });
    const canvas = pageNumber => viewer.locator(`[data-page="${pageNumber}"] canvas[data-rendered]`);
    await expect(canvas(1)).toBeVisible();
    await expect(viewer.getByText('of 4')).toBeVisible();
    await canvas(1).click({ button: 'right' });
    await expect(viewer.getByRole('menuitem')).toHaveCount(6);
    await viewer.locator('[data-context-item=info]').click();
    await expect(viewer.locator('.preview-properties dd')).toHaveText('4');
    await page.keyboard.press('Escape');
    await expect(viewer.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    const first = await canvas(1).boundingBox();
    expect(first.width / first.height).toBeCloseTo(2 / 3, 2);
    await expect.poll(() => canvas(1).evaluate(node => [...node.getContext('2d').getImageData(
      Math.round(node.width / 2), Math.round(node.height * 95 / 720), 1, 1,
    ).data])).toEqual([33, 79, 166, 255]);
    await info.attach('pdf-light', { body: await viewer.screenshot(), contentType: 'image/png' });
    await viewer.getByRole('button', { name: 'Next page' }).click();
    await expect(number).toHaveValue('2');
    await viewer.getByRole('button', { name: 'Previous page' }).click();
    await expect(number).toHaveValue('1');
    await number.fill('4');
    await number.press('Enter');
    await expect(number).toHaveValue('4');
    await expect(canvas(4)).toBeInViewport({ ratio: .25 });
    await expect(canvas(1)).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Next page' })).toBeDisabled();
    const scroll = viewer.locator('.pdf-scroll');
    await scroll.evaluate(node => { node.scrollTop = node.querySelectorAll('.pdf-page-slot')[2].offsetTop; });
    await expect(number).toHaveValue('3');
    await viewer.getByRole('button', { name: 'Zoom in' }).click();
    await expect(viewer.getByText('125%')).toBeVisible();
    await expect.poll(async () => (await canvas(3).boundingBox())?.width ?? 0).toBeGreaterThan(first.width);
    await viewer.getByRole('button', { name: 'Zoom out' }).click();
    await expect(viewer.getByText('100%')).toBeVisible();
    const toggle = viewer.locator('[data-image-panel=info]');
    await toggle.click();
    await expect.poll(async () => (await canvas(3).boundingBox())?.width).toBeLessThan(first.width);
    await expect(number).toHaveValue('3');
    await toggle.click();
    await expect.poll(async () => (await canvas(3).boundingBox())?.width).toBe(first.width);
    await expect(number).toHaveValue('3');
    const retainedCanvas = await canvas(3).elementHandle();
    await viewer.getByRole('button', { name: 'Close' }).click();
    await expect(opener).toBeFocused();
    await expect.poll(() => retainedCanvas.evaluate(node => [node.width, node.height])).toEqual([0, 0]);
    await expect.poll(() => page.evaluate(() => window.pdfWorkers)).toEqual({ started: 1, terminated: 1 });
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const koreanOpener = page.getByRole('button', { name: '첨부 파일 preview-sample.pdf 열기' });
    await koreanOpener.click();
    await expect(viewer.getByRole('textbox', { name: '페이지 번호' })).toHaveValue('1');
    await expect(viewer.getByRole('button', { name: '닫기' })).toBeVisible();
    await expect(canvas(1)).toBeVisible();
    await expect(viewer).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await info.attach('pdf-korean-black', { body: await viewer.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '첨부 파일 malformed.pdf 열기' }).click();
    await expect(page.getByRole('dialog', { name: 'malformed.pdf' })).toContainText('첨부는 유지됩니다');
    await page.keyboard.press('Escape');
    await expect(page.locator('.attachment-chip')).toHaveCount(2);
  });

  test('focused PDF preview renders every intersecting page at reduced zoom', async ({ page }, info) => {
    await setup(page);
    await drop(page, ['/fixture/preview-sample.pdf']);
    await page.setViewportSize({ width: 500, height: 1200 });
    await page.getByRole('button', { name: 'Open attachment preview-sample.pdf' }).click();
    const viewer = page.getByRole('dialog', { name: 'preview-sample.pdf', exact: true });
    const zoomOut = viewer.getByRole('button', { name: 'Zoom out' });
    await zoomOut.click();
    await zoomOut.click();
    await expect(viewer.getByText('50%')).toBeVisible();
    await expect(viewer.getByRole('textbox', { name: 'Page number' })).toHaveValue('1');
    await expect(viewer.locator('[data-page="3"]')).toBeInViewport({ ratio: .3 });
    await expect.poll(() => viewer.locator('.pdf-scroll').evaluate(root => {
      const viewport = root.getBoundingClientRect();
      return [...root.querySelectorAll('[data-page]')].filter(node => {
        const page = node.getBoundingClientRect();
        return page.bottom > viewport.top && page.top < viewport.bottom && !node.querySelector('[data-rendered]');
      }).map(node => node.dataset.page);
    })).toEqual([]);
    await info.attach('pdf-reduced-zoom', { body: await viewer.screenshot(), contentType: 'image/png' });
  });

  test('closing a loading PDF discards its late native result', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = (command, args) => {
        if (command !== 'local_file_preview' || window.finishStalePdf) return invoke(command, args);
        return new Promise(resolve => {
          window.finishStalePdf = () => resolve({ kind: 'unavailable', path: args.path, reason: 'unreadable' });
        });
      };
    });
    await drop(page, ['/fixture/preview-sample.pdf']);
    const opener = page.getByRole('button', { name: 'Open attachment preview-sample.pdf' });
    await opener.click();
    await expect(page.getByRole('dialog', { name: 'preview-sample.pdf' })).toContainText('Reading original file');
    await expect.poll(() => page.evaluate(() => typeof window.finishStalePdf)).toBe('function');
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await opener.click();
    await page.evaluate(() => window.finishStalePdf());
    await expect(page.locator('[data-page="1"] canvas[data-rendered]')).toBeVisible();
  });

  test('focused preview source tools preserve original text across search, wrapping and copying', async ({ page, context }, info) => {

    await setup(page);
    await page.evaluate(() => {
      const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
      window.lookups = 0;
      bridge.invoke = async (name, args) => {
        if (name !== 'original_file') return invoke(name, args);
        window.lookups++;
        return new Promise(resolve => {
          window.deliver = () => resolve({ byteLength: 8192, canOpen: true, canCopy: false });
        });
      };
    });
    await drop(page, ['/fixture/source.ts']);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const opener = page.getByRole('button', { name: 'Open attachment source.ts' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'source.ts' });
    const text = viewer.locator('.focused-text');
    await expect(text).toHaveJSProperty('textContent', source);
    await expect(viewer.getByRole('group', { name: 'Preview mode' })).toHaveCount(0);
    await expect(text.locator('.preview-token-keyword').first()).toHaveText('const');
    await expect(text.locator('.preview-line')).toHaveCount(67);
    const token = text.locator('.preview-token-keyword').first();
    await token.evaluate(node => window.getSelection().selectAllChildren(node));
    await token.click({ button: 'right' });
    await expect(viewer.getByRole('separator')).toHaveCount(3);
    await viewer.locator('[data-context-item=selectedText]').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('const');
    await token.click({ button: 'right' });
    await viewer.locator('[data-context-item=fullText]').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source);
    await expect(viewer.locator('.image-notice')).toHaveText('Text copied');
    await expect(viewer.locator('.image-notice')).toBeHidden();
    const gutter = await text.locator('.preview-line').first().evaluate(node => getComputedStyle(node, '::before').content);
    expect(gutter).toContain('counter(preview-line)');
    await text.hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(() => text.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    const prior = await text.evaluate(node => node.scrollTop);
    const details = viewer.locator('[data-image-panel=info]');
    await details.click();
    await expect(viewer.locator('.image-panel')).toContainText('/fixture/source.ts');
    const controls = () => viewer.locator('header button, footer').evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().toJSON()));
    const pending = await controls();
    await page.evaluate(() => window.deliver());
    await expect(viewer.locator('.image-panel')).toContainText('8 KiB');
    await expect(viewer.locator('.preview-properties dd')).toHaveText('67');
    await expect(viewer.getByRole('button', { name: 'Copy File', exact: true })).toBeDisabled();
    expect(await controls()).toEqual(pending);
    expect(await page.evaluate(() => window.lookups)).toBe(1);
    await info.attach('text-details', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(details).toBeFocused();
    expect(await text.evaluate(node => node.scrollTop)).toBe(prior);
    const search = viewer.getByRole('searchbox', { name: 'Find in file' });
    await search.fill('find.me');
    await expect(viewer.getByRole('status')).toHaveText('1 of 2');
    await search.press('Enter');
    await expect(text.locator('mark')).toHaveText('find.me');
    await expect.poll(() => text.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await viewer.getByRole('button', { name: 'Previous match' }).click();
    await expect(text.locator('mark')).toHaveText('Find.Me');
    await search.fill('absent');
    await expect(viewer.getByRole('status')).toHaveText('No matches');
    await search.clear();
    const wrap = viewer.getByRole('button', { name: 'Word wrap' });
    await expect(wrap).toHaveAttribute('aria-pressed', 'true');
    await wrap.click();
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
    expect(await text.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await wrap.click();
    expect(await text.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(text).toHaveJSProperty('textContent', source);
    await viewer.getByRole('button', { name: 'Copy text' }).click();
    await expect(viewer.getByText('Original text copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
    await text.evaluate(node => { node.scrollTop = 0; });
    await info.attach('source-light', { body: await page.screenshot(), contentType: 'image/png' });
    await viewer.getByRole('button', { name: 'Close' }).click();
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '첨부 파일 source.ts 열기' }).click();
    await expect(viewer.getByRole('searchbox', { name: '파일에서 찾기' })).toBeVisible();
    await expect(text).toHaveCSS('background-color', 'rgb(21, 22, 25)');
    await expect(viewer.getByRole('button', { name: '텍스트 복사' })).toBeVisible();
    await info.attach('source-korean-black', { body: await page.screenshot(), contentType: 'image/png' });
    await viewer.getByRole('searchbox').press('Escape');
    await expect(viewer).toHaveCount(0);
  });
  test('structured preview parser preserves lexemes and rejects invalid JSON grammar', async ({ page }) => {
    await ready(page);
    const result = await page.evaluate(async () => {
      const { parsePreviewJson: parse } = await import('/src/hub/previewJson.ts');
      return {
        keys: parse(String.raw`{"9":null,"2":true,"\u0039":false}`).entries.map(entry => entry.key),
        tokens: parse(String.raw`[-0,1.234567890123456789e+400,900719925474099312345,"a\n\u0041",{},[]]`).items,
        rejected: ['', '[1,]', '{"x":1,}', '{"a" 1}', '[01]', '1e+', 'null true', '"\t"', '"\\x"', '\u00a0true']
          .every(input => parse(input) === undefined),
        deep: parse('['.repeat(12000) + '0' + ']'.repeat(12000))?.kind,
      };
    });
    expect(result).toEqual({
      keys: ['"9"', '"2"', '"\\u0039"'],
      tokens: [
        ...['-0', '1.234567890123456789e+400', '900719925474099312345'].map(token => ({ kind: 'number', token })),
        { kind: 'string', token: '"a\\n\\u0041"' },
        { kind: 'object', entries: [] }, { kind: 'array', items: [] },
      ],
      rejected: true, deep: 'array',
    });
  });

  test('structured preview JSON switches in place and preserves the exact original', async ({ page, context }, info) => {
    await setup(page);
    await drop(page, ['/fixture/structured.JSON', '/fixture/original.json']);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await captureClipboardInput(page);
    const opener = page.getByRole('button', { name: 'Open attachment structured.JSON' });
    const dialog = page.getByRole('dialog', { name: 'structured.JSON', exact: true });
    await opener.click();
    const raw = dialog.getByRole('button', { name: 'Raw View' });
    const structured = dialog.getByRole('button', { name: 'JSON View' });
    const text = dialog.locator('.focused-text');
    await expect(raw).toHaveAttribute('aria-pressed', 'true');
    await expect(text).toHaveJSProperty('textContent', json);
    await expect(text.locator('.preview-token-literal').first()).toBeVisible();
    await expect(text.locator('.preview-line')).toHaveCount(5);
    const search = dialog.getByRole('searchbox'), wrap = dialog.getByRole('button', { name: 'Word wrap' });
    await search.fill('"9"');
    await search.press('Enter');
    await wrap.click();
    await structured.click();
    await expect(structured).toHaveAttribute('aria-pressed', 'true');
    await expect(search).toHaveCount(0);
    await expect(wrap).toHaveCount(0);
    await expect(text).toBeHidden();
    const tree = dialog.getByRole('region', { name: 'JSON View' });
    await dialog.locator('[data-image-panel=info]').click();
    await expect(dialog.locator('.preview-properties dd')).toContainText(['{} (4)']);
    await page.keyboard.press('Escape');
    await expect(tree.locator('.preview-json-key')).toHaveText(['"9"', '"2"', '"9"', '"nested"']);
    await expect(tree.locator('.preview-json-number')).toHaveText(['900719925474099312345', '1.234567890123456789e+400', '-0']);
    const nested = tree.getByRole('button', { name: /"nested"/ });
    await nested.click();
    const values = tree.getByRole('button', { name: /"values"/ });
    await values.click();
    await expect(tree.locator('.preview-json-boolean')).toHaveText('true');
    await expect(tree.locator('.preview-json-null')).toHaveText('null');
    await expect(tree.locator('.preview-json-string')).toHaveText('"한글"');
    await expect(tree.getByText('{} (0)')).toBeVisible();
    await expect(tree.getByText('[] (0)')).toBeVisible();
    await info.attach('structured-json-light', { body: await dialog.screenshot(), contentType: 'image/png' });
    await nested.click();
    await expect(values).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Copy text' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(json);
    await raw.click();
    await expect(text).toBeVisible();
    await expect(search).toHaveValue('"9"');
    await expect(dialog.getByRole('status').filter({ hasText: '2 of 2' })).toBeVisible();
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
    await dialog.getByRole('button', { name: 'Previous match' }).click();
    await expect(dialog.getByRole('status').filter({ hasText: '1 of 2' })).toBeVisible();
    expect(await page.evaluate(() => window.structuredPreviewReads)).toBe(1);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(raw).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    const malformed = page.getByRole('button', { name: 'Open attachment original.json' });
    await malformed.click();
    const invalid = page.getByRole('dialog', { name: 'original.json', exact: true });
    await invalid.getByRole('button', { name: 'JSON View' }).click();
    await expect(invalid.getByRole('status')).toHaveText('Invalid JSON. Open Raw View to see the original text.');
    await invalid.getByRole('button', { name: 'Copy text' }).click();
    await expect(invalid.getByText('Original text copied')).toBeVisible();
    expect(await page.evaluate(() => window.previewClipboardInput)).toBe(original);
    await invalid.getByRole('button', { name: 'Raw View' }).click();
    await expect(invalid.locator('.focused-text')).toHaveJSProperty('textContent', original);
    await page.keyboard.press('Escape');
    await expect(malformed).toBeFocused();
  });

  test('structured preview JSONL keeps record boundaries and line numbers in Black theme', async ({ page, context }, info) => {
    await setup(page, true);
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await drop(page, ['/fixture/records.jsonl']);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await captureClipboardInput(page);
    const opener = page.getByRole('button', { name: '첨부 파일 records.jsonl 열기' });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'records.jsonl', exact: true });
    await expect(dialog.getByRole('button', { name: '원본 보기' })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'JSON 보기', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: '레코드 보기' }).click();
    const list = dialog.getByRole('region', { name: '레코드 보기' });
    await dialog.locator('[data-image-panel=info]').click();
    await expect(dialog.locator('.preview-properties dd')).toContainText(['106']);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCSS('background-color', 'rgb(21, 22, 25)');
    const rows = list.locator('.preview-json-record');
    await expect(rows).toHaveCount(100);
    await expect(rows.nth(1)).toHaveText('2행올바른 JSON 레코드가 아닙니다.');
    await expect(rows.nth(2)).toHaveText('3행올바른 JSON 레코드가 아닙니다.');
    await expect(rows.nth(3).locator('.preview-json-string')).toHaveText('"a\\nb"');
    await expect(rows.nth(4)).toHaveText('5행null');
    await rows.first().getByRole('button', { name: /\{\}/ }).click();
    await expect(rows.first().locator('.preview-json-number')).toHaveText('900719925474099312345');
    await rows.first().getByRole('button', { name: /"data"/ }).click();
    await expect(rows.first().getByText('0', { exact: true })).toBeVisible();
    await expect(rows.first().locator('.preview-json-boolean')).toHaveText('false');
    await info.attach('structured-jsonl-korean-black', { body: await dialog.screenshot(), contentType: 'image/png' });
    await list.getByRole('button', { name: '6개 더 보기' }).click();
    await expect(rows.last()).toContainText('106행');
    await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: '텍스트 복사' }).click();
    await expect(dialog.getByText('원본 텍스트를 복사했습니다')).toBeVisible();
    expect(await page.evaluate(() => window.previewClipboardInput)).toBe(records);
    await dialog.getByRole('button', { name: '원본 보기' }).click();
    await expect(dialog.locator('.focused-text')).toHaveJSProperty('textContent', records);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  });

  for (const dark of [false, true]) {
    test(`Markdown preview renders an inert attachment in ${dark ? 'Korean Black' : 'English Light'}`, async ({ page, context }, info) => {
      await setup(page, dark);
      await drop(page, ['/fixture/preview-sample.md']);
      if (dark) {
        await chooseAppPreference(page, 'view', 'theme', 'black');
        await page.keyboard.press('Escape');
        await chooseAppPreference(page, 'settings', 'language', 'ko');
        await page.keyboard.press('Escape');
      }
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await captureClipboardInput(page);
      const requests = [];
      await page.route('https://preview.invalid/**', route => {
        requests.push(route.request().url());
        return route.abort();
      });
      const opener = page.getByRole('button', { name: dark ? '첨부 파일 preview-sample.md 열기' : 'Open attachment preview-sample.md' });
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'preview-sample.md', exact: true });
      const raw = dialog.getByRole('button', { name: dark ? '원본 보기' : 'Raw View' });
      const rendered = dialog.getByRole('button', { name: dark ? 'MD 보기' : 'MD View' });
      const text = dialog.locator('.focused-text');
      await expect(raw).toHaveAttribute('aria-pressed', 'true');
      await expect(text).toHaveJSProperty('textContent', markdown);
      await expect(text.locator('.preview-line').first()).toHaveCSS('counter-increment', 'preview-line 1');
      await expect(text.locator('.preview-token-tag').first()).toHaveText('# Preview notes');
      const search = dialog.getByRole('searchbox');
      const wrap = dialog.locator('.preview-text-controls button[aria-pressed]').last();
      await search.fill('Ready');
      await wrap.click();
      await rendered.click();
      await expect(rendered).toHaveAttribute('aria-pressed', 'true');
      await expect(text).toBeHidden();
      const doc = dialog.getByRole('region', { name: dark ? 'MD 보기' : 'MD View' });
      await expect(doc.getByRole('heading', { level: 1 })).toHaveText('Preview notes');
      expect(await doc.evaluate(node => {
        const size = tag => parseFloat(getComputedStyle(node.querySelector(tag)).fontSize);
        return size('h1') > size('h2') && size('h2') > size('p');
      })).toBe(true);
      await expect(doc.locator('p strong, em, del, p code')).toHaveText(['strong', 'emphasis', 'removed', 'inline_code']);
      await expect(doc.locator('ol')).toHaveAttribute('start', '3');
      await expect(doc.locator('ul ul li')).toHaveText('Nested item');
      const boxes = doc.getByRole('checkbox');
      await expect(boxes.nth(0)).toBeDisabled();
      await expect(boxes.nth(0)).toBeChecked();
      await expect(boxes.nth(1)).toBeDisabled();
      await expect(boxes.nth(1)).not.toBeChecked();
      await expect(doc.locator('blockquote')).toHaveText('Quoted text');
      await expect(doc.getByRole('separator')).toBeVisible();
      const table = doc.getByRole('table').first();
      await expect(table.getByRole('columnheader')).toHaveText(['Name', 'Status']);
      await expect(table.getByRole('cell')).toHaveText(['Widget', 'Ready']);
      await expect(doc.locator('pre code').nth(0)).toHaveText('const answer = 42; // highlighted');
      await expect(doc.locator('pre code').nth(1)).toHaveText('let plain = 3 < 4;');
      await expect(doc.locator('pre .preview-token-keyword')).toHaveText('const');
      await expect(doc.locator('a, img, script, iframe, object, embed')).toHaveCount(0);
      await expect(doc).toContainText('<script>window.markdownScriptRan = true</script>');
      await expect(doc).toContainText('Remote image');
      await expect(doc).toContainText('Local image');
      expect(await page.evaluate(() => window.markdownScriptRan)).toBeUndefined();
      expect(requests).toEqual([]);
      await expect(doc).toHaveCSS('background-color', dark ? 'rgb(17, 18, 20)' : 'rgb(255, 255, 255)');
      const end = doc.getByRole('heading', { name: 'End of document' });
      await end.scrollIntoViewIfNeeded();
      expect(await doc.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      await doc.evaluate(node => { node.scrollTop = 0; });
      await info.attach('markdown-preview', { body: await dialog.screenshot(), contentType: 'image/png' });
      await page.setViewportSize({ width: 640, height: 760 });
      for (const scroller of [doc.locator('.preview-markdown-table').last(), doc.locator('pre').last()]) {
        await scroller.scrollIntoViewIfNeeded();
        expect(await scroller.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
        expect(await scroller.evaluate(node => {
          const viewport = node.closest('.preview-markdown').getBoundingClientRect();
          const box = node.getBoundingClientRect();
          return box.left >= viewport.left && box.right <= viewport.right;
        })).toBe(true);
      }
      await info.attach('markdown-contained-overflow', { body: await dialog.screenshot(), contentType: 'image/png' });
      await dialog.getByRole('button', { name: dark ? '텍스트 복사' : 'Copy text' }).click();
      await expect.poll(() => page.evaluate(() => window.previewClipboardInput)).toBe(markdown);
      await raw.click();
      await expect(search).toHaveValue('Ready');
      await expect(wrap).toHaveAttribute('aria-pressed', 'false');
      await expect(text).toHaveJSProperty('textContent', markdown);
      expect(await page.evaluate(() => window.markdownPreviewReads)).toBe(1);
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    });
  }

  test('Markdown preview keeps the full source available above the render budget', async ({ page }) => {
    await setup(page);
    await drop(page, ['/fixture/large.md']);
    await page.getByRole('button', { name: 'Open attachment large.md' }).click();
    const dialog = page.getByRole('dialog', { name: 'large.md', exact: true });
    await dialog.getByRole('button', { name: 'MD View' }).click();
    await expect(dialog.getByRole('status')).toContainText('Open Raw View for the complete source.');
    await dialog.getByRole('button', { name: 'Raw View' }).click();
    await expect(dialog.locator('.focused-text')).toHaveJSProperty('textContent', 'x'.repeat(300_000) + '\nLast line  ');
  });

  test('Table View preserves CSV cells and pages wide and tall attachments', async ({ page, context }, info) => {
    await setup(page);
    await drop(page, ['/fixture/data.CSV']);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await captureClipboardInput(page);
    const opener = page.getByRole('button', { name: 'Open attachment data.CSV' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'data.CSV' });
    const raw = viewer.getByRole('button', { name: 'Raw View' });
    const table = viewer.getByRole('table', { name: 'Table View' });
    await expect(raw).toHaveAttribute('aria-pressed', 'true');
    await expect(viewer.locator('table')).toHaveCount(0);
    await viewer.getByRole('searchbox').fill('0007');
    await viewer.getByRole('button', { name: 'Word wrap' }).click();
    await viewer.getByRole('button', { name: 'Table View' }).click();
    expect((await table.locator('tbody tr').first().locator('td').allTextContents()).slice(0, 8)).toEqual(
      ['0007', 'two,items', 'said "hello"', 'line\r\nbreak', '', '900719925474099312345', '  padded  ', '']);
    expect((await table.locator('tbody tr').nth(1).locator('td').allTextContents()).slice(0, 2))
      .toEqual(['=1+2', '<b>literal</b>']);
    await expect(table.locator('b')).toHaveCount(0);
    await verifyTablePaging(page, expect, viewer, table, info);
    await viewer.locator('[data-image-panel=info]').click();
    await expect(viewer.locator('.preview-properties dd')).toContainText(['101', '28']);
    await page.keyboard.press('Escape');
    await viewer.getByRole('button', { name: 'Copy text' }).click();
    expect(await page.evaluate(() => window.previewClipboardInput)).toBe(csv);
    await raw.click();
    await expect(viewer.locator('.focused-text')).toHaveJSProperty('textContent', csv);
    await expect(viewer.getByRole('searchbox')).toHaveValue('0007');
    await expect(viewer.getByRole('button', { name: 'Word wrap' })).toHaveAttribute('aria-pressed', 'false');
    await viewer.getByRole('button', { name: 'Table View' }).click();
    await expect(table.getByRole('cell', { name: 'last' })).toBeVisible();
    expect(await page.evaluate(() => window.tablePreviewReads)).toBe(1);
    await viewer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(opener).toBeFocused();
  });

  test('Table View shows TSV cells and malformed CSV feedback in Korean Black', async ({ page }, info) => {
    await setup(page, true);
    await drop(page, ['/fixture/data.tsv', '/fixture/malformed.csv']);
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const opener = page.getByRole('button', { name: '첨부 파일 data.tsv 열기' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'data.tsv' });
    await expect(viewer.getByRole('button', { name: '원본 보기' })).toHaveAttribute('aria-pressed', 'true');
    await viewer.getByRole('button', { name: '테이블 보기' }).click();
    const table = viewer.getByRole('table', { name: '테이블 보기' });
    expect(await table.locator('td').allTextContents()).toEqual(
      ['0008', 'two\titems', 'say "hi"', 'line\nbreak', '', '  padded  ', '', 'next', 'value', '', '', '', '', '']);
    await expect(viewer).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await info.attach('tsv-korean-black', { body: await viewer.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await page.getByRole('button', { name: '첨부 파일 malformed.csv 열기' }).click();
    const bad = page.getByRole('dialog', { name: 'malformed.csv' });
    await bad.getByRole('button', { name: '테이블 보기' }).click();
    await expect(bad.getByRole('status')).toContainText('이 파일을 테이블로 표시할 수 없습니다.');
    await bad.getByRole('button', { name: '원본 보기' }).click();
    await expect(bad.locator('.focused-text')).toHaveJSProperty('textContent', malformedCsv);
  });

  test('Changes View shows Git files, hunks, and aligned lines with original copy', async ({ page, context }, info) => {
    await setup(page);
    await drop(page, ['/fixture/source.DIFF']);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await captureClipboardInput(page);
    const opener = page.getByRole('button', { name: 'Open attachment source.DIFF' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'source.DIFF' });
    const raw = viewer.getByRole('button', { name: 'Raw View' });
    const changes = viewer.getByRole('button', { name: 'Changes View' });
    await expect(raw).toHaveAttribute('aria-pressed', 'true');
    await expect(viewer.locator('.preview-diff')).toHaveCount(0);
    await viewer.getByRole('searchbox').fill('context');
    await viewer.getByRole('button', { name: 'Word wrap' }).click();
    await changes.click();
    const region = viewer.getByRole('region', { name: 'Changes View' });
    await viewer.locator('[data-image-panel=info]').click();
    await expect(viewer.locator('.preview-properties dd')).toContainText(['+3 / −3']);
    await page.keyboard.press('Escape');
    await expect(region.locator('.preview-diff-file strong')).toHaveText(['a/file.txt → b/file.txt', 'b/new.txt', 'a/deleted.txt']);
    await expect(region.locator('.preview-diff-file [data-change="+"]')).toHaveText(['+2 added', '+1 added', '+0 added']);
    await expect(region.locator('.preview-diff-file [data-change="-"]')).toHaveText(['−2 removed', '−0 removed', '−1 removed']);
    await expect(region.locator('.preview-diff-hunk')).toHaveText(['@@ -4,2 +7,2 @@ example', '@@ -10 +13 @@', '@@ -0,0 +1 @@', '@@ -1 +0,0 @@']);
    const cells = await region.locator('.preview-diff-line td').allTextContents();
    expect(cells).toEqual(['4', '7', ' ', 'context', '5', '', '-', '\told  ', '', '8', '+', '\t<script>literal</script>  ',
      '10', '', '-', 'last', '', '', '\\', ' No newline at end of file', '', '13', '+', 'long line '.repeat(40),
      '', '1', '+', 'created', '1', '', '-', 'deleted']);
    await expect(region.locator('script')).toHaveCount(0);
    expect(await region.evaluate(node => {
      node.scrollLeft = node.scrollWidth;
      const contained = node.scrollLeft > 0 && node.getBoundingClientRect().right
        <= node.closest('dialog').getBoundingClientRect().right;
      node.scrollLeft = 0;
      return contained;
    })).toBe(true);
    await info.attach('changes-light', { body: await viewer.screenshot(), contentType: 'image/png' });
    await viewer.getByRole('button', { name: 'Copy text' }).click();
    expect(await page.evaluate(() => window.previewClipboardInput)).toBe(diff);
    await raw.click();
    await expect(viewer.getByRole('searchbox')).toHaveValue('context');
    await expect(viewer.getByRole('button', { name: 'Word wrap' })).toHaveAttribute('aria-pressed', 'false');
    await expect(viewer.locator('.focused-text')).toHaveJSProperty('textContent', diff);
    await changes.click();
    await expect(region).toBeVisible();
    expect(await page.evaluate(() => window.changePreviewReads)).toBe(1);
    await viewer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(opener).toBeFocused();
  });

  test('Changes View shows unified PATCH and localized malformed feedback in Korean Black', async ({ page }, info) => {
    await setup(page, true);
    await drop(page, ['/fixture/source.patch', '/fixture/bad.patch']);
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const opener = page.getByRole('button', { name: '첨부 파일 source.patch 열기' });
    await opener.click();
    const viewer = page.getByRole('dialog', { name: 'source.patch' });
    await expect(viewer.getByRole('button', { name: '원본 보기' })).toHaveAttribute('aria-pressed', 'true');
    await viewer.getByRole('button', { name: '변경사항 보기' }).click();
    await expect(viewer.locator('.preview-diff-file strong')).toHaveText('old.txt → new.txt');
    await expect(viewer.locator('.preview-diff-file [data-change="+"]')).toHaveText('+1줄 추가');
    await expect(viewer.getByRole('columnheader', { name: '새 번호' })).toHaveCSS('white-space', 'nowrap');
    await expect(viewer).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await info.attach('changes-korean-black', { body: await viewer.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await page.getByRole('button', { name: '첨부 파일 bad.patch 열기' }).click();
    const bad = page.getByRole('dialog', { name: 'bad.patch' });
    await bad.getByRole('button', { name: '변경사항 보기' }).click();
    await expect(bad.getByRole('status')).toContainText('이 파일을 통합 변경사항으로 표시할 수 없습니다.');
    await expect(bad.getByRole('table')).toHaveCount(0);
    await bad.getByRole('button', { name: '원본 보기' }).click();
    await expect(bad.locator('.focused-text')).toHaveJSProperty('textContent', badPatch);
  });

  test('preview guide follows Settings and shares truthful catalog domains', async ({ page }, info) => {
    await ready(page);
    const settings = appTrigger(page, 'settings'), help = appTrigger(page, 'help');
    const left = await settings.boundingBox(), right = await help.boundingBox();
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    expect(Math.abs(right.y-left.y)).toBeLessThan(4);
    await openAppEntry(page, 'help', 'preview');
    const dialog = page.getByRole('dialog', { name: 'File Preview Guide', exact: true }); await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText(['Supported images', 'Supported text', 'Supported documents',
      'Supported archives', 'Unsupported previews', 'Preview limitations']);
    const formats = await page.evaluate(async () => (await import('/src/hub/previewCatalog.ts')).previewFormats);
    for (const [index, category] of ['image', 'text', 'pdf', 'archive'].entries()) {
      const labels = formats.filter(format => format.category === category)
        .flatMap(({ extensions, filenames }) => [...(extensions ?? []).map(ext => '.' + ext), ...(filenames ?? [])]);
      await expect(dialog.locator('.preview-format-tags').nth(index).locator('li')).toHaveText(labels);
    }
    await expect(dialog).toContainText('RAR and 7Z cannot be previewed');
    await expect(dialog).toContainText('ZIP previews list files, folders, and original file sizes');
    await expect(dialog).toContainText('Attachment eligibility is separate');
    await expect(dialog).toContainText('UTF-8');
    await expect(dialog).toContainText('Switch to MD View for read-only Markdown');
    await expect(dialog).toContainText('JSON View');
    await expect(dialog).toContainText('Record View');
    await expect(dialog).toContainText('Choose Table View for read-only .csv and .tsv previews.');
    await expect(dialog).toContainText('Open Changes View for read-only unified changes in .diff and .patch files.');
    await expect(dialog).toContainText('GIFs animate in thumbnails and in the focused viewer');
    await expect(dialog).toContainText('without scripts');
    await info.attach('catalog-help', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await expect(help).toBeFocused();
    await chooseAppPreference(page, 'view', 'theme', 'black');
    await page.keyboard.press('Escape');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await openAppEntry(page, 'help', 'preview');
    const localized = page.getByRole('dialog', { name: '파일 미리 보기 안내', exact: true });
    await expect(localized).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await expect(localized.getByText('.gitignore', { exact: true })).toBeVisible();
    await expect(localized.getByText('.pdf', { exact: true })).toBeVisible();
    await expect(localized.getByText('.zip', { exact: true })).toBeVisible();
    await expect(localized).toContainText('GIF는 썸네일과 확대 보기에서 재생됩니다.');
    await expect(localized).toContainText('레코드 보기');
    await expect(localized).toContainText('.csv 및 .tsv 파일은 테이블 보기에서 읽기 전용으로 확인할 수 있습니다.');
    await expect(localized).toContainText('.diff 및 .patch 파일은 변경사항 보기에서 읽기 전용으로 확인할 수 있습니다.');
    await expect(localized).toContainText('MD 보기에서 읽기 전용으로 표시');
    await info.attach('catalog-korean-black', { body: await page.screenshot(), contentType: 'image/png' });
  });
}
