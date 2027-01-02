import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { watchImageIpc } from './image-observations.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { generatedFixture } from '../../e2e/generated-image-fixture.mjs';
import { completedMarkdown } from '../../e2e/completed-markdown.mjs';

async function checkControls(browser, hub) {
  const layout = () => browser.execute(() => {
    const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
    const bar = rect('.work-pages'), jump = rect('.runner-log-latest');
    const host = rect('.terminal-host'), track = rect('.terminal-host .scrollbar.vertical');
    const center = (host.left + track.left) / 2;
    return { width: host.width, center, bar: [bar.left, bar.top, bar.width, bar.height],
      jump: jump && [jump.left + jump.width / 2, jump.bottom] };
  });
  const before = await layout();
  assert.ok(Math.abs(before.bar[0] + before.bar[2] / 2 - before.center) < 1, JSON.stringify(before));
  await browser.execute(() => document.querySelector('.terminal-host textarea')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })));
  await hub.wait(async () => !!(await layout()).jump, 'Jump button missing');
  const away = await layout();
  assert.deepEqual(away.bar, before.bar);
  assert.ok(Math.abs(away.jump[0] - away.center) < 1 && away.jump[1] < away.bar[1], JSON.stringify(away));
  await browser.execute(() => document.querySelector('.runner-log-latest').click());
  await hub.wait(async () => !(await layout()).jump, 'Jump button remained visible');
  assert.deepEqual((await layout()).bar, before.bar);
  return away;
}

async function markdownState(browser) {
  return browser.execute(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = document.querySelector('.mixed-output');
    const table = [...root.querySelectorAll('article table')].at(-1);
    const viewport = root.getBoundingClientRect();
    const bold = [...root.querySelectorAll('article strong')];
    const headers = [...table.querySelectorAll('th')];
    return {
      bold: bold.map(node => node.textContent),
      headers: headers.map(node => node.textContent),
      visibleText: [...bold, ...headers].flatMap(node => {
        const rect = node.getBoundingClientRect();
        return rect.height && rect.bottom > viewport.top && rect.top < viewport.bottom
          ? [[node.textContent, node.innerText]] : [];
      }),
      columns: [...table.querySelectorAll('tbody tr')].map(row => row.cells.length),
      emphasis: root.innerText.includes('**'),
      alignment: root.innerText.includes('|---|'),
    };
  });
}

function verifyMarkdown(state) {
  assert.deepEqual(state.bold, ['Verified', 'WG4 Runner is implemented and partially verified.',
    'Authenticated validation remains incomplete.']);
  assert.deepEqual(state.headers, ['Execution', 'Observed tokens', 'Outcome']);
  assert.deepEqual(state.columns, [3, 3, 3, 3]);
  assert.equal(state.emphasis, false);
  assert.equal(state.alignment, false);
  for (const [expected, actual] of state.visibleText) assert.equal(actual, expected);
}

function imageCounters(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  const script = `$root = ${pid}
    $cohort = [Collections.Generic.HashSet[int]]::new()
    [void]$cohort.Add($root)
    $tree = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId)
    do {
      $previous = $cohort.Count
      foreach ($row in $tree) { if ($cohort.Contains($row.ParentProcessId)) { [void]$cohort.Add($row.ProcessId) } }
    } while ($cohort.Count -ne $previous)
    $samples = @(foreach ($member in $cohort) {
      $process = Get-Process -Id $member -ErrorAction SilentlyContinue
      $group = if ($member -eq $root) { 'hub' } elseif ($process.ProcessName -eq 'msedgewebview2') { 'webview' }
        elseif ($process.ProcessName -eq 'python') { 'runner' }
      if ($process -and $group) { [pscustomobject]@{ id = "$member/$($process.StartTime.Ticks)"; group = $group
        cpuMs = $process.TotalProcessorTime.TotalMilliseconds; privateBytes = $process.PrivateMemorySize64 } }
    })
    ConvertTo-Json -InputObject $samples -Compress`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script],
    { windowsHide: true, encoding: 'utf8', timeout: 8000 }));
}

