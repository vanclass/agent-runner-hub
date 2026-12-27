import { test, expect, useRunnerTestSettings, transport } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('hidden spare parses output and promotes the original PTY without a workspace record', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    window.__spares = new RunnerSessions();
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    window.__spareEvents = [];
    const log = new HubLog(30);
    log.record = async event => { window.__spareEvents.push(event); };
    window.__stopSpareCapture = createHubLogCapture(log)(window.__spares);
    window.__spares.setInstallation(await resolveRunnerInstallation('/fixture/install'));
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await expect(page.locator('.runner-row')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs)).toEqual([]);
  const promoted = await page.evaluate(() => {
    const { session } = window.__spares.allocation.allocate('/fixture/install');
    window.__promoted = session;
    return { id: session.control.sessionId, name: session.tab.name, protocol: session.input.win32,
      output: session.terminal.buffer.active.getLine(0).translateToString(true) };
  });
  expect(promoted).toEqual({ id: 'pty-1', name: 'Runner 1', protocol: true, output: 'pty-1: 안녕 🌍' });
  await page.evaluate(() => {
    const container = document.createElement('div');
    container.id = 'promoted-terminal';
    container.style.cssText = 'position:fixed;inset:80px 20px 20px;z-index:10';
    document.body.appendChild(container);
    window.__detachPromoted = window.__promoted.attach(container, 'light');
  });
  await expect(page.locator('#promoted-terminal .xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await page.evaluate(() => { window.__detachPromoted(); return window.__spares.dispose(); });
});

async function spareOwner(page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    window.__spares = new RunnerSessions();
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    window.__spareEvents = [];
    const log = new HubLog(30);
    log.record = async event => { window.__spareEvents.push(event); };
    window.__stopSpareCapture = createHubLogCapture(log)(window.__spares);
  });
}

async function prepareSpare(page, root = '/fixture/install') {
  await page.evaluate(async root => {
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    window.__spares.setInstallation(await resolveRunnerInstallation(root));
  }, root);
}

test('automatic names skip retained labels across modes and reset with a new Hub', async ({ page }) => {
  await transport(page); await spareOwner(page);
  const restored = [
    { id: '10000000-0000-4000-8000-000000000001', name: 'Runner 1', createdOrder: 80 },
    { id: '10000000-0000-4000-8000-000000000002', name: 'Custom', createdOrder: 90 },
  ];
  await page.evaluate(tabs => {
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
      tabs: tabs.map(tab => ({ ...tab, installationRoot: '/fixture/install', launchOnOpen: false })),
      presentation: { executedModes: ['issue-run'], order: [tabs[1].id, tabs[0].id],
        affinities: { [tabs[0].id]: 'issue-run' } },
    }));
  }, restored);
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const result = await page.evaluate(async ([first, second]) => {
    const owner = window.__spares;
    owner.get(second.id).rename('Runner 3');
    const fresh = owner.create('/fixture/install').session;
    const promoted = owner.allocation.allocate('/fixture/install').session;
    const tabs = owner.getSnapshot().map(({ id, name, createdOrder }) => ({ id, name, createdOrder }));
    const displayOrder = owner.navigation.project(owner.getSnapshot(), 'unified')[0].runners.map(tab => tab.id);
    owner.close(fresh.tab.id); owner.close(promoted.tab.id);
    const next = owner.create('/fixture/install').session;
    const nextName = next.tab.name;
    owner.close(next.tab.id);
    await owner.dispose();
    return { tabs, displayOrder, nextName };
  }, restored);
  expect(result.tabs).toEqual([
    restored[0], { ...restored[1], name: 'Runner 3' },
    { id: expect.any(String), name: 'Runner 2', createdOrder: 91 },
    { id: expect.any(String), name: 'Runner 4', createdOrder: 92 },
  ]);
  expect(result.displayOrder).toEqual([restored[1].id, restored[0].id, result.tabs[2].id, result.tabs[3].id]);
  expect(result.nextName).toBe('Runner 5');
  await spareOwner(page);
  const afterReload = await page.evaluate(async () => {
    const owner = window.__spares;
    const { session } = owner.create('/fixture/install');
    const name = session.tab.name;
    await owner.dispose();
    return name;
  });
  expect(afterReload).toBe('Runner 2');
});

