import { quickField } from './quick-settings-actions.mjs';
import { drop } from './composer-drop.mjs';
import { appItem, chooseAppPreference, openAppEntry, openAppMenu } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('Post-run settings protect idle ownership until Runner settles the exact action', async ({ page }) => {
  await owner(page, 1, { quick: true });
  const state = outcome => page.evaluate(async outcome => {
    const [session] = window.__originals, f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.features.sessionConfig.independent_quick_settings = true;
    const c = s.feature.config, configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), setting_application: { run_mode: 'immediate' },
      post_run_actions: [{ run_id: 'current', action_id: 'reservation', kind: 'run_context_change',
        settings: { run_mode: 'task-run' }, terminal: !!outcome, phase: outcome ?? 'pending',
        run_phase: 'released', settlement: outcome && { outcome, evidence: 'CONFIG_SETTINGS_COMMITTED' } }] });
    await f.publish('pty-1', true);
    return [session.actions.restart, session.actions.assignment, session.actions.setting('run_mode').state];
  }, outcome);
  expect(await state(null)).toEqual(['available', 'pending', 'available']);
  expect(await state('uncertain')).toEqual(['available', 'unverified', 'unverified']);
  expect(await state('completed')).toEqual(['available', 'available', 'available']);
  await cleanup(page);
});

test('Changed generation invalidates an admitted restart and a queued setting', async ({ page }) => {
  await owner(page, 1, { quick: true });
  await page.evaluate(async () => {
    const [session] = window.__originals;
    session.verifyRestart = async () => {
      const change = session.quick.change({ service_tier: 'fast' });
      session.control.snapshot.presentationGeneration++;
      await change;
      return true;
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(async () => (await snapshot(page)).unconfirmed).toBe(1);
  expect(await page.evaluate(() => {
    const f = window.__nativeFixture;
    return [f.closed.length, f.sessions.get('pty-1').feature.config.requests.filter(r => r.operation.endsWith('.plan')).length];
  })).toEqual([0, 0]);
  await cleanup(page);
});

test('Per-setting decisions retain each independent mode and protect uncertain configuration', async ({ page }) => {
  await owner(page, 1, { quick: true });
  const keys = ['provider', 'account', 'model', 'reasoning_effort', 'service_tier', 'run_mode', 'target', 'root'];
  for (const mode of ['immediate', 'next_execution', 'reservation', 'unavailable']) {
    const result = await page.evaluate(async ({ keys, mode }) => {
      const [session] = window.__originals, f = window.__nativeFixture, s = f.sessions.get('pty-1');
      const cap = s.feature.features.sessionConfig, config = s.feature.config;
      // This matrix needs both target and root available before testing application modes.
      config.current.run_mode = 'design-run';
      cap.independent_quick_settings = true;
      if (!cap.operations.includes('session_config.reserve_provider')) cap.operations.push('session_config.reserve_provider');
      const configuration = config.configuration.bind(config);
      config.configuration = () => ({ ...configuration(), setting_application: Object.fromEntries(keys.map(k => [k, mode])) });
      await f.publish('pty-1', true);
      return keys.map(key => {
        const { application, state } = session.actions.setting(key);
        return [application, state];
      });
    }, { keys, mode });
    // Provider has only immediate selection and reservation commands.
    expect(result).toEqual(keys.map(key => [mode,
      mode === 'unavailable' || key === 'provider' && mode === 'next_execution' ? 'unavailable' : 'available']));
  }
  expect(await page.evaluate(() => {
    const [session] = window.__originals;
    session.control.config.applications.push({ verification: 'unknown',
      receipt: { id: 1, feature: 'session_config', operation: 'session_config.apply',
        state: 'outcome-unknown', admission: 'unconfirmed' } });
    return [session.actions.quickSettings, session.actions.setting('account').state, session.actions.restart];
  })).toEqual([true, 'unverified', 'available']);
  await cleanup(page);
});

// Production Hub orchestration with a simulated native transport, never native acceptance.
async function owner(page, count = 1, options = {}, verified = false) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await page.goto('/');
  await page.evaluate(async ({ count, verified }) => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = window.__restartOwner = new RunnerSessions();
    if (verified) owner.setInstallation({ root: '/fixture/install', python: '/fixture/python' });
    window.__originals = [];
    for (let i = 0; i < count; i++) {
      const { session, launched } = owner.create('/fixture/install');
      await launched; await session.control.fresh(); await session.references.verifyAssignment();
      window.__originals.push(session);
    }
  }, { count, verified });
}

const snapshot = page => page.evaluate(() => window.__restartOwner.restarts.snapshot);

test('manual stop serializes actions, retains staged paths and excludes stopped tabs from global restart', async ({ page }) => {
  await owner(page, 2);
  const result = await page.evaluate(async () => {
    const [session] = window.__originals, owner = window.__restartOwner, id = session.view.id;
    session.references.select(['D:/staged.txt']);
    session.setDraft('pending');
    await Promise.all([owner.restarts.changeProcess(session), owner.restarts.changeProcess(session)]);
    const stopped = owner.get(id);
    owner.restarts.restartAll();
    return [stopped.stopped, stopped.view.draft, stopped.references.checkpoint()[0]?.path,
      stopped.actions.assignment, stopped.actions.recover, owner.restarts.restart(id)];
  });
  expect(result).toEqual([true, 'pending', 'D:/staged.txt', 'unavailable', false, false]);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(async () => {
    const owner = window.__restartOwner, id = window.__originals[0].view.id;
    const stopped = owner.get(id);
    await Promise.all([owner.restarts.changeProcess(stopped), owner.restarts.changeProcess(stopped)]);
    const next = owner.get(id);
    return [window.__nativeFixture.count(), next.view.draft, next.references.checkpoint()[0]?.path, next.control.sessionId];
  })).toEqual([4, 'pending', 'D:/staged.txt', 'pty-4']);
  await cleanup(page);
});

test('manual stop retains the native owner on termination failure', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const [session] = window.__originals, owner = window.__restartOwner;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'pty_close') throw { code: 'termination-failed', detail: 'fixture cleanup failed' };
      return invoke(command, args);
    };
    await owner.restarts.changeProcess(session);
    bridge.invoke = invoke;
    return [owner.get(session.view.id) === session, session.stopped, !!session.terminationIssue,
      session.canRetryTermination, window.__nativeFixture.count()];
  })).toEqual([true, false, true, true, 1]);
  await cleanup(page);
});

test('manual startup failure retains history and supports explicit recovery', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const [session] = window.__originals, owner = window.__restartOwner, id = session.view.id;
    await owner.restarts.changeProcess(session);
    window.__nativeFixture.failNext();
    await owner.restarts.changeProcess(owner.get(id));
    const failed = owner.get(id);
    const before = [failed.view.status, failed.canRecover, failed.presentation === session.presentation];
    owner.restarts.recover(id);
    return before;
  })).toEqual(['failed', true, true]);
  await expect.poll(() => page.evaluate(() =>
    window.__restartOwner.get(window.__originals[0].view.id).replacementReady)).toBe(true);
  await cleanup(page);
});

test('manual stop refuses active work and scheduled replacement, Single Entry skips stopped sessions', async ({ page }) => {
  await owner(page, 2, {}, true);
  const selected = await page.evaluate(async () => {
    const [first, second] = window.__originals, owner = window.__restartOwner, { restarts } = owner;
    const f = window.__nativeFixture, id = first.control.sessionId;
    f.sessions.get(id).control.activity = 'running';
    await first.control.fresh();
    const active = restarts.canChangeProcess(first);
    restarts.restart(first.view.id);
    const pending = restarts.canChangeProcess(first);
    restarts.cancel(first.view.id);
    f.sessions.get(id).control.activity = 'idle';
    await first.control.fresh();
    await restarts.changeProcess(first);
    owner.entry.setAllocationPolicy('reuse-idle');
    owner.entry.setDraft('/status');
    await owner.entry.submit('/fixture/install');
    return [active, pending, owner.get(first.view.id).stopped, owner.entry.runnerId === second.view.id];
  });
  expect(selected).toEqual([false, false, true, true]);
  await cleanup(page);
});

test('manual stop drains formatted output before startup and accepts a new instruction', async ({ page }) => {
  await owner(page);
  const result = await page.evaluate(async () => {
    const [s] = window.__originals, owner = window.__restartOwner, fixture = window.__nativeFixture;
    const lines = Array.from({ length: s.terminal.rows + 12 }, (_, i) => 'Styled row ' + i);
    fixture.emit('pty-1', '\x1b[1;38;2;11;22;33m' + lines.join('\r\n') + '\x1b[0m\r\n');
    await owner.restarts.changeProcess(s);
    const stopped = owner.get(s.view.id), buffer = stopped.terminal.buffer.normal;
    const text = () => Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true));
    const start = text().indexOf('Styled row 0');
    const cell = buffer.getLine(start)?.getCell(0);
    await owner.restarts.changeProcess(stopped);
    const next = owner.get(s.view.id);
    fixture.emit(next.control.sessionId, '\x1b[HNew process output\r\n');
    await next.presentation.drained();
    next.setDraft('new request');
    await next.submit();
    return [start >= 0, cell?.getFgColor(), !!cell?.isBold(), next.terminal === stopped.terminal,
      text().indexOf('Styled row 0') === start, text().indexOf('New process output') > start,
      fixture.sessions.get(next.control.sessionId).feature.requests.filter(r => r.operation === 'work.submit').length];
  });
  expect(result).toEqual([true, 0x0b1621, true, true, true, true, 1]);
  await cleanup(page);
});

test('manual mode initialization follows a replacement but never a closed tab', async ({ page }) => {
  await owner(page, 0, { quick: true, startupConfig: { 'pty-1': { planStatus: 'invalid' } },
    pendingStartups: ['pty-2'] });
  const id = await page.evaluate(async () => {
    const sessions = window.__restartOwner;
    const first = sessions.add('/fixture/install', { kind: 'manual', mode: 'issue-run' });
    await first.launched;
    const second = sessions.add('/fixture/install', { kind: 'manual', mode: 'direct-run' });
    await second.launched;
    sessions.close(second.session.view.id);
    return first.session.view.id;
  });
  await expect.poll(() => page.evaluate(id => {
    const s = window.__restartOwner.get(id);
    return !s.quick.changeActive && s.actions.restart === 'available'
      && window.__nativeFixture.sessions.get('pty-1').feature.config.requests.some(r => r.operation === 'session_config.plan');
  }, id)).toBe(true);
  await page.evaluate(id => {
    const owner = window.__restartOwner;
    owner.get(id).setDraft('keep through restart');
    owner.restarts.restart(id);
  }, id);
  await expect.poll(() => page.evaluate(id => {
    const owner = window.__restartOwner, s = owner.get(id);
    return [owner.getSnapshot().length, s.control.sessionId, s.control.config.settings?.run_mode,
      !!s.initializingMode, s.view.draft];
  }, id)).toEqual([1, 'pty-3', 'issue-run', false, 'keep through restart']);
  await cleanup(page);
});

for (const storage of ['persistent', 'transient', 'failed save']) {
  test('suspended exit needs exact durable Work context in ' + storage, async ({ page }) => {
    if (storage === 'transient') await page.addInitScript(() => { window.__HUB_TRANSIENT__ = true; });
    await owner(page, 1, { recoveryContexts: [] }, true);
    const result = await page.evaluate(async storage => {
      const [s] = window.__originals, owner = window.__restartOwner;
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const work = terminalWork(1, 2, { run_mode: 'task-run', work_id: { kind: 'task', id: 'original' },
        state: 'suspended', outcome: 'interrupted', owner: 'task_suspension' });
      s.control.work.receive({ change: 'created', work });
      const risk = () => owner.getExitTargets()[0]?.risk ?? 'safe';
      const missing = risk();
      const f = window.__nativeFixture, native = f.sessions.get(s.control.sessionId);
      native.connectedRecovery = { runMode: 'task-run', disposition: 'suspended', reference: {
        version: 1, family: 'task-run', repository_namespace: 'fixture', task_number: '1', task_workload_id: 'original' } };
      f.notify(s.control.sessionId, 'recovery.changed', f.connectedRecovery(native));
      if (storage === 'failed save') {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'agent-runner-hub.workspace.v1') throw new Error('quota');
          return write.call(this, key, value);
        };
        try { s.rename('Unsaved change'); } finally { Storage.prototype.setItem = write; }
      }
      const result = [missing, s.tab.recovery?.reference?.task_workload_id, owner.workspace.hasFailedSave, risk()];
      if (storage === 'persistent') {
        s.control.work.receive({ change: 'updated', work: { ...work, event_id: 3, terminal: true, state: 'interrupted' } });
        result.push(risk());
        s.control.work.receive({ change: 'created', work: terminalWork(2, 4, { run_mode: 'task-run',
          state: 'suspended', outcome: 'interrupted', work_id: { kind: 'task', id: 'other' } }) });
        result.push(risk());
      }
      return result;
    }, storage);
    expect(result).toEqual(['active', 'original', storage === 'failed save',
      ...storage === 'persistent' ? ['safe', 'safe', 'active'] : ['active']]);
    await cleanup(page);
  });
}

