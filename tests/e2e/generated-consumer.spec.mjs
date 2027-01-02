import { generatedSource, animatedFixture, injectGeneratedImage } from '../native/webdriver/attachment-preview.mjs';
import { watchObservations } from '../native/webdriver/runner-flow.mjs';
import { imageBackdrop } from './dialog-backdrops.mjs';
import { testBrowser } from './test-browser.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { imageGestures } from './preview-views.mjs';

useRunnerTestSettings();

async function imageOwner(page, operation) {
  return page.evaluate(operation => {
    const host = document.querySelector('.terminal-host');
    let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    while (!fiber.memoizedProps?.session) fiber = fiber.return;
    const { images } = fiber.memoizedProps.session.control;
    if (operation === 'refresh') return images.refresh();
    if (operation === 'hold') { void images.refresh(); return; }
    if (operation === 'retry') return images.retryResource(images.collection.value.items[0]);
    return { state: images.state, warning: !!images.warning, detail: images.detail };
  }, operation);
}

test('generated consumer binds binary reads to inventory and retries a truncated response', async ({ page }) => {
  const fixture = generatedFixture();
  fixture.generatedImages.length = 1;
  await transport(page, undefined, { auto: true, work: true, ...fixture });
  await configure(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.binaryRequests = [];
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command !== 'runner_image_read') return result;
      window.binaryRequests.push(args.expected);
      const data = new Uint8Array(result.bytes);
      return window.binaryRequests.length === 1 ? data.buffer.slice(1) : data.buffer;
    };
  });
  await page.locator('.add-runner').click();
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry image' }).click();
  await expect(page.locator('.gallery-tile img')).toHaveJSProperty('naturalWidth', 2);
  const expected = { ...fixture.generatedImages[0], imageId: await page.locator('.gallery-tile').getAttribute('data-image-id') };
  expect(await page.evaluate(() => window.binaryRequests)).toEqual([expected, expected]);
});

test('generated consumer resumes a waiting tab when another Runner releases read capacity', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, ...generatedFixture() }); await configure(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.__heldReads = []; window.__imageReads = [];
    bridge.invoke = async (command, args) => {
      if (command === 'runner_image_read') {
        window.__imageReads.push(args.id);
        if (window.__imageReads.length <= 2) await new Promise(resolve => window.__heldReads.push(resolve));
      }
      return invoke(command, args);
    };
  });
  for (const count of [1, 2]) {
    await page.locator('.add-runner').click();
    await page.locator('.gallery-entry').click();
    await expect.poll(() => page.evaluate(() => window.__imageReads.length)).toBe(count);
    await page.keyboard.press('Escape');
  }
  await page.locator('.add-runner').click();
  await page.locator('.gallery-entry').click();
  expect(await page.evaluate(() => window.__imageReads.length)).toBe(2);
  await page.evaluate(() => window.__heldReads.shift()());
  await expect(page.locator('.gallery-tile img').first()).toHaveJSProperty('naturalWidth', 2);
  expect(new Set(await page.evaluate(() => window.__imageReads)).size).toBe(3);
  await page.evaluate(() => window.__heldReads.shift()());
});

test('dialog backdrop generated consumer protects gestures and returns focus', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, ...generatedFixture() }); await configure(page);
  await page.locator('.add-runner').click();
  await page.locator('.gallery-entry').click();
  const opener = page.locator('.gallery-tile > button').first();
  await expect(opener.locator('img')).toHaveJSProperty('naturalWidth', 2);
  await opener.click();
  await imageBackdrop(page, expect, opener);
});