test('spare promotion assigns workspace order and replenishes once while other sessions remain independent', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(async () => {
    window.__visible = window.__spares.create('/fixture/install').session;
    const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
    window.__unrelated = new RunnerSession({ installationRoot: '/fixture/install' }, () => {});
    await window.__unrelated.open('/fixture/install');
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const first = await page.evaluate(() => {
    const { session } = window.__spares.allocation.allocate('/fixture/install');
    return { id: session.control.sessionId, order: session.tab.createdOrder, name: session.tab.name,
      remaining: window.__spares.poolSnapshot.state,
      identical: window.__spares.get(session.tab.id) === session, total: window.__nativeFixture.count() };
  });
  expect(first).toEqual({ id: 'pty-3', order: 2, name: 'Runner 2', remaining: 'unavailable', identical: true, total: 3 });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation.startsWith('spare-'))
    .map(e => [e.operation, e.runner]))).toEqual([
    ['spare-prepared', ''], ['spare-promoted', 'Runner 2'], ['spare-prepared', ''],
  ]);
  await page.evaluate(() => { window.__spares.allocation.allocate('/fixture/install'); });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const state = await page.evaluate(async () => {
    const f = window.__nativeFixture, m = window.__spares;
    const result = { total: f.count(), ids: m.getSnapshot().map(v => m.get(v.id).control.sessionId),
      names: m.getSnapshot().map(v => v.name), saved: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length };
    await m.dispose();
    result.closed = [...f.closed];
    result.unrelated = window.__unrelated.assignmentAvailable;
    await window.__unrelated.dispose();
    return result;
  });
  expect(state).toEqual({ total: 5, ids: ['pty-1', 'pty-3', 'pty-4'], names: ['Runner 1', 'Runner 2', 'Runner 3'],
    saved: 3, closed: expect.arrayContaining(['pty-1', 'pty-3', 'pty-4', 'pty-5']), unrelated: true });
  expect(state.closed).not.toContain('pty-2');
});

test('pool excludes closed idle Runners and permits direct allocation during replenishment', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page);
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const owner = window.__spares;
    window.__closingTabs = [];
    for (let index = 0; index < 2; index++) {
      const { session, launched } = owner.create('/fixture/install');
      await launched;
      await session.control.fresh();
      await session.references.verifyAssignment();
      window.__closingTabs.push(session);
    }
  });
  await expect.poll(() => page.evaluate(() => window.__closingTabs.every(session => session.reusableIdle))).toBe(true);
  await page.evaluate(() => window.__closingTabs.forEach(session => window.__spares.close(session.view.id)));
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.closed].sort())).toEqual(['pty-2', 'pty-3']);

  const last = await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.__releaseBackground = resolve; });
    native.invoke = async (command, args) => {
      const id = await invoke(command, args);
      if (command === 'pty_open' && id === 'pty-4') await gate;
      return id;
    };
    return window.__spares.allocation.allocate('/fixture/install', Symbol()).session.control.sessionId;
  });
  expect(last).toBe('pty-1');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  const fallback = await page.evaluate(async () => {
    const { session, launched } = window.__spares.allocation.allocate('/fixture/install', Symbol());
    await launched;
    return session.control.sessionId;
  });
  expect(fallback).toBe('pty-5');
  await page.evaluate(() => window.__releaseBackground());
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(5);
  await page.evaluate(() => window.__spares.dispose());
});