for (const kind of ['task', 'issue']) {
  test(`verified ${kind} detach releases only the original session ownership`, async ({ page }) => {
    await owner(page);
    await page.evaluate(async kind => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const session = window.__originals[0], { control } = session;
      const f = window.__nativeFixture.sessions.get(control.sessionId);
      f.feature.config.current.run_mode = kind + '-run';
      f.control.observation.execution.fresh_work_eligible = true;
      await control.fresh();
      const work = terminalWork(1, 2, { run_mode: kind + '-run', work_id: { kind, id: 'original' },
        started_event_id: 0, execution_id: '', owner: kind, owner_revision: kind === 'issue' ? 1 : 0,
        state: kind === 'task' ? 'suspended' : 'instruction_admitted',
        outcome: kind === 'task' ? 'interrupted' : 'pending' });
      control.work.receive({ change: 'created', work });
      window.__originalAttempt = control.work.current;
      window.__updateOwner = (owner, event_id) =>
        control.work.receive({ change: 'updated', work: { ...work, owner, event_id } });
    }, kind);
    const decisions = () => page.evaluate(() => {
      const s = window.__originals[0], w = s.control.work;
      return [s.actions.assignment, s.actions.reuse(false), s.actions.restart, s.actions.recoveryIdle,
        s.removalRisk, w.observedActivity, w.hasUnresolvedAttempts, w.restartEvidence];
    });
    const connected = await decisions();
    expect(connected[0]).toBe('blocked');
    await page.evaluate(() => window.__updateOwner('workload_detach', 3));
    expect(await decisions()).toEqual(['available', true, 'available', true, 'settled', 'idle', false, 'settled']);
    expect(await page.evaluate(() => window.__originals[0].verifyRestart())).toBe(true);
    await page.evaluate(kind => window.__updateOwner(kind, 4), kind);
    expect(await decisions()).toEqual(connected);
    expect(await page.evaluate(() => {
      const w = window.__originals[0].control.work;
      return [w.attempts.length, w.current === window.__originalAttempt, w.current.work.terminal, w.unread];
    })).toEqual([1, true, false, false]);
    await cleanup(page);
  });
}

async function stoppedIssue(page, started = true, interrupted = false, workOwner = 'issue_lifecycle', ownerRevision = 23) {
  await owner(page);
  await page.evaluate(async ({ started, interrupted, workOwner, ownerRevision }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const [session] = window.__originals, f = window.__nativeFixture;
    const { control, feature } = f.sessions.get(session.control.sessionId);
    const binding = { issue_run_id: 'paused', state_revision: 23 };
    feature.config.current.run_mode = 'issue-run';
    control.activity = 'attention';
    // Runner sends group counts only for mixed activity.
    delete control.observation.issue_run_activity_groups;
    control.observation.issue_run_execution_ownership = { ...binding,
      schema_version: 'issue-run-execution-ownership-v1', status: 'absent' };
    control.observation.issue_run_execution = { ...binding, schema_version: 'issue-run-execution-v1',
      status: 'idle', interpreter: null };
    control.observation.issue_run_user_action = { ...binding, schema_version: 'issue-run-user-action-v1',
      status: 'required', requirements: Array.from({ length: 14 }, (_, i) => ({ kind: 'human_request',
        request_key: `decision-${i}`, request_version: 'v1', waiting_since: '2026-12-01T00:00:00Z',
        work_group_id: `waiting-${i}` })) };
    const work = terminalWork(1, 18, { run_mode: 'issue-run', owner: workOwner, owner_revision: ownerRevision,
      work_id: { kind: 'issue', id: binding.issue_run_id }, started_event_id: started ? 2 : 0,
      ...(interrupted && { owner: 'issue_stage_control', state: 'suspended', outcome: 'interrupted', interruption_event_id: 18 }),
      ...(!started && { state: 'instruction_admitted', execution_id: '' }) });
    feature.observations.set(work.observation_id, work);
    f.notify(session.control.sessionId, 'work.changed', { change: 'created', work });
    await session.control.fresh();
    await session.control.work.refreshInventory();
  }, { started, interrupted, workOwner, ownerRevision });
}

for (const started of [true, false]) {
  test(`global restart replaces a stopped Issue Run with retained ${started ? 'start' : 'admission'}`, async ({ page }) => {
    await stoppedIssue(page, started);
    const decisions = await page.evaluate(() => {
      const [session] = window.__originals, { work } = session.control;
      session.setDraft('unsent Issue draft');
      const before = [work.restartEvidence, session.actions.restart, session.actions.reservedRestart,
        work.hasUnresolvedAttempts, session.actions.assignment, session.removalRisk];
      window.__restartOwner.restarts.restartAll();
      return before;
    });
    expect(decisions).toEqual(['running', 'available', 'deferred', true, 'blocked', 'active']);
    await expect.poll(() => snapshot(page)).toMatchObject({ pending: 0, running: 0, restarted: 1 });
    expect(await page.evaluate(() => {
      const replacement = window.__restartOwner.get(window.__originals[0].view.id);
      const f = window.__nativeFixture;
      return [f.closed, replacement.control.sessionId, replacement.view.draft, f.commands,
        f.sessions.get(replacement.control.sessionId).feature.requests.filter(r => r.operation === 'work.submit')];
    })).toEqual([['pty-1'], 'pty-2', 'unsent Issue draft', [], []]);
    await cleanup(page);
  });
}

test('Recovered Issue admission allows restart only with current suspended ownership evidence', async ({ page }) => {
  await stoppedIssue(page, false, false, 'issue', 24);
  const decisions = await page.evaluate(async () => {
    const [session] = window.__originals, { control } = window.__nativeFixture.sessions.get('pty-1');
    const o = control.observation;
    Object.assign(o.issue_run_user_action, { status: 'not_required', requirements: [] });
    const sample = async (activity, revision, status = 'absent') => {
      control.activity = activity;
      for (const signal of [o.issue_run_execution, o.issue_run_execution_ownership, o.issue_run_user_action])
        signal.state_revision = revision;
      o.issue_run_execution_ownership.status = status;
      await session.control.fresh();
      return session.actions.restart;
    };
    return [await sample('suspended', 23), await sample('idle', 24), await sample('suspended', 25, 'present'),
      await sample('suspended', 26), session.actions.reservedRestart];
  });
  expect(decisions).toEqual(['deferred', 'deferred', 'deferred', 'available', 'deferred']);
  await cleanup(page);
});

test('newer stopped Issue evidence supersedes only an older lifecycle start', async ({ page }) => {
  await stoppedIssue(page);
  expect(await page.evaluate(async () => {
    const [session] = window.__originals;
    const { control } = window.__nativeFixture.sessions.get('pty-1');
    const o = control.observation;
    control.activity = 'suspended';
    const sample = async revision => {
      for (const signal of [o.issue_run_execution, o.issue_run_execution_ownership, o.issue_run_user_action])
        signal.state_revision = revision;
      await session.control.fresh();
      return [session.actions.restart, session.actions.reservedRestart];
    };
    return sample(24);
  })).toEqual(['available', 'deferred']);
  await cleanup(page);
});

test('retained Issue Work needs a matching stop and cannot hide another execution', async ({ page }) => {
  await stoppedIssue(page);
  const states = await page.evaluate(async () => {
    const [s] = window.__originals, native = window.__nativeFixture.sessions.get('pty-1');
    const c = native.control, o = c.observation, issue = o.issue_run_execution;
    const sample = async () => { await s.control.fresh(); return s.actions.restart; };
    const results = { stopped: await sample() };
    o.execution.owned_execution_alive = true;
    results.live = await sample();
    o.execution.owned_execution_alive = false;
    for (const blocker of ['execution', 'release', 'post_run_action']) {
      o.execution.work_blocker = blocker;
      results[blocker] = await sample();
    }
    o.execution.work_blocker = 'workload';
    c.activity = 'running';
    results.running = await sample();
    c.activity = 'mixed';
    o.issue_run_activity_groups = { active: 1, suspended: 13 };
    results.mixed = await sample();
    delete o.issue_run_activity_groups;
    c.activity = 'attention';
    const action = o.issue_run_user_action;
    Object.assign(action, { status: 'required', requirements: [{ kind: 'human_request', work_group_id: 'wait',
      request_key: 'question', request_version: 'v1', waiting_since: '' }] });
    results.masked = await sample();
    Object.assign(action, { status: 'not_required', requirements: [] });
    c.activity = 'suspended';
    issue.status = 'running';
    issue.interpreter = { invocation_id: 'live', launch_generation: 1, thread_id: 'thread', turn_id: 'turn', instance_id: 'instance' };
    results.interpreter = await sample();
    issue.interpreter = null;
    issue.status = 'unknown';
    results.unknown = await sample();
    issue.status = 'idle';
    issue.state_revision++;
    results.mismatched = await sample();
    issue.state_revision--;
    issue.issue_run_id = 'other';
    results.other = await sample();
    issue.issue_run_id = action.issue_run_id;
    native.incomplete = true;
    await window.__nativeFixture.publish('pty-1');
    results.incomplete = s.actions.restart;
    native.incomplete = false;
    c.activity = 'idle';
    results.idle = await sample();
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    s.control.work.receive({ change: 'created', work: terminalWork(2, 19) });
    results.concurrent = s.actions.restart;
    return results;
  });
  expect(states).toEqual({ stopped: 'available', live: 'deferred', execution: 'deferred', release: 'deferred',
    post_run_action: 'deferred', running: 'deferred', mixed: 'deferred', masked: 'available', interpreter: 'deferred',
    unknown: 'deferred', mismatched: 'deferred', other: 'deferred', incomplete: 'deferred',
    idle: 'available', concurrent: 'deferred' });
  await cleanup(page);
});

test('idle Issue mode without a current Issue does not require an ownership verdict', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const [s] = window.__originals, f = window.__nativeFixture;
    const { control, feature } = f.sessions.get('pty-1');
    feature.config.current.run_mode = 'issue-run';
    const unbound = { issue_run_id: '', state_revision: null };
    Object.assign(control.observation, {
      issue_run_execution: { ...unbound, schema_version: 'issue-run-execution-v1', status: 'idle', interpreter: null },
      issue_run_execution_ownership: { ...unbound, schema_version: 'issue-run-execution-ownership-v1', status: 'unknown' },
      issue_run_user_action: { ...unbound, schema_version: 'issue-run-user-action-v1', status: 'not_required', requirements: [] },
    });
    await f.publish('pty-1');
    return [s.actions.restart, s.actions.reservedRestart];
  })).toEqual(['available', 'available']);
  await cleanup(page);
});

test('Issue ownership changes at one revision and loses authority with invalid evidence', async ({ page }) => {
  await stoppedIssue(page);
  const states = await page.evaluate(async () => {
    const [s] = window.__originals, f = window.__nativeFixture;
    const native = f.sessions.get('pty-1'), c = native.control, o = c.observation;
    const original = o.issue_run_execution_ownership;
    const sample = async owner => {
      o.issue_run_execution_ownership = owner;
      await f.publish('pty-1');
      return s.actions.restart;
    };
    const results = { initial: s.actions.restart, present: await sample({ ...original, status: 'present' }),
      absent: await sample(original), missing: await sample(undefined) };
    for (const [key, change] of Object.entries({
      unknown: { status: 'unknown' }, unfamiliar: { status: 'stopped' }, schema: { schema_version: 'future' },
      other: { issue_run_id: 'other' }, missingId: { issue_run_id: '' }, revision: { state_revision: 24 },
      unverified: { state_revision: null }, malformed: { state_revision: '23' },
    })) results[key] = await sample({ ...original, ...change });
    return results;
  });
  expect(states).toEqual({ initial: 'available', present: 'deferred', absent: 'available', missing: 'deferred',
    unknown: 'deferred', unfamiliar: 'deferred', schema: 'deferred', other: 'deferred', missingId: 'deferred',
    revision: 'deferred', unverified: 'deferred', malformed: 'deferred' });
  await cleanup(page);
});

test('interrupted Issue ownership protects a root operation independently of the Interpreter', async ({ page }) => {
  await stoppedIssue(page, true, true);
  const decisions = await page.evaluate(async () => {
    const [s] = window.__originals, f = window.__nativeFixture;
    const { observation } = f.sessions.get('pty-1').control;
    const owner = observation.issue_run_execution_ownership;
    const sample = async status => {
      observation.issue_run_execution_ownership = status && { ...owner, status };
      await f.publish('pty-1');
      return s.actions.restart;
    };
    const absent = await sample('absent'), unknown = await sample('unknown'), missing = await sample();
    observation.issue_run_execution.status = 'unknown';
    observation.issue_run_user_action = null;
    return [absent, unknown, missing, await sample('present'), s.actions.reservedRestart];
  });
  expect(decisions).toEqual(['available', 'unverified', 'unverified', 'deferred', 'deferred']);
  await cleanup(page);
});

test('Issue absence cannot survive lost coverage or a changed wait in a repeated snapshot', async ({ page }) => {
  await stoppedIssue(page);
  const results = await page.evaluate(async () => {
    const [s] = window.__originals, f = window.__nativeFixture, states = {};
    for (const [key, change] of Object.entries({
      stale: snap => { snap.observationCurrent = false; }, incomplete: snap => { snap.deliveryIncomplete = true; },
      unavailable: snap => { snap.observation = undefined; }, subscription: snap => { snap.subscription++; },
      work: snap => { snap.coverage = snap.coverage.filter(t => t !== 'work.changed'); },
      control: snap => { snap.coverage = snap.coverage.filter(t => t !== 'runner.observation.changed'); },
      wait: snap => { snap.observation.issue_run_user_action.requirements[0].request_version = 'v2'; },
      crossed: snap => { snap.observation.issue_run_execution.issue_run_id = 'different'; },
      staleAction: snap => { snap.observation.issue_run_user_action.state_revision--; },
    })) {
      const original = structuredClone(s.control.snapshot), revised = structuredClone(original);
      change(revised);
      s.control.receive({ kind: 'snapshot', snapshot: revised });
      const first = s.actions.restart;
      s.control.receive({ kind: 'snapshot', snapshot: original });
      // The inventory reply itself publishes a new observation in this transport.
      const replay = [s.actions.restart, s.control.snapshot.observation?.issue_run_execution_ownership];
      await s.control.work.refreshInventory();
      await f.publish('pty-1');
      states[key] = [first, ...replay, s.actions.restart];
    }
    return states;
  });
  for (const [key, states] of Object.entries(results))
    expect(states, key).toEqual(['deferred', 'deferred', undefined, 'available']);
  await cleanup(page);
});

