import assert from 'node:assert/strict';
import path from 'node:path';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { readyHub } from './webdriver/probe.mjs';

const root = process.cwd();
const runner = process.env.VIDEO_RUNNER_ROOT;
if (!runner) throw new Error('Provide the installed VIDEO_RUNNER_ROOT');
nativeSuite([{
  id: 'video-window', presentation: 'focus-required', ready: readyHub,
  async run(browser, { pid }) {
    const samples = [];
    const { execFileSync } = await import('node:child_process');
    for (let i = 0; i < 4; i++) {
      const start = Date.now();
      await browser.execute(location => window.__TAURI_INTERNALS__.invoke('show_video_editor',
        { root: location, language: 'ko', theme: 'black' }), runner);
      await browser.switchToWindow('video-editor');
      const shown = Date.now() - start;
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.video-editor[open] .video-editor-open:enabled, .video-editor [role=alert], .video-editor-empty p')),
        { timeout: 30000, interval: 30 });
      const ready = Date.now() - start;
      const status = await browser.execute(() => ({ text: document.body.innerText.slice(-500),
        open: !!document.querySelector('.video-editor-open:enabled'), ua: navigator.userAgent }));
      assert.ok(status.open, status.text);
      const metrics = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Get-Process -Id ' + pid + ' | Select-Object Handles,WorkingSet64 | ConvertTo-Json -Compress'],
      { windowsHide: true, encoding: 'utf8' }));
      const result = await browser.execute(async () => {
        const invoke = window.__TAURI_INTERNALS__.invoke;
        const display = await invoke('video_editor', { id: '', action: { kind: 'display' } });
        const jobs = await invoke('video_editor', { id: '', action: { kind: 'exports' } });
        const blocked = await invoke('hub_log', {}).then(() => false, () => true);
        return { display, jobs: jobs.jobs.length, blocked, drop: window.__HUB_WEBVIEW2_FILE_DROP__,
          identity: performance.timeOrigin };
      });
      assert.equal(typeof result.display.timeline, 'boolean');
      assert.ok(result.drop && result.blocked);
      if (i) assert.equal(result.identity, samples[0].identity);
      samples.push({ ...result, shown, ready, ...metrics });
      console.log(samples.at(-1));
      await browser.closeWindow();
      await browser.waitUntil(() => browser.execute(() => !document.querySelector('.video-editor[open]')));
      await browser.switchToWindow('main');
    }
    return { samples };
  },
  async settle(browser) { await browser.switchToWindow('main'); return { input: 'DOM only' }; },
}], { root, target: path.join(root, 'local/native-probe/target') });
