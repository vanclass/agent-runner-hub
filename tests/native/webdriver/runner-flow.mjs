import assert from 'node:assert/strict';
import { BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { readyHub } from './probe.mjs';
import { isInspection, sameInstallation } from './config-contract.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { correlated, observeConnection } from './runner-observations.mjs';

// Observe existing application IPC without replacing responses, credentials or transport.
// Retain only observation IDs/snapshots, never PTY bytes or authentication material.
export async function watchObservations(browser) {
  await browser.execute(() => {
    const bridge = window.__TAURI_INTERNALS__, original = bridge.invoke;
    const watch = { snapshots: {}, restore: () => { bridge.invoke = original; } };
    if (Object.getOwnPropertyDescriptor(bridge, 'invoke')?.writable === false) {
      const callbacks = bridge.callbacks, set = callbacks.set;
      callbacks.set = function(id, callback) {
        return set.call(this, id, data => {
          const event = data?.message ?? data;
          if (['output', 'exit'].includes(event?.type) && typeof event.id === 'string') {
            if (event.type === 'output') watch.snapshots[event.id] ??= null;
            else delete watch.snapshots[event.id];
          }
          return callback(data);
        });
      };
      watch.restore = () => { callbacks.set = set; };
      window.__wg3Observation = watch;
      return;
    }
    bridge.invoke = async function(command, args, ...rest) {
      let result;
      try { result = await original.call(this, command, args, ...rest); }
      catch (error) {
        if (command === 'pty_open') watch.launchFailure = String(error);
        throw error;
      }
      if (command === 'runner_observe') watch.snapshots[args.id] = result;
      return result;
    };
    window.__wg3Observation = watch;
  });
}
export async function stopWatching(browser) {
  await browser.execute(() => { window.__wg3Observation?.restore(); delete window.__wg3Observation; });
}

export async function readyInstalledHub(browser, runnerRoot, platform = process.platform) {
  if (platform !== 'win32') throw new BlockedPrerequisite(
    'Runner launch is unsupported on macOS by the existing native containment owner; native integration is unverified.');
  await readyHub(browser);
  const hub = new HubActions(browser);
  runnerRoot ??= (await hub.installationState())?.saved;
  if (!runnerRoot) throw new BlockedPrerequisite(
    'Select --runner-root with your existing installed Runner; the fresh Hub profile has no saved installation.');
  await watchObservations(browser);
  await hub.installationPath(runnerRoot);
  const { rejection, saved } = await hub.verifyInstallation();
  if (rejection) throw new BlockedPrerequisite('Installed Runner verification: ' + rejection);
  assert.ok(sameInstallation(saved, runnerRoot), 'UI must persist the verified explicit installation');
  await hub.openConfiguration();
}

export async function visibleConnection(browser, runnerRoot, timeout = startupMs) {
  let identity;
  await browser.waitUntil(async () => {
    identity = await mountedRunner(browser, 'identity');
    return !!identity?.session;
  }, { timeout: startupMs, timeoutMsg: 'Visible tab to PTY binding unavailable' }).catch(error => {
    throw new UnverifiedObservation(error.message);
  });
  return { ...await ownedConnection(browser, runnerRoot, identity.session, timeout), tab: identity.tab };
}

export async function ownedConnection(browser, runnerRoot, sessionId = null, timeout = startupMs) {
  let connection;
  await browser.waitUntil(async () => {
    connection = await browser.execute(async sessionId => {
      const entries = sessionId === null ? Object.entries(window.__wg3Observation.snapshots)
        : [[sessionId, null]];
      if (entries.length !== 1) return null;
      const [session, observed] = entries[0];
      return { session, snapshot: observed ?? await window.__TAURI_INTERNALS__.invoke('runner_observe', { id: session }) };
    }, sessionId);
    return connection && connection.snapshot.state !== 'connecting';
  }, { timeout, timeoutMsg: 'Owned Hub Runner observation did not settle' }).catch(async error => {
    const diagnostic = await browser.execute(() => ({
      launchFailure: window.__wg3Observation?.launchFailure,
      sessions: Object.entries(window.__wg3Observation?.snapshots ?? {}).map(([id, state]) =>
        ({ id, state: state?.state, generation: state?.features?.generation })),
      status: [...document.querySelectorAll('[role="status"], [role="alert"]')].map(node => node.textContent)
    }));
    if (diagnostic.launchFailure) throw new BlockedPrerequisite('Owned Runner launch failed: ' + diagnostic.launchFailure);
    throw new UnverifiedObservation(error.message + ': ' + JSON.stringify(diagnostic));
  });
  if (connection.snapshot.state !== 'ready') {
    const detail = connection.snapshot.detail;
    throw new BlockedPrerequisite('Owned Runner control ' + connection.snapshot.state
      + (typeof detail === 'string' ? ' / ' + detail : ''));
  }
  const { snapshot } = connection;
  assert.ok(snapshot.observationSerial > 0);
  assert.ok(snapshot.observationAgeMs >= 0);
  assert.ok(snapshot.features?.generation > 0);
  if (runnerRoot) assert.ok(sameInstallation(snapshot.features.runnerRoot, runnerRoot),
    'Owned session must use the selected installation');
  if (!snapshot.features.sessionConfig?.operations?.includes('session_config.inspect')) throw new BlockedPrerequisite(
    'Unsupported capability: ordinary session_config.inspect is required.');
  return { ...connection, generation: snapshot.features.generation };
}

export async function visibleConfiguration(browser, connection) {
  let actual;
  await browser.waitUntil(async () => {
    actual = await mountedRunner(browser, 'configuration', connection.session);
    return !!actual;
  }, { timeout: startupMs, timeoutMsg: 'Visible session canonical configuration unavailable' });
  assert.ok(isInspection(actual));
  return actual;
}

export function finalReceipt(snapshot, connection, admission, operation = 'session_config.inspect') {
  correlated(snapshot, connection);
  if (admission.state !== 'submitted') {
    if (admission.state === 'not-sent') throw new Error('Read-only request not sent: ' + admission.detail);
    throw new UnverifiedObservation('Native transport effect unknown; do not replay.');
  }
  if (admission.generation !== connection.generation) throw new UnverifiedObservation('Stale submission generation');
  const result = snapshot.features.results.find(r => r.id === admission.id && r.feature === 'session_config'
    && r.operation === operation && r.phase === 'completed');
  if (result?.state === 'outcome-unknown') throw new UnverifiedObservation('Authoritative response unknown; do not replay.');
  return result;
}
export async function interaction(hub, connection, fields) {
  const admission = await hub.browser.execute((id, fields) => window.__TAURI_INTERNALS__.invoke('runner_feature', { epoch: window.__HUB_EPOCH__,
    id, request: { feature: 'interaction', request: { api_version: 1, ...fields } },
  }), connection.session, fields);
  assert.equal(admission.state, 'submitted', 'Foreground input request must be sent once');
  assert.equal(admission.generation, connection.generation);
  let result;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    result = snapshot.features.results.find(r => r.id === admission.id && r.feature === 'interaction');
    return result && ['accepted', 'rejected', 'failure', 'outcome-unknown'].includes(result.state);
  }, 'Foreground input receipt unavailable');
  assert.equal(result.state, 'accepted', result.code);
  return result.reply;
}