test('global restart reserves present Issue ownership through absence until whole Work settles', async ({ page }) => {
  await stoppedIssue(page);
  expect(await page.evaluate(async () => {
    const [s] = window.__originals, { restarts } = window.__restartOwner, f = window.__nativeFixture;
    const { control } = f.sessions.get('pty-1');
    control.observation.issue_run_execution_ownership.status = 'present';
    await f.publish('pty-1');
    const decision = s.actions.restart;
    restarts.restartAll();
    control.observation.issue_run_execution_ownership.status = 'absent';
    await f.publish('pty-1');
    return [decision, s.actions.restart, s.actions.reservedRestart, restarts.state(s.view.id)];
  })).toEqual(['deferred', 'available', 'deferred', 'pending']);
  expect(await snapshot(page)).toMatchObject({ pending: 1, running: 0, restarted: 0 });
  expect(await page.evaluate(() => {
    const { restarts } = window.__restartOwner;
    return [restarts.cancel(window.__originals[0].view.id), window.__nativeFixture.closed];
  })).toEqual([true, []]);
  await cleanup(page);
});

for (const during of ['refresh', 'admission']) {
  test(`global restart protects an interrupted Issue when ownership appears at ${during}`, async ({ page }) => {
    await stoppedIssue(page, true, true);
    expect(await page.evaluate(during => {
      const [s] = window.__originals, f = window.__nativeFixture;
      const owner = f.sessions.get('pty-1').control.observation.issue_run_execution_ownership;
      const verify = s.verifyRestart.bind(s);
      s.verifyRestart = async (...args) => {
        if (during === 'refresh') owner.status = 'present';
        const verified = await verify(...args);
        if (during === 'admission') {
          owner.status = 'present';
          await f.publish('pty-1');
        }
        window.__verified = verified;
        return verified;
      };
      return [s.actions.restart, window.__restartOwner.restarts.restartAll()];
    }, during)).toEqual(['available', true]);
    await expect.poll(() => page.evaluate(() => window.__verified)).toBe(during === 'admission');
    await expect.poll(() => snapshot(page)).toMatchObject({ pending: 1, running: 0, restarted: 0 });
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await page.evaluate(() => window.__restartOwner.restarts.cancel(window.__originals[0].view.id));
    await cleanup(page);
  });
}

test('an Issue restart cannot use absence from a replaced authenticated session', async ({ page }) => {
  await stoppedIssue(page);
  expect(await page.evaluate(() => {
    const [s] = window.__originals;
    const verify = s.verifyRestart.bind(s);
    s.verifyRestart = async (...args) => {
      const verified = await verify(...args);
      const next = structuredClone(s.control.snapshot);
      next.presentationGeneration++;
      next.runnerSessionId = 'replacement';
      s.control.receive({ kind: 'snapshot', snapshot: next });
      window.__changedConnection = s.actions.restart;
      return verified;
    };
    return window.__restartOwner.restarts.restart(s.view.id);
  })).toBe(true);
  await expect.poll(() => snapshot(page)).toMatchObject({ pending: 0, unconfirmed: 1, restarted: 0 });
  expect(await page.evaluate(() => [window.__changedConnection, window.__nativeFixture.closed])).toEqual(['deferred', []]);
  await cleanup(page);
});

test('an Issue group starting during verification protects the Runner until cancellation', async ({ page }) => {
  await stoppedIssue(page);
  expect(await page.evaluate(() => {
    const [s] = window.__originals, { restarts } = window.__restartOwner;
    const before = restarts.state(s.view.id);
    const verify = s.verifyRestart.bind(s);
    s.verifyRestart = async (...args) => {
      const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
      control.activity = 'mixed';
      control.observation.issue_run_activity_groups = { active: 1, suspended: 13 };
      await f.publish('pty-1');
      const verified = await verify(...args);
      window.__issueVerified = verified;
      return verified;
    };
    return [before, restarts.restart(s.view.id)];
  })).toEqual(['ready', true]);
  await expect.poll(() => page.evaluate(() => window.__issueVerified)).toBe(false);
  await expect.poll(() => snapshot(page)).toMatchObject({ pending: 1, running: 0, restarted: 0 });
  await page.evaluate(() => window.__restartOwner.restarts.cancel(window.__originals[0].view.id));
  expect(await snapshot(page)).toMatchObject({ pending: 0, restarted: 0 });
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await cleanup(page);
});

test('Stopped recovery supersedes active lifecycle Work only for the supervised Task', async ({ page }) => {
  await owner(page, 1, { recoveryContexts: [] }, true);
  const result = await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const [session] = window.__originals, { control } = session;
    const f = window.__nativeFixture, native = f.sessions.get(control.sessionId);
    native.feature.config.current.run_mode = 'task-run';
    native.control.activity = 'suspended';
    Object.assign(native.control.observation.execution, { lifecycle_state: 'VALIDATING', owned_execution_alive: false,
      task_phase_active: false, task_authority_retained: true, recovery_supervision_active: true });
    await control.fresh();
    const work = terminalWork(1, 12, { run_mode: 'task-run', work_id: { kind: 'task', id: 'original' },
      started_event_id: 5, owner: 'task_lifecycle' });
    control.work.receive({ change: 'created', work });
    const sample = () => [control.work.observedActivity, control.work.hasExecution('task-run'), session.actions.restart];
    const before = sample();
    native.connectedRecovery = { runMode: 'task-run', disposition: 'incomplete', reference: {
      version: 1, family: 'task-run', repository_namespace: 'fixture', task_number: '1', task_workload_id: 'original' } };
    f.notify(control.sessionId, 'recovery.changed', f.connectedRecovery(native));
    const stopped = sample();
    native.control.activity = 'running';
    native.control.observation.execution.task_phase_active = true;
    await control.fresh();
    return [before, stopped, sample()];
  });
  const running = ['running', true, 'deferred'];
  expect(result).toEqual([running, ['attention', false, 'available'], running]);
  await cleanup(page);
});

test('detach does not revive an older allocation or release conflicting owner evidence', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const s = window.__originals[0], w = s.control.work;
    const issue = { run_mode: 'issue-run', owner: 'issue', work_id: { kind: 'issue', id: 'older' } };
    w.receive({ change: 'created', work: terminalWork(1, 1, { ...issue,
      state: 'succeeded', outcome: 'succeeded', terminal: true }) });
    const work = terminalWork(2, 3, { ...issue, owner: 'workload_detach', started_event_id: 2,
      work_id: { kind: 'issue', id: 'current' } });
    w.receive({ change: 'created', work });
    const prior = w.matchesAdmittedWork('issue-run', { family: 'issue-run', issue_run_id: 'older' });
    const allocated = w.latestLiveAllocation?.work_id?.id;
    w.receive({ change: 'updated', work: { ...work, owner: 'issue' } });
    return [prior, allocated ?? null, s.actions.assignment, s.actions.restart, s.actions.recoveryIdle,
      s.removalRisk, w.observedActivity, w.hasUnresolvedAttempts];
  })).toEqual([false, null, 'blocked', 'unverified', false, 'unknown', 'unknown', true]);
  await cleanup(page);
});

test('a pending fresh Issue submission survives later detached history', async ({ page }) => {
  await owner(page, 1, { workMode: 'dispatch' });
  expect(await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const [s] = window.__originals, w = s.control.work;
    const f = window.__nativeFixture.sessions.get(s.control.sessionId);
    f.feature.config.current.run_mode = 'issue-run';
    await s.control.fresh();
    const work = terminalWork(1, 1, { run_mode: 'issue-run', owner: 'workload_detach',
      work_id: { kind: 'issue', id: 'old' }, state: 'instruction_admitted', started_event_id: 0, execution_id: '' });
    w.receive({ change: 'created', work });
    const fresh = await w.submit('new Issue');
    w.receive({ change: 'updated', work: { ...work, event_id: 3 } });
    w.receive({ change: 'created', work: terminalWork(2, 4, { terminal: true, state: 'failed', outcome: 'failed' }) });
    return [fresh.issueFollowup, fresh.work.admission, w.hasUnresolvedAttempts, w.observedActivity,
      s.actions.assignment, s.actions.reuse(false), s.actions.restart, s.actions.recoveryIdle, s.removalRisk];
  })).toEqual([false, 'pending', true, 'running', 'blocked', false, 'unverified', false, 'unknown']);
  await cleanup(page);
});

test('unknown ownership survives newer detached and terminal records', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const s = window.__originals[0], w = s.control.work;
    const send = work => w.receive({ change: 'created', work });
    const detached = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'i' }, owner: 'workload_detach' };
    send(terminalWork(1, 1, { ...detached, state: 'unknown', outcome: 'unknown' }));
    send(terminalWork(2, 2, { ...detached, work_id: { kind: 'issue', id: 'other' } }));
    send(terminalWork(3, 3, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    return [s.actions.assignment, s.actions.reuse(false), s.actions.restart, s.actions.recoveryIdle,
      s.removalRisk, w.observedActivity, w.hasUnresolvedAttempts];
  })).toEqual(['blocked', false, 'unverified', false, 'unknown', 'unknown', true]);
  await cleanup(page);
});

const restartAll = page => openAppEntry(page, 'runner', 'restart-all');

const operationPanel = page => page.locator('.hub-operation-panel');

const operationToggle = page => operationPanel(page).locator('.operation-toggle');

const cleanup = page => page.evaluate(() => window.__restartOwner.dispose());

const context = { runMode: 'direct-run', disposition: 'completed', reference: { version: 1, family: 'direct-run',
  session_id: 'origin', generation_id: 'generation', thread_id: 'thread', resume_id: '', source_exec_run_id: 'exec' } };

for (const [scenario, counter, code] of [
  ['adopted', 'contextRestored'], ['incomplete history', 'contextRestored'], ['unavailable history', 'contextRestored'],
  ['mode only', 'restarted'], ['blocked', 'restorationFailed', 'RECOVERY_IN_USE'],
  ['uncertain', 'restorationUncertain', 'RECOVERY_RECEIPT_UNVERIFIED'],
]) {
  test(`global restart reports ${scenario} recovery separately from replacement launch`, async ({ page }) => {
    const exact = { ...context, history: scenario === 'incomplete history' ? 'incomplete' : scenario === 'unavailable history' ? null : 'displayed',
      observation: scenario === 'blocked' ? { ownership: 'in_use', disposition: 'in_use' } : undefined };
    await owner(page, 1, { recoveryContexts: [exact], recoveryResults: scenario === 'uncertain' ? { 'pty-2': 'partial' }
      : scenario === 'blocked' ? { 'pty-2': 'blocked' } : {} });
    await page.evaluate(({ exact, scenario }) => {
      const original = window.__nativeFixture.sessions.get('pty-1');
      original.feature.config.current.run_mode = exact.runMode;
      if (scenario !== 'mode only') original.connectedRecovery = exact;
      const fixture = window.__nativeFixture;
      fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(original));
    }, { exact, scenario });
    await expect.poll(() => page.evaluate(() => window.__originals[0].tab.recovery?.runMode)).toBe(exact.runMode);
    await page.evaluate(() => window.__restartOwner.restarts.restartAll());
    await expect.poll(async () => (await snapshot(page))[counter]).toBe(1);
    const batch = await snapshot(page);
    expect(batch).toMatchObject({ restarted: scenario === 'mode only' ? 1 : 0, pending: 0, running: 0, failed: 0 });
    expect(await page.evaluate(() => {
      const { items } = window.__restartOwner.restarts.snapshot;
      const [item] = items;
      return Object.isFrozen(items) && Object.isFrozen(item)
        && (!item.detail || Object.isFrozen(item.detail) && Object.isFrozen(item.detail.values));
    })).toBe(true);
    expect(batch.failures).toHaveLength(code ? 1 : 0);
    if (code) expect(batch.items).toEqual([{ ...batch.failures[0],
      globalRequest: 1,
      status: scenario === 'blocked' ? 'restoration-failed' : 'restoration-uncertain' }]);
    if (code) expect(batch.failures[0].detail).toMatchObject({
      key: scenario === 'blocked' ? 'restart.restorationFailed' : 'restart.restorationUncertain',
      values: { detail: { key: 'lifecycle.recovery', values: { code } } },
    });
    const replacement = await page.evaluate(() => {
      const original = window.__originals[0], next = window.__restartOwner.get(original.view.id);
      return { replaced: original !== next, status: next.view.status, canSubmit: next.view.canSubmit,
        history: next.control.recovery.history, code: next.control.recovery.code, retained: window.__restartOwner.failures.length };
    });
    expect(replacement).toMatchObject({ replaced: true, status: 'running', canSubmit: true, code, retained: 0 });
    if (scenario === 'incomplete history' || scenario === 'unavailable history')
      expect(replacement.history).toBe(scenario === 'incomplete history' ? 'incomplete' : 'unverified');
    if (counter === 'contextRestored')
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-2').recoveries.map(r => r.operation)))
        .toEqual(['recovery.recover']);
    await cleanup(page);
  });
}