async function measureLocalImage(browser, label, pid) {
  await watchImageIpc(browser);
  const sample = () => {
    try { return imageCounters(pid); }
    catch (error) { return { unavailable: String(error.message) }; }
  };
  const before = sample();
  const result = await browser.execute(label => new Promise(done => {
    const { calls, restore } = window.imageIpc;
    let loadedAt;
    const button = [...document.querySelectorAll('.mixed-output .agent-reference')].find(node => node.textContent === label);
    button.scrollIntoView({ block: 'center' });
    const start = performance.now();
    button.click();
    function frame() {
      const now = performance.now();
      const dialog = document.querySelector('dialog[open]');
      const image = dialog?.querySelector('img');
      const width = image?.checkVisibility() ? image.naturalWidth : 0;
      if (width) loadedAt ??= now - start;
      const pending = calls.some(call => call.ms === undefined);
      if (now - start < 7500 && (pending || !width && !calls.some(call => call.reason))) return requestAnimationFrame(frame);
      restore();
      done({ width, height: image?.naturalHeight ?? 0, visibleMs: loadedAt, calls });
    }
    requestAnimationFrame(frame);
  }), label);
  const after = sample();
  if (!Array.isArray(before) || !Array.isArray(after)) return { ...result, counters: { before, after } };
  const counters = {};
  for (const process of after) {
    const previous = before.find(sample => sample.id === process.id && sample.group === process.group);
    if (!previous) continue;
    const delta = counters[process.group] ??= { count: 0, cpuMs: 0, privateBytes: 0 };
    delta.count++;
    delta.cpuMs += process.cpuMs - previous.cpuMs;
    delta.privateBytes += process.privateBytes - previous.privateBytes;
  }
  return { ...result, counters };
}

async function verifyLocalReferences(browser, hub, pid) {
  const viewer = hub.attachments.viewer;
  const close = async () => {
    await browser.execute(() => document.querySelector('dialog[open]')
      .dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })));
    await hub.wait(async () => !(await viewer.state()), 'Local reference viewer did not dismiss');
  };
  const open = label => browser.execute(label => {
    const button = [...document.querySelectorAll('.mixed-output .agent-reference')]
      .find(node => node.textContent === label);
    button.scrollIntoView({ block: 'center' });
    button.click();
  }, label);
  await open('Task report');
  await hub.wait(async () => (await viewer.state())?.text?.includes('Task Number: 1008'),
    'Relative report did not open through Runner presentation');
  await close();
  await open('Local notes');
  await hub.wait(async () => (await viewer.state())?.text?.includes('Native local reference'),
    'Native local Markdown document did not open');
  await close();
  await open('Local photo');
  await hub.wait(async () => (await viewer.state())?.image?.naturalWidth === 2,
    'Native local Markdown image did not open');
  const photo = (await viewer.state()).image;
  assert.equal(photo.naturalHeight, 1);
  await close();
  const cold = await measureLocalImage(browser, 'Local benchmark photo', pid);
  assert.deepEqual([cold.width, cold.height], [2048, 1280], JSON.stringify(cold));
  assert.equal(cold.calls.length, 1, 'Expected one observed native image acquisition');
  await close();
  const warm = await measureLocalImage(browser, 'Local benchmark photo', pid);
  assert.equal(warm.width, cold.width, JSON.stringify(warm));
  if (cold.calls[0].command === 'agent_reference_image') assert.deepEqual(warm.calls.map(call => call.bytes), [0]);
  await close();
  const large = await measureLocalImage(browser, 'Large local photo', pid);
  if (cold.calls[0].command === 'agent_reference_image') assert.deepEqual([large.width, large.height], [2304, 1440]);
  else assert.deepEqual(large.calls.map(call => call.reason), ['oversize']);
  await close();
  await browser.execute(() => {
    const root = document.querySelector('.mixed-output');
    root.scrollTop = root.scrollHeight;
  });
  return { relativeReport: '1008', document: 'Native local reference', image: [photo.naturalWidth, photo.naturalHeight], cold, warm, large };
}

