import { invoke as nativeInvoke } from 'hub-real-tauri-core';
import { installRunnerTransport } from '../../fixtures/runner-transport.mjs';

export * from 'hub-real-tauri-core';

// Only Runner fixture RPCs are substituted. Tauri events, platform commands,
// Hub log storage and attachment previews still use the real bridge.
const runnerCommands = new Set([
  'runner_location_read', 'runner_location_save', 'runner_resolve',
  'hub_attach', 'hub_checkpoint', 'hub_detach', 'pty_promote', 'pty_release', 'pty_open', 'pty_write', 'pty_resize', 'pty_ack', 'pty_close',
  'runner_observe', 'runner_refresh_observation', 'runner_command',
  'runner_feature', 'runner_reference',
]);
sessionStorage.setItem('fixture.runner-installation-root', '/fixture/install');
const fixtureInvoke = installRunnerTransport({ referenceOptions: { work: true, auto: true } }, true);
export function invoke(command, args, options) {
  return runnerCommands.has(command) ? fixtureInvoke(command, args) : nativeInvoke(command, args, options);
}
