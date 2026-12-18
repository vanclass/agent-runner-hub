import { test, expect, useRunnerTestSettings, transport, configure, create, activePty } from './runner-test-setup.mjs';
import { chooseAppPreference } from './application-menu.mjs';

useRunnerTestSettings();

const event = {
  event: 'runner_generation_cache_waiting',
  operation: 'acquire cache lock',
  cache_lock_path: '/fixture/private/cache.lock',
  lock_owner: 'fixture-private-owner',
};

const line = elapsed => JSON.stringify({ ...event, elapsed_wait_ms: elapsed }) + '\r\n';

test('consumed PTY batches advance once and forwarded bytes wait for parser completion', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const order = await page.evaluate(async diagnostic => {
    const { RunnerProcessOutput } = await import('/src/hub/runnerStartupOutput.ts');
    const order = [];
    let complete, disposed = false;
    const output = new RunnerProcessOutput({
      admitStream: id => id === 'old' ? 'retired' : 'new',
      write: (_, parsed, provenance) => { order.push(provenance.streamId); complete = parsed; },
    }, false, () => disposed, () => order.push('parsed'), () => {});
    const send = (sequence, text, streamId) => output.receive(new TextEncoder().encode(text),
      () => order.push(sequence), streamId && { streamId });
    send(1, diagnostic, 'current');
    send(2, 'ignored', 'old');
    send(3, '{ready}');
    order.push('waiting');
    complete();
    disposed = true;
    send(4, 'discarded');
    return order;
  }, line(1000));
  expect(order).toEqual([1, 2, 'current', 'waiting', 'parsed', 3, 4]);
});

test('live brace progress reaches xterm without waiting for another line', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  const id = await activePty(page);
  const emit = text => page.evaluate(({ id, text }) => {
    const n = window.__nativeFixture;
    n.emit(id, text);
    return n.sessions.get(id).sequence;
  }, { id, text });
  await emit('\r\n{');
  const sequence = await emit('preparing}');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.acknowledgements
    .filter(ack => ack.id === id).at(-1)?.sequence, id)).toBe(sequence);
  await expect(page.locator('.terminal-host .xterm-rows')).toContainText('{preparing}');
});

test('startup cache parser recognizes only complete bounded lines and preserves all other bytes', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const failures = await page.evaluate(async ({ event, valid }) => {
    const { RunnerStartupOutput } = await import('/src/hub/runnerStartupOutput.ts');
    const encode = text => new TextEncoder().encode(text);
    const failures = [];
    const check = (name, chunks, expected, elapsed = []) => {
      const parser = new RunnerStartupOutput(), output = [], waits = [];
      for (const [bytes] of chunks) {
        const result = parser.push(bytes);
        output.push(...result.output);
        if (result.wait) waits.push(result.wait.elapsedMs);
      }
      output.push(...parser.flush());
      if (String(output) !== String(encode(expected)) || String(waits) !== String(elapsed)
        || waits.length !== elapsed.length) failures.push(name);
    };
    const encoded = encode('안녕 🌍\r\n' + valid + 'after\n');
    for (let split = 0; split <= encoded.length; split++) {
      check('split ' + split, [[encoded.slice(0, split)], [encoded.slice(split)]], '안녕 🌍\r\nafter\n', [1250.5]);
    }
    const controls = '\x1b[1t\x1b[c\x1b[?1004h\x1b[?9001h\x1b[1;1H';
    const native = encode(controls + valid + 'after\n');
    for (let split = 0; split <= native.length; split++) {
      check('ConPTY split ' + split, [[native.slice(0, split)], [native.slice(split)]], controls + 'after\n', [1250.5]);
    }
    check('ConPTY controls after text', [[encode('text' + controls + valid)]], 'text' + controls + valid);
    const invalid = ['{bad json}', '{"event":"elsewhere","operation":"acquire cache lock"}',
      JSON.stringify({ ...event, operation: 'other' }), 'prefix ' + valid.trim(), '{incomplete'];
    const oversized = JSON.stringify({ ...event, extra: 'a'.repeat(8192) }) + '\n';
    const fallback = invalid.slice(0, -1).join('\n') + '\n' + oversized + valid + invalid.at(-1);
    check('fallback', [...encode(fallback)].map(byte => [new Uint8Array([byte])]),
      invalid.slice(0, -1).join('\n') + '\n' + oversized + invalid.at(-1), [1250.5]);
    const frame = '\x1b]6975;{}\x1b\\';
    check('multiline provenance', [[encode(frame.slice(0, 4))], [encode(frame.slice(4) + '\r\n' + valid)]],
      frame + '\r\n' + valid);
    for (const value of [undefined, null, '10', -1]) {
      check('optional elapsed ' + value, [[encode(JSON.stringify({ ...event, elapsed_wait_ms: value }) + '\n')]], '', [undefined]);
    }
    check('nonfinite elapsed', [[encode(valid.replace('1250.5', '1e309'))]], '', [undefined]);
    check('zero elapsed', [[encode(valid.replace('1250.5', '0'))]], '', [0]);
    return failures;
  }, { event, valid: line(1250.5) });
  expect(failures).toEqual([]);
});