for (const failure of ['byte-length', 'identity', 'unsupported-mime']) {
  test('generated consumer rejects ' + failure, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, ...generatedFixture() }); await configure(page);
    const fixture = animatedFixture();
    if (failure === 'unsupported-mime') fixture.image.mimeType = 'image/webp';
    await injectGeneratedImage(testBrowser(page, expect), fixture);
    await page.evaluate(failure => {
      const bridge = window.__TAURI_INTERNALS__, original = bridge.invoke;
      bridge.invoke = async (command, args, ...rest) => {
        const result = await original(command, args, ...rest);
        if (command !== 'runner_image_read') return result;
        const copy = structuredClone(result);
        if (failure === 'byte-length') copy.bytes.pop();
        if (failure === 'identity') copy.image.sourceSequence++;
        return copy;
      };
    }, failure);
    await page.locator('.add-runner').click();
    await page.locator('.gallery-entry').click();
    await expect(page.getByRole('button', { name: 'Retry image' })).toHaveCount(1);
    await expect(page.locator('.gallery-tile img')).toHaveCount(0);
  });
}

for (const mode of ['populated', 'gif', 'empty', 'no-input']) {
  const populated = mode !== 'empty';
  test('generated consumer capability ' + mode, async ({ page }, info) => {
    const fixture = generatedFixture();
    if (!populated) fixture.generatedImages = [];
    await transport(page, undefined, { auto: true, work: true, ...fixture }); await configure(page);
    const browser = testBrowser(page, expect);
    if (mode === 'gif') await injectGeneratedImage(browser, animatedFixture());
    await watchObservations(browser);
    const viewport = page.locator('.focused-image-viewport');
    const interact = mode === 'no-input' ? undefined : {
      wheel: async delta => {
        const box = await viewport.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, delta);
      },
      pan: async () => {
        const box = await viewport.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 35);
        await page.mouse.up();
      },
      escape: () => page.keyboard.press('Escape')
    };
    const result = await generatedSource(browser, { interact, observeAnimation: mode === 'gif' });
    if (populated) {
      expect(result.properties).toEqual({ R04: 'supported', R05: { header: 'supported',
        escape: mode === 'no-input' ? 'unverified' : 'supported' }, R06: mode === 'no-input' ? 'unverified' : 'supported' });
      if (mode === 'no-input') expect(result.backgroundInteractions).toEqual({ zoom: true, close: true });
      expect(result.image.sha256).toBe(mode === 'gif' ? animatedFixture().image.sha256 : fixture.generatedImages[0].sha256);
    } else {
      expect(result.outcome).toBe('unavailable');
      expect(result.reason).toBe('Owned-session list is empty');
      await expect(page.locator('.focused-viewer[open]')).toHaveCount(0);
    }
    await info.attach('generated-consumer-fixture-observation', { body: JSON.stringify({
      classification: 'Synthetic transport and PNG/GIF; consumer coverage only, no genuine provenance', result }), contentType: 'application/json' });
  });
}

test('verified preview survives a held read, transport failure and rejected replacement', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const preview = page.locator('.gallery-tile img').first();
  await expect(page.locator('.gallery-tile img')).toHaveCount(2);
  const url = await preview.getAttribute('src');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    let reads = 0;
    bridge.invoke = async (command, args) => {
      const reply = await invoke(command, args);
      if (command !== 'runner_image_read') return reply;
      if (++reads === 1) {
        await new Promise(resolve => { window.releaseRefresh = resolve; });
        throw { state: 'unavailable', detail: 'Temporary failure' };
      }
      if (reads === 2) reply.bytes = [];
      return reply;
    };
  });
  await imageOwner(page, 'retry');
  await page.waitForFunction(() => !!window.releaseRefresh);
  await expect(preview).toHaveAttribute('src', url);
  await page.evaluate(() => window.releaseRefresh());
  await expect(preview).toHaveAttribute('src', url);
  await imageOwner(page, 'retry');
  await expect(preview).toHaveAttribute('src', url);
  await imageOwner(page, 'retry');
  await expect(preview).not.toHaveAttribute('src', url);
  await expect(preview).toHaveJSProperty('naturalWidth', 2);
});

