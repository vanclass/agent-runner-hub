import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolatedEnvironment } from '../../tools/native-probe/platforms/windows.mjs';
import { connectDriver, freePort } from '../../tools/native-probe/driver.mjs';
import { startupMs, pollMs } from '../../tools/native-probe/limits.mjs';

export function inspect(...args) {
  return JSON.parse(execFileSync('python', ['tests/native/video-hive.py', ...args.map(String)],
    { windowsHide: true, encoding: 'utf8' }));
}

export async function editor(attempt, executable, clip, run) {
  const port = await freePort();
  const profile = await fs.mkdtemp(path.join(attempt, 'profile-'));
  for (const sub of ['user/local', 'user/roaming', 'tmp', 'webview2']) {
    await fs.mkdir(path.join(profile, sub), { recursive: true });
  }
  const env = isolatedEnvironment(profile, port, 'focus-required', { visibleAtCreation: true });
  const child = spawn(executable, ['--video-editor', clip], {
    cwd: attempt, env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit']
  });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  const stopped = async () => {
    const result = await Promise.race([exit, delay(startupMs, 'timeout', { ref: false })]);
    if (result === 'timeout') {
      child.kill();
      await exit;
    }
    assert.equal(result, 0);
    console.log('closed', child.pid, result);
  };
  let browser;
  try {
    const deadline = Date.now() + startupMs;
    for (;;) {
      if (child.exitCode !== null || Date.now() > deadline) throw Error('Startup failed');
      const state = inspect('observe', child.pid, port);
      if (state.listeners.length && state.windows.length) {
        assert.deepEqual(state.listeners, ['127.0.0.1']);
        console.log('editor', child.pid, port, state);
        break;
      }
      await delay(pollMs);
    }
    browser = await connectDriver(port);
    await browser.waitUntil(() => browser.execute(() => {
      const v = document.querySelector('video');
      return v?.readyState >= 2 && v.currentTime > 0;
    }), { timeout: startupMs, interval: pollMs }).catch(async error => {
      console.error(await browser.execute(() => document.body.innerText.slice(0, 300)));
      throw error;
    });
    return await run(browser);
  } finally {
    if (child.exitCode === null && browser) {
      try { await browser.closeWindow(); }
      catch (error) { if (child.exitCode === null) console.warn('close response', error.message); }
    }
    if (!browser && child.exitCode === null) child.kill();
    await stopped();
    await fs.rm(profile, { recursive: true, maxRetries: 5 });
  }
}