test('closing an idle tab leaves automatic standby replenishment independent', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const { session, launched } = window.__spares.create('/fixture/install');
    window.__closingTab = session;
    await launched; await session.control.fresh(); await session.references.verifyAssignment();
  });
  await expect.poll(() => page.evaluate(() => window.__closingTab.reusableIdle)).toBe(true);
  const promoted = await page.evaluate(() => {
    window.__spares.close(window.__closingTab.view.id);
    return window.__spares.allocation.allocate('/fixture/install').session.control.sessionId;
  });
  expect(promoted).toBe('pty-1');
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect(await page.evaluate(() => window.__spares.allocation.allocate('/fixture/install').session.control.sessionId)).toBe('pty-3');
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

for (const dismiss of [false, true]) test(dismiss
  ? 'dismissal during retry preserves the removal checkpoint and recent work until late settlement'
  : 'failed close retains the exact Runner for retry while standby remains assignable', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const closedTab = await page.evaluate(async () => {
    const owner = window.__spares, native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    const id = session.control.sessionId;
    native.invoke = (command, args) => command === 'pty_close' && args.id === id
      ? Promise.reject({ code: 'termination-failed', detail: 'fixture exact cleanup denied' }) : invoke(command, args);
    window.__allowTermination = () => { native.invoke = invoke; };
    window.__failedClose = session;
    await session.control.fresh();
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(1, 9, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-885' } });
    const identity = { session: id, generation: session.control.snapshot.features.generation };
    owner.recentWork.observe(session.view.id, { identity, work }, session.control, session.installationRoot);
    owner.close(session.view.id);
    return session.view.id;
  });
  await expect.poll(() => page.evaluate(id => window.__spares.getFailure(id) === window.__failedClose, closedTab)).toBe(true);
  expect(await page.evaluate(async id => {
    const { retained } = await import('/src/hub/hubAttachment.ts');
    const saved = retained('tab:' + id).retiredTab;
    return [saved.placement.index, saved.workload.selector.workload.identity,
      window.__spares.recentWork.eligible(id).selection.selector.workload.identity];
  }, closedTab)).toEqual([0, 'ir-885', 'ir-885']);
  expect(await page.evaluate(() => window.__spares.allocation.allocate('/fixture/install').session.control.sessionId)).toBe('pty-1');
  await page.evaluate(({ id, dismiss }) => {
    window.__allowTermination();
    if (dismiss) {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      window.retryCount = 0;
      native.invoke = (command, args) => {
        if (command !== 'pty_close' || args.id !== 'pty-2') return invoke(command, args);
        window.retryCount++;
        return new Promise((_, reject) => { window.rejectClose = () => reject(new Error('still owned')); });
      };
    }
    window.__spares.retryFailure(id);
    window.__spares.retryFailure(id);
    if (dismiss) window.__spares.dismissFailure(id, window.__failedClose);
  }, { id: closedTab, dismiss });
  await expect.poll(() => page.evaluate(() => window.__spares.failures.length)).toBe(0);
  if (dismiss) {
    await page.evaluate(() => window.rejectClose());
    await expect.poll(() => page.evaluate(() => window.__failedClose.canRetryTermination)).toBe(true);
    expect(await page.evaluate(async id => {
      const owner = window.__spares;
      const { retained } = await import('/src/hub/hubAttachment.ts');
      owner.retryFailure(id);
      return [owner.failures.length, retained('tab:' + id)?.dismissed, !!owner.recentWork.eligible(id),
        !!window.__failedClose.retiredTab, window.__failedClose.terminationSettled, window.retryCount];
    }, closedTab)).toEqual([0, true, true, true, false, 1]);
    await page.evaluate(() => window.__nativeFixture.exit('pty-2', 0));
    await expect.poll(() => page.evaluate(() => !!window.__failedClose.retiredTab)).toBe(false);
    expect(await page.evaluate(() => window.retryCount)).toBe(1);
  }
  expect(await page.evaluate(async id => {
    const { retained } = await import('/src/hub/hubAttachment.ts');
    return !retained('tab:' + id) && !window.__spares.recentWork.eligible(id) && !window.__failedClose.retiredTab;
  }, closedTab)).toBe(true);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(dismiss ? [] : ['pty-2']);
  await page.evaluate(() => window.__spares.dispose());
});