async function observeMixed(browser, snapshot) {
  const hub = new HubActions(browser);
  const sample = () => browser.execute(() => {
    const root = document.querySelector('.mixed-output');
    if (!root) return null;
    const photos = [...root.querySelectorAll('.output-image img')];
    return {
      urls: photos.map(photo => photo.src),
      placements: [...root.querySelectorAll('article h2')].map(h =>
        h.nextElementSibling?.querySelector('img')?.naturalWidth ? h.textContent : null),
      syntax: root.querySelector('article')?.innerText.includes('!['),
      decoded: photos.filter(photo => photo.naturalWidth === 2 && photo.checkVisibility()).length,
      rich: ['h1', 'strong', 'td', 'li:last-child'].map(selector => root.querySelector(selector)?.textContent),
      top: root.scrollTop, bottom: root.scrollHeight - root.clientHeight - root.scrollTop,
    };
  });
  const original = await snapshot();
  const rect = await browser.getWindowRect();
  const stages = [];
  await hub.wait(async () => (await sample())?.decoded === 6, 'Missing decoded inline previews');
  const { urls } = await sample();
  assert.equal(new Set(urls).size, 3);
  assert.deepEqual(urls.slice(0, 3), urls.slice(3).reverse());
  // Verify each fitted viewport against the original resources.
  async function check(stage, maximized, edge) {
    await hub.wait(async () => {
      const os = await snapshot();
      assert.equal(os.hwnd, original.hwnd);
      assert.equal(os.pid, original.pid);
      const g = await mountedRunner(browser, 'geometry-state');
      if (!os.visible || os.maximized !== maximized || !g?.usesConPty || g.fitting || g.suspended ||
        g.cols !== g.fit?.cols || g.rows !== g.fit?.rows) return false;
      const last = stages.at(-1);
      if (last && last.cols === g.cols && last.rows === g.rows) return false;
      const state = await sample();
      if (!state || state[edge] > 2 || state.top + state.bottom < 100) return false;
      assert.deepEqual(state.urls, urls);
      assert.equal(state.decoded, 6);
      verifyMarkdown(await markdownState(browser));
      assert.deepEqual(state.placements, ['Sol', 'Mira', 'Luna']);
      assert.equal(state.syntax, false);
      assert.deepEqual(state.rich, ['Results', 'Verified', 'Red', 'result 59']);
      stages.push({ stage, cols: g.cols, rows: g.rows, edge, decoded: state.decoded, rich: state.rich });
      return true;
    }, stage + ' mixed viewport did not settle').catch(async error => {
      const state = await sample();
      console.log(stage, stages, await mountedRunner(browser, 'geometry-state'),
        state && { ...state, urls: state.urls.length }, await snapshot());
      throw error;
    });
  }
  // Trigger a fit now that the controlled surface is bound to Local Control.
  await browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|show', { label: 'main' }));
  await browser.setWindowRect(rect.x, rect.y, rect.width + 50, rect.height);
  await check('initial', false, 'bottom');
  const scroll = async edge => {
    await browser.execute(edge => {
      const root = document.querySelector('.mixed-output');
      root.scrollTop = edge === 'top' ? 0 : root.scrollHeight;
    }, edge);
    await hub.wait(async () => (await sample())?.[edge] < 2, 'Cannot scroll to ' + edge);
  };
  await scroll('top');
  await browser.setWindowRect(rect.x, rect.y, rect.width + 110, rect.height + 60);
  await check('resize', false, 'top');
  await browser.maximizeWindow();
  await check('maximize', true, 'top');
  await scroll('bottom');
  await browser.setWindowRect(rect.x, rect.y, rect.width, rect.height);
  await check('restore', false, 'bottom');
  return { stages, retained: urls.length };
}

