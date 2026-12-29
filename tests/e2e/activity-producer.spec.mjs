import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { test, expect, transport, configure, create, activePty, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('Runner replaces the subscription at first visual claim after Worker completion', async ({ page }) => {
  test.skip(!process.env.HUB_ACTIVITY_RUNNER_ROOT, 'Requires a Runner source checkout with Task 7552');
  test.setTimeout(110000);
  await mkdir('temp', { recursive: true });
  const child = spawn('python', ['-B', 'tests/e2e/activity-producer.py'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exchange = async request => {
    if (request) child.stdin.write(JSON.stringify(request) + '\n');
    return JSON.parse((await lines.next()).value);
  };
  try {
    const [cap, visual, work] = await exchange();
    expect(work.outcome).toBe('interrupted');
    expect(work.result.interruptions[0].candidate_generation).toBe(9);
    await transport(page, undefined, { auto: true, work: true });
    await configure(page);
    await page.evaluate(async () => {
      const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
      const attach = RunnerSession.prototype.attach;
      RunnerSession.prototype.attach = function (...args) {
        window.visibleSession = this;
        return attach.apply(this, args);
      };
    });
    await create(page);
    await activePty(page);
    let subscribe, replaced = false;
    const log = [];
    await page.exposeFunction('exchange', async request => {
      if (request.operation === 'presentation.subscribe') subscribe = request;
      if (request.presentation_ready && !replaced) {
        replaced = true;
        await exchange(subscribe);
        expect(await exchange({ operation: 'presented' })).toBe(false);
      }
      const reply = await exchange(request);
      log.push({ operation: request.operation, code: reply.code, presenting: reply.presenting });
      return reply;
    });
    expect(await exchange({ operation: 'presented' })).toBe(false);
    const terminal = await exchange({ operation: 'frame' });
    expect(terminal).toBeGreaterThan(0);
    await page.evaluate(async ({ cap, visual, work }) => {
      const s = window.visibleSession;
      const { RunnerPageStream } = await import('/src/hub/runnerPageStream.ts');
      const native = window.__TAURI_INTERNALS__, original = native.invoke;
      native.invoke = async (command, args) => {
        if (command !== 'runner_presentation' || args.id !== 'integration') return original(command, args);
        const reply = await window.exchange(args.request);
        if (reply.status !== 'accepted') throw Error('Presentation request rejected: ' + reply.code);
        return reply;
      };
      s.control.work.receive({ change: 'updated', work });
      window.issueOwner = s;
      window.stream = new RunnerPageStream('integration', 1, () => {}, true, {
        store: s.presentation.pages.activity, capability: cap, seconds: visual.readiness_seconds,
      });
      window.stream.wake();
    }, { cap, visual, work });
    const panel = page.locator('.execution-activity');
    const capture = async name => test.info().attach(name, {
      body: await panel.screenshot(), contentType: 'image/png',
    });
    await expect(panel).toBeVisible();
    expect(await exchange({ operation: 'presented' })).toBe(true);
    expect(await exchange({ operation: 'frame' })).toBeLessThan(terminal);
    await expect(panel).toContainText('Work interrupted');
    await expect(panel).toContainText('B3-D');
    await expect(panel).not.toContainText(/NEW_OPERATION_FAILURE|Restore the input/);
    await capture('interrupted');
    const progress = async operation => {
      const [current, wake] = await exchange({ operation });
      await page.evaluate(([work, w]) => {
        window.issueOwner.control.work.receive({ change: 'updated', work });
        window.stream.activityChanged({ generation: 1, stream: w.stream_id,
          subscription: w.subscription_id, sequence: w.activity_sequence });
      }, [current, wake]);
      return current.interruption_event_id;
    };
    expect(await progress('mixed')).toBe(work.interruption_event_id);
    await panel.locator(':scope > button').click();
    const group = panel.locator('.execution-row').filter({ hasText: 'B3-D' });
    const sibling = panel.locator('.execution-row').filter({ hasText: 'WG7' });
    await expect(group).toContainText('Work interrupted');
    await expect(group).toContainText('Task 7518');
    await expect(sibling).toContainText('Running');
    const before = await sibling.locator('.execution-time').innerText();
    await expect(sibling.locator('.execution-time')).not.toHaveText(before);
    await expect(group.locator('.execution-time')).toHaveText('00:47');
    await capture('mixed');
    await create(page);
    await expect(panel).toHaveCount(0);
    expect(await progress('resume')).toBe(0);
    await page.waitForFunction(() => [...window.issueOwner.presentation.pages.activity.getSnapshot().records.values()]
      .some(row => row.associations.work_group_id === 'B3-D' && row.elapsed.running));
    await page.evaluate(work => window.issueOwner.control.work.receive({ change: 'updated', work }), work);
    await expect(panel).toHaveCount(0);
    await page.locator('.runner-row .nav-row').first().click();
    await expect(group).toContainText('Running');
    await capture('resumed');
    await page.locator('.runner-row .nav-row').last().click();
    await expect(panel).toHaveCount(0);
    expect(await progress('repeat')).toBeGreaterThan(work.interruption_event_id);
    await page.waitForFunction(() => [...window.issueOwner.presentation.pages.activity.getSnapshot().records.values()]
      .some(row => row.associations.work_group_id === 'B3-D' && !row.elapsed.running));
    await expect(panel).toHaveCount(0);
    await page.locator('.runner-row .nav-row').first().click();
    await expect(group).toContainText('Work interrupted');
    await expect(sibling).toContainText('Running');
    const wake = await exchange({ operation: 'retire' });
    await page.evaluate(w => window.stream.activityChanged({ generation: 1, stream: w.stream_id,
      subscription: w.subscription_id, sequence: w.activity_sequence }), wake);
    await expect(panel).toHaveCount(0);
    expect(await exchange({ operation: 'presented' })).toBe(false);
    await page.evaluate(() => window.stream.dispose());
    await expect.poll(() => log.at(-1).operation).toBe('presentation.unsubscribe');
    expect(log.map(item => item.code).filter(Boolean)).toEqual(['PRESENTATION_SUBSCRIPTION_MISMATCH']);
    expect(log.some(item => item.presenting)).toBe(true);
    await test.info().attach('presentation', { body: JSON.stringify(log), contentType: 'application/json' });
  } finally {
    child.stdin.end();
    expect((await exit)[0]).toBe(0);
  }
});