async function delayClose(page, confirmed) {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page);
  await page.clock.install();
  await page.evaluate(async confirmed => {
    const owner = window.__spares, native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    const id = session.control.sessionId;
    window.__deferredClose = { session, id, calls: 0 };
    native.invoke = async (command, args) => {
      if (command !== 'pty_close' || args.id !== id) return invoke(command, args);
      window.__deferredClose.calls++;
      if (confirmed) window.__nativeFixture.sessions.get(id).channel.onmessage({ type: 'draining', id });
      return false;
    };
    owner.close(session.view.id);
  }, confirmed);
  await page.clock.runFor(11000);
}

test('late ordered Exit resolves an unconfirmed close without another termination request', async ({ page }) => {
  await delayClose(page, false);
  expect(await page.evaluate(() => {
    const { session } = window.__deferredClose;
    return window.__spares.getFailure(session.view.id) === session;
  })).toBe(true);
  await page.evaluate(() => window.__nativeFixture.exit(window.__deferredClose.id, 0));
  await expect.poll(() => page.evaluate(() => [window.__spares.failures.length, !!window.__deferredClose.session.retiredTab,
    window.__deferredClose.calls])).toEqual([0, false, 1]);
  await page.evaluate(() => window.__spares.dispose());
});

test('settled process awaiting output cannot be retried or released ahead of Exit', async ({ page }) => {
  await delayClose(page, true);
  expect(await page.evaluate(() => {
    const { session, id } = window.__deferredClose;
    const owner = window.__spares, retained = owner.getFailure(session.view.id);
    owner.retryFailure(session.view.id);
    window.__nativeFixture.emit(id, 'last output');
    return [retained === session, session.canRetryTermination, session.terminationIssue?.key, window.__deferredClose.calls, !!session.retiredTab];
  })).toEqual([false, false, undefined, 1, true]);
  await page.evaluate(() => window.__nativeFixture.exit(window.__deferredClose.id, 0));
  await expect.poll(() => page.evaluate(() => [window.__spares.failures.length, !!window.__deferredClose.session.retiredTab])).toEqual([0, false]);
  await page.evaluate(() => window.__spares.dispose());
});

test('failed standby promotion terminates the acquired Runner', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const failure = await page.evaluate(() => {
    try {
      window.__spares.allocation.allocate({ location: '/fixture/install', eligible: session => {
        session.promote = () => { throw new Error('fixture promotion failed'); };
        return true;
      } });
    } catch (reason) { return String(reason); }
  });
  expect(failure).toContain('fixture promotion failed');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  expect(await page.evaluate(() => window.__spares.getSnapshot())).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spares.allocation.allocate('/fixture/install').session.control.sessionId)).toBe('pty-2');
  await page.evaluate(() => window.__spares.dispose());
});

