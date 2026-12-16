import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { startupMs } from '../../tools/native-probe/limits.mjs';
import { noActivation } from '../../tools/native-probe/observations.mjs';
import { executeCase } from '../../tools/native-probe/lifecycle.mjs';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../tools/native-probe/case.mjs';
import { platformAdapter } from '../../tools/native-probe/owner.mjs';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';

function fixture(overrides = {}) {
  const calls = [], records = [];
  const hidden = { pid: 123, hwnd: 42, visible: false, activationObserved: false };
  const shown = { ...hidden, visible: true, foregroundAbove: true };
  let visible = false;
  const browser = {
    async deleteSession() { calls.push('deleteSession'); },
    async switchToWindow(label) { assert.equal(label, 'main'); calls.push('switch-to-main'); },
    async execute() { calls.push('request-exit'); },
  };
  const owner = { pid: 123,
    async request(action, params) {
      calls.push(action);
      if (action === 'show') { visible = true; return shown; }
      if (action === 'close-main') { assert.deepEqual(params, { hwnd: 42 }); visible = false; }
      if (action === 'listener') return { ...hidden, listeners: [{ address: '127.0.0.1', port: 1234 }] };
      return visible ? shown : hidden;
    },
    async stop() {
      calls.push('stop');
      return { stopped: true, forced: false, exitCode: 0, listenerReleased: true, activationObserved: false };
    }
  };
  return { calls, records, owner, browser, resources: {
    signal: new AbortController().signal,
    async start() { calls.push('start'); return owner; },
    async connect() { calls.push('connect'); return browser; },
    async capture() { calls.push('capture'); },
    async release() { calls.push('release'); },
    async record(evidence) { calls.push('record'); records.push(evidence); },
    ...overrides
  } };
}
function spec(id, calls, presentation = 'background') {
  return defineNativeCase({ id, presentation,
    ...(presentation === 'focus-required' ? { async settle() {} } : {}),
    async ready() { calls.push(id + ':ready'); },
    async run() { calls.push(id + ':run'); return { assertion: id }; },
    async observe() { calls.push(id + ':observe'); return { displayed: id }; }
  });
}
test('independent cases compose through the same lifecycle with no feature dispatch', async () => {
  for (const id of ['first-feature', 'second-feature']) {
    const f = fixture();
    const result = await executeCase(spec(id, f.calls, 'nonactivating'), { platform: 'fixture' }, f.resources);
    assert.equal(result.caseId, id);
    assert.equal(result.outcome, 'passed');
    assert.deepEqual(result.observations, { assertion: id });
    assert.deepEqual(f.calls, ['start', 'snapshot', 'listener', 'connect', 'snapshot', id + ':ready', id + ':run',
      'snapshot', 'show', id + ':observe', 'capture', 'snapshot', 'deleteSession', 'stop', 'release', 'record']);
  }
});
test('restart keeps profile resources until both independently owned processes settle', async () => {
  const f = fixture();
  const first = spec('restart', f.calls);
  const result = await executeCase({ ...first, async afterRestart(browser, prior) {
    assert.equal(browser, f.browser);
    assert.deepEqual(prior, { assertion: 'restart' });
    assert.equal(f.calls.filter(call => call === 'start').length, 2);
    assert.equal(f.calls.filter(call => call === 'stop').length, 1);
    assert.ok(!f.calls.includes('release'));
    return { restored: true };
  } }, {}, f.resources);
  assert.equal(result.outcome, 'passed');
  assert.deepEqual(result.restartObservations, { restored: true });
  assert.equal(result.stages.beforeRestart.visible, false);
  assert.equal(f.calls.filter(call => call === 'stop').length, 2);
  assert.equal(f.calls.filter(call => call === 'release').length, 1);
});