test('explicit Runner image rejection revokes the verified preview', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const preview = page.locator('.gallery-tile img').first();
  await expect(preview).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_image_read')
        throw { state: 'unavailable', code: 'GENERATED_IMAGE_UNAVAILABLE', detail: 'Expired' };
      return invoke(command, args);
    };
  });
  await imageOwner(page, 'retry');
  await expect(page.locator('.gallery-tile').first()).toContainText('Expired');
  await expect(page.locator('.gallery-tile').first().locator('img')).toHaveCount(0);
});

test('inventory coverage gates discovery, coalesces changes and preserves the last verified result', async ({ page }) => {
  await transport(page, undefined, generatedFixture());
  await configure(page);
  await create(page);
  const options = page.locator('.gallery-tile');
  await expect(page.locator('.gallery-entry')).toHaveText('2');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.seeds = 0;
    bridge.invoke = async (name, args) => {
      if (name !== 'runner_images_inventory') return invoke(name, args);
      const attempt = ++window.seeds;
      if (attempt === 1) await new Promise(resolve => { window.finishSeed = resolve; });
      if (attempt === 3) throw Error('inventory unavailable');
      const images = session.images.slice(0, attempt === 2 ? 1 : 2);
      return { revision: String(attempt), images: images.map(image => ({ image, executionId: '', page: null })) };
    };
    session.control.generatedImageInventory = { retainedWorkPage: true };
    window.imageCoverage = async subscription => {
      const snapshot = await invoke('runner_observe', { id: 'pty-1' });
      snapshot.coverage = snapshot.coverage.filter(name => name !== 'generated_images.changed');
      snapshot.subscription = subscription;
      if (subscription) snapshot.coverage.push('generated_images.inventory_changed');
      session.channel.onmessage({ type: 'control', id: 'pty-1', update: { kind: 'snapshot', snapshot } });
    };
    await window.imageCoverage(null);
  });
  expect(await page.evaluate(() => window.seeds)).toBe(0);
  await page.evaluate(() => window.imageCoverage(2));
  await page.waitForFunction(() => !!window.finishSeed);
  await page.evaluate(() => {
    window.invalidateImages = revision =>
      window.__nativeFixture.notify('pty-1', 'generated_images.inventory_changed', { revision });
    window.invalidateImages('intermediate');
    window.invalidateImages('2');
    window.finishSeed();
  });
  await page.locator('.gallery-entry').click();
  await expect(options).toHaveCount(1);
  expect(await page.evaluate(() => window.seeds)).toBe(2);
  await page.evaluate(() => window.invalidateImages('3'));
  await page.waitForFunction(() => window.seeds === 3);
  await expect(options).toHaveCount(1);
  await page.evaluate(() => window.imageCoverage(3));
  await expect(options).toHaveCount(2);
  expect(await page.evaluate(() => window.seeds)).toBe(4);
});

test('a pushed inventory fences a held list and a read for reused image IDs', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const preview = page.locator('.gallery-tile img').first();
  await expect(page.locator('.gallery-tile img')).toHaveCount(2);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    window.replaceImage = () => {
      const image = session.images[0];
      session.images = [{ ...image, sourceSequence: image.sourceSequence + 10 }];
      fixture.notify('pty-1', 'generated_images.changed', { images: session.images, incomplete: null });
    };
    window.issued = [];
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'runner_images_list' || command === 'runner_image_read') {
        window.issued.push(result.image?.sourceSequence ?? 'list');
        if (window.issued.length <= 2) await new Promise(resolve => { window.releaseHeld = resolve; });
      }
      return result;
    };
  });
  await imageOwner(page, 'hold');
  for (const expected of [['list'], ['list', 11]]) {
    await expect.poll(() => page.evaluate(() => window.issued)).toEqual(expected);
    await page.evaluate(() => window.replaceImage());
    await expect(preview).toHaveCount(0);
    await expect(page.locator('.gallery-tile')).toHaveCount(1);
    await page.evaluate(() => window.releaseHeld());
  }
  await expect(preview).toHaveJSProperty('naturalWidth', 2);
  expect(await page.evaluate(() => window.issued)).toEqual(['list', 11, 21]);
});