test('global restart retains the replacement crash after a successful recovery receipt', async ({ page }) => {
  await owner(page, 1, { recoveryContexts: [context] });
  await page.evaluate(context => {
    const owner = window.__restartOwner, original = window.__originals[0], fixture = window.__nativeFixture;
    const session = fixture.sessions.get('pty-1');
    session.feature.config.current.run_mode = context.runMode;
    session.connectedRecovery = context;
    fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(session));
    const unsubscribe = owner.subscribe(() => {
      const replacement = owner.get(original.view.id);
      if (replacement === original || replacement.control.recovery.busy
        || replacement.control.recovery.outcome !== 'recovered') return;
      unsubscribe();
      fixture.exit('pty-2', 31, undefined, { error: 'Replacement failed after recovery receipt' });
    });
    owner.restarts.restartAll();
  }, context);
  await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
  expect((await snapshot(page)).contextRestored).toBe(0);
  const failure = await page.evaluate(() => {
    const id = window.__originals[0].view.id, replacement = window.__restartOwner.get(id);
    const tab = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.find(tab => tab.id === id);
    const termination = tab.incidents?.findLast(incident => incident.kind === 'termination');
    return { status: replacement.view.status, receipt: replacement.control.recovery.outcome, tab, termination };
  });
  expect(failure).toMatchObject({
    status: 'failed', receipt: 'recovered',
    tab: { manualRecoveryRequired: true, recovery: { reference: context.reference, runMode: context.runMode } },
    termination: {
      status: { key: 'lifecycle.terminationExitCode', values: { code: 31 } },
      text: expect.stringContaining('Replacement failed after recovery receipt'),
    },
  });
  await cleanup(page);
});

test('individual restart waits for authenticated replacement despite a dispatching diagnostic', async ({ page }) => {
  await owner(page, 1, { pendingStartups: ['pty-2'] });
  await page.evaluate(() => {
    const owner = window.__restartOwner, original = window.__originals[0];
    const unsubscribe = owner.subscribe(() => {
      const next = owner.get(original.view.id);
      if (next === original || next.view.status !== 'running') return;
      unsubscribe();
      next.view = { ...next.view, detail: { key: 'work.retained', values: { state: 'dispatching' } } };
    });
    owner.restarts.restart(original.view.id);
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.has('pty-2'))).toBe(true);
  expect(await snapshot(page)).toMatchObject({ running: 1, failed: 0 });
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, replacement = fixture.sessions.get('pty-2');
    replacement.control.state = 'ready';
    replacement.control.activity = 'running';
    replacement.control.observation.execution.owned_execution_alive = true;
    await fixture.publish('pty-2', true);
  });
  await expect.poll(snapshot.bind(null, page)).toMatchObject({ restarted: 1, running: 0, failed: 0, failures: [] });
  await cleanup(page);
});

test('runner removal terminates its process while connected recovery capture is pending', async ({ page }) => {
  await owner(page, 2, { recoveryContexts: [context] });
  const ids = await page.evaluate(exact => {
    const [original, neighbor] = window.__originals;
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'recovery.current'
        && !window.__releaseCapture) await new Promise(resolve => { window.__releaseCapture = resolve; });
      return invoke(command, args);
    };
    const fixture = window.__nativeFixture.sessions.get('pty-1');
    fixture.feature.config.current.run_mode = exact.runMode;
    fixture.connectedRecovery = exact;
    void original.control.recovery.refreshConnected();
    return [original.view.id, neighbor.view.id];
  }, context);
  await expect.poll(() => page.evaluate(() => !!window.__releaseCapture)).toBe(true);
  expect(await page.evaluate(id => [window.__originals[0].tab.recovery?.reference, window.__restartOwner.close(id)], ids[0])).toEqual([undefined, true]);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  expect(await page.evaluate(id => {
    window.__releaseCapture();
    return window.__restartOwner.get(id) === window.__originals[1];
  }, ids[1])).toBe(true);
  await cleanup(page);
});

test('global restart operation overlay preserves workspace geometry and retains ordered problems', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page);
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { RunnerRestarts } = await import('/src/hub/RunnerRestarts.ts');
    const add = RunnerSessions.prototype.add;
    RunnerSessions.prototype.add = function (...args) {
      const result = add.apply(this, args);
      window.__visibleRunner = result.session;
      return result;
    };
    const request = RunnerRestarts.prototype.request;
    RunnerRestarts.prototype.request = function (_targets, globalRequest) {
      window.__restartOwner = { restarts: this };
      const target = (id, name, restart, ready = () => true) => ({ id, name, restart, ready });
      window.__appendPending = (global, ...names) => request.call(this, names.map(name =>
        target(name, name, async () => 'restarted', () => false)), global);
      const held = target('held', 'Held restart', () => new Promise(resolve => { window.__settleRestart = resolve; }));
      return request.call(this, this.snapshot.batch ? [held] : [
        target('problem', 'Same Runner name', async () => { throw new Error('Fixture restart failed'); }),
        target('uncertain', 'Same Runner name', async () => ({
          state: 'restoration-uncertain', detail: 'Fixture restoration unconfirmed',
        })),
        held,
        target('waiting', 'Awaiting restart for a Runner with a very long target name', async () => 'restarted', () => false),
        target('removed', 'Removed Runner', async () => 'removed'),
      ], globalRequest);
    };
  });
  await create(page);
  const panel = operationPanel(page), toggle = operationToggle(page);
  const top = panel.locator('.operation-list > li');
  const global = top.first();
  const disclosure = global.locator('.operation-group-row');
  const rows = global.locator('.operation-children > li');
  const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await composer.fill('Retained draft');
  await page.evaluate(() => {
    const fixture = window.__nativeFixture, session = window.__visibleRunner;
    fixture.emit(session.control.sessionId, Array.from({ length: 90 }, (_, row) => 'History ' + row + '\r\n').join(''));
  });
  await expect(page.locator('.terminal-host')).toContainText('History 89');
  await page.evaluate(() => window.__visibleRunner.terminal.scrollLines(-10));
  await expect(page.locator('.terminal-host')).not.toContainText('History 89');
  await page.evaluate(() => {
    window.__overlayResizeRequests = [];
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => {
      if (command === 'pty_resize') window.__overlayResizeRequests.push(args);
      return invoke(command, args);
    };
  });
  const geometry = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const terminal = window.__visibleRunner.terminal, buffer = terminal.buffer.active;
    const rects = ['.workspace', '.output', '.terminal-host', '.xterm-screen',
      '.runner-quick-settings', '.composer-area'].map(selector =>
      document.querySelector(selector).getBoundingClientRect().toJSON());
    return { rects, size: [terminal.cols, terminal.rows], scroll: [buffer.viewportY, buffer.baseY],
      resizes: window.__overlayResizeRequests };
  });

  await expect(panel).toHaveCount(0);
  const baseline = await geometry();
  expect(baseline.scroll[0]).toBeLessThan(baseline.scroll[1]);
  expect(baseline.resizes).toEqual([]);
  await restartAll(page);
  await expect(top).toHaveCount(1);
  await expect(top).toHaveAttribute('data-operation-id', 'restart:global:1');
  await restartAll(page);
  await expect(top).toHaveCount(1);
  await expect(rows.locator('.operation-target')).toHaveText([
    'Same Runner name', 'Same Runner name', 'Held restart', 'Awaiting restart for a Runner with a very long target name', 'Removed Runner',
  ]);
  await expect(panel).toHaveCSS('width', '32px');
  await expect(toggle).toHaveAccessibleName('Expand operations. Operations (1). Problems (1)');
  await expect(panel.locator('.operation-count')).toHaveText('1');
  await expect(panel.locator('.operation-problems').first()).toHaveText('!1');
  await expect(panel.locator('.operation-problems').first()).toBeVisible();
  await expect(rows.first()).toBeHidden();
  await page.evaluate(() => window.__appendPending(false, 'Added while collapsed'));
  await expect(panel.locator('.operation-count')).toHaveText('2');
  await expect(top.last().locator('.operation-target')).toHaveText('Added while collapsed');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => window.__restartOwner.restarts.cancel('Added while collapsed'));
  await toggle.click();
  await expect(disclosure).toHaveAccessibleName(/Restart all Runners\. 3 \/ 5 completed/);
  await disclosure.click();
  await expect(rows.locator('.operation-name')).toHaveText(Array(5).fill('Runner restart'));
  expect(await rows.locator('.operation-icon').evaluateAll(icons => icons.map(icon => icon.getAttribute('aria-label')))).toEqual([
    'Restart failed', 'Restoration unconfirmed', 'Running', 'Pending', 'Runner removed',
  ]);
  await expect(panel.locator('[data-status="problem"] .operation-icon').first()).toHaveText('⚠');
  const runningIcon = global.locator('.operation-children > [data-status="running"] .operation-icon');
  expect(await runningIcon.evaluate(icon => getComputedStyle(icon, '::before').animationName)).toBe('operation-spin');
  const pending = panel.locator('[data-status="pending"] .operation-row').first();
  expect(await pending.locator('.operation-icon').evaluate(icon =>
    getComputedStyle(icon, '::after').borderLeftStyle)).toBe('solid');
  expect(await pending.evaluate(node => Array.from(node.children, child => child.className)))
    .toEqual(['operation-icon', 'operation-name', 'operation-target', 'operation-outcome']);
  const target = pending.locator('.operation-target');
  await expect(target).toHaveCSS('text-overflow', 'ellipsis');
  expect(await target.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await pending.press('Enter');
  await expect(rows.nth(3).locator('.operation-full-target')).toHaveText(await target.textContent());
  await expect(rows.nth(3).locator('.operation-state')).toHaveText('Pending');
  await pending.press('Escape');
  await expect(pending).toBeFocused();
  await expect(pending).toHaveAttribute('aria-expanded', 'false');

  const list = panel.locator('.operation-list');
  await list.evaluate(node => { node.style.maxHeight = '70px'; node.scrollTop = 30; });
  const scrollTop = await list.evaluate(node => node.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);
  const idsBeforeAppend = await rows.evaluateAll(nodes => nodes.map(row => row.dataset.operationId));
  await page.evaluate(() => window.__appendPending(true, 'problem', 'uncertain'));
  await expect(top).toHaveCount(2);
  await expect(top.last().locator('.operation-children .operation-target')).toHaveText(['problem', 'uncertain']);
  await expect(top.locator('.operation-group-row .operation-target')).toHaveText(['3 / 5', '0 / 2']);
  expect(await rows.evaluateAll(nodes => nodes.map(row => row.dataset.operationId))).toEqual(idsBeforeAppend);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(pending).toBeFocused();
  expect(await list.evaluate(node => node.scrollTop)).toBe(scrollTop);
  await page.evaluate(() => {
    window.__restartOwner.restarts.cancel('problem');
    window.__restartOwner.restarts.cancel('uncertain');
  });
  await list.evaluate(node => { node.style.maxHeight = ''; });
  await expect(page.locator('[data-sidebar-group="restart"]')).toHaveCount(0);
  await expect(panel).toHaveCSS('position', 'absolute');
  await expect(panel).toHaveCSS('width', '240px');
  const panelBounds = await panel.boundingBox(), workspaceBounds = await page.locator('.workspace').boundingBox();
  expect(panelBounds.x + panelBounds.width).toBe(workspaceBounds.x + workspaceBounds.width);
  expect(await geometry()).toEqual(baseline);

  await toggle.click();
  await expect(panel).toHaveCSS('width', '32px');
  await expect(toggle).toHaveAccessibleName('Expand operations. Operations (1). Problems (1)');
  await expect(panel.locator('.operation-count')).toHaveText('1');
  await expect(panel.locator('.operation-problems').first()).toBeVisible();
  await expect(rows.first()).toBeHidden();
  expect(await geometry()).toEqual(baseline);
  await toggle.click();
  await composer.click({ position: { x: 16, y: 12 } });
  await expect(composer).toBeFocused();
  expect(await geometry()).toEqual(baseline);

  await page.evaluate(() => window.__restartOwner.restarts.cancel('waiting'));
  await expect(disclosure.locator('.operation-target')).toHaveText('4 / 5');
  await page.evaluate(() => window.__settleRestart('context-restored'));
  await expect(disclosure.locator('.operation-target')).toHaveText('5 / 5');
  await expect(rows.nth(2).locator('.operation-outcome')).toHaveText('Context restored');
  expect(await geometry()).toEqual(baseline);

  const firstLog = global.locator('.operation-children > [data-status="problem"] > .operation-row').first();
  const detail = global.locator('.operation-children .operation-detail');
  await firstLog.click();
  await expect(detail.locator('pre')).toContainText('Fixture restart failed');
  await detail.getByRole('button', { name: 'Close log' }).press('Escape');
  await expect(firstLog).toBeFocused();
  await expect(detail).toHaveCount(0);
  await firstLog.click();
  expect(await geometry()).toEqual(baseline);
  await composer.click({ position: { x: 16, y: 12 } });
  await expect(composer).toBeFocused();
  await detail.getByRole('button', { name: 'Close log' }).click();
  await expect(firstLog).toBeFocused();

  const { batch } = await snapshot(page);
  await restartAll(page);
  await expect(top).toHaveCount(2);
  expect((await snapshot(page)).batch).toBe(batch + 1);
  expect(await rows.evaluateAll(nodes => nodes.map(row => row.dataset.operationId))).toEqual(idsBeforeAppend);
  await toggle.click();
  await page.locator('.single-entry').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.runner-row .nav-row').click();
  await expect(composer).toHaveValue('Retained draft');
  await toggle.click();
  await rows.nth(1).locator('.operation-row').click();
  await expect(rows.nth(1).locator('pre')).toHaveText('Fixture restoration unconfirmed');
  await global.getByRole('button', { name: 'Remove from list' }).click();
  await expect(toggle).toBeFocused();
  await expect(top).toHaveCount(1);
  await expect(top.first().locator('.operation-children .operation-outcome')).toHaveText('Running');
  await page.evaluate(() => window.__settleRestart('restarted'));
  await expect(panel).toHaveCount(0);
  expect(await geometry()).toEqual(baseline);
  await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toBeFocused();
  await restartAll(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => window.__settleRestart('restarted'));
  await expect(panel).toHaveCount(0);
});

