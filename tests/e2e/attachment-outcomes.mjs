import { quickField, chooseQuick } from './quick-settings-actions.mjs';
export function registerAttachmentOutcomes({ test, expect, ready, paste, requests, send, drop }) {
  test('attachment outcomes other pending references require explicit review of complete inventory', async ({ page }) => {
    await ready(page);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').items = [1, 2, 3].map(n => ({
      reference_id: n.toString(16).padStart(32, 'a'), display_index: n, display_name: 'terminal-' + n,
      kind: 'file', media_kind: null, image_detail: null })); });
    await drop(page, ['/fixture/image.png']); await send(page);
    await expect(page.getByRole('button', { name: 'Include other pending references', exact: true })).toBeEnabled();
    expect(await requests(page)).toEqual([]);
    await page.getByRole('button', { name: 'Include other pending references', exact: true }).click();
    await expect(quickField(page, 'Run Mode')).toBeEnabled();
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets[0].ids.length)).toBe(4);
  });
  test('attachment outcomes Single Entry unknown admission cannot release or rebind its selection', async ({ page }) => {
    await ready(page, { unknownAdmission: true });
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await chooseQuick(page, 'Run Mode', 'Task Run');
    await paste(page, 'single-entry');
    await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill('retain exact destination');
    await page.locator('textarea[data-instruction]').press('Enter');
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Release unsent assignment', exact: true })).toHaveCount(0);
    await expect(page.locator('textarea[data-instruction]')).toBeEditable();
    await expect.poll(async () => (await requests(page)).map(r => r.id)).toEqual(['pty-2']);
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  });
  test('attachment outcomes late registration stays on original session and is never replayed', async ({ page }) => {
    await ready(page, { auto: false }); await paste(page); await send(page);
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId, 'outcome-unknown'); });
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
    expect(await requests(page)).toHaveLength(1);
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId); });
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    await page.locator('.runner-row').first().locator('.nav-row').click();
    await expect(page.locator('.attachment-chip')).toContainText('Registered');
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
    expect((await requests(page)).map(r => r.id)).toEqual(['pty-1']);
  });
  for (const entry of [false, true]) {
    test('attachment outcomes preserves failed draft and unregistered attachments in ' + (entry ? 'Single Entry' : 'Runner'), async ({ page }) => {
      await ready(page);
      await page.evaluate(() => {
        const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
        bridge.invoke = async (command, args) => {
          if (command === 'runner_reference' && args.request.operation === 'references.register') {
            await new Promise(resolve => { window.__rejectRegistration = resolve; });
            return { state: 'failure', detail: 'Fixture did not send the registration' };
          }
          return invoke(command, args);
        };
      });
      const home = page.getByRole('button', { name: 'Single Entry', exact: true });
      if (entry) { await home.click(); await chooseQuick(page, 'Run Mode', 'Task Run'); }
      const input = page.locator('textarea[data-instruction]');
      const failed = '  Original draft\nwith exact whitespace  ';
      await drop(page, ['/fixture/original.txt']);
      await paste(page, entry ? 'single-entry' : 'runner');
      await input.fill(failed); await input.press('Enter');
      await page.waitForFunction(() => window.__rejectRegistration);
      if (entry) await home.click();
      await input.fill('Independent newer draft');
      await drop(page, ['/fixture/next.txt']);
      await page.evaluate(() => window.__rejectRegistration());
      const restore = page.getByRole('button', { name: 'Restore failed draft', exact: true });
      await expect(restore).toBeVisible();
      await expect(restore).toBeDisabled();
      await expect(input).toHaveValue('Independent newer draft');
      await expect(page.locator('.attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
      await input.fill('');
      await expect(restore).toBeDisabled();
      await page.getByRole('button', { name: 'Remove attachment /fixture/next.txt', exact: true }).click();
      await restore.click();
      await expect(input).toHaveValue(failed);
      await expect(page.locator('.attachment-open').first()).toHaveAttribute('title', '/fixture/original.txt');
      await expect(page.locator('.attachment-open img')).toHaveAttribute('src', /^blob:/);
      expect(await requests(page)).toEqual([]);
    });

    test('attachment outcomes late work start clears only originating ' + (entry ? 'Single Entry' : 'Runner') + ' selections', async ({ page }) => {
      await ready(page, { workMode: 'unknown' });
      if (entry) {
        await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
        await chooseQuick(page, 'Run Mode', 'Task Run');
      }
      await paste(page, entry ? 'single-entry' : 'runner');
      const input = page.getByRole('textbox', { name: entry ? 'Single Entry instructions' : 'Runner instructions', exact: true });
      await input.fill('one uncertain instruction');
      if (entry) await page.locator('textarea[data-instruction]').press('Enter');
      else await input.press('Enter');
      if (entry) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      await expect(input).toHaveValue('');
      const id = entry ? 'pty-2' : 'pty-1';
      await expect.poll(() => page.evaluate(id => window.__nativeFixture.deliveredSets.filter(d => d.id === id).length, id)).toBe(1);
      await expect(input).toBeEditable();
      await input.fill('Independent next draft');
      await drop(page, ['/fixture/next.txt']);
      await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'started'; }, id);
      if (entry) await page.keyboard.press('Control+End');
      // Canonical Work observation reconciles late starts without a manual refresh action.
      if (entry) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      await expect(input).toHaveValue('Independent next draft');
      await expect(page.locator('.attachment-chip .attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
      expect(await page.evaluate(id => window.__nativeFixture.deliveredSets.filter(d => d.id === id).length, id)).toBe(1);
    });
  }
  for (const mode of ['unknown', 'unsupported']) {
    test('attachment outcomes ' + mode + ' removal retains original IDs and blocks unsafe replay', async ({ page }) => {
      await ready(page, { auto: false, legacyRemoval: mode === 'unsupported' });
      await drop(page, ['/fixture/image.png']);
      await drop(page, ['/fixture/folder']); await send(page);
      await expect.poll(async () => (await requests(page)).length).toBe(1);
      await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId); });
      await expect.poll(async () => (await requests(page)).length).toBe(2);
      await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.filter(r => r.request.operation === 'references.register')[1]; f.finishReference(r.id, r.requestId, 'rejected'); });
      await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
      await page.locator('.attachment-chip').first().getByRole('button', { name: 'Reconcile registration', exact: true }).click();
      if (mode === 'unknown') {
        await expect.poll(async () => (await requests(page)).filter(r => r.request.operation === 'references.remove').length).toBe(1);
        await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.remove'); f.finishReference(r.id, r.requestId, 'outcome-unknown'); });
      }
      await expect(page.locator('.attachment-chip').first()).toContainText('Outcome unknown');
      await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
      expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
      expect((await requests(page)).filter(r => r.request.operation === 'references.remove')).toHaveLength(mode === 'unknown' ? 1 : 0);
      if (mode === 'unknown') {
        await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.remove'); f.finishReference(r.id, r.requestId); });
        await expect(page.locator('.attachment-chip').first()).toContainText('Removed');
        await page.locator('.attachment-chip').first().getByRole('button', { name: 'Reconcile registration', exact: true }).click();
        await expect(page.locator('.attachment-chip').first().locator('[role=status]')).toHaveCount(0);
      }
    });
  }
  test('attachment outcomes staging failure precedes all path registrations', async ({ page }) => {
    await ready(page); await drop(page, ['/fixture/image.png']); await paste(page);
    await page.evaluate(() => window.__nativeFixture.stageFailure(true)); await send(page);
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
    expect(await requests(page)).toEqual([]); await expect(page.locator('.attachment-chip')).toHaveCount(2);
  });
}
