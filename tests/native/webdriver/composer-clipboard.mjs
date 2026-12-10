import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { commandMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { instructionSelector } from './composer-attachments.mjs';
import { readyInstalledHub } from './runner-flow.mjs';

async function withWindowsClipboard(text, run) {
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $clipboard = [Windows.Forms.Clipboard]
    $previous = $clipboard::GetDataObject()
    $text = $env:HUB_COMPOSER_PROBE_TEXT
    $clipboard::SetText($text)
    try {
      [Console]::WriteLine('ready')
      $null = [Console]::ReadLine()
    } finally {
      if ([string]::Equals($clipboard::GetText(), $text, [StringComparison]::Ordinal)) {
        if ($null -eq $previous -or $previous.GetFormats().Count -eq 0) { $clipboard::Clear() }
        else { $clipboard::SetDataObject($previous, $true) }
      }
    }
  `;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, HUB_COMPOSER_PROBE_TEXT: text }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exit = once(child, 'close').then(([code]) => code, () => null);
  try {
    const started = once(child.stdout, 'data', { signal: AbortSignal.timeout(commandMs) });
    const marker = await Promise.race([started.then(([chunk]) => chunk.toString().trim()), exit.then(() => null)]);
    if (marker !== 'ready') throw new BlockedPrerequisite('Windows clipboard fixture could not seed text');
    return await run();
  } finally {
    child.stdin.end();
    const code = await exit;
    if (code !== 0) throw new BlockedPrerequisite('Windows clipboard fixture failed to seed or restore text');
  }
}

export function composerClipboardCase(runnerRoot) {
  let runner;
  return defineNativeCase({
    id: 'composer-clipboard', presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const original = 'before replaced after';
      const marker = 'clipboard-' + randomUUID();
      const text = Array.from({ length: 40 }, () => marker).join('\r\n');
      const evidence = {};
      runner = await hub.addRunner();
      await withWindowsClipboard(text, async () => {
        for (const surface of ['runner', 'single-entry']) {
          if (surface === 'single-entry') await hub.selectSingleEntry();
          const field = instructionSelector(surface);
          await hub.draft(surface, original);
          const base = (await hub.dom.state(field)).rect.height;
          await browser.execute(field => document.querySelector(field).setSelectionRange(7, 15), field);
          await hub.dom.click('.instruction-actions button:first-child');
          const expected = 'before ' + text.replaceAll('\r\n', '\n') + ' after';
          await hub.wait(async () => (await hub.dom.state(field))?.value === expected,
            'Native clipboard text did not replace the selection in ' + surface);
          const geometry = await browser.execute(field => {
            const input = document.querySelector(field);
            const composer = input.closest('.composer').getBoundingClientRect();
            const [paste, send] = input.parentElement.querySelectorAll('button');
            const left = paste.getBoundingClientRect(), right = send.getBoundingClientRect();
            const output = (document.querySelector('.terminal-host') ?? document.querySelector('.output')).getBoundingClientRect();
            return { inputHeight: input.clientHeight, outputHeight: output.height, pasteWidth: left.width,
              sendWidth: right.width, ordered: left.right <= right.left,
              contained: input.getBoundingClientRect().right <= left.left && right.right <= composer.right
                && right.bottom <= composer.bottom, bottomGap: composer.bottom - right.bottom };
          }, field);
          assert.ok(geometry.inputHeight > base && geometry.outputHeight > 45, JSON.stringify(geometry));
          assert.ok(geometry.ordered && geometry.contained && geometry.bottomGap <= 8, JSON.stringify(geometry));
          assert.equal(geometry.pasteWidth, 30);
          assert.equal(geometry.sendWidth, 30);
          await hub.dom.key(field, 'z', { ctrlKey: true });
          assert.equal((await hub.dom.state(field)).value, original);
          await hub.dom.key(field, 'y', { ctrlKey: true });
          assert.equal((await hub.dom.state(field)).value, expected);
          evidence[surface] = geometry;
        }
      });
      return evidence;
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      await hub.selectRunner(runner);
      const displayed = await browser.execute(() => ({
        visible: document.visibilityState === 'visible',
        buttons: [...document.querySelectorAll('.runner-composer .instruction-actions button')]
          .map(button => ({ title: button.title, visible: button.getBoundingClientRect().height === 30 })),
      }));
      assert.equal(displayed.visible, true);
      assert.deepEqual(displayed.buttons.map(button => button.visible), [true, true]);
      return displayed;
    },
  });
}