test('startup cache waiting replaces connection progress and retires at readiness', async ({ page }, info) => {
  await transport(page, undefined, {
    pendingStartups: ['pty-1', 'pty-2'], deferInitialOutput: ['pty-2'], captureHubLog: true,
  });
  await configure(page);
  await create(page);
  const id = 'pty-2';
  const progress = page.locator('.runner-output-status');
  await expect(progress).toContainText('Waiting for Runner to connect');
  await page.evaluate(({ id, text }) => {
    const n = window.__nativeFixture;
    n.emit(id, '\x1b[1;1H' + text.slice(0, 17), { streamId: '1'.repeat(32), workspace: '/verified/workspace' });
  }, { id, text: line(1250) });
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.acknowledgements
    .filter(ack => ack.id === id).map(ack => ack.sequence), id)).toEqual([1]);
  await page.evaluate(({ id, text }) => {
    window.__nativeFixture.emit(id, text.slice(17) + id + ': after wait\r\n');
  }, { id, text: line(1250) });
  expect(await activePty(page)).toBe(id);
  await expect(progress.getByRole('status')).toContainText('Runner startup waiting');
  await expect(progress).toContainText('Runner will continue automatically when the lock becomes available.');
  await expect(progress).toContainText('Elapsed wait 1.25 s');
  await expect(progress).toHaveCount(1);
  await expect(progress).toHaveCSS('background-color', 'rgb(250, 250, 250)');
  await expect(progress.getByRole('button')).toHaveCount(0);
  await info.attach('startup-wait-english-light', { body: await progress.screenshot(), contentType: 'image/png' });

  await page.evaluate(({ id, text }) => window.__nativeFixture.emit(id, text), { id, text: line(3500) });
  await expect(progress).toContainText('Elapsed wait 3.5 s');
  await expect(progress).toHaveCount(1);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(progress).toContainText('Runner 시작 대기 중');
  await expect(progress).toContainText('대기 시간 3.5초');
  await expect(progress).toHaveCSS('background-color', 'rgb(21, 22, 25)');
  await info.attach('startup-wait-korean-black', { body: await progress.screenshot(), contentType: 'image/png' });
  await page.evaluate(({ id, text }) => window.__nativeFixture.emit(id, text), { id, text: line(-1000) });
  await expect(progress).not.toContainText('대기 시간');
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText('after wait');
  await expect(rows).not.toContainText('runner_generation_cache_waiting');
  await expect(progress).not.toContainText(/cache\.lock|fixture-private-owner/);

  await page.evaluate(async ({ id, text }) => {
    const n = window.__nativeFixture;
    n.emit(id, text.slice(0, 16));
    n.sessions.get(id).control.state = 'ready';
    await n.publish(id);
    n.emit(id, text.slice(16) + 'late boundary\r\n');
  }, { id, text: line(6000) });
  await expect(progress).toHaveCount(0);
  await expect(rows).toContainText('late boundary');
  await expect(rows).not.toContainText('runner_generation_cache_waiting');
  const effects = await page.evaluate(id => {
    const n = window.__nativeFixture, session = n.sessions.get(id);
    return { acknowledged: n.acknowledgements.filter(a => a.id === id).map(a => a.sequence),
      lastSequence: session.sequence, writes: n.writes, log: JSON.stringify(n.logRecords) };
  }, id);
  expect(effects.acknowledged.sort((a, b) => a - b)).toEqual(Array.from({ length: effects.lastSequence }, (_, n) => n + 1));
  expect(effects.writes).toEqual([]);
  expect(effects.log).not.toMatch(/cache\.lock|startupCacheWait|runner_generation_cache_waiting/);
});

for (const exitCode of [0, 23]) {
  test(`startup cache waiting retires on process exit (${exitCode}) and retains unfinished ordinary output`, async ({ page }) => {
    await transport(page, undefined, { pendingStartups: ['pty-1', 'pty-2'] });
    await configure(page);
    await create(page);
    const id = await activePty(page);
    const progress = page.locator('.runner-output-status').filter({ hasText: 'Runner startup waiting' });
    await page.evaluate(({ id, text }) => window.__nativeFixture.emit(id, text), { id, text: line(2000) });
    await expect(progress).toBeVisible();
    await page.evaluate(({ id, exitCode }) => {
      const n = window.__nativeFixture;
      n.emit(id, '{ordinary at EOF');
      n.exit(id, exitCode);
    }, { id, exitCode });
    await expect(progress).toHaveCount(0);
    await expect(page.locator(exitCode ? '.runner-output-diagnostic' : '.runner-output-result'))
      .toContainText(exitCode ? 'Exit code 23' : 'Runner exited normally.');
    if (exitCode) await page.getByRole('button', { name: /Runner terminated.*Exit code 23/ }).click();
    await expect(page.locator('.xterm-rows')).toContainText('{ordinary at EOF');
  });
}

test('startup cache waiting belongs to one Runner across replacement and disposal', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, pendingStartups: ['pty-1', 'pty-2'] });
  await page.goto('/');
  await page.evaluate(async text => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const { session, launched } = owner.create('/fixture/install');
    window.__startupTest = { owner, session };
    await launched;
    const n = window.__nativeFixture, id = session.control.sessionId;
    n.emit(id, '\r\n' + text);
    if (session.startupCacheWait?.elapsedMs !== 2500) throw new Error('Missing original wait');
    n.sessions.get(id).control.state = 'ready';
    await n.publish(id);
    await session.control.fresh();
    await session.references.verifyAssignment();
    owner.restarts.restart(session.view.id);
  }, line(2500));
  await expect.poll(() => page.evaluate(() => {
    const { owner, session } = window.__startupTest;
    return owner.get(session.view.id)?.control.sessionId;
  })).toBe('pty-2');
  const states = await page.evaluate(async text => {
    const { owner, session } = window.__startupTest;
    const next = owner.get(session.view.id), n = window.__nativeFixture;
    n.emit('pty-1', '\r\n' + text);
    const before = [session.startupCacheWait, next.startupCacheWait];
    n.emit('pty-2', '\r\n' + text);
    const elapsed = next.startupCacheWait?.elapsedMs;
    await owner.dispose();
    return { before, elapsed, cleared: next.startupCacheWait === undefined };
  }, line(4200));
  expect(states).toEqual({ before: [undefined, undefined], elapsed: 4200, cleared: true });
});