async function replacement(page, path, mode = 'connecting') {
  await owner(page, path === 'speculative' ? 0 : 1);
  if (path === 'speculative') {
    await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  }
  await page.evaluate(mode => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke, fixture = window.__nativeFixture;
    native.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'pty_open' && result === 'pty-2') {
        const { control } = fixture.sessions.get(result);
        control.state = mode === 'post-open' ? 'connecting' : mode;
        if (mode === 'post-open') setTimeout(() => {
          control.state = 'disconnected';
          control.detail = 'replacement initialization failed';
          void fixture.publish(result);
        }, 50);
      }
      return result;
    };
    window.__restartOwner.restarts.restartAll();
  }, mode);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
}

const replacementObserved = page => page.evaluate(() => window.__nativeFixture.observed.has('pty-2'));

const releaseReplacement = () => {
  const fixture = window.__nativeFixture;
  fixture.sessions.get('pty-2').control.state = 'ready';
  return fixture.publish('pty-2');
};

test('global restart unchanged eligible pending target cannot feed its own microtask loop', async ({ page }) => {
  await owner(page, 0);
  const result = await page.evaluate(async () => {
    const { RunnerRestarts } = await import('/src/hub/RunnerRestarts.ts');
    let calls = 0, ready = true;
    const r = new RunnerRestarts(() => r.observe());
    r.request([{ id: 'eligible', name: 'eligible', ready: () => ready, revalidation: () => 'unchanged', restart: async () => {
      if (++calls === 8) r.dispose(); // Bound the regression probe even on the broken scheduler.
      return 'pending';
    } }]);
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    await flush();
    for (let i = 0; i < 20; i++) r.observe();
    await flush(); const unchanged = calls;
    ready = false; r.observe(); await flush();
    ready = true; r.observe(); await flush();
    r.dispose(); return { unchanged, transitioned: calls };
  });
  expect(result).toEqual({ unchanged: 1, transitioned: 2 });
  await cleanup(page);
});

for (const path of ['visible', 'speculative']) {
  test(`global restart ${path} replacement awaits authenticated readiness after PTY open`, async ({ page }) => {
    await replacement(page, path);
    await expect.poll(() => replacementObserved(page)).toBe(true);
    expect((await snapshot(page)).restarted).toBe(0);
    expect((await snapshot(page)).running).toBe(1);
    expect(await page.evaluate(() => window.__restartOwner.restarts.restartAll())).toBe(true);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    await page.evaluate(releaseReplacement);
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    await cleanup(page);
  });
}

test('standby startup observation waits for the native open identity before evaluating buffered evidence', async ({ page }) => {
  await owner(page, 0);
  await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  await page.clock.install();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      const id = await invoke(command, args);
      if (command === 'pty_open' && id === 'pty-2')
        await new Promise(resolve => { window.bindReplacement = resolve; });
      return id;
    };
    window.__restartOwner.restarts.restartAll('standby');
  });
  await expect.poll(() => replacementObserved(page)).toBe(true);
  await page.clock.fastForward(41000);
  await page.evaluate(() => window.bindReplacement());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

test('authenticated standby restart completes while assignment awaits account setup', async ({ page }) => {
  await replacement(page, 'speculative');
  await expect.poll(() => replacementObserved(page)).toBe(true);
  await page.evaluate(() => {
    window.__nativeFixture.sessions.get('pty-2').control.observation.attention.account_setup_required = true;
  });
  await page.evaluate(releaseReplacement);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('unavailable');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-2').control.observation.attention.account_setup_required = false;
    await f.publish('pty-2', true);
  });
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

async function answerWarning(page, accepted) {
  await expect.poll(() => page.evaluate(() => !!window.__restartOwner.restarts.warning)).toBe(true);
  await page.evaluate(accepted => window.__restartOwner.restarts.warning.answer(accepted), accepted);
}

for (const kind of ['finalize', 'settle']) {
  test(`global restart waits for ${kind} through partial observation, publication and coverage repair`, async ({ page }) => {
    await owner(page);
    const sample = phase => page.evaluate(async ({ kind, phase }) => {
      const f = window.__nativeFixture, native = f.sessions.get('pty-1'), c = native.control;
      const s = window.__originals[0];
      const op = { operation_id: kind + '-1', kind, outcome: 'pending' };
      if (phase === 'start') {
        window.__full = c.observation;
        c.observation = null;
        c.activity = 'running';
        c.task_operations = [op];
      } else {
        c.activity = 'idle';
        c.observation = window.__full;
        c.observation.task_operations = phase === 'restored' ? [] : [phase === 'publication'
          ? { ...op, published_revision: 'rev', delegated_settlement: kind === 'finalize' } : op];
        native.incomplete = phase === 'gap';
        native.subscription = native.incomplete ? null : phase === 'restored' ? 2 : 1;
      }
      await f.publish('pty-1');
      if (phase === 'start') window.__restartOwner.restarts.restartAll();
      return s.actions.restart;
    }, { kind, phase });
    for (const phase of ['start', 'between', 'publication', 'gap']) {
      expect(await sample(phase)).toBe('deferred');
      expect((await snapshot(page)).pending).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    }
    await sample('restored');
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    await cleanup(page);
  });
}

test('restart distinguishes command reasons, receipts, and authoritative operation events', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const [s] = window.__originals, f = window.__nativeFixture, id = s.control.sessionId;
    const c = f.sessions.get(id).control;
    c.results.push({ id: 120, command: '/settle', state: 'queued', phase: 'queued' });
    const command = { id: 'restart', text: '/restart', aliases: [], children: [], visible: true,
      enabled: false, disabled_reason: 'Requires launch owner' };
    c.observation.commands = [command];
    await f.publish(id);
    const queued = s.actions.restart;
    command.disabled_reason = '/restart requires no live Runner-owned execution';
    await f.publish(id);
    const alive = s.actions.restart;
    command.enabled = true;
    c.activity = 'attention';
    c.observation.attention.foreground_interaction_active = true;
    await f.publish(id);
    const operation = { kind: 'settle', operation_id: 'independent', outcome: 'pending' };
    f.notify(id, 'work.operation.changed', { operation });
    const selecting = s.tabView.activity;
    f.notify(id, 'work.operation.changed', { operation: { ...operation, outcome: 'cancelled' } });
    c.activity = 'idle';
    c.observation.attention.foreground_interaction_active = false;
    c.results[0] = { id: 120, command: '/settle', state: 'accepted', phase: 'completed' };
    await f.publish(id);
    const cancelled = s.actions.restart;
    f.notify(id, 'work.operation.changed', { operation: { ...operation, operation_id: 'new', published_revision: 'rev' } });
    const published = [s.actions.restart, s.tabView.activity];
    f.notify(id, 'work.operation.changed', { operation: { ...operation, operation_id: 'new', outcome: 'succeeded' } });
    return [queued, alive, selecting, cancelled, published, s.actions.restart];
  })).toEqual(['available', 'deferred', 'attention', 'available', ['deferred', 'running'], 'available']);
  await cleanup(page);
});

test('active Work protects a partial unknown view through detach uncertainty and stale IPC', async ({ page }) => {
  await owner(page);
  expect(await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const [s] = window.__originals, f = window.__nativeFixture, id = s.control.sessionId;
    const before = structuredClone(s.control.snapshot);
    const current = { ...before, activity: 'unknown', observation: undefined, observationCurrent: false,
      deliverySerial: 20, observationSerial: before.observationSerial + 1 };
    s.control.receive({ kind: 'snapshot', snapshot: current });
    s.control.receive({ kind: 'snapshot', snapshot: { ...before, deliverySerial: 19,
      observationSerial: current.observationSerial } });
    const activity = s.tabView.activity;
    s.control.detachments.detachPending = true;
    const work = terminalWork(1, 4);
    f.sessions.get(id).feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'created', work });
    const decision = s.actions.restart;
    window.__restartOwner.restarts.restart(s.view.id);
    return [activity, decision];
  })).toEqual(['unknown', 'deferred']);
  await expect.poll(() => snapshot(page)).toMatchObject({ running: 0, pending: 1 });
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await cleanup(page);
});

test('warning confirmation cannot interrupt newly covered partial activity', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.unverified = true;
    await f.publish('pty-1');
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => !!window.__restartOwner.restarts.warning)).toBe(true);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get('pty-1').control, { observation: null, activity: 'running' });
    await f.publish('pty-1');
  });
  await answerWarning(page, true);
  await expect.poll(() => snapshot(page)).toMatchObject({ running: 0, pending: 1 });
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await cleanup(page);
});

test('global restart warns on missing observation coverage and respects cancellation', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.unverified = true;
    await f.publish('pty-1');
    window.__restartOwner.restarts.restartAll();
  });
  await answerWarning(page, false);
  await expect.poll(() => snapshot(page)).toMatchObject({ running: 0, pending: 0 });
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.unverified = false;
    await f.publish('pty-1');
  });
  expect((await snapshot(page)).items[0].status).toBe('cancelled');
  await page.evaluate(() => window.__restartOwner.restarts.restartAll());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await cleanup(page);
});

for (const fault of ['work.list', 'transient']) {
  test(`global restart bounds ${fault} revalidation and requires renewed authority`, async ({ page }) => {
    await owner(page);
    await page.evaluate(fault => {
      const s = window.__originals[0], verify = s.verifyRestart.bind(s);
      s.control.work.suspendDiscovery();
      window.__verificationCount = 0; window.__inspectionFailed = true;
      s.verifyRestart = async () => {
        window.__verificationCount++;
        if (fault === 'work.list') s.control.work.coverageChanged(true);
        if (fault === 'transient' && window.__inspectionFailed) throw new Error('transient verification');
        return verify();
      };
      const fixture = window.__nativeFixture.sessions.get('pty-1').feature, submit = fixture.submit.bind(fixture);
      fixture.submit = async request => {
        const admission = await submit(request);
        if (window.__inspectionFailed && fault === 'work.list' && request.operation === fault)
          Object.assign(fixture.features.results.find(r => r.id === admission.id),
            { state: 'failure', phase: 'completed', reply: null, code: 'INSPECTION_UNAVAILABLE' });
        return admission;
      };
      window.__restartOwner.restarts.restartAll();
    }, fault);
    await answerWarning(page, false);
    await expect.poll(async () => (await snapshot(page)).items[0].status).toBe('cancelled');
    await page.waitForTimeout(1800);
    expect(await page.evaluate(() => window.__verificationCount)).toBe(1);
    expect((await snapshot(page)).pending).toBe(0);
    expect(await page.evaluate(() => window.__originals[0].restartReady)).toBe(fault !== 'work.list');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await page.evaluate(async fault => {
      window.__inspectionFailed = false;
      if (fault === 'work.list') await window.__originals[0].control.work.refreshInventory();
      window.__restartOwner.restarts.restartAll();
      window.__restartOwner.restarts.restartAll();
    }, fault);
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect(await page.evaluate(() => window.__verificationCount)).toBe(2);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    await cleanup(page);
  });
}

for (const path of ['visible', 'speculative']) {
  for (const failure of ['disconnected', 'post-open']) {
    test(`global restart ${path} replacement is unconfirmed after ${failure} disconnect`, async ({ page }) => {
      await replacement(page, path, failure);
      await expect.poll(async () => (await snapshot(page)).unconfirmed).toBe(1);
      expect((await snapshot(page)).restarted).toBe(0);
      // Background replacements settle owned cleanup while retaining diagnostics for inspection.
      expect(await page.evaluate(() => window.__nativeFixture.closed))
        .toEqual(path === 'visible' ? ['pty-1'] : ['pty-1', 'pty-2']);
      expect(await page.evaluate(path => {
        const o = window.__restartOwner, original = window.__originals[0];
        return path === 'visible' ? o.get(original.view.id)?.terminal === original.terminal
          : o.failures.length === 0 && !!o.restarts.snapshot.failures[0]?.detail;
      }, path)).toBe(true);
      await cleanup(page);
    });
  }
}