async function measureTabReturn(browser) {
  const result = await browser.execute(() => new Promise(done => {
    const runner = document.querySelector('.runner-row .nav-row[aria-current="page"]');
    const single = document.querySelector('.nav-row.single-entry');
    if (!runner || !single) return done({ timedOut: true });
    const start = performance.now();
    let away, returning;
    single.click();
    function frame() {
      const now = performance.now();
      if (now - start > 5000) return done({ timedOut: true });
      const reader = document.querySelector('.mixed-output[aria-hidden="false"]');
      if (away === undefined && single.classList.contains('active') && !reader) {
        away = now - start;
        returning = performance.now();
        runner.click();
      } else if (away !== undefined && reader?.querySelector('article h1')?.textContent === 'Results') {
        return done({ awayMs: away, returnMs: now - returning });
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
  assert.ok(!result.timedOut, 'Work reader did not return after the tab switch');
  return result;
}

export function pageCase(source, coverage = false, mixed = false, latency = false) {
  let root, identity, atCut, afterOutput;
  const signal = name => writeFile(path.join(root, 'signals', name), '', { flag: 'wx' });
  const inspect = browser => browser.execute(() => {
    const buttons = [...document.querySelectorAll('.work-pages button')];
    return { labels: buttons.map(b => b.textContent).join(''), current: buttons.find(b => b.ariaCurrent)?.textContent,
      disabled: buttons.map(b => b.disabled), output: [...document.querySelectorAll('.terminal-host .xterm-rows')].find(el =>
        el.checkVisibility({ visibilityProperty: true }))?.innerText };
  });
  return defineNativeCase({
    id: latency ? 'page-latency' : mixed ? 'mixed-resize' : coverage ? 'runner-live-coverage' : 'runner-work-pages',
    presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'pages');
      await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      for (const name of ['availability', 'continuity', 'pages']) await signal(name);
      if (coverage) await signal('coverage');
      if (mixed) await writeFile(path.join(root, 'signals/answer'), completedMarkdown(true));
      if (mixed) await writeFile(path.join(root, 'signals/mixed'), Buffer.from(generatedFixture().generatedPng).toString('base64'));
      if (mixed) {
        const text = path.join(profile, '한글 notes (WG3) & #50%.txt');
        const photo = path.join(profile, '한글 photo (WG3) & #50%.png');
        const benchmark = path.join(profile, 'Local benchmark photo.png');
        const large = path.join(profile, 'Large local photo.png');
        for (const [file, width, height] of [[benchmark, 2048, 1280], [large, 2304, 1440]]) {
          const png = new PNG({ width, height });
          png.data.fill(127);
          await writeFile(file, PNG.sync.write(png, { colorType: 2, deflateLevel: 0 }));
        }
        await writeFile(text, 'Native local reference\n');
        await writeFile(photo, Buffer.from(generatedFixture().generatedPng));
        await mkdir(path.join(root, 'signals/reports'));
        await writeFile(path.join(root, 'signals/reports/report_1008.md'),
          await readFile(new URL('../../../reports/report_1008.md', import.meta.url)));
        await writeFile(path.join(root, 'signals/ordinary-references.md'),
          '[Task report](reports/report_1008.md)\n\n' +
          [[text, 'Local notes'], [photo, 'Local photo'], [benchmark, 'Local benchmark photo'], [large, 'Large local photo']]
            .map(([file, label]) => `[${label}](<${file}>)`).join('\n\n'));
      }
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      await view.show();
      await hub.wait(async () => (await mountedRunner(browser, 'state'))?.connection === 'ready', 'Runner startup', 120000);
      identity = await mountedRunner(browser, 'identity');
      const assigned = (await view.activity()).find(row => row.tab === identity.tab);
      if (mixed) await hub.wait(() => mountedRunner(browser, 'hold-markdown'), 'Missing presentation reader');
      await signal(assigned.runner);
      if (mixed) {
        await hub.wait(() => browser.execute(() => document.querySelectorAll('.mixed-output figure.output-image').length === 3),
          'Missing generated-image figure slots', 60000);
        // Drive each figure's demand even when the fitted viewport shows only one.
        await (async () => {
          for (let index = 0; index < 3; index++) {
            await browser.execute(index => document.querySelectorAll('.mixed-output figure.output-image')[index]
              .scrollIntoView({ block: 'center' }), index);
            await hub.wait(async () => {
              const error = await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => '');
              if (error) throw new Error(error);
              return browser.execute(index => document.querySelectorAll('.mixed-output figure.output-image')[index]
                ?.querySelector('img')?.naturalWidth === 2, index);
            }, 'Missing decoded mixed image figure ' + index, 60000);
          }
        })().catch(async error => {
          const media = await browser.execute(async id => {
            const invoke = window.__TAURI_INTERNALS__.invoke;
            const images = [...document.querySelectorAll('.mixed-output .output-image')];
            const result = { positions: images.map(node => ({
              displayed: !!node.querySelector('img'), status: node.querySelector('[role="status"]')?.textContent,
            })), galleryCount: document.querySelector('.gallery-entry')?.textContent };
            try {
              const snapshot = await invoke('runner_observe', { id });
              const inventory = await invoke('runner_images_list', { id });
              const expected = inventory.images[0];
              result.files = snapshot.generatedImageFiles;
              result.inventory = inventory.images.length;
              if (expected) {
                const bytes = await invoke('runner_image_read', { id, imageId: expected.imageId, expected });
                result.sample = { binary: bytes instanceof ArrayBuffer, bytes: bytes.byteLength };
              }
            } catch (error) {
              result.imageError = { code: error?.code, detail: error?.detail };
            }
            return result;
          }, identity.session);
          console.log(await mountedRunner(browser, 'page-status'), media);
          throw error;
        });
        await browser.execute(() => {
          const root = document.querySelector('.mixed-output');
          root.scrollTop = root.scrollHeight;
        });
        await hub.wait(() => mountedRunner(browser, 'markdown-idle'), 'Native presentation did not settle');
        const before = await mountedRunner(browser, 'markdown-cut', 'before');
        assert.deepEqual(before?.sizes, [512, 512, 272]);
        assert.equal(before.cursor, before.end);
        assert.deepEqual(before.tail.slice(-2), [0, 0]);
        const cut = await mountedRunner(browser, 'markdown-cut', 'release');
        assert.equal(cut.length, before.end - 1, JSON.stringify({ before, cut }));
        assert.equal(cut.cursor, before.cursor - 2);
        assert.ok(cut.unchanged);
        atCut = await markdownState(browser);
        await mountedRunner(browser, 'markdown-notice');
        await hub.wait(() => browser.execute(() => {
          const text = document.querySelector('.mixed-output')?.innerText;
          return text?.includes('thread notice') && text.includes('ordinary output');
        }), 'Missing follow-up output');
        afterOutput = await markdownState(browser);
        const followup = await mountedRunner(browser, 'markdown-followup');
        assert.deepEqual(followup, { valid: true, changes: [] });
        const local = await verifyLocalReferences(browser, hub, (await view.snapshot()).pid);
        return { identity, synthetic: true, before, cut, atCut, afterOutput, local };
      }
      try {
        await hub.wait(async () => (await inspect(browser)).current === '1' &&
          (await inspect(browser)).output?.includes('body 7'), 'No seventh work', 60000);
      } catch (e) {
        console.log('Fixture', await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => 'no error'),
          await inspect(browser), await mountedRunner(browser, 'page-status'));
        throw e;
      }
      if (latency) return { identity };
      if (coverage) {
        await hub.wait(async () => (await inspect(browser)).output?.includes('body 7'), 'Missing live page');
        assert.ok(await mountedRunner(browser, 'short-scrollback') < 190);
        await signal('evict');
        await hub.wait(() => mountedRunner(browser, 'start-evicted'), 'Starting marker retained');
        await hub.wait(async () => (await inspect(browser)).output?.includes('scroll 199'), 'Missing live tail');
        const position = () => mountedRunner(browser, 'live-position');
        await browser.execute(() => {
          const output = document.querySelector('.terminal-host > .xterm');
          const rows = output.querySelector('.xterm-rows');
          const slider = output.querySelector('.scrollbar.vertical .slider');
          const samples = window.pageSamples = { frames: 0, blanks: 0, shifts: 0, resets: 0, steps: [] };
          const sample = () => {
            if (!window.pageSamples) return;
            samples.frames++;
            if (!rows.isConnected || !rows.innerText.trim() || !rows.checkVisibility({ visibilityProperty: true })) samples.blanks++;
            const step = rows.innerText.match(/visible_progress step (\d+)/)?.[1];
            if (step && !samples.steps.includes(step)) samples.steps.push(step);
            if (samples.top && rows.firstElementChild.textContent !== samples.top) samples.shifts++;
            if (!slider?.offsetHeight || slider.getBoundingClientRect().top <= rows.getBoundingClientRect().top) samples.resets++;
            requestAnimationFrame(sample);
          };
          sample();
        });
        await signal('visible_progress');
        await hub.wait(async () => (await inspect(browser)).output?.includes('visible_progress step 11'), 'Missing visible progress');
        await browser.execute(() => document.querySelector('.terminal-host > .xterm textarea')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })));
        await hub.wait(async () => {
          const p = await position();
          return p && p.top > 0 && p.top < p.bottom && (await inspect(browser)).output?.includes(p.row);
        }, 'PageUp did not suspend follow');
        const before = await mountedRunner(browser, 'live-position', 'mark');
        assert.equal(before.top, before.anchor, 'Initial row marker');
        await browser.execute(() => {
          window.pageSamples.top = document.querySelector('.terminal-host > .xterm .xterm-rows').firstElementChild.textContent;
        });
        await signal('progress');
        await hub.wait(async () => (await position())?.tail.includes(' progress step 11'), 'No progress update');
        await signal('more');
        await hub.wait(async () => (await position())?.tail.includes('continued seven'), 'No append');
        const after = await position();
        const samples = await browser.execute(() => {
          const result = window.pageSamples;
          delete window.pageSamples;
          return result;
        });
        assert.ok(samples.frames > 1 && samples.steps.length > 1, JSON.stringify(samples));
        assert.deepEqual([samples.blanks, samples.shifts, samples.resets], [0, 0, 0]);
        // Full scrollback evicts old rows on append. Follow the visible
        // content and its xterm marker, whose buffer index moves with it.
        assert.equal(after.row, before.row);
        assert.equal(after.top, after.anchor, 'Retained row marker');
        await browser.execute(() => document.querySelector('.runner-log-latest').click());
        const status = await mountedRunner(browser, 'page-status');
        assert.deepEqual(status.records.map(row => row[2]), [true, true, true, false, true, false, false]);
        return { identity, evicted: true, status, samples, before, after };
      }
      const click = index => browser.execute(i => document.querySelectorAll('.work-pages button')[i].click(), index);
      assert.deepEqual((await inspect(browser)).disabled.slice(0, 2), [true, true]);
      await signal('evict');
      await hub.wait(async () => (await inspect(browser)).output?.includes('scroll 199'), 'Missing scrollback');
      const initial = await checkControls(browser, hub);
      const { x, y, width, height } = await browser.getWindowRect();
      await browser.setWindowRect(x, y, width - 120, height);
      await hub.wait(() => browser.execute(previous =>
        document.querySelector('.terminal-host').getBoundingClientRect().width !== previous, initial.width),
      'Viewport did not resize');
      const resized = await checkControls(browser, hub);
      await browser.setWindowRect(x, y, width, height);
      await click(8);
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 2'), 'Missing historical rows');
      const sixth = await mountedRunner(browser, 'page-status');
      assert.equal(sixth.selectedKey, sixth.occurrences[1][0]);
      assert.equal(sixth.records[1][0], 'pure-direct-run');
      const first = await inspect(browser);
      assert.equal(first.labels, '«‹67›»');
      assert.equal(first.current, '6');
      await click(4);
      await hub.wait(async () => (await inspect(browser)).current === '7' &&
        (await inspect(browser)).output.includes('body 1'), 'Single step to first execution');
      assert.deepEqual((await inspect(browser)).disabled.slice(-2), [true, true]);
      await click(0);
      await hub.wait(async () => (await inspect(browser)).current === '2', 'Five steps back');
      await click(1);
      await hub.wait(async () => (await inspect(browser)).current === '1', 'Back to live');
      await click(8);
      await hub.wait(async () => (await inspect(browser)).current === '6', 'Five steps');
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2]
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })));
      const status = await mountedRunner(browser, 'page-status');
      assert.deepEqual(status.records.map(r => r[2]), [true, true, true, true, true, true, false]);
      assert.deepEqual(status.records.map(r => r[0]), ['direct-run', 'pure-direct-run', 'issue-run', 'subagent-run',
        'task-run', 'task-run', 'task-run']);
      await hub.wait(() => browser.execute(() => !!document.querySelector('.hub-context-menu [role=menuitem]:enabled')), 'No delete');
      await browser.execute(() => document.querySelector('.hub-context-menu [role=menuitem]').click());
      await hub.wait(async () => (await inspect(browser)).current === '5', 'Delete sixth');
      await click(4);
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 5'), 'Resumed fifth');
      assert.ok((await inspect(browser)).output.includes('before interruption'));
      const resumed = await mountedRunner(browser, 'page-status');
      assert.deepEqual(resumed.occurrences.filter(([, task]) => task === '5'), [[resumed.selectedKey, '5']]);
      await signal('more');
      await hub.wait(async () => await hub.terminal.find('continued seven') >= 0, 'Missing pre-recovery output');
      assert.equal((await inspect(browser)).current, '3');
      const epoch = (await view.tray()).epoch;
      await view.tray('recover');
      await view.restored(epoch);
      await browser.switchToWindow('main');
      try {
        await hub.wait(async () => (await inspect(browser)).output?.includes('body 5'), 'Restore fifth');
      } catch (error) {
        const status = await mountedRunner(browser, 'page-status');
        const restored = await mountedRunner(browser, 'history-status');
        const { current, labels, output } = await inspect(browser);
        throw Error(error.message + JSON.stringify({ current, labels, output: output?.slice(-200),
          records: status?.records, index: restored?.index, text: restored?.text?.slice(-200) }));
      }
      assert.deepEqual(await mountedRunner(browser, 'identity'), identity);
      return { identity, first, status, initial, resized };
    },
    async observe(browser, snapshot) {
      if (latency) {
        const { measurePages } = await import('./page-latency.mjs');
        return measurePages(browser, new HubActions(browser), identity, signal);
      }
      if (mixed) {
        verifyMarkdown(atCut);
        verifyMarkdown(afterOutput);
        const live = await observeMixed(browser, snapshot);
        await signal('next-page');
        const hub = new HubActions(browser);
        // Resizing a scrolled reader can preserve the prior page when new output arrives.
        await hub.wait(async () => (await mountedRunner(browser, 'page-status')).occurrences.at(-1)?.[1] === '8',
          'Missing next work after mixed output');
        if ((await inspect(browser)).current === '2') {
          await browser.execute(() => [...document.querySelectorAll('.work-pages button')]
            .find(el => el.textContent === '1').click());
        }
        await hub.wait(async () => (await inspect(browser)).output?.includes('independent eight'),
          'Missing output on the new page');
        for (const number of ['2', '1', '2']) {
          await browser.execute(number => [...document.querySelectorAll('.work-pages button')]
            .find(el => el.textContent === number).click(), number);
          await hub.wait(async () => (await inspect(browser)).current === number, 'Wrong work page');
          if (number === '1') {
            assert.equal(await browser.execute(() => !!document.querySelector('.mixed-output')), false);
            continue;
          }
          await hub.wait(() => browser.execute(() => {
            const root = document.querySelector('.mixed-output');
            return root?.querySelectorAll('article strong').length === 3 &&
              [...root.querySelectorAll('article table tr')].at(-1)?.cells.length === 3 &&
              root.querySelectorAll('.output-image img').length === 6;
          }), 'Missing retained Markdown or images');
          verifyMarkdown(await markdownState(browser));
        }
        // Offscreen Markdown can be layout-skipped. Bring each final status
        // line into view and verify what the reader can actually see.
        const displayed = [];
        for (const index of [1, 2]) {
          await browser.execute(index => document.querySelectorAll('.mixed-output article strong')[index]
            .scrollIntoView({ block: 'center' }), index);
          const state = await markdownState(browser);
          verifyMarkdown(state);
          assert.ok(state.visibleText.some(([, actual]) => actual === state.bold[index]));
          displayed.push(state.bold[index]);
        }
        return { ...live, revisited: true, displayed, tabSwitch: await measureTabReturn(browser) };
      }
      if (coverage) {
        const visible = () => browser.execute(() => {
          const rows = document.querySelector('.terminal-host > .xterm .xterm-rows');
          const warning = document.querySelector('.work-pages [role=status]');
          return rows?.checkVisibility({ visibilityProperty: true }) && rows.innerText.includes('continued seven')
            && !warning;
        });
        await new HubActions(browser).wait(visible, 'Missing retained continuation');
        assert.equal((await inspect(browser)).current, '1');
        return { live: await visible(), continuation: 'continued seven' };
      }
      const old = await inspect(browser);
      assert.equal(old.current, '3');
      assert.ok(old.output.includes('before interruption'));
      assert.ok(!old.output.includes('body 7'));
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2].click());
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('continued seven'), 'Missing continuation');
      const current = await inspect(browser);
      assert.equal(current.labels, '«‹12345›»');
      await signal('next-page');
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('independent eight'),
        'Missing independent work after WebView replacement');
      const next = await inspect(browser);
      assert.equal(next.current, '1');
      assert.ok(!next.output.includes('continued seven'));
      const hub = new HubActions(browser);
      await hub.wait(async () => (await mountedRunner(browser, 'page-status')).records.at(-2)?.[2],
        'Seventh execution did not settle');
      const menus = [];
      for (let number = 1; number <= 5; number++) {
        await browser.execute(n => [...document.querySelectorAll('.work-pages button')]
          .find(button => button.textContent === String(n))
          .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })), number);
        await hub.wait(async () => (await mountedRunner(browser, 'page-status')).menu.length === 2, 'Page menu');
        const { menu } = await mountedRunner(browser, 'page-status');
        assert.deepEqual(menu.map(([, disabled]) => disabled), [number === 1, false]);
        menus.push(menu);
        await browser.execute(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await hub.wait(() => browser.execute(() => !document.querySelector('.hub-context-menu')), 'Dismiss page menu');
      }
      await hub.settings.edit('runnerPageRetentionCount', 3);
      await hub.wait(async () => (await inspect(browser)).labels === '«‹123›»', 'Retention reduction');
      const retained = await mountedRunner(browser, 'page-status');
      assert.deepEqual(retained.occurrences.map(([, task]) => task), ['6', '7', '8']);
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2]
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })));
      await hub.wait(() => browser.execute(() => !!document.querySelector('.hub-context-menu button:enabled')),
        'No earlier-page deletion');
      await browser.execute(() => document.querySelectorAll('.hub-context-menu button')[1].click());
      await hub.wait(async () => (await inspect(browser)).labels === '«‹1›»', 'Earlier executions still retained');
      const remaining = await mountedRunner(browser, 'page-status');
      assert.deepEqual(remaining.identity, identity);
      assert.equal(remaining.selectedKey, retained.liveKey);
      return { old, current, next, menus, retained, remaining };
    },
  });
}
