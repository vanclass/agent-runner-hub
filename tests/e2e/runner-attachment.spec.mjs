import { test, expect, useRunnerTestSettings, transport } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('image checkpoints compare exact bytes and preserve native JSON through rollback and removal', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__HUB_EPOCH__)).toBe(1);
  const result = await page.evaluate(async () => {
    const { checkpoint, retained } = await import('/src/hub/hubAttachment.ts');
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const writes = [];
    const failure = new Error('capacity');
    const key = 'tab:images';
    bridge.invoke = async (name, args) => {
      if (name !== 'hub_checkpoint' || args.key !== key) return invoke(name, args);
      writes.push([args.revision, args.value]);
      if (writes.length === 3) throw failure;
    };
    const data = { draft: 'imageData', references: [{ imageData: 'YQ==' }],
      inputs: [{ items: [{ imageData: 'Yg==' }] }] };
    const first = JSON.stringify(data);
    await checkpoint(key, data);
    await checkpoint(key, structuredClone(data));
    data.references[0].imageData = 'ZA==';
    const second = JSON.stringify(data);
    await checkpoint(key, data);
    const saved = retained(key);
    const log = console.error;
    let reported = false;
    console.error = (...args) => {
      if (args[0] === failure) reported = true;
      else log(...args);
    };
    try {
      await checkpoint(key, undefined).catch(error => { if (error !== failure) throw error; });
    } finally { console.error = log; }
    if (!reported) throw new Error('Expected the failed checkpoint diagnostic');
    const rollback = retained(key);
    await checkpoint(key, undefined);
    bridge.invoke = invoke;
    return { writes, first, second, saved, rollback, cleared: retained(key) === undefined };
  });
  expect(result.writes).toEqual([[1, result.first], [2, result.second], [3, ''], [3, '']]);
  expect(result.saved).toEqual(JSON.parse(result.second));
  expect(result.rollback).toEqual(result.saved);
  expect(result.cleared).toBe(true);
});

test('restored Brief and Run release rejected requests only on their own connection', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__HUB_EPOCH__)).toBe(1);
  const held = await page.evaluate(async () => {
    const { inventory } = await import('/src/hub/hubAttachment.ts');
    const { PendingInputs } = await import('/src/hub/pendingInputs.ts');
    const connection = { id: 'owned', runnerSessionId: 'original', generation: 3, connectionGeneration: 2 };
    const receipts = [
      ['stage', 'brief.stage', 'rejected'], ['run', 'run.invoke', 'rejected'],
      ['staged', 'brief.stage', 'accepted'], ['lost', 'run.invoke', undefined],
      ['crossed', 'brief.stage', 'rejected'], ['waiting', 'run.invoke', 'accepted'],
    ].map(([ticket, operation, outcome], id) => ({ ticket, operation, outcome,
      connection: ticket === 'crossed' ? 1 : 2, generation: 3, id: id + 1 }));
    inventory().push({ id: connection.id, receipts });
    const inputs = new PendingInputs();
    inputs.hydrate(receipts.map(({ ticket }) => ({ ticket, connection, text: ticket,
      designBinding: ticket === 'lost' ? 'design' : undefined })));
    const results = [];
    let restored;
    const lookup = () => ({ authenticatedConnection: connection, snapshot: { features: { results } },
      commands: {}, typedRun: { observation: () => undefined, currentDesignBinding: 'design',
        restoreDesign: (_, ticket) => { restored = ticket; }, holdsDesign: ticket => restored === ticket,
        retireDesign: () => { restored = null; } } });
    inputs.reconcile(lookup);
    const before = inputs.checkpoint().map(input => input.ticket);
    results.push({ operation: 'run.invoke', id: 4, state: 'outcome-unknown' },
      { operation: 'brief.stage', id: 4, state: 'rejected' });
    inputs.reconcile(lookup);
    const pending = inputs.checkpoint().map(input => input.ticket);
    results[0].state = 'rejected';
    inputs.reconcile(lookup);
    return { before, pending, restored, after: inputs.checkpoint().map(input => input.ticket) };
  });
  const pending = ['staged', 'lost', 'crossed', 'waiting'];
  expect(held).toEqual({ before: pending, pending, restored: null, after: ['staged', 'crossed', 'waiting'] });
});

test('Single Entry ignores obsolete checkpoint data and settles only confirmed requests', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__HUB_EPOCH__)).toBe(1);
  const saved = await page.evaluate(async () => {
    const { checkpoint, retained } = await import('/src/hub/hubAttachment.ts');
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    await checkpoint('entry', { draft: 'current', recovery: { drafts: [{ text: 'obsolete' }] },
      references: [{ path: '/fixture/keep.txt', phase: 'staged' }],
      inputs: [{ ticket: 'queued', text: 'unsent' },
        { ticket: 'waiting', text: 'pending', tab: 'busy', connection: { id: 'live' } }] });
    const entry = new SingleEntry(() => [], () => { throw Error('Unexpected launch'); }, () => {});
    entry.restoreEdits();
    entry.observe();
    await entry.checkpoint();
    const original = structuredClone(retained('entry'));
    const before = entry.detail.key;
    entry.setDraft('another submission');
    await entry.submit();
    entry.observe();
    return { ...original, before, after: entry.detail.key };
  });
  expect(saved).toMatchObject({ before: 'lifecycle.submissionUnverified', after: 'runtime.entry.unsent' });
  expect(saved).not.toHaveProperty('recovery');
  expect(saved).toMatchObject({ draft: 'current', references: [{ path: '/fixture/keep.txt' }],
    inputs: [{ ticket: 'waiting', tab: 'busy', connection: { id: 'live' } }] });
  expect(saved.inputs[0]).not.toHaveProperty('text');
});