test('global restart settles an original Runner that disconnects during verification', async ({ page }) => {
  await owner(page);
  await page.evaluate(() => {
    const [s] = window.__originals, fixture = window.__nativeFixture;
    const fresh = s.control.fresh.bind(s.control);
    s.control.fresh = async (...args) => {
      const ready = await fresh(...args);
      fixture.sessions.get('pty-1').control.state = 'disconnected';
      await fixture.publish('pty-1');
      return ready;
    };
    window.__restartOwner.restarts.restartAll();
  });
  await answerWarning(page, true);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

test('global restart unresolved native inventory stays single flight and the UI stays responsive', async ({ page }) => {
  await owner(page);
  await page.evaluate(() => {
    window.__inventoryRequests = 0;
    const [session] = window.__originals, verify = session.verifyRestart.bind(session);
    session.control.work.suspendDiscovery();
    session.verifyRestart = blocked => {
      session.control.work.coverageChanged(true);
      return verify(blocked);
    };
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'work.list') {
        window.__inventoryRequests++;
        await new Promise(resolve => { window.__releaseInventory = resolve; });
      }
      return invoke(command, args);
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => window.__inventoryRequests)).toBe(1);
  await page.waitForTimeout(1800);
  expect(await page.evaluate(() => [window.__inventoryRequests, window.__restartOwner.restarts.restartAll()])).toEqual([1, true]);
  expect((await snapshot(page)).running).toBe(1);
  await page.evaluate(() => window.__releaseInventory());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  await cleanup(page);
});

test('global restart admits all ready targets and isolates replacement failure across repeated requests', async ({ page }) => {
  await owner(page, 3);
  await page.evaluate(() => {
    window.__releases = [];
    for (const [index, session] of window.__originals.entries()) {
      const verify = session.verifyRestart.bind(session);
      session.verifyRestart = async () => {
        session.verifyRestart = verify;
        await new Promise(resolve => { window.__releases.push({ index, resolve }); });
        return verify();
      };
    }
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status)).toEqual(['running', 'running', 'running']);
  await page.evaluate(async () => {
    const owner = window.__restartOwner;
    const { session, launched } = owner.create('/fixture/install');
    window.__additionalRunner = session.view.id;
    await launched;
    await session.control.fresh();
    await session.references.verifyAssignment();
  });
  await expect.poll(() => page.evaluate(() => window.__restartOwner.restarts.state(window.__additionalRunner))).toBe('ready');
  await page.evaluate(() => {
    const owner = window.__restartOwner;
    owner.restarts.restartAll();
    owner.restarts.restartAll();
  });
  expect(await page.evaluate(() => window.__releases.map(item => item.index))).toEqual([0, 1, 2]);
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['running', 'running', 'running', 'restarted']);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => {
      if (command === 'pty_close' && args.id === 'pty-1') {
        native.invoke = invoke;
        throw { code: 'termination-failed', detail: 'Fixture close failed' };
      }
      return invoke(command, args);
    };
    window.__releases[0].resolve();
  });
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['failed', 'running', 'running', 'restarted']);
  const failure = (await snapshot(page)).items[0];
  expect(failure.detail).toEqual({ key: 'restart.cleanupFailed' });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { restarts } = window.__restartOwner;
    f.sessions.get('pty-5').control.observation.execution.owned_execution_alive = true;
    await f.publish('pty-5');
    restarts.restart(window.__additionalRunner);
    restarts.restartAll();
    window.__releases.slice(1).forEach(item => item.resolve());
  });
  await answerWarning(page, true);
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['failed', 'restarted', 'restarted', 'restarted', 'pending', 'restarted']);
  const { items } = await snapshot(page);
  expect(items[0]).toEqual(failure);
  expect(items.map(item => item.globalRequest)).toEqual([1, 1, 1, 2, undefined, 3]);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-5').control.observation.execution.owned_execution_alive = false;
    await f.publish('pty-5');
  });
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(5);
  expect(await page.evaluate(() => [window.__releases.map(item => item.index), [...window.__nativeFixture.closed].sort(),
    window.__nativeFixture.count()])).toEqual([[0, 1, 2], ['pty-1', 'pty-2', 'pty-3', 'pty-4', 'pty-5'], 9]);
  await cleanup(page);
});

test('repeated global restart reserves new Work and readmits cancelled targets', async ({ page }) => {
  await owner(page, 3);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    for (const id of ['pty-2', 'pty-3']) {
      f.sessions.get(id).control.observation.execution.owned_execution_alive = true;
      await f.publish(id);
    }
    window.__restartOwner.restarts.restartAll();
  });
  const states = async () => (await snapshot(page)).items.map(item => item.status);
  await expect.poll(states).toEqual(['restarted', 'pending', 'pending']);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { restarts } = window.__restartOwner;
    f.sessions.get('pty-4').control.observation.execution.owned_execution_alive = true;
    await f.publish('pty-4');
    restarts.cancel(window.__originals[2].view.id);
    restarts.restartAll();
    restarts.restartAll();
  });
  await expect.poll(states).toEqual(['restarted', 'pending', 'cancelled', 'pending', 'pending']);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

test('individual and global restart share reservations and cancel only the exact pending tab', async ({ page }) => {
  await owner(page, 3);
  await page.evaluate(async () => {
    const [first, second, third] = window.__originals, owner = window.__restartOwner;
    const f = window.__nativeFixture;
    for (const session of [first, second, third]) session.rename('Same display name');
    for (const id of ['pty-2', 'pty-3']) {
      f.sessions.get(id).control.observation.execution.owned_execution_alive = true;
      await f.publish(id);
    }
    owner.restarts.restart(second.view.id);
    owner.restarts.restart(first.view.id);
    owner.restarts.restartAll();
  });
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['pending', 'restarted', 'pending']);
  expect(await page.evaluate(async () => {
    const [first, second, third] = window.__originals, owner = window.__restartOwner;
    const f = window.__nativeFixture;
    const cancelled = owner.restarts.cancel(third.view.id);
    const otherStillPending = owner.restarts.state(second.view.id) === 'pending';
    for (const id of ['pty-2', 'pty-3']) {
      f.sessions.get(id).control.observation.execution.owned_execution_alive = false;
      await f.publish(id);
    }
    return [cancelled, otherStillPending, owner.get(first.view.id) !== first];
  })).toEqual([true, true, true]);
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['restarted', 'restarted', 'cancelled']);
  expect(await page.evaluate(() => window.__nativeFixture.closed.sort())).toEqual(['pty-1', 'pty-2']);
  await cleanup(page);
});

test('global restart asks once for unknown inventory and never replays the request', async ({ page }) => {
  await owner(page);
  await page.evaluate(() => {
    window.__inventoryRequests = 0; window.__inspectionFailed = true;
    const work = window.__originals[0].control.work;
    work.suspendDiscovery();
    work.coverageChanged(true);
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'work.list') {
        window.__inventoryRequests++;
        if (window.__inspectionFailed) throw new Error('unknown native admission');
      }
      return invoke(command, args);
    };
    return work.refreshInventory().catch(() => {}).then(() => window.__restartOwner.restarts.restartAll());
  });
  await expect.poll(() => page.evaluate(() => !!window.__restartOwner.restarts.warning)).toBe(true);
  await page.evaluate(() => window.__restartOwner.restarts.restartAll());
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await answerWarning(page, true);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(() => window.__inventoryRequests)).toBe(2);
  await cleanup(page);
});

for (const path of ['visible', 'speculative']) {
  test(`global restart ${path} pending replacement is revoked by shutdown`, async ({ page }) => {
    await replacement(page, path);
    await expect.poll(() => replacementObserved(page)).toBe(true);
    await cleanup(page);
    expect((await snapshot(page)).restarted).toBe(0);
    expect((await snapshot(page)).removed).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  });
}

for (const path of ['visible', 'speculative']) {
  test(`global restart ${path} replacement revocation cannot report delayed success`, async ({ page }) => {
    await replacement(page, path);
    await expect.poll(() => replacementObserved(page)).toBe(true);
    await page.evaluate(path => {
      const o = window.__restartOwner;
      if (path === 'visible') o.close(window.__originals[0].view.id);
      else o.setInstallation(null);
    }, path);
    await page.evaluate(releaseReplacement);
    await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
    expect((await snapshot(page)).restarted).toBe(0);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    expect(await page.evaluate(() => [...window.__nativeFixture.closed])).toEqual(['pty-1', 'pty-2']);
    await cleanup(page);
  });
}

test('revoked spare restart leaves failed cleanup with the installation change and can reconcile', async ({ page }) => {
  await owner(page, 0);
  await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => {
      if (command !== 'pty_close' || args.id !== 'pty-1') return invoke(command, args);
      window.__closeAttempts = (window.__closeAttempts ?? 0) + 1;
      if (window.__closeAttempts > 1) return Promise.reject(new Error('stale extra close'));
      return new Promise((_, reject) => { window.__failClose = () => reject(new Error('native cleanup unavailable')); });
    };
    window.__restoreInvoke = () => { native.invoke = invoke; };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => window.__closeAttempts)).toBe(1);
  await page.evaluate(() => {
    window.__restartOwner.setInstallation({ root: '/fixture/other', python: '/fixture/python' });
    window.__failClose();
  });
  await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
  expect(await page.evaluate(() => window.__closeAttempts)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__restartOwner.failures.length)).toBe(1);
  await page.evaluate(() => {
    const o = window.__restartOwner;
    window.__restoreInvoke();
    o.retryFailure(o.failures[0].id);
  });
  await expect.poll(() => page.evaluate(() => window.__restartOwner.failures.length)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  await cleanup(page);
});

test('global restart excludes closed Runners and replaces visible and prepared Runners', async ({ page }) => {
  await owner(page, 3, {}, true);
  await page.evaluate(async () => {
    const o = window.__restartOwner, [a, , closing] = window.__originals;
    a.rename('Kept name');
    a.setDraft('safe unsent Hub draft');
    await a.quick.change({ model: { id: 'm2', reasoning_effort: 'high' } });
    window.__beforeTabs = o.getSnapshot().map(s => ({ id: s.id, name: s.name, createdOrder: s.createdOrder }));
    window.__closedRunner = closing.control.sessionId;
    o.close(closing.view.id);
  });
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  await expect.poll(() => page.evaluate(() =>
    window.__nativeFixture.closed.includes(window.__closedRunner))).toBe(true);
  await page.evaluate(() => {
    window.__beforeDefaults = structuredClone(window.__restartOwner.get(window.__beforeTabs[0].id).hubSelections.defaults);
  });
  expect(await page.evaluate(() => [window.__restartOwner.restarts.restartAll(), window.__restartOwner.restarts.restartAll()])).toEqual([true, true]);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(3);
  expect((await snapshot(page)).total).toBe(3);
  const result = await page.evaluate(() => {
    const o = window.__restartOwner, f = window.__nativeFixture;
    return { tabs: o.getSnapshot().map(s => ({ id: s.id, name: s.name, createdOrder: s.createdOrder })),
      before: window.__beforeTabs.slice(0, 2), defaults: o.get(window.__beforeTabs[0].id).hubSelections.defaults,
      beforeDefaults: window.__beforeDefaults, draft: o.get(window.__beforeTabs[0].id).view.draft,
      count: f.count(), closed: f.closed, spare: o.poolSnapshot.state,
      persisted: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.map(t => t.id) };
  });
  expect(result.tabs).toEqual(result.before);
  expect(result.defaults).toEqual(result.beforeDefaults);
  expect(result.draft).toBe('safe unsent Hub draft');
  expect(result.persisted).toEqual(result.tabs.map(t => t.id));
  expect(result.count).toBe(7); expect(new Set(result.closed).size).toBe(4);
  expect([...result.closed].sort()).toEqual(['pty-1', 'pty-2', 'pty-3', 'pty-4']);
  await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
  const reused = await page.evaluate(async () => {
    const o = window.__restartOwner, allocated = o.allocation.allocate('/fixture/install');
    const native = allocated.session.control.sessionId;
    await allocated.launched;
    return { native, count: window.__nativeFixture.count(), tabs: o.getSnapshot().length };
  });
  expect(reused.count).toBe(8); expect(reused.tabs).toBe(3);
  expect(['pty-5', 'pty-6', 'pty-7']).toContain(reused.native);
  await cleanup(page);
  expect(await page.evaluate(() => [...new Set(window.__nativeFixture.closed)].length)).toBe(8);
});

test('standby replacement keeps only its own unresolved process until retry', async ({ page }) => {
  await replacement(page, 'speculative');
  await expect.poll(() => replacementObserved(page)).toBe(true);
  await page.evaluate(async () => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke, f = window.__nativeFixture;
    native.invoke = (command, args) => {
      if (command !== 'pty_close' || args.id !== 'pty-2') return invoke(command, args);
      native.invoke = invoke;
      throw { code: 'termination-failed', detail: 'descendants still active' };
    };
    Object.assign(f.sessions.get('pty-2').control, { state: 'disconnected', detail: 'startup disconnected' });
    await f.publish('pty-2');
  });
  await expect.poll(async () => (await snapshot(page)).unconfirmed).toBe(1);
  const before = await snapshot(page);
  expect(JSON.stringify(before.items)).toContain('startup disconnected');
  expect(await page.evaluate(() => window.__restartOwner.failures.map(row =>
    window.__restartOwner.getFailure(row.id).control.sessionId))).toEqual(['pty-2']);
  await page.evaluate(() => window.__restartOwner.retryFailure(window.__restartOwner.failures[0].id));
  await expect.poll(() => page.evaluate(() => window.__restartOwner.failures.length)).toBe(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1', 'pty-2']);
  expect((await snapshot(page)).items).toEqual(before.items);
  await cleanup(page);
});

for (const failure of ['cleanup', 'launch', 'post-open']) {
  test(`global restart speculative owner retains only unresolved cleanup after ${failure}`, async ({ page }) => {
    await owner(page, 0);
    await page.evaluate(() => {
      window.__restartEvents = [];
      window.__restartOwner.subscribeLifecycle(event => window.__restartEvents.push(event.operation));
    });
    await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    await page.evaluate(failure => {
      window.__nativeFixture.emit('pty-1', 'before standby restart\r\n');
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      window.__restoreInvoke = () => { native.invoke = invoke; };
      native.invoke = async (command, args) => {
        if (failure === 'cleanup' && command === 'pty_close' && args.id === 'pty-1')
          throw { code: 'termination-failed', detail: 'owned spare cleanup failure' };
        const result = await invoke(command, args);
        if (failure === 'post-open' && command === 'pty_open' && result === 'pty-2') {
          const { control } = window.__nativeFixture.sessions.get(result);
          control.state = 'disconnected';
          control.detail = 'replacement initialization failed';
        }
        return result;
      };
      if (failure === 'launch') window.__nativeFixture.failNext();
      window.__restartOwner.restarts.restartAll();
    }, failure);
    await expect.poll(async () => (await snapshot(page))[failure === 'post-open' ? 'unconfirmed' : 'failed']).toBe(1);
    expect((await snapshot(page)).restarted).toBe(0);
    expect(await page.evaluate(() => window.__restartEvents)).toEqual(['spare-prepared', 'spare-failed']);
    const diagnostic = JSON.stringify((await snapshot(page)).items[0].detail);
    expect(diagnostic).toContain('before standby restart');
    if (failure === 'cleanup') expect(diagnostic).toContain('owned spare cleanup failure');
    expect(await page.evaluate(() => window.__restartOwner.failures.length)).toBe(failure === 'cleanup' ? 1 : 0);
    const settled = failure === 'cleanup' ? [] : failure === 'launch' ? ['pty-1'] : ['pty-1', 'pty-2'];
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(settled);
    const closed = await page.evaluate(async () => {
      window.__restoreInvoke();
      await window.__restartOwner.dispose();
      return window.__nativeFixture.closed;
    });
    expect(closed).toEqual(failure === 'post-open' ? ['pty-1', 'pty-2'] : ['pty-1']);
  });
}