test('pool retains a prepared process when provider matching or reservation refuses assignment', async ({ page }) => {
  await transport(page); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const evidence = await page.evaluate(async () => {
    const owner = window.__spares, location = '/fixture/install';
    const other = owner.allocation.allocate({ location, provider: 'claude', token: Symbol() });
    await other.launched;
    let source;
    owner.pool.forEachSession(session => { if (session.control.sessionId === 'pty-1') source = session; });
    const reserve = source.reserve;
    source.reserve = () => false;
    const refused = owner.allocation.allocate({ location, provider: 'codex', token: Symbol() });
    await refused.launched;
    source.reserve = reserve;
    const count = window.__nativeFixture.count();
    const matched = owner.allocation.allocate({ location, provider: 'codex', token: Symbol() });
    return { count, other: other.session.control.sessionId, refused: refused.session.control.sessionId,
      matched: matched.session.control.sessionId, reserved: matched.session.assignmentReserved };
  });
  expect(evidence).toEqual({ count: 3, other: 'pty-2', refused: 'pty-3', matched: 'pty-1', reserved: true });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

for (const blocked of ['setup', 'foreground', 'authority', 'release', 'suspended', 'unsettled', 'settings']) {
  test(`pool withholds canonical ${blocked} readiness and recovers when eligible`, async ({ page }) => {
    await transport(page); await spareOwner(page);
    await page.clock.install();
    await page.evaluate(blocked => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        const value = await invoke(command, args);
        if (command === 'pty_open' && value === 'pty-1') {
          const control = window.__nativeFixture.sessions.get(value).control, o = control.observation;
          if (blocked === 'setup') o.attention.account_setup_required = true;
          if (blocked === 'settings') o.selection.account = '';
          if (blocked === 'foreground') o.attention.foreground_interaction_active = true;
          if (blocked === 'authority') o.execution.owned_execution_alive = true;
          if (blocked === 'release') o.commands.find(c => c.text === '/target').enabled = false;
          if (blocked === 'suspended') o.attention.suspension_status = 'suspended';
          if (blocked === 'unsettled') control.results = [{ id: 1, command: '/model', state: 'outcome-unknown' }];
        }
        return value;
      };
    }, blocked);
    await prepareSpare(page);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    await page.clock.fastForward(41_000);
    await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(blocked === 'setup' ? [] : ['pty-1']);
    if (blocked === 'setup') {
      await page.evaluate(async () => {
        const fixture = window.__nativeFixture;
        fixture.sessions.get('pty-1').control.observation.attention.account_setup_required = false;
        await fixture.publish('pty-1', true);
      });
    } else await page.clock.fastForward(5000);
    await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(blocked === 'setup' ? 1 : 2);
    await page.evaluate(() => window.__spares.dispose());
  });
}

test('spare waits for authenticated observation and terminal protocol, drains queries, and rechecks freshness on promotion', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      const value = await invoke(command, args);
      if (command === 'pty_open') {
        const session = window.__nativeFixture.sessions.get(value);
        session.control.state = 'connecting';
        const receive = session.channel.onmessage;
        window.__receiveSpare = receive;
        session.channel.onmessage = event => {
          if (event.type === 'output') event = { ...event, bytes: [...new TextEncoder().encode('Runner ready is only terminal text\r\n')] };
          receive(event);
        };
      }
      return value;
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('preparing');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'ready';
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('preparing');
  await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    session.channel.onmessage = window.__receiveSpare;
  });
  // Send negotiated protocol through the original bridge, retaining the hidden terminal buffer.
  await page.evaluate(() => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    session.channel.onmessage({ type: 'output', id: 'pty-1', sequence: ++session.sequence,
      bytes: [...new TextEncoder().encode('\x1b[?9001h\x1b[6n')] });
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBeGreaterThan(0);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, control = f.sessions.get('pty-1').control;
    control.unverified = true;
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(async () => {
    const fallback = window.__spares.allocation.allocate('/fixture/install');
    await fallback.launched;
    return fallback.session.control.sessionId;
  })).toBe('pty-2');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.unverified = false;
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation.startsWith('spare-'))
    .map(e => e.operation))).toEqual(['spare-prepared']);
  const protocol = await page.evaluate(() => {
    const { session } = window.__spares.allocation.allocate('/fixture/install');
    return { id: session.control.sessionId, available: session.assignmentAvailable, win32: session.input.win32 };
  });
  expect(protocol).toEqual({ id: 'pty-1', available: true, win32: true });
  await page.evaluate(() => window.__spares.dispose());
});