test('a replacement reconciles the original command without dispatching the draft or answering replay queries', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__HUB_EPOCH__)).toBe(1);
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    const installation = await resolveRunnerInstallation('/fixture/install');
    window.original = new RunnerSessions();
    window.original.setInstallation(installation);
  });
  await expect.poll(() => page.evaluate(() => window.original.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const { original, __TAURI_INTERNALS__: bridge, __nativeFixture: fixture } = window;
    const installation = original.poolSnapshot.installation;
    const { session, launched } = original.allocation.allocate(installation.root);
    await launched;
    window.tab = session.view.id;
    const invoke = bridge.invoke;
    bridge.invoke = async (name, args) => {
      if (name === 'runner_command') {
        const admission = await invoke(name, args);
        window.lost = { ticket: args.ticket, operation: 'command', connection: 1,
          id: admission.id, generation: admission.generation };
        return new Promise(() => {});
      }
      if (name === 'pty_ack' && args.sequence === 1 && fixture.sessions.get(args.id).replaying) {
        const session = fixture.sessions.get(args.id);
        session.replaying = false;
        session.channel.onmessage({ type: 'caughtUp', id: args.id, cols: 90, rows: 28 });
      }
      if (name === 'pty_attach') {
        const { id, onEvent } = args;
        const member = fixture.sessions.get(id);
        member.channel = onEvent;
        member.replaying = true;
        const snapshot = await invoke('runner_observe', { id });
        onEvent.onmessage({ type: 'control', id, update: { kind: 'snapshot', snapshot },
          admissions: id === 'pty-1' ? [window.lost] : [] });
        onEvent.onmessage({ type: 'output', id, sequence: 1, cols: 90, rows: 28,
          bytes: [...new TextEncoder().encode('\x1b[?9001h\x1b[?2004hrestored\x1b[6n')] });
        return;
      }
      return invoke(name, args);
    };
    session.setDraft('/status');
    void session.submit();
    session.setDraft('keep editing');
  });
  await expect.poll(() => page.evaluate(() => window.lost?.ticket?.length)).toBe(36);
  await expect.poll(() => page.evaluate(() => window.original.poolSnapshot.state)).toBe('ready');
  const initial = await page.evaluate(async () => {
    const { inventory, retained, checkpoint } = await import('/src/hub/hubAttachment.ts');
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { __nativeFixture: fixture, original, tab } = window;
    const installation = original.poolSnapshot.installation;
    const { root } = installation;
    const writes = fixture.writes.length;
    inventory().push({ id: 'pty-1', binding: { tab, root }, state: 'live', high: 1 },
      { id: 'pty-2', binding: { standby: 'reserve', root }, state: 'live', high: 1 });
    const key = 'tab:' + tab;
    const saved = retained(key);
    await checkpoint(key, { ...saved, failed: [{ text: 'obsolete', items: [{ imageData: '!' }] }],
      references: [{ path: '/fixture/ordinary.txt', phase: 'staged' }] });
    const replacement = new RunnerSessions();
    await replacement.attach(installation);
    const session = window.restoredSession = replacement.get(tab);
    await session.checkpoint();
    if ('failed' in retained(key)) throw Error('Obsolete state was written');
    return { references: session.references.checkpoint().map(item => item.path),
      draft: session.view.draft, held: session.submissionUncertain, count: fixture.count(),
      replies: fixture.writes.length - writes, line: session.terminal.buffer.active.getLine(0).translateToString(true) };
  });
  expect(initial).toEqual({ references: ['/fixture/ordinary.txt'], draft: 'keep editing', held: true, count: 2, replies: 0, line: 'restored' });
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const { results } = fixture.sessions.get('pty-1').control;
    Object.assign(results[0], { state: 'accepted', phase: 'completed' });
    await fixture.publish('pty-1');
    fixture.emit('pty-1', ' live');
  });
  await expect.poll(() => page.evaluate(() => window.restoredSession.submissionUncertain)).toBe(false);
  await expect.poll(() => page.evaluate(() =>
    window.restoredSession.terminal.buffer.active.getLine(0).translateToString(true))).toBe('restored live');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  const gap = await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').sequence += 2;
    fixture.emit('pty-1', 'suffix');
    return window.restoredSession.presentation.notifications.entries
      .find(item => item.text?.key === 'lifecycle.outputGap')?.text.values;
  });
  expect(gap).toEqual({ first: 3, last: 4 });
  await expect.poll(() => page.evaluate(() =>
    window.restoredSession.terminal.buffer.active.getLine(0).translateToString(true))).toBe('suffix');
});