for (const mode of ['direct-run', 'pure-direct-run', 'task-run', 'issue-run']) {
  test(`global restart waits for authoritative whole ${mode} settlement and safe release`, async ({ page }) => {
    await owner(page, 2);
    await page.evaluate(async mode => {
      const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
      f.feature.config.current.run_mode = mode;
      await s.control.fresh(); await s.control.work.submit('one original work');
      Object.assign(f.control.observation.execution, { owned_execution_alive: true, workflow_kind: mode });
      await s.control.fresh(); window.__restartOwner.restarts.restartAll();
    }, mode);
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect((await snapshot(page)).pending).toBe(1);
    await page.evaluate(async () => {
      const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
      // An intermediate Turn / TaskRun / IssueRun completion cannot settle the outer Work observation.
      f.control.observation.execution = { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '' };
      await s.control.fresh(); await s.control.work.refreshInventory();
    });
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
    expect((await snapshot(page)).pending).toBe(1);
    await page.evaluate(async mode => {
      const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
      // Work completion alone is also insufficient while Runner still retains the workflow.
      Object.assign(f.control.observation.execution, { workflow_kind: mode, owned_execution_alive: true });
      await s.control.fresh();
      f.feature.mode = 'succeeded';
      await s.control.work.refreshStatus();
    }, mode);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
    await page.evaluate(async () => {
      const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
      Object.assign(f.control.observation.execution, { workflow_kind: '', owned_execution_alive: false });
      await s.control.fresh();
    });
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2', 'pty-1']);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-4').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(0);
    await cleanup(page);
  });
}

for (const blocker of ['release', 'post_run_action']) {
  test(`only a reserved restart waits through ${blocker} after Work settlement`, async ({ page }) => {
    await owner(page);
    const result = await page.evaluate(async blocker => {
      const [s] = window.__originals, f = window.__nativeFixture.sessions.get(s.control.sessionId);
      f.feature.config.current.run_mode = 'task-run';
      await s.control.fresh();
      await s.control.work.submit('active Task');
      window.__restartOwner.restarts.restartAll();
      Object.assign(f.control.observation.execution, { work_blocker: blocker, fresh_work_eligible: false });
      await s.control.fresh();
      f.feature.mode = 'succeeded';
      await s.control.work.refreshStatus();
      return [s.actions.restart, s.actions.reservedRestart, s.control.work.restartEvidence];
    }, blocker);
    expect(result).toEqual(['available', 'deferred', 'settled']);
    expect((await snapshot(page)).pending).toBe(1);
    await page.evaluate(async () => {
      const [s] = window.__originals, f = window.__nativeFixture.sessions.get(s.control.sessionId);
      Object.assign(f.control.observation.execution, { work_blocker: '', fresh_work_eligible: true });
      await s.control.fresh();
    });
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    await cleanup(page);
  });
}

test('one global restart replaces active Task Runners in either settlement order', async ({ page }) => {
  await owner(page, 3);
  const tabs = () => page.evaluate(() => window.__restartOwner.getSnapshot().map(({ id, name, createdOrder }) =>
    ({ id, name, createdOrder })));
  const originalTabs = await tabs();
  await page.evaluate(async () => {
    for (const s of window.__originals.slice(0, 2)) {
      const f = window.__nativeFixture.sessions.get(s.control.sessionId);
      f.feature.config.current.run_mode = 'task-run';
      await s.control.fresh(); await s.control.work.submit('one Task Run');
      f.control.observation.execution = { lifecycle_state: 'TASK_RUNNING', owned_execution_alive: true, workflow_kind: 'task-run' };
      await s.control.fresh();
    }
    window.__restartOwner.restarts.restartAll();
  });
  const closed = () => page.evaluate(() => window.__nativeFixture.closed);
  await expect.poll(closed).toEqual(['pty-3']);
  const release = (index, signal) => page.evaluate(async ({ index, signal }) => {
    const s = window.__originals[index], f = window.__nativeFixture.sessions.get(s.control.sessionId);
    if (signal === 'work') { f.feature.mode = 'succeeded'; await s.control.work.refreshStatus(); }
    else {
      f.control.observation.execution = { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '' };
      await s.control.fresh();
    }
  }, { index, signal });
  await release(0, 'work'); await release(1, 'control');
  expect((await snapshot(page)).pending).toBe(2);
  await release(0, 'control');
  await expect.poll(closed).toEqual(['pty-3', 'pty-1']);
  await release(1, 'work');
  await expect.poll(closed).toEqual(['pty-3', 'pty-1', 'pty-2']);
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(3);
  expect(await tabs()).toEqual(originalTabs);
  expect((await snapshot(page)).pending).toBe(0);
  await cleanup(page);
});

test('global restart retains Task Run release observed during verification', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const [session] = window.__originals, f = window.__nativeFixture.sessions.get('pty-1');
    f.feature.config.current.run_mode = 'task-run';
    await session.control.fresh(); await session.control.work.submit('original Task Run');
    f.control.observation.execution = { lifecycle_state: 'TASK_RUNNING', owned_execution_alive: true, workflow_kind: 'task-run' };
    await session.control.fresh(); window.__restartOwner.restarts.restartAll();
    const verify = session.verifyRestart.bind(session);
    session.verifyRestart = async (...args) => {
      session.verifyRestart = verify;
      f.control.observation.execution.work_blocker = 'release';
      await window.__nativeFixture.publish('pty-1');
      window.__blockedVerification = !await verify(...args);
      await new Promise(resolve => { window.__releaseVerification = resolve; });
      return !window.__blockedVerification;
    };
    f.feature.mode = 'succeeded'; await session.control.work.refreshStatus();
    f.control.observation.execution = { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '' };
    await session.control.fresh();
  });
  await expect.poll(() => page.evaluate(() => window.__blockedVerification)).toBe(true);
  await page.evaluate(async () => {
    const [session] = window.__originals, f = window.__nativeFixture.sessions.get('pty-1');
    f.control.observation.execution.work_blocker = '';
    await session.control.fresh();
  });
  expect(await page.evaluate(() => window.__originals[0].tabView.activity)).toBe('idle');
  expect(await page.evaluate(() => window.__originals[0].restartReady)).toBe(true);
  await page.evaluate(() => window.__releaseVerification());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

for (const reason of ['suspended', 'confirmation', 'unknown', 'attachment', 'config-unknown', 'work-unknown', 'incomplete', 'input-unknown', 'reference-unknown']) {
  test(`global restart handles ${reason} independently of its idle neighbor`, async ({ page }) => {
    await owner(page, 2);
    await page.evaluate(async reason => {
      const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
      if (reason === 'suspended') f.control.observation.attention.suspension_status = 'suspended';
      if (reason === 'confirmation') f.control.observation.attention.restart_confirmation_required = true;
      if (reason === 'unknown') f.control.observation.execution.lifecycle_state = 'UNKNOWN';
      if (reason === 'attachment') s.references.select(['/fixture/unsent.png']);
      if (reason === 'config-unknown') s.control.config.applications.push({ verification: 'unknown' });
      if (reason === 'work-unknown') { f.feature.mode = 'unknown'; await s.control.work.submit('uncertain original'); }
      if (reason === 'incomplete') {
        const { terminalWork } = await import('/tests/fixtures/work.ts');
        f.feature.observations.set('terminal:1', terminalWork(1, 1, { terminal: true, state: 'incomplete', outcome: 'incomplete' }));
        s.control.work.coverageChanged(true);
        await s.control.work.refreshInventory();
      }
      if (reason === 'input-unknown') {
        s.setDraft('/status');
        window.__nativeFixture.failWrite();
        await s.submit();
        if (!s.submissionUncertain) throw new Error('Fixture did not establish uncertain command delivery');
      }
      if (reason === 'reference-unknown') f.control.references.results.push({ id: 100, operation: 'references.register', state: 'outcome-unknown' });
      await s.control.fresh(); window.__restartOwner.restarts.restartAll();
    }, reason);
    if (reason === 'unknown' || reason === 'work-unknown') {
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
      await answerWarning(page, true);
    }
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
    expect(await page.evaluate(() => window.__nativeFixture.closed.slice().sort())).toEqual(['pty-1', 'pty-2']);
    if (reason === 'attachment') expect(await page.evaluate(() =>
      window.__restartOwner.get(window.__originals[0].view.id).references.candidates.map(({ path, phase }) => ({ path, phase }))))
      .toEqual([{ path: '/fixture/unsent.png', phase: 'staged' }]);
    await cleanup(page);
  });
}

test('closing an idle tab during restart verification settles the reservation as removed', async ({ page }) => {
  await owner(page);
  await page.evaluate(() => {
    const session = window.__originals[0];
    const verify = session.verifyRestart.bind(session);
    session.verifyRestart = async () => {
      const verified = await verify();
      await new Promise(resolve => { window.__finishVerification = resolve; });
      return verified && session.restartReady;
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => !!window.__finishVerification)).toBe(true);
  expect((await snapshot(page)).running).toBe(1);
  await page.evaluate(() => window.__restartOwner.close(window.__originals[0].view.id));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await page.evaluate(() => window.__finishVerification());
  await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await cleanup(page);
});

test('global restart joins exact exit settlement before launch and handles concurrent removal once', async ({ page }) => {
  await owner(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__closeCount = 0;
    native.invoke = async (command, args) => {
      if (command === 'pty_close' && args.id === 'pty-1') {
        window.__closeCount++;
        // A close acknowledgement is not an exit event.
        return;
      }
      return invoke(command, args);
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => window.__closeCount)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => {
    const o = window.__restartOwner, s = window.__originals[0];
    o.close(s.view.id); window.__nativeFixture.exit('pty-1', 0);
  });
  await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  expect(await page.evaluate(() => window.__closeCount)).toBe(1);
  await cleanup(page);
});

test('global restart retains failed cleanup resources and original logs without replacement', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const s = window.__originals[0];
    await new Promise(resolve => s.terminal.write('ORIGINAL_FAILURE_LOG\r\n', resolve));
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'pty_close' && args.id === 'pty-1')
        throw { code: 'termination-failed', detail: 'fixture owned cleanup failed' };
      return invoke(command, args);
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  const retained = await page.evaluate(() => {
    const o = window.__restartOwner, s = o.get(window.__originals[0].view.id);
    return { same: s === window.__originals[0], failures: o.failures.length,
      detail: JSON.stringify(s.presentation.notifications.entries.map(message => message.text)),
      log: Array.from({ length: s.terminal.buffer.active.length }, (_, i) => s.terminal.buffer.active.getLine(i).translateToString()).join('\n') };
  });
  expect(retained.same).toBe(true); expect(retained.detail).toContain('cleanup failed');
  expect(retained.failures).toBe(0);
  expect(retained.log).toContain('ORIGINAL_FAILURE_LOG');
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  await cleanup(page);
});

test('global restart reports replacement launch failure and preserves original logs', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const s = window.__originals[0];
    await new Promise(resolve => s.terminal.write('RETAIN_LAUNCH_FAILURE_LOG\r\n', resolve));
    window.__nativeFixture.failNext(); window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
  expect((await snapshot(page)).restarted).toBe(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  const retained = await page.evaluate(() => {
    const o = window.__restartOwner, original = window.__originals[0], s = o.get(original.view.id);
    return { same: s.terminal === original.terminal, status: s.view.status,
      log: Array.from({ length: s.terminal.buffer.active.length }, (_, i) => s.terminal.buffer.active.getLine(i).translateToString()).join('\n') };
  });
  expect(retained.same).toBe(true); expect(retained.status).toBe('failed');
  expect(retained.log).toContain('RETAIN_LAUNCH_FAILURE_LOG');
  await cleanup(page);
});

for (const kind of ['individual', 'global']) {
  test(`${kind} restart retains styled scrollback and appends successor output`, async ({ page }) => {
    await owner(page);
    await page.evaluate(kind => {
      const [session] = window.__originals, owner = window.__restartOwner;
      const lines = Array.from({ length: session.terminal.rows + 5 }, (_, i) => 'Committed row ' + i);
      const data = '\x1b[1;38;2;11;22;33m' + lines.join('\r\n') + '\x1b[0m\r\n';
      return new Promise(resolve => session.terminal.write(data, resolve)).then(() => {
        if (kind === 'global') owner.restarts.restartAll();
        else owner.restarts.restart(session.view.id);
      });
    }, kind);
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    const retained = await page.evaluate(async () => {
      const [original] = window.__originals, next = window.__restartOwner.get(original.view.id);
      window.__nativeFixture.emit('pty-2', '\x1b[HSuccessor only\r\n');
      await next.presentation.drained();
      const buffer = next.terminal.buffer.normal;
      const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true));
      const first = lines.indexOf('Committed row 0'), cell = buffer.getLine(first)?.getCell(0);
      const successor = lines.indexOf('Successor only');
      return { same: next.terminal === original.terminal, baseY: buffer.baseY, first, successor,
        color: cell?.getFgColor(), bold: !!cell?.isBold(),
        count: lines.filter(line => line === 'Committed row 0' || line === 'Successor only').length };
    });
    expect(retained).toMatchObject({ same: true, first: expect.any(Number), color: 0x0b1621, bold: true, count: 2 });
    expect(retained.first).toBeGreaterThanOrEqual(0);
    expect(retained.successor).toBeGreaterThan(retained.first);
    expect(retained.baseY).toBeGreaterThan(0);
    await cleanup(page);
  });
}

