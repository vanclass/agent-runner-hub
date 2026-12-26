import { quickField, chooseQuick } from './quick-settings-actions.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';

async function issueReceipt(page, id, state) {
  await page.evaluate(({ id, state }) => {
    const f = window.__nativeFixture, { feature } = f.sessions.get(id);
    const values = { pending: ['pending', 'pending', false], delivered: ['admitted', 'succeeded', true],
      rejected: ['rejected', 'rejected', true], unknown: ['unknown', 'unknown', false] };
    const [admission, outcome, terminal] = values[state];
    const work = Object.assign(feature.work, { state, admission, outcome, terminal,
      work_id: { kind: 'issue_input', id: 'fixture-work' }, owner_revision: 12,
      event_id: feature.work.event_id + 1, code: state === 'rejected' ? 'ISSUE_RUN_DISCUSSION_WAIT_CHANGED' : '' });
    if (state === 'pending') feature.releaseSubmit();
    else f.notify(id, 'work.changed', { change: 'updated', work });
  }, { id, state });
}
export function registerAttachmentOutcomes({ test, expect, ready, paste, requests, send, drop }) {
  for (const outcome of ['delivered', 'rejected', 'unknown']) test('attachment outcomes IssueRun follow-up ' + outcome, async ({ page }) => {
    await ready(page, { captureHubLog: true });
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    const browser = testBrowser(page, expect);
    const { session: id } = await mountedRunner(browser, 'identity');
    await send(page, 'Initial IssueRun discussion');
    const active = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work, id);
    await expect.poll(active).toMatchObject({ state: 'active', work_id: { kind: 'issue' } });
    await page.evaluate(id => {
      const { feature } = window.__nativeFixture.sessions.get(id);
      feature.mode = 'dispatch'; feature.holdSubmit = true;
    }, id);
    const draft = 'Follow-up with a captured image';
    await paste(page); await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await send(page, draft);
    await expect.poll(active).toMatchObject({ state: 'dispatching' });
    await issueReceipt(page, id, 'pending');
    const state = () => mountedRunner(browser, 'submission-state', id);
    await expect.poll(state).toMatchObject({ detail: { key: 'work.retained', values: { state: 'pending' } } });
    const diagnostic = page.locator('.runner-output-diagnostic');
    await issueReceipt(page, id, outcome);
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toHaveValue('');
    await expect(page.locator('.attachment-chip')).toHaveCount(outcome === 'rejected' ? 1 : 0);
    const expected = {
      delivered: { key: 'work.inputDelivered' },
      rejected: { key: 'work.inputRejected', values: { code: 'ISSUE_RUN_DISCUSSION_WAIT_CHANGED' } },
      unknown: { key: 'work.retained', values: { state: 'unknown' } },
    };
    await expect.poll(state).toMatchObject({ detail: expected[outcome], attachmentLocked: outcome === 'unknown' });
    if (outcome === 'unknown') await expect(diagnostic).toContainText('Check the Runner before sending it again.');
    expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
      .filter(request => request.operation === 'work.submit').length, id)).toBe(2);
    const log = await page.evaluate(() => window.__nativeFixture.logRecords);
    expect(log.filter(event => event.operation === 'work-outcome')).toEqual([]);
  });

  test('attachment outcomes other pending references require explicit review of complete inventory', async ({ page }) => {
    await ready(page);
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
    await page.evaluate(async id => {
      const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
      session.feature.config.current.target = '';
      session.items = [1, 2, 3].map(n => ({
      reference_id: n.toString(16).padStart(32, 'a'), display_index: n, display_name: 'terminal-' + n,
      kind: 'file', media_kind: null, image_detail: null }));
      await fixture.publish(id);
    }, id);
    const instruction = 'Send this exact instruction with the reviewed inventory';
    await drop(page, ['/fixture/image.png']); await send(page, instruction);
    await expect(page.locator('.runner-output-diagnostic')).toContainText('Review other pending references below');
    await expect(page.getByRole('button', { name: 'Include other pending references', exact: true })).toBeEnabled();
    expect(await requests(page)).toEqual([]);
    await page.getByRole('button', { name: 'Include other pending references', exact: true }).click();
    await expect(quickField(page, 'Run Mode')).toBeEnabled();
    const input = page.locator('.runner-composer textarea');
    await expect(input).toBeEditable();
    await input.press('Control+z');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([
      { id, instruction, ids: [...[1, 2, 3].map(n => n.toString(16).padStart(32, 'a')), expect.any(String)] },
    ]);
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
    await ready(page, { auto: false });
    const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
    await paste(page); await send(page);
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId, 'outcome-unknown'); });
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Control+z');
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
    expect(await requests(page)).toHaveLength(1);
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId); });
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    await page.locator('.runner-row').first().locator('.nav-row').click();
    await expect(page.locator('.attachment-chip')).toContainText('Registered');
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
    expect((await requests(page)).map(r => r.id)).toEqual([id]);
  });
  for (const entry of [false, true]) {
    test('attachment outcomes after late registration failure in ' + (entry ? 'Single Entry' : 'Runner'), async ({ page }) => {
      await ready(page);
      await page.evaluate(async () => {
        const { RunnerReferenceSelection } = await import('/src/hub/referenceSelection.ts');
        const takeDraft = RunnerReferenceSelection.prototype.takeDraft;
        RunnerReferenceSelection.prototype.takeDraft = function () {
          const selection = takeDraft.call(this);
          window.__capturedSelection = selection;
          return selection;
        };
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
      expect(await page.evaluate(() => window.__capturedSelection.candidates.some(item => !!item.image))).toBe(true);
      if (entry) await home.click();
      await input.fill('Independent newer draft');
      await drop(page, ['/fixture/next.txt']);
      await page.evaluate(() => window.__rejectRegistration());
      await expect(page.locator(entry ? '.hub-activity' : '.runner-output-diagnostic'))
        .toContainText('Attachment registration did not complete');
      expect(await page.evaluate(() => {
        const selection = window.__capturedSelection;
        return { available: selection.available, locked: selection.locked,
          images: selection.candidates.some(item => item.image || item.thumbnail) };
      })).toEqual({ available: false, locked: false, images: false });
      await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
      await expect(input).toHaveValue('Independent newer draft');
      await expect(page.locator('.attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
      if (entry) {
        const recovery = page.locator('.entry-recovery');
        await expect(recovery).toContainText('Attachment preparation');
        await recovery.getByRole('button', { name: 'Recover draft' }).click();
        await expect(input).toHaveValue(failed);
        await expect(page.locator('.attachment-chip')).toHaveCount(2);
        await expect(page.locator('.attachment-open').first()).toHaveAttribute('title', '/fixture/original.txt');
        await expect(page.locator('.attachment-chip').last().locator('img')).toBeVisible();
        await recovery.getByRole('button', { name: 'Switch drafts' }).click();
        await expect(input).toHaveValue('Independent newer draft');
        await expect(page.locator('.attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
      }
      await input.fill('');
      await page.locator('.attachment-tile').hover();
      await page.getByRole('button', { name: 'Remove attachment /fixture/next.txt', exact: true }).click();
      await expect(page.locator('.attachment-chip')).toHaveCount(0);
      await expect(input).toHaveValue('');
      await input.press('Control+z');
      await expect(input).toHaveValue('Independent newer draft');
      await input.press('Control+y');
      await expect(input).toHaveValue('');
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
      const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
      const channels = () => page.evaluate(() => {
        const f = window.__nativeFixture, session = f.sessions.get('pty-1');
        return { raw: f.writes.map(w => w.bytes), work: session.feature.requests.filter(r => r.operation === 'work.submit'),
          pending: session.items.map(item => item.reference_id), operations: f.referenceRequests.length };
      });
      const before = await channels();
      expect(before.pending).toHaveLength(1);
      expect(before.work).toEqual([]);
      await input.press('Enter');
      expect(await channels()).toEqual(before);
      await send(page, 'Retry while removal is uncertain');
      await expect(input).toHaveValue('');
      await expect(page.locator('.attachment-chip').first()).toContainText('Outcome unknown');
      expect(await channels()).toEqual(before);
      await page.evaluate(async () => {
        const f = window.__nativeFixture;
        f.sessions.get('pty-1').control.observation.attention.foreground_interaction_active = true;
        await f.publish('pty-1');
      });
      await input.press('Enter');
      await expect.poll(channels).toEqual({ ...before, raw: [...before.raw,
        [...new TextEncoder().encode('\x1b[13;0;13;1;0;1_')]] });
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