export async function inspectRequest(browser, connection, request) {
  assert.equal(request.operation, 'session_config.inspect');
  return readConfigRequest(browser, connection, request);
}

export function planRequest(browser, connection, desired) {
  return readConfigRequest(browser, connection, { operation: 'session_config.plan', api_version: 1, desired });
}

export async function readConfigRequest(browser, connection, request) {
  const admission = await browser.execute((id, request) => window.__TAURI_INTERNALS__.invoke(
    'runner_feature', { epoch: window.__HUB_EPOCH__, id, request: { feature: 'session_config', request } }), connection.session, request);
  // Classify provably unsent/uncertain transport before waiting for any response.
  finalReceipt(connection.snapshot, connection, admission, request.operation);
  let result;
  await browser.waitUntil(async () => {
    const snapshot = await observeConnection(browser, connection);
    result = finalReceipt(snapshot, connection, admission, request.operation);
    return !!result;
  }, { timeout: startupMs, timeoutMsg: 'Read-only authoritative receipt unverified; do not resubmit' }).catch(error => {
    if (error instanceof assert.AssertionError || error instanceof UnverifiedObservation) throw error;
    throw new UnverifiedObservation(error.message);
  });
  return { admission, result };
}
export async function inspection(browser, connection) {
  const response = await inspectRequest(browser, connection,
    { operation: 'session_config.inspect', api_version: 1, offset: 0 });
  if (response.result.state === 'rejected') throw new BlockedPrerequisite(
    'Ordinary session_config.inspect rejected: ' + response.result.code);
  assert.equal(response.result.state, 'accepted');
  assert.ok(isInspection(response.result.reply));
  return response;
}
export function receiptEvidence(response) {
  return { transport: response.admission, authoritative: { id: response.result.id,
    state: response.result.state, phase: response.result.phase, code: response.result.code ?? null } };
}