test('generated image partial collection keeps a verified preview and independent warning', async ({ page }, info) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const image = page.locator('.gallery-tile img').first();
  await expect(image).toBeVisible();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).focus();
  const original = await image.getAttribute('src');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').imageWarning = {
    state: 'incomplete', detail: 'GENERATED_IMAGE_RESOLVER_UNAVAILABLE: Request native inline PNG output.' }; });
  await imageOwner(page, 'refresh');
  await expect(image).toHaveAttribute('src', original);
  await expect(page.locator('.gallery-grid p')).toContainText('GENERATED_IMAGE_RESOLVER_UNAVAILABLE');
  await page.getByRole('button', { name: 'Enlarge generated image', exact: true }).first().click();
  const viewer = page.locator('.generated-image-dialog');
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAccessibleName('Generated image');
  await expect(viewer.locator('header strong')).toHaveText('Generated image');
  await expect(viewer.locator('img')).toHaveAccessibleName('Generated image');
  await page.keyboard.press('Escape'); await expect(viewer).not.toBeVisible();
  await info.attach('partial-image-collection', { body: await page.screenshot(), contentType: 'image/png' });
});

test('generated image discovery reveals new output without moving input focus or terminal scrollback', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await expect(page.locator('.gallery-entry')).toHaveText('2');
  const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await input.fill('keep this draft'); await input.focus();
  await page.evaluate(() => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    fixture.emit('pty-1', Array.from({ length: 90 }, (_, n) => `history ${n}\r\n`).join(''));
    session.images.push({ ...session.images[0], imageId: 'f'.repeat(32), sourceSequence: 90 });
    fixture.notify('pty-1', 'generated_images.changed', { images: session.images, incomplete: null });
  });
  await expect(page.locator('.gallery-entry')).toHaveText('3');
  await expect(page.locator('.gallery-tile')).toHaveCount(0);
  await expect(input).toBeFocused(); await expect(input).toHaveValue('keep this draft');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.locator('.xterm-screen').innerText()).toContain('history 89');
});

test('generated image incomplete empty collection and failed verification remain distinct', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile img')).toHaveCount(2);
  await page.evaluate(() => { const session = window.__nativeFixture.sessions.get('pty-1');
    session.images = []; session.imageWarning = { state: 'incomplete', detail: 'GENERATED_IMAGE_CONTRACT_INVALID: Regenerate inline PNG.' }; });
  await imageOwner(page, 'refresh');
  expect(await imageOwner(page)).toMatchObject({ state: 'unavailable', warning: true });
  await expect(page.locator('.gallery-entry, .image-gallery')).toHaveCount(0);
  await page.evaluate(() => { const session = window.__nativeFixture.sessions.get('pty-1');
    session.imageFailure = { state: 'failed', detail: 'Image length or SHA-256 verification failed' }; });
  await imageOwner(page, 'refresh');
  expect(await imageOwner(page)).toMatchObject({ state: 'failed', detail: 'Image length or SHA-256 verification failed' });
  await expect(page.locator('.gallery-entry')).toHaveCount(0);
});

test('generated image reads retain their original owner across asynchronous tab switches', async ({ page }) => {
  await transport(page, undefined, { ...generatedFixture(), pauseFirstImage: true }); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const firstId = await page.locator('.gallery-tile').first().getAttribute('data-image-id');
  await page.waitForFunction(() => !!window.__nativeFixture.sessions.get('pty-1').releaseImage);
  await page.keyboard.press('Escape');
  await create(page);
  await page.locator('.gallery-entry').click();
  const image = page.locator('.gallery-tile img').first();
  await expect(image).toBeVisible(); const secondUrl = await image.getAttribute('src');
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').releaseImage());
  await expect(image).toHaveAttribute('src', secondUrl);
  expect(await page.locator('.gallery-tile').first().getAttribute('data-image-id')).not.toBe(firstId);
  await page.keyboard.press('Escape');
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile').first()).toHaveAttribute('data-image-id', firstId);
  await expect(image).toBeVisible(); await expect(image).not.toHaveAttribute('src', secondUrl);
});