test('a background restart cannot mask a visible original window', async () => {
  const f = fixture();
  const result = await executeCase({ ...spec('visible-before-restart', f.calls),
    async run() { await f.owner.request('show'); },
    async afterRestart() { assert.fail('Visibility failure must stop before restart'); }
  }, {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.match(result.failure.message, /visible before restart/);
  assert.equal(f.calls.filter(call => call === 'start').length, 1);
});

test('background mode never shows a native window', async () => {
  const f = fixture();
  const result = await executeCase(spec('background', f.calls), {}, f.resources);
  assert.equal(result.outcome, 'passed');
  assert.ok(!f.calls.includes('show'));
  assert.ok(!f.calls.includes('capture'));
});

test('Windows requests explicit exit before observing process settlement on restart and teardown', async () => {
  const f = fixture();
  const result = await executeCase({
    ...spec('windows-shutdown', f.calls),
    async afterRestart() { assert.ok(f.calls.includes('stop')); },
  }, { platform: 'win32' }, f.resources);
  assert.equal(result.outcome, 'passed');
  assert.deepEqual(f.calls.filter(call => ['switch-to-main', 'request-exit', 'stop', 'deleteSession', 'show'].includes(call)),
    ['switch-to-main', 'request-exit', 'stop', 'switch-to-main', 'request-exit', 'stop']);
});

test('a background case fails if its Hub becomes visible during actions', async () => {
  const f = fixture();
  const result = await executeCase({ ...spec('visible', f.calls),
    async run() { await f.owner.request('show'); }
  }, {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.match(result.failure.message, /Background Hub became visible/);
  assert.deepEqual(f.calls.slice(-4), ['deleteSession', 'stop', 'release', 'record']);
});

test('explicit startup presentation is verified and cannot satisfy a hidden case', async () => {
  for (const presentation of ['background', 'nonactivating']) {
    const f = fixture();
    f.owner.initialPresentation = 'nonactivating';
    const original = f.owner.request;
    f.owner.request = async action => action === 'snapshot'
      ? { hwnd: 42, visible: true, foregroundAbove: true, activationObserved: false } : original(action);
    const result = await executeCase(spec('startup', f.calls, presentation), {}, f.resources);
    assert.equal(result.outcome, presentation === 'background' ? 'failed' : 'passed');
    assert.equal(result.initialPresentation, 'nonactivating');
  }
});
test('readiness failure settles driver and process before profile removal', async () => {
  const f = fixture();
  const result = await executeCase({ ...spec('bad-ready', f.calls), ready() { throw new Error('not ready'); } }, {}, f.resources);
  assert.equal(result.failure.stage, 'readiness');
  assert.equal(result.outcome, 'failed');
  assert.ok(!f.calls.includes('bad-ready:run'));
  assert.deepEqual(f.calls.slice(-4), ['deleteSession', 'stop', 'release', 'record']);
});
test('visible startup checks the owned window without a delayed show', async () => {
  for (const initiallyVisible of [true, false]) {
    const f = fixture();
    const request = f.owner.request;
    f.owner.request = async action => {
      const state = await request(action);
      return { ...state, visible: initiallyVisible };
    };
    const result = await executeCase(spec('visible-start', f.calls, 'focus-required'),
      { platform: 'win32', build: { visibleAtCreation: true } }, f.resources);
    assert.equal(result.outcome, initiallyVisible ? 'passed' : 'failed');
    assert.equal(result.initialPresentation, 'visible-at-creation');
    assert.equal(f.calls.includes('visible-start:run'), initiallyVisible);
    assert.ok(!f.calls.includes('show'));
    assert.ok(f.calls.includes('stop'));
  }
});
test('prerequisite and unverified observations remain distinguishable in final evidence', async () => {
  for (const [error, status] of [[new BlockedPrerequisite('Missing native capability'), 'blocked'],
    [new UnverifiedObservation('Cannot establish placement'), 'unverified']]) {
    const f = fixture();
    f.owner.request = async action => {
      if (action === 'show') throw error;
      return action === 'listener' ? { listeners: [{}] } : { hwnd: 1, visible: false, activationObserved: false };
    };
    const result = await executeCase(spec(status, f.calls, 'nonactivating'), { platform: 'fixture' }, f.resources);
    assert.equal(result.outcome, status);
    assert.equal(result.failure.stage, 'presentation');
    assert.equal(result.failure.message, error.message);
    assert.ok(!f.calls.includes(status + ':observe'));
    assert.ok(f.calls.includes('stop'));
  }
});
test('cleanup failure overrides a successful assertion and prevents unsafe profile removal', async () => {
  const f = fixture();
  f.owner.stop = async () => { throw new Error('still owned'); };
  const result = await executeCase(spec('cleanup', f.calls), {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.cleanupErrors[0].stage, 'native');
  assert.equal(result.cleanupErrors[1].stage, 'profile');
  assert.ok(!f.calls.includes('release'));
});
test('driver deletion failure still settles owned process', async () => {
  const f = fixture();
  f.browser.deleteSession = async () => { throw new Error('session lost'); };
  const result = await executeCase(spec('session', f.calls), {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.cleanupErrors[0].stage, 'driver');
  assert.ok(f.calls.includes('stop'));
  assert.ok(f.calls.includes('release'));
});
test('nonactivating evidence cannot silently downgrade to a visible foreground window', async () => {
  const f = fixture();
  const original = f.owner.request;
  f.owner.request = async action => action === 'show'
    ? { hwnd: 42, visible: true, foregroundAbove: false, activationObserved: false } : original(action);
  const result = await executeCase(spec('placement', f.calls, 'nonactivating'), {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.ok(!f.calls.includes('placement:observe'));
});
test('case interface requires focus settlement and readiness', () => {
  assert.throws(() => defineNativeCase({ id: 'unsafe', presentation: 'focus-required' }), /Computer Use/);
  assert.throws(() => defineNativeCase({ id: 'missing', presentation: 'background' }), /ready/);
  assert.throws(() => defineNativeCase({ id: '../bad', presentation: 'background' }), /path-safe/);
  assert.throws(() => defineNativeCase({ ...spec('restart', [], 'focus-required'), afterRestart() {} }), /restart/);
});
test('platform dispatch rejects unsupported hosts without adopting another adapter', () => {
  assert.throws(() => platformAdapter('linux'), BlockedPrerequisite);
  assert.equal(typeof platformAdapter('win32').startOwner, 'function');
});

test('focus-required mode stays nonactivating until ready and settles before driver teardown', async () => {
  const f = fixture();
  let active = false;
  const request = f.owner.request;
  f.owner.request = async (action, params) => ({ ...await request(action, params), activationObserved: active });
  const result = await executeCase({ ...spec('focus', f.calls, 'focus-required'),
    async run(browser, target) {
      assert.equal(browser, f.browser);
      assert.equal(target.pid, 123);
      assert.equal(target.hwnd, 42);
      assert.ok(f.calls.indexOf('focus:ready') < f.calls.indexOf('show'));
      assert.equal((await target.snapshot()).visible, true);
      await target.closeMain();
      assert.equal((await target.snapshot()).visible, false);
      active = true;
      return { input: 'fixture only' };
    },
    async settle() { f.calls.push('settle'); return { authority: 'fixture only' }; }
  }, { platform: 'win32' }, f.resources);
  assert.equal(result.outcome, 'passed');
  assert.ok(f.calls.indexOf('settle') < f.calls.indexOf('request-exit'));
  assert.equal(result.stages.afterActions.activationObserved, true);
});

test('unsettled focus-required authority preserves driver, process and profile', async () => {
  const f = fixture();
  const result = await executeCase({ ...spec('pending', f.calls, 'focus-required'),
    async settle() { throw new UnverifiedObservation('Discussion or native input not settled'); }
  }, { platform: 'win32' }, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.cleanupErrors[0].stage, 'case-settlement');
  for (const call of ['request-exit', 'deleteSession', 'stop', 'release']) assert.ok(!f.calls.includes(call));
});

// Compile the owner's actual sampler without starting its timer or a Hub.
function foregroundFixture(steps) {
  const script = readFileSync(new URL('../../tools/native-probe/windows-owner.ps1', import.meta.url), 'utf8');
  const [, source] = script.match(/Add-Type -TypeDefinition @"\r?\n([\s\S]*?)\r?\n"@/);
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -TypeDefinition ([Console]::In.ReadToEnd())
    $at = [DateTime]::new(2026, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
    function Sample($window, $processId) {
      $null = [ProbeWindows]::Record($window, $processId, 7, $at)
      $script:at = $at.AddMilliseconds(10)
    }
    ${steps}
    $first = [ProbeWindows]::FirstActivation(42)
    @{ activationObserved=($null -ne $first); firstActivation=$first
       foregroundTransitions=[ProbeWindows]::History() } | ConvertTo-Json -Depth 5 -Compress
  `;
  return JSON.parse(execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command],
    { input: source, encoding: 'utf8', windowsHide: true, timeout: startupMs }));
}

test('Windows sampler keeps pre-bind main activation and compacts stable external samples',
  { skip: process.platform !== 'win32' }, () => {
    const main = foregroundFixture('Sample 42 123; [ProbeWindows]::Bind(123); Sample 43 123');
    assert.equal(main.firstActivation.relation, 'main');
    assert.equal(main.firstActivation.hwnd, 42);
    assert.throws(() => noActivation(main), /foreground activation/);
    const external = foregroundFixture(`
      [ProbeWindows]::Bind(123)
      1..100 | ForEach-Object { Sample 91 900 }
      Sample 92 900
    `);
    noActivation(external);
    assert.equal(external.firstActivation, null);
    assert.deepEqual(external.foregroundTransitions.map(t => [t.hwnd, t.relation]),
      [[91, 'external'], [92, 'external']]);
  });

test('Windows auxiliary acquisition survives missing metadata, external foreground and failed cleanup assertion',
  { skip: process.platform !== 'win32' }, async () => {
    const trace = foregroundFixture(`
      [ProbeWindows]::Bind(123)
      Sample 43 900
      Sample 43 123
      Sample 91 900
    `);
    const first = trace.firstActivation;
    assert.deepEqual(trace.foregroundTransitions.map(t => t.hwnd), [43, 43, 91]);
    assert.deepEqual(first, trace.foregroundTransitions[1]);
    assert.equal(first.relation, 'auxiliary');
    assert.equal(first.pid, 123);
    assert.equal(first.threadId, 7);
    assert.equal(first.windowClass, null);
    assert.equal(first.visible, null);
    assert.equal(first.atUtc, '2026-01-01T00:00:00.0100000Z');
    const f = fixture();
    const { request, stop } = f.owner;
    let active = false;
    f.owner.request = async action => ({ ...await request(action), ...(active ? trace : {}) });
    f.owner.stop = async () => ({ ...await stop(), ...trace });
    await executeCase({
      ...spec('activation', f.calls, 'nonactivating'),
      async observe(browser, snapshot, mark) {
        mark('recovery-confirm');
        active = true;
      }
    }, { platform: 'win32' }, f.resources);
    const [result] = f.records;
    assert.equal(result.outcome, 'failed');
    assert.equal(result.failure.stage, 'displayed-assertions');
    assert.match(result.failure.message, /"hwnd":43/);
    assert.deepEqual(result.stages.observed.firstActivation, first);
    assert.deepEqual(result.teardown.firstActivation, first);
    assert.equal(result.cleanupErrors[0].stage, 'native');
    assert.equal(result.resourcesReleased, true);
    assert.deepEqual(f.calls.slice(-4), ['request-exit', 'stop', 'release', 'record']);
    assert.deepEqual(result.operations.slice(-7).map(m => m.operation),
      ['recovery-confirm', 'final-capture', 'captured', 'teardown', 'exit-request', 'stop', 'stopped']);
  });

test('ordinary path still fails if actions activate the owned Hub', async () => {
  const f = fixture();
  const request = f.owner.request;
  let active = false;
  f.owner.request = async action => ({ ...await request(action), activationObserved: active });
  const result = await executeCase({ ...spec('ordinary', f.calls), async run() { active = true; } }, {}, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.match(result.failure.message, /foreground activation/);
});

test('mixed focus and ordinary suites reject before build or process launch', () => {
  assert.throws(() => nativeSuite([spec('ordinary', []), spec('focus', [], 'focus-required')], {}), /separate opt-in invocation/);
});

test('focus mode refuses activation during readiness before input assertions', async () => {
  const f = fixture();
  const request = f.owner.request;
  let active = false;
  f.owner.request = async action => ({ ...await request(action), activationObserved: active });
  const result = await executeCase({ ...spec('early-focus', f.calls, 'focus-required'),
    async ready() { active = true; }
  }, { platform: 'win32' }, f.resources);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.failure.stage, 'presentation');
  assert.ok(!f.calls.includes('early-focus:run'));
});