test('pool retries launch, disconnection, timeout and exit after owned cleanup', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.clock.install();
  await page.evaluate(() => window.__nativeFixture.failNext());
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-2').control.state = 'disconnected';
    await fixture.publish('pty-2');
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      const value = await invoke(command, args);
      if (command === 'pty_open' && value === 'pty-3') window.__nativeFixture.sessions.get(value).control.state = 'connecting';
      return value;
    };
  });
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.clock.fastForward(25_000);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  await page.clock.fastForward(16_000);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2', 'pty-3']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(() => window.__nativeFixture.exit('pty-4', 7, undefined, { settled: true }));
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(5);
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation === 'spare-failed').length)).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

test('installation change and shutdown join late spare launches and discard stale results', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release;
    window.__openGate = new Promise(resolve => { release = resolve; });
    window.__releaseOpen = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open' && !window.__heldOpen) {
        window.__heldOpen = true;
        const result = await invoke(command, args);
        await window.__openGate;
        return result;
      }
      return invoke(command, args);
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => {
    window.__spares.setInstallation({ root: '/fixture/other', python: '/fixture/reverified-python' });
  });
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__releaseOpen());
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release;
    window.__secondGate = new Promise(resolve => { release = resolve; });
    window.__releaseSecond = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open') { const id = await invoke(command, args); await window.__secondGate; return id; }
      return invoke(command, args);
    };
    window.__spares.setInstallation({ root: '/fixture/install', python: '/fixture/third-python' });
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.evaluate(() => { window.__disposing = window.__spares.dispose(); window.__releaseSecond(); });
  await page.evaluate(() => window.__disposing);
  expect(await page.evaluate(() => ({ state: window.__spares.poolSnapshot.state,
    count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed, tabs: window.__spares.getSnapshot().length })))
    .toEqual({ state: 'disposed', count: 3, closed: ['pty-1', 'pty-2', 'pty-3'], tabs: 0 });
});

test('pool waits for installation re-verification after an actionable launch failure', async ({ page }) => {
  await transport(page); await spareOwner(page); await page.clock.install();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__invalidOpens = 0;
    native.invoke = (command, args) => {
      if (command !== 'pty_open') return invoke(command, args);
      window.__invalidOpens++;
      return Promise.reject({ code: 'invalid-installation', detail: 'fixture managed installation changed' });
    };
    window.__restoreLaunch = () => { native.invoke = invoke; };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail)))
    .toContain('invalid-installation');
  await page.clock.fastForward(60_000);
  expect(await page.evaluate(() => window.__invalidOpens)).toBe(1);
  await page.evaluate(() => window.__restoreLaunch());
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__spares.dispose());
});

test('spare cleanup failure prevents competing launches and remains observable on shutdown', async ({ page }) => {
  await transport(page); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => command === 'pty_close'
      ? Promise.reject(new Error('fixture teardown denied')) : invoke(command, args);
    window.__spares.setInstallation(null);
  });
  await expect.poll(() => page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail))).toContain('fixture teardown denied');
  expect(await page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail))).toContain('spare.cleanupFailed');
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  expect(await page.evaluate(async () => {
    try { await window.__spares.dispose(); return ''; } catch (reason) { return reason.message; }
  })).toContain('fixture teardown denied');
});

test('spare startup deadline refuses late PTY completion and joins it before replacement', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.clock.install();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release, held = false;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStartup = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open' && !held) {
        held = true;
        const id = await invoke(command, args);
        await gate;
        return id;
      }
      return invoke(command, args);
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.clock.fastForward(41000);
  expect(await page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await page.evaluate(() => window.__spares.setInstallation({ root: '/fixture/other', python: '/fixture/python' }));
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__releaseStartup());
  await page.clock.resume();
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => ({ count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed,
    tabs: window.__spares.getSnapshot().length, root: window.__spares.poolSnapshot.installation.root })))
    .toEqual({ count: 2, closed: ['pty-1'], tabs: 0, root: '/fixture/other' });
  await page.evaluate(() => window.__spares.dispose());
});
