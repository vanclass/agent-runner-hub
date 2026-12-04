import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { mountedRunner } from './mounted-runner.mjs';

const command = promisify(execFile);

export async function installedFixtureRequest(root, script) {
  const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
  const { stdout } = await command(python, ['-I', '-c', 'import sys; print(sys._base_executable)'],
    { cwd: root, timeout: startupMs, windowsHide: true });
  const program = stdout.trim();
  assert.ok(path.isAbsolute(program));
  return { program, args: ['-I', script, root], cwd: root, env: {
    __PYVENV_LAUNCHER__: python, PYTHONIOENCODING: 'utf-8', TERM: 'xterm-256color',
  } };
}

export async function waitTerminalFixture(hub) {
  let state;
  await hub.wait(async () => {
    state = await mountedRunner(hub.browser, 'terminal-fixture-state');
    return state?.error || state?.event?.kind === 'exit';
  }, 'Owned terminal fixture did not exit');
  assert.deepEqual({ code: state.event?.exit?.code, settled: state.event?.exit?.settled, error: state.error },
    { code: 0, settled: true, error: undefined }, (await hub.terminal.buffer()).full.slice(-2500));
  return state.cursor;
}