test('generated image resources revoke on removal and owned exit without affecting another live Runner', async ({ page }) => {
  await page.addInitScript(() => { const original = URL.revokeObjectURL.bind(URL); window.__revokedImages = [];
    URL.revokeObjectURL = url => { window.__revokedImages.push(url); original(url); }; });
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const image = page.locator('.gallery-tile img').first();
  await expect(page.locator('.gallery-tile img')).toHaveCount(2);
  const original = await image.getAttribute('src');
  await page.evaluate(() => {
    const f = window.__nativeFixture;
    f.notify('pty-1', 'generated_images.changed', { images: f.sessions.get('pty-1').images.slice(1), incomplete: null });
  });
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), original)).toBe(true);
  const first = await image.getAttribute('src');
  await page.keyboard.press('Escape');
  await create(page);
  await page.locator('.gallery-entry').click();
  await expect(image).toBeVisible();
  const second = await image.getAttribute('src'); await page.evaluate(() => window.__nativeFixture.exit('pty-1'));
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), first)).toBe(true);
  expect(await page.evaluate(url => window.__revokedImages.includes(url), second)).toBe(false);
  await expect(image).toHaveAttribute('src', second);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-2').control.generatedImagesSupported = false;
    return window.__nativeFixture.publish('pty-2'); });
  await expect(page.locator('.gallery-entry')).toHaveCount(0);
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), second)).toBe(true);
});

test('generated image list failures retain verified resources until removal or Runner exit', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const preview = page.locator('.gallery-tile img').first();
  await expect(preview).toBeVisible();
  const url = await preview.getAttribute('src');
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-1');
    a.imageFailure = { state: 'unavailable', detail: 'Fixture image expired' }; });
  await imageOwner(page, 'refresh');
  expect((await imageOwner(page)).state).toBe('unavailable');
  await expect(preview).toHaveAttribute('src', url);
  await expect(page.locator('.gallery-tile')).toHaveCount(2);
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-1'); a.imageFailure = undefined; a.images = []; });
  await imageOwner(page, 'refresh');
  await expect(page.locator('.gallery-entry')).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await create(page);
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-2');
    a.imageReadGate = new Promise(resolve => { a.releaseImage = resolve; }); });
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile').first()).toContainText(/verifying/i);
  await page.evaluate(() => { window.__nativeFixture.exit('pty-2'); window.__nativeFixture.sessions.get('pty-2').releaseImage(); });
  await expect(page.locator('.gallery-tile')).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
  expect(stored).not.toMatch(/sha256|imageId|blob:|data:image|generatedImages/);
});

test('gallery navigation preserves zoom gestures and isolates tabs', async ({ page }, testInfo) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await page.locator('.gallery-entry').click();
  const image = page.locator('.gallery-tile img').first();
  await expect(image).toBeVisible();
  expect(await image.evaluate(element => element.naturalWidth)).toBe(2);
  const firstUrl = await image.getAttribute('src');
  await page.locator('.gallery-tile > button').first().click();
  const viewer = page.locator('.focused-viewer[open]');
  await expect(viewer).toContainText('1 / 2');
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toContainText('2 / 2');
  await expect(viewer.locator('img')).not.toHaveAttribute('src', firstUrl);
  await viewer.getByRole('button', { name: 'Previous image' }).click();
  await expect(viewer.locator('img')).toHaveAttribute('src', firstUrl);
  await imageGestures(page, expect, 2);
  await page.keyboard.press('Escape');
  await create(page);
  await page.locator('.gallery-entry').click();
  await expect(image).not.toHaveAttribute('src', firstUrl);
  await page.keyboard.press('Escape');
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await page.locator('.gallery-entry').click();
  await expect(image).toHaveAttribute('src', firstUrl);
  expect(await page.locator('.terminal-host').evaluate(element => !!element.querySelector('.xterm'))).toBe(true);
  await testInfo.attach('synthetic-generated-image-preview', { body: await page.screenshot(), contentType: 'image/png' });
});