test('global restart unconfirmed exit keeps original log resources until confirmed retry', async ({ page }) => {
  await owner(page, 2); await page.clock.install();
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-2').control.observation.execution.owned_execution_alive = true;
    await f.publish('pty-2');
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command !== 'pty_close' || args.id !== 'pty-1') return invoke(command, args);
      native.invoke = invoke;
    };
    window.__restartOwner.restarts.restartAll();
  });
  await expect.poll(() => page.evaluate(() => window.__originals[0].view.closing)).toBe(true);
  await page.clock.runFor(11000);
  await expect.poll(async () => (await snapshot(page)).unconfirmed).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__restartOwner.get(window.__originals[0].view.id) === window.__originals[0])).toBe(true);
  const original = (await snapshot(page)).items[0];
  await page.evaluate(() => window.__restartOwner.restarts.restartAll());
  await answerWarning(page, true);
  await expect.poll(async () => (await snapshot(page)).items.map(item => item.status))
    .toEqual(['unconfirmed', 'pending', 'restarted']);
  expect((await snapshot(page)).items[0]).toEqual(original);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await cleanup(page);
});

test('removing a tab during a restart plan revokes its apply', async ({ page }) => {
  await owner(page, 1, { quick: true, startupConfig: {
    'pty-1': { current: { run_mode: 'issue-run' } },
    'pty-2': { holdOperation: 'session_config.plan' },
  } });
  await page.evaluate(() => window.__restartOwner.restarts.restart(window.__originals[0].view.id));
  await expect.poll(() => page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-2')?.feature?.config;
    return config?.requests.some(r => r.operation === 'session_config.plan');
  })).toBe(true);
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-2').feature.config;
    window.__lateRequests = config.requests;
    window.__restartOwner.close(window.__originals[0].view.id);
    config.holdOperation = '';
    config.complete();
  });
  await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
  expect(await page.evaluate(() => window.__lateRequests.some(r => r.operation === 'session_config.apply'))).toBe(false);
  await cleanup(page);
});

test('global restart restores each authenticated Target and skips matching unset', async ({ page }) => {
  await owner(page, 2, { quick: true, startupConfig: {
    'pty-3': { current: { target: '' } }, 'pty-4': { current: { target: '' } },
  } });
  const tabs = await page.evaluate(async () => {
    const owner = window.__restartOwner, fixture = window.__nativeFixture;
    return Promise.all(window.__originals.map(async (session, index) => {
      const id = session.view.id;
      fixture.sessions.get(session.control.sessionId).feature.config.current.target = index === 0 ? 'project:Exact' : '';
      await session.control.fresh();
      session.setDraft('keep ' + id);
      return { id, target: session.tab.lastVerified.target };
    }));
  });
  await page.evaluate(() => window.__restartOwner.restarts.restartAll());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
  await expect.poll(() => page.evaluate(tabs => tabs.map(({ id }) => {
    const session = window.__restartOwner.get(id);
    return { id: session.view.id, draft: session.view.draft, target: session.control.snapshot.observation?.target };
  }), tabs)).toEqual(tabs.map(({ id, target }) => ({ id, target, draft: 'keep ' + id })));
  expect(tabs.map(tab => tab.target.binding_state)).toEqual(['bound', 'unset']);
  expect(await page.evaluate(() => ['pty-3', 'pty-4'].flatMap(id => window.__nativeFixture.sessions.get(id)
    .feature.config.requests.filter(r => /\.(plan|apply|select_provider)$/.test(r.operation)).map(r => r.desired))))
    .toEqual([{ target: 'project:Exact' }, { target: 'project:Exact' }]);
  await cleanup(page);
});

test('global restart success preserves the selected tab and requested settings without replay', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, accountUsage: true });
  await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.notify('pty-1', 'account.usage.changed', {
    agent_id: 'codex', profile_name: 'retained', account_label: 'Retained account',
    observed_at_unix_us: 25, observations: { weekly_remaining_percent: '42' },
  }));
  const weekly = page.getByRole('region', { name: 'Account Usage' }).getByRole('meter', { name: 'Weekly' });
  await expect(weekly).toHaveAttribute('aria-valuetext', '42%');
  const id = await page.locator('.runner-row').getAttribute('data-runner-id');
  const before = await quickField(page, 'Run Mode').textContent();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('keep unsent');
  await page.locator('.single-entry').click();
  await restartAll(page);
  await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed.includes('pty-1'))).toBe(true);
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(page.locator(`[data-runner-id="${id}"] .nav-row`)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('keep unsent');
  await expect(quickField(page, 'Run Mode')).toHaveText(before);
  await page.locator('.single-entry').click();
  await expect(operationPanel(page)).toHaveCount(0);
  await expect(weekly).toHaveAttribute('aria-valuetext', '42%');
  await openAppMenu(page, 'runner');
  await expect(appItem(page, 'restart-all')).toBeEnabled();
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length)).toBe(0);
});

test('global restart retains presentation provenance without treating it as recovery identity', async ({ page }) => {
  await owner(page);
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const key = 'agent-runner-hub.workspace.v1';
    const workspace = JSON.parse(localStorage.getItem(key));
    await window.__restartOwner.dispose();
    // Seed the legacy record that migrates lastVerified into a presentation-only hint.
    delete workspace.tabs[0].incidents;
    localStorage.setItem(key, JSON.stringify(workspace));
    const o = window.__restartOwner = new RunnerSessions();
    o.setInstallation({ root: '/fixture/install', python: '/fixture/python' });
    const id = o.getSnapshot()[0].id, s = o.get(id);
    await s.control.fresh();
    window.__restoredTab = { id, context: structuredClone(s.tab.recoveryHint) };
  });
  expect(await page.evaluate(() => window.__restoredTab.context)).toMatchObject({ runMode: expect.any(String) });
  await expect.poll(() => page.evaluate(() => window.__restartOwner.get(window.__restoredTab.id).restartReady)).toBe(true);
  await page.evaluate(() => window.__restartOwner.restarts.restartAll());
  await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
  expect(await page.evaluate(() => {
    const s = window.__restartOwner.get(window.__restoredTab.id);
    return { recovery: s.tab.recovery, context: s.tab.recoveryHint };
  })).toEqual(await page.evaluate(() => ({ recovery: undefined, context: window.__restoredTab.context })));
  await cleanup(page);
});

test('global restart result removal preserves the snapshot, session output, and Hub log', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true, captureHubLog: true });
  await configure(page);
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { RunnerSessionRestarts } = await import('/src/hub/RunnerRestarts.ts');
    const add = RunnerSessions.prototype.add;
    RunnerSessions.prototype.add = function (...args) {
      const result = add.apply(this, args);
      window.__restartOwner = this;
      return result;
    };
    const restartAll = RunnerSessionRestarts.prototype.restartAll;
    let visibleId;
    RunnerSessionRestarts.prototype.restartAll = function () {
      const owner = window.__restartOwner;
      const session = owner.get(owner.getSnapshot()[0].id);
      window.__originals = [session];
      visibleId = session.control.sessionId;
      window.__nativeFixture.emit(visibleId, '\r\nORIGINAL_RESTART_OUTPUT\r\n');
      return restartAll.call(this);
    };
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'pty_close' && args.id === visibleId)
        throw { code: 'termination-failed', detail: 'fixture cleanup failed' };
      if (command === 'plugin:clipboard-manager|write_text') { window.__copiedRestartLog = args.text; return; }
      return invoke(command, args);
    };
  });
  await create(page);
  await restartAll(page);
  const panel = operationPanel(page);
  await expect.poll(async () => {
    const { failed, pending, running } = await snapshot(page);
    return [failed, pending, running];
  }).toEqual([1, 0, 0]);
  const before = await snapshot(page);
  await expect(operationToggle(page)).toHaveAccessibleName('Expand operations. Operations (1). Problems (1)');
  await operationToggle(page).click();
  await panel.locator('.operation-group-row').click();
  await panel.locator('.operation-children > [data-status="problem"] > .operation-row').click();
  const detail = panel.locator('.operation-children .operation-detail');
  await expect(detail.locator('.operation-state')).toHaveText('Restart failed');
  const diagnostic = detail.locator('pre');
  await expect(diagnostic).toContainText('Restart stopped because the previous Runner did not confirm cleanup');
  await detail.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__copiedRestartLog)).toBe(await diagnostic.textContent());
  await expect(detail.getByRole('status')).toHaveText('Copied');
  const detailImage = info.outputPath('restart-log-detail.png');
  await detail.screenshot({ path: detailImage });
  await info.attach('restart-log-detail', { path: detailImage, contentType: 'image/png' });
  await detail.getByRole('button', { name: 'Close log' }).click();
  await expect(detail).toHaveCount(0);
  await panel.locator('.operation-children > [data-status="problem"] > .operation-row').click();
  await expect(diagnostic).toHaveText(await page.evaluate(() => window.__copiedRestartLog));
  const retained = () => page.evaluate(() => {
    const [session] = window.__originals, buffer = session.terminal.buffer.active;
    return { owned: window.__restartOwner.get(session.view.id) === session,
      output: Array.from({ length: buffer.length }, (_, index) => buffer.getLine(index).translateToString()).join('\n'),
      history: window.__nativeFixture.logRecords.filter(record => record.operation === 'runner-restart-failed') };
  });
  await expect.poll(async () => (await retained()).history.length).toBe(1);
  await expect.poll(async () => (await retained()).output).toContain('ORIGINAL_RESTART_OUTPUT');
  const evidence = await retained();
  await panel.getByRole('button', { name: 'Remove from list' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toBeFocused();
  expect(await snapshot(page)).toEqual(before);
  expect(evidence.owned).toBe(true);
  expect(await retained()).toEqual(evidence);
});

for (const [language, theme, usageFirst] of [['en', 'Light', true], ['ko', 'Black', false]]) {
  test(`global restart operation panel and account usage toggle independently in ${theme}`, async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true, accountUsage: true, captureHubLog: true, tray: true });
    await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('retained per-tab draft');
    await drop(page, ['/fixture/image.png']);
    await expect(page.locator('.attachment-open > span')).toHaveText('image.png');
    await chooseAppPreference(page, 'view', 'theme', theme.toLowerCase());
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    const label = language === 'ko' ? '전체 러너 재시작' : 'Restart all Runners';
    await expect(page.locator('.task-panel').getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await page.locator('.single-entry').click();
    // Use the production composer selector so localization of its accessible name remains independently checked.
    await page.locator('.workspace textarea').fill('retained Single Entry draft');
    if (!usageFirst) await page.setViewportSize({ width: 448, height: 400 });
    const groups = page.locator('.sidebar > .sidebar-groups');
    const usage = groups.locator('[data-sidebar-group="account-usage"]');
    const addUsage = () => page.evaluate(async () => {
      const fixture = window.__nativeFixture;
      for (const id of fixture.sessions.keys()) {
        if (fixture.closed.includes(id)) continue;
        for (let index = 0; index < 10; index++) {
          await fixture.notify(id, 'account.usage.changed', {
            agent_id: 'codex', profile_name: 'Account ' + index, account_label: 'Account ' + index,
            observed_at_unix_us: 25, observations: { weekly_remaining_percent: '42' },
          });
        }
      }
    });
    if (usageFirst) { await addUsage(); await expect(usage).toBeVisible(); }
    await openAppMenu(page, 'runner');
    await expect(appItem(page, 'restart-all')).toHaveAccessibleName(label);
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'pty_close' && args.id === 'pty-2')
          throw { code: 'termination-failed', detail: 'fixture spare cleanup failed' };
        return invoke(command, args);
      };
    });
    await appItem(page, 'restart-all').press('Enter');
    const restart = operationPanel(page), disclosure = operationToggle(page);
    await expect(restart.locator('.operation-children > [data-status="problem"]')).toHaveCount(1);
    if (!usageFirst) { await addUsage(); await expect(usage).toBeVisible(); }
    expect(await groups.locator('.sidebar-group').evaluateAll(nodes => nodes.map(node => node.dataset.sidebarGroup)))
      .toEqual(['account-usage']);
    const usageDisclosure = usage.locator('.sidebar-group-heading button');
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await expect(usageDisclosure).toHaveAttribute('aria-expanded', 'true');
    await expect(restart.locator('.operation-count')).toBeInViewport({ ratio: 1 });
    await expect(usage.locator('li').last()).not.toBeInViewport();
    await usage.locator('li').last().scrollIntoViewIfNeeded();
    await expect(usage.locator('li').last()).toBeInViewport();
    await expect(page.locator('.single-entry')).toBeInViewport();
    await usageDisclosure.click();
    await disclosure.click();
    await expect(usageDisclosure).toHaveAttribute('aria-expanded', 'false');
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    await restart.locator('.operation-group-row').click();
    await expect(restart.locator('.operation-children > [data-status="problem"]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.workspace textarea')).toHaveValue('retained Single Entry draft');
    const image = info.outputPath('restart-blocked.png');
    await page.screenshot({ path: image });
    await info.attach('restart-blocked', { path: image, contentType: 'image/png' });
    await page.locator(`[data-runner-id="${id}"] .nav-row`).press('Enter');
    await expect(page.locator('.composer-area textarea')).toHaveValue('retained per-tab draft');
    await expect(page.locator('.attachment-open > span')).toHaveText('image.png');
    await page.reload();
    await page.locator('.single-entry').click();
    await expect(restart).toHaveCount(0);
    await openAppMenu(page, 'runner');
    await expect(appItem(page, 'restart-all')).toBeEnabled();
    // Explicit restart intent is never persisted or restored.
    expect(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))).includes('restart'))).toBe(false);
  });
}
