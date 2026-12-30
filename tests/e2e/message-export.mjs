import { expect } from './runner-test-setup.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function recordMessages(page) {
  await page.evaluate(png => {
    const bridge = window.__TAURI_INTERNALS__, original = bridge.invoke;
    const state = window.exportsTest = { drafts: [], reads: [], results: [] };
    let current;
    bridge.invoke = async (name, args, options) => {
      if (name === 'message_begin') {
        if (state.cancel) return null;
        state.drafts.push(args);
        if (state.pause) await new Promise(resolve => { state.resume = resolve; });
        current = '';
        return state.drafts.length;
      }
      if (name === 'message_append') {
        if (state.fail) throw Error('write failed');
        if (Number(options.headers.get('x-message')) !== state.drafts.length) throw Error('Wrong draft');
        current += options.headers.has('x-image') ? btoa(String.fromCharCode(...new Uint8Array(args)))
          : new TextDecoder().decode(args);
        return;
      }
      if (name === 'message_finish') {
        if (args.commit) state.results.push(current);
        else state.discarded = true;
        return;
      }
      if (name === 'agent_reference_image') {
        state.reads.push(args.path);
        if (args.path.endsWith('missing.png')) throw 'unreadable';
        const bytes = new Uint8Array(png.length + 8);
        bytes.set(png);
        return bytes.buffer;
      }
      return original(name, args, options);
    };
  }, generatedFixture().generatedPng);
}

export async function checkMessage(page, markdown, testInfo) {
  const footer = page.locator('.message-footer');
  const [copy, save] = await footer.locator('button').all();
  await expect(copy).toHaveAccessibleName('Copy message');
  await expect(save).toHaveAccessibleName('Save message');
  const idle = await copy.evaluate(el => getComputedStyle(el).backgroundColor);
  await copy.hover();
  await expect.poll(() => copy.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(idle);
  const menu = page.locator('.message-save-menu');
  const results = () => page.evaluate(() => window.exportsTest.results);
  await save.press('Enter');
  await expect(menu.locator('small')).toHaveText(['.md · Source and image paths', '.html · Embedded images, one file']);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(save).toBeFocused();
  await save.click();
  await page.mouse.click(2, 2);
  await expect(menu).toHaveCount(0);
  await page.evaluate(() => window.exportsTest.cancel = true);
  await save.click();
  await menu.locator('button').last().click();
  expect(await results()).toHaveLength(0);
  await page.evaluate(() => window.exportsTest.cancel = false);
  const before = await page.evaluate(() => window.exportsTest.reads.length);
  await save.click();
  await menu.locator('button').first().click();
  await expect.poll(results).toEqual([markdown]);
  expect(await page.evaluate(() => window.exportsTest.reads.length)).toBe(before);
  await copy.press('Enter');
  await expect(footer).toContainText('Copied without some images');
  expect(await page.evaluate(() => window.exportsTest.drafts.at(-1).markdown)).toEqual(markdown);
  const fragment = (await results())[1];
  expect(fragment).toContain('<h2>한글 🌐</h2>');
  expect(fragment).not.toMatch(/<script|<button|javascript:|https:\/\/example.org\/remote|blob:/);
  await save.click();
  await menu.locator('button').last().click();
  await expect(footer).toContainText('Saved without some images');
  const html = (await results())[2];
  expect(html).toContain(fragment);
  const path = testInfo.outputPath('answer.html');
  await writeFile(path, html);
  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(path).href);
  await expect(offline.locator('img')).toHaveCount(11);
  await expect.poll(() => offline.locator('img').evaluateAll(nodes =>
    nodes.every(img => img.src.startsWith('data:image/png;base64,') && img.naturalWidth > 0))).toBe(true);
  await expect(offline.locator('a')).toHaveAttribute('href', 'https://example.com/path');
  await expect(offline.locator('body')).toContainText('missing.png');
  await expect(offline.locator('table th')).toHaveCount(2);
  await expect(offline.locator('pre code')).toHaveText('ok()');
  await expect(offline.locator('li strong')).toHaveText('bold');
  await expect(offline.locator('blockquote em')).toHaveText('quote');
  await offline.setViewportSize({ width: 360, height: 540 });
  expect(await offline.evaluate(() => document.body.scrollWidth <= innerWidth &&
    parseFloat(getComputedStyle(document.querySelector('h2')).fontSize) > parseFloat(getComputedStyle(document.body).fontSize))).toBe(true);
  await offline.close();
  await page.evaluate(() => window.exportsTest.fail = true);
  await save.click();
  await menu.locator('button').first().click();
  await expect(footer).toContainText('Couldn’t save');
  expect(await page.evaluate(() => window.exportsTest.discarded)).toBe(true);
}
