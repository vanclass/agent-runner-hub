import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { inspectRequest, readyInstalledHub, stopWatching, visibleConfiguration, visibleConnection } from './runner-flow.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { verifyWindowsClipboard } from './desktop-work-toasts.mjs';

async function compatibleAccount(hub, connection, current) {
  const field = await hub.field('account');
  const { account, model, service_tier } = current;
  for (const { value, selected, disabled } of field?.options ?? []) {
    if (disabled || selected || value?.agent_id !== account.agent_id || value.profile_name === account.profile_name)
      continue;
    let offset = 0, options_revision;
    do {
      const { result } = await inspectRequest(hub.browser, connection, {
        operation: 'session_config.inspect', api_version: 1, account: value, offset, options_revision,
      });
      const catalog = result.reply;
      if (result.state !== 'accepted' || catalog?.model_catalog_status !== 'available'
        || catalog.model_options_account?.agent_id !== value.agent_id
        || catalog.model_options_account?.profile_name !== value.profile_name) break;
      if (catalog.options.models.some(candidate => candidate.id === model.id
        && candidate.reasoning_efforts.includes(model.reasoning_effort) && candidate.service_tiers.includes(service_tier)))
        return value;
      options_revision = catalog.options_revision;
      offset = catalog.options_page.next_offset;
    } while (offset !== null);
  }
  throw new BlockedPrerequisite('Account change requires an enabled alternate account with verified support for the current model, reasoning effort and service tier');
}

export async function applyAccount(hub, connection, current, account) {
  const before = await hub.observations.snapshot(connection);
  const previousIds = new Set(before.features.results.map(result => result.id));
  await hub.edit('account', account);
  let receipt;
  await hub.wait(async () => {
    const { features, observation } = await hub.observations.snapshot(connection);
    const applies = features.results.filter(result => !previousIds.has(result.id)
      && result.feature === 'session_config' && result.operation === 'session_config.apply');
    assert.ok(applies.length <= 1, 'One Quick Settings selection must issue at most one Apply');
    receipt = applies[0];
    assert.notEqual(receipt?.state, 'outcome-unknown', 'Account Apply outcome unknown; do not replay');
    if (receipt?.phase !== 'completed') return false;
    assert.equal(receipt.state, 'accepted', receipt.code);
    const reply = receipt.reply;
    assert.equal(reply.apply_status, 'applied');
    assert.ok(reply.results.some(step => step.setting === 'account' && step.outcome === 'success'
      && step.committed?.account?.profile_name === account.profile_name && !step.reserved_account),
    'Account Apply must commit the account immediately');
    assert.ok(reply.current?.account?.profile_name === account.profile_name, 'Applied account must be the destination');
    const selection = observation?.selection;
    return selection?.account === account.profile_name && selection.agent_id === account.agent_id
      && (selection.model_selection?.id ?? selection.model) === current.model.id
      && (selection.model_selection?.reasoning_effort ?? selection.reasoning_effort) === current.model.reasoning_effort
      && selection.service_tier === current.service_tier;
  }, 'Immediate Account Apply and unchanged effective model settings did not settle; do not replay');
  return receipt.id;
}

const accountHeading = /^• (?:Account management|계정 관리)$/m;
const panelBorder = /^(?:╭─+╮|\+-+\+)$/m;
const accountRows = {
  email: /account_email|계정 이메일/,
  status: /account_status|계정 상태/,
  plan: /account_plan|계정 요금제/,
  fiveHour: /account_five_hour_limit|계정 5시간 한도/,
  weekly: /account_weekly_limit|계정 주간 한도/,
  resets: /account_usage_limit_resets|계정 사용량 한도 초기화/,
  credits: /account_credits|계정 크레딧/,
};

function accountPublication({ records }) {
  const transitions = records.filter(record => accountHeading.test(record.text));
  const panels = records.filter(record => panelBorder.test(record.text) && accountRows.plan.test(record.text));
  assert.ok(transitions.length <= 1 && panels.length <= 1, 'Runner published duplicate Account records');
  if (!transitions.length || !panels.length) return null;
  const [transition] = transitions, [panel] = panels;
  assert.ok(records.indexOf(transition) < records.indexOf(panel), 'Runner must publish the Account result before the panel');
  return { transition, panel };
}

async function accountBuffer(hub, { tab, session, generation }) {
  const buffer = await hub.terminal.buffer();
  assert.deepEqual(buffer.identity, { tab, session });
  assert.equal(buffer.generation, generation);
  return buffer;
}

async function displayedAccountRows(hub, connection, output, firstLine) {
  const lines = output.split('\n');
  for (let checked = 0; checked < lines.length;) {
    const buffer = await accountBuffer(hub, connection);
    const start = firstLine + checked;
    await hub.terminal.scroll(start - buffer.viewportY);
    let next = checked;
    await hub.wait(async () => {
      const rows = await mountedRunner(hub.browser, 'displayed-rows', connection);
      if (!rows) return false;
      next = checked;
      for (const { index, text } of rows) {
        if (index === firstLine + next && text === lines[next]) next++;
      }
      return next > checked;
    }, 'Account output exists in xterm scrollback but the expected row is missing from the displayed xterm DOM');
    checked = next;
  }
  return lines.length;
}

async function verifyAccountOutput(hub, connection) {
  await hub.wait(async () => {
    const active = await hub.observations.active();
    return active?.identity.session === connection.session && active.activity === 'idle' && active.fresh && !active.controlBusy;
  }, 'Owned Runner is not ready for an immediate Account change');
  const { current } = await visibleConfiguration(hub.browser, connection);
  const account = await compatibleAccount(hub, connection, current);
  const baseline = await hub.terminal.canonicalRecords(connection);
  const before = await accountBuffer(hub, connection);
  const receipt = await applyAccount(hub, connection, current, account);
  let publication;
  await hub.wait(async () => {
    publication = accountPublication(await hub.terminal.canonicalRecords(connection, baseline.sequence));
    return !!publication;
  }, 'Successful Account Apply is missing the transition or selected-account panel in canonical Runner output');
  const { transition, panel } = publication;
  assert.ok(transition.text.includes(current.account.profile_name + ' → ' + account.profile_name),
    'Canonical transition must identify the previous and selected accounts');
  assert.ok(transition.spans.some(span => span.style === 'class:presentation-success' && span.text === account.profile_name),
    'Canonical transition must mark the selected account with the success style');
  assert.equal(panel.spans[0]?.style, 'class:runner-muted', 'Canonical panel border must use the muted style');
  for (const row of ['email', 'plan', 'weekly'])
    assert.ok(accountRows[row].test(panel.text), 'Canonical panel is missing required account row ' + row);
  return verifyDisplayedPublication(hub, connection, before, receipt, transition.text, panel.text, account.profile_name);
}

async function verifyDisplayedPublication(hub, connection, before, receipt, transition, panel, selectedAccount) {
  transition = transition.trim();
  panel = panel.trim();
  const prefix = before.full.trimEnd();
  let after, start, end;
  await hub.wait(async () => {
    after = await accountBuffer(hub, connection);
    assert.ok(after.full.startsWith(prefix), 'Earlier terminal output must survive the Account change');
    const added = after.full.slice(prefix.length);
    assert.ok(added.split(transition).length <= 2 && added.split(panel).length <= 2,
      'xterm contains duplicate Account output');
    start = after.full.indexOf(transition, prefix.length);
    end = after.full.indexOf(panel, prefix.length);
    if (start < 0 || end < 0) return false;
    assert.ok(start < end, 'xterm must show the Account result before the panel');
    return true;
  }, 'Canonical Account result or selected-account panel differs from the production xterm buffer');
  const output = after.full.slice(start, end + panel.length);
  const firstLine = after.full.slice(0, start).split('\n').length - 1;
  const selectedPrefix = transition.slice(0, transition.indexOf(' → ' + selectedAccount) + ' → '.length).split('\n');
  const style = (line, offset) => mountedRunner(hub.browser, 'cell-style', {
    tab: connection.tab, session: connection.session, generation: connection.generation, line, offset,
  });
  assert.deepEqual(await style(firstLine + selectedPrefix.length - 1, selectedPrefix.at(-1).length),
    { rgb: 0xa6e3a1, bold: true }, 'xterm must parse the Runner success style on the selected account');
  const panelLine = after.full.slice(0, end).split('\n').length - 1;
  assert.deepEqual(await style(panelLine, 0), { rgb: 0x9399b2, bold: false },
    'xterm must parse the Runner muted style on the panel border');
  const displayedRows = await displayedAccountRows(hub, connection, output, firstLine);
  return { tab: connection.tab, session: connection.session, generation: connection.generation, receipt,
    beforeLines: before.length, afterLines: after.length, displayedRows, transitions: 1, panels: 1, ansiStyles: true,
    panelRows: Object.keys(accountRows).filter(key => accountRows[key].test(panel)) };
}

export function terminalNativeText(runnerRoot, computerUse) {
  let inputTarget, inputAttempted;
  return defineNativeCase({
    id: 'terminal-native-text', presentation: 'focus-required',
    async ready(browser) {
      if (!computerUse?.pressTwo || !computerUse?.settle)
        throw new BlockedPrerequisite('An authorized Computer Use owner is required for native composer input');
      await readyInstalledHub(browser, runnerRoot);
      const hub = new HubActions(browser);
      await hub.addRunner();
      inputTarget = await visibleConnection(browser, runnerRoot);
      await hub.draft('runner', '/model');
      await hub.wait(async () => {
        const state = await hub.observations.active();
        return state?.fresh && !state.controlBusy;
      }, 'Owned Runner command control did not become ready for /model');
      await hub.submit('runner');
      await hub.wait(async () => {
        inputTarget.menu = (await hub.observations.snapshot(inputTarget)).results
          .find(result => result.command === '/model' && result.state === 'pending-interaction');
        return !!inputTarget.menu;
      }, 'Installed Runner did not open the /model menu');
    },
    async run(browser, target) {
      const hub = new HubActions(browser);
      const visible = async () => {
        const buffer = await hub.terminal.buffer();
        assert.deepEqual(buffer.identity, { tab: inputTarget.tab, session: inputTarget.session });
        return buffer.visible;
      };
      let optionTwo;
      await hub.wait(async () => {
        const menu = await visible();
        optionTwo = /^ *(?:> *)?2\. +(.+)$/m.exec(menu)?.[1].trim();
        return /^(?:Select model|모델 선택)$/m.test(menu) && !!optionTwo;
      }, 'The mounted Runner does not show a numbered /model menu').catch(error => {
        throw new UnverifiedObservation(error.message);
      });
      const composer = await browser.execute(() => {
        const rect = document.querySelector('.runner-composer textarea').getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, scale: window.devicePixelRatio };
      });
      // The caller owns all desktop input. Browser operations here observe the exact mounted PTY.
      const focus = () => browser.execute(() => document.activeElement?.matches('.runner-composer textarea'));
      inputAttempted = true;
      const delivery = await computerUse.pressTwo({ ...target, composer, focus });
      if (!delivery?.ok || delivery.input_outcome !== 'issued') {
        throw new UnverifiedObservation(delivery?.reason ?? 'Native key delivery unavailable');
      }
      let reasoningTitle;
      await hub.wait(async () => {
        reasoningTitle = /^(?:Select reasoning level for .+|.+의 추론 수준 선택)$/m.exec(await visible())?.[0];
        return !!reasoningTitle;
      }, 'The owned PTY did not open the model reasoning menu after native input');
      const { features, results } = await hub.observations.snapshot(inputTarget);
      assert.equal(features.generation, inputTarget.generation);
      assert.ok(results.some(result => result.id === inputTarget.menu.id && result.state === 'pending-interaction'),
        'The reasoning menu must leave the same model command pending');
      return { target, tab: inputTarget.tab, session: inputTarget.session, generation: inputTarget.generation,
        optionTwo, reasoningTitle };
    },
    async settle(browser) {
      let status;
      if (inputAttempted) {
        status = await computerUse.settle();
        assert.equal(status?.desktop_owned, false, 'Computer Use must release desktop ownership');
        for (const field of ['native_input', 'presentation', 'desktop_lease', 'worker_exit']) {
          assert.equal(status.settlement?.[field], true, 'Computer Use must settle ' + field);
        }
      }
      await stopWatching(browser);
      return status?.settlement;
    },
  });
}

async function observeLogViewport(hub) {
  const input = '.terminal-host textarea', query = '.runner-log-search input', latest = '.runner-log-latest';
  const before = await hub.dom.state('.terminal-host');
  const editor = await hub.browser.$(input);
  await hub.browser.execute(node => node.focus(), editor);
  assert.equal(await hub.browser.execute(node => document.activeElement === node, editor), true);
  const { rows, baseY } = await hub.terminal.buffer();
  assert.ok(baseY > rows, 'Help output must exceed one viewport of scrollback');
  for (const modifier of [[], ['Control']]) {
    for (const [key, row] of [
      ['Home', 0], ['ArrowDown', 1], ['PageDown', rows + 1], ['ArrowUp', rows], ['PageUp', 0], ['End', baseY],
    ]) {
      await hub.browser.keys([...modifier, key]);
      assert.equal((await hub.terminal.buffer()).viewportY, row, [...modifier, key].join('+'));
    }
  }
  await hub.browser.keys('Home');
  await hub.wait(() => hub.dom.state(latest), 'Historical viewport did not offer Jump to latest log');
  const top = await hub.terminal.buffer();
  assert.equal(top.viewportY, 0);
  await hub.dom.click(latest);
  await hub.wait(async () => {
    const { viewportY, baseY } = await hub.terminal.buffer();
    return viewportY === baseY && !await hub.dom.state(latest);
  }, 'Jump to latest log did not restore the latest viewport');
  assert.equal(await hub.dom.key(input, 'f', { ctrlKey: true }), false);
  await hub.wait(() => hub.dom.state(query), 'Runner log search did not open');
  await hub.dom.changeValue(query, '/troubleshoot');
  await hub.wait(async () => await hub.terminal.find('/troubleshoot', { viewport: true }) >= 0
    && await hub.dom.state('.xterm-decoration'), 'Search did not reveal and highlight the retained help text');
  const after = await hub.dom.state('.terminal-host');
  assert.deepEqual(after.rect, before.rect);
  await hub.dom.key(query, 'Escape');
  await hub.wait(async () => !await hub.dom.state(query), 'Search did not close');
  await hub.browser.keys(['Control', 'a']);
  assert.ok((await mountedRunner(hub.browser, 'copy-selection')).includes('/troubleshoot'),
    'Ctrl+A must include retained rows in the log selection');
  const text = '/troubleshoot';
  assert.equal(await mountedRunner(hub.browser, 'select-text', text), text);
  const windowsClipboard = process.platform === 'win32';
  if (windowsClipboard) await verifyWindowsClipboard(text, () => hub.browser.keys(['Control', 'c']));
  await hub.browser.keys('Escape');
  assert.equal(await mountedRunner(hub.browser, 'copy-selection'), '', 'Escape must clear the log selection');
  return { historicalViewport: top.viewportY, latestReached: true, retainedMatchVisible: true,
    layoutPreserved: true, selectedRetainedRows: true, windowsClipboard };
}

async function observeSubmissionViewport(hub, action, submit) {
  const { terminal, browser } = hub;
  const latest = '.runner-log-latest';
  await terminal.scroll('top');
  const before = await terminal.buffer();
  assert.equal(before.viewportY, 0);
  assert.ok(before.baseY > 0);
  await hub.wait(() => hub.dom.state(latest), 'Historical viewport did not offer Jump to latest log');
  await submit();
  let after;
  await hub.wait(async () => {
    after = await terminal.buffer();
    if (after.viewportY !== after.baseY || await hub.dom.state(latest)) return false;
    const tail = after.visible.trimEnd().split('\n').at(-1).replace(/\s/g, '');
    return tail && await browser.execute(text => document.querySelector('.xterm-rows')
      ?.textContent.replace(/\s/g, '').includes(text), tail);
  }, action + ' did not show the latest log and resume following');
  assert.notEqual(after.visible, before.visible);
  return { before: { viewportY: before.viewportY, baseY: before.baseY, visible: before.visible },
    after: { viewportY: after.viewportY, baseY: after.baseY, visible: after.visible } };
}

async function observeTrackPaging(hub) {
  const { browser, terminal } = hub;
  const { baseY, rows } = await terminal.buffer();
  const middle = Math.floor(baseY / 2);
  assert.ok(middle > 0 && middle < baseY, 'Runner output must leave empty track on both sides');
  const positions = [];
  for (const direction of [-1, 1]) {
    await terminal.scroll('top');
    await terminal.scroll(middle);
    const point = await browser.execute(direction => {
      const track = document.querySelector('.terminal-host .xterm-scrollable-element > .scrollbar.vertical');
      const bar = track?.getBoundingClientRect(), thumb = track?.querySelector(':scope > .slider')?.getBoundingClientRect();
      if (!bar?.width || !thumb?.height) return null;
      const y = Math.round(direction < 0 ? (bar.top + thumb.top) / 2 : (thumb.bottom + bar.bottom) / 2);
      return { x: Math.round(bar.left + bar.width / 2), y };
    }, direction);
    if (!point) throw new UnverifiedObservation('WebView2 scrollbar geometry unavailable');
    await browser.performActions([{ type: 'pointer', id: 'log-track', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', origin: 'viewport', ...point },
      { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
    ] }]);
    const expected = Math.max(0, Math.min(baseY, middle + direction * rows));
    const { viewportY } = await terminal.buffer();
    assert.equal(viewportY, expected, `WebView2 track press (${direction}) from ${middle} with ${rows} rows`);
    positions.push(viewportY);
  }
  return { middle, rows, baseY, positions };
}

async function verifySingleEntryShortcut(hub) {
  const selected = '.single-entry[aria-current="page"]';
  assert.ok(await hub.dom.state('.runner-row .nav-row[aria-current="page"]'), 'Start with a Runner tab selected');
  assert.equal(await hub.dom.state(selected), null);
  const dimensions = () => hub.browser.execute(() => [window.devicePixelRatio, window.innerWidth]);
  const before = await dimensions();
  await hub.browser.keys(['Control', '0']);
  await hub.wait(() => hub.dom.state(selected), 'Ctrl+0 did not select Single Entry in WebView2');
  const after = await dimensions();
  assert.deepEqual(after, before, 'Ctrl+0 changed WebView2 zoom');
  return { selected: 'single-entry', before, after };
}

export function terminalShortcut(runnerRoot) {
  return defineNativeCase({
    id: 'terminal-shortcut', presentation: 'background', ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      return verifySingleEntryShortcut(hub);
    },
    settle: stopWatching,
  });
}

export function terminalCommands(runnerRoot, displayed = false) {
  let displayedConnection;
  return defineNativeCase({
    id: displayed ? 'semantic-presentation' : 'terminal-commands',
    presentation: displayed ? 'nonactivating' : 'background', ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const { terminal } = hub;
      const tab = await hub.addRunner();
      const beforeHelp = displayed ? undefined : await hub.observations.active();
      if (!displayed) {
        await hub.draft('runner', '/help');
        await hub.submit('runner');
      }
      const connection = await visibleConnection(browser, runnerRoot);
      if (displayed) displayedConnection = connection;
      const startup = await terminal.buffer();
      assert.ok(startup.visible.split('\n').some(line => line.trim()), 'Runner startup output missing');
      assert.ok(startup.visible.split('\n').slice(-4).every(line => !line.trim()),
        'The idle PTY still shows composer or Context Footer rows');
      async function command(text) {
        await hub.draft('runner', text);
        await hub.wait(async () => {
          const state = await hub.observations.active();
          return state?.activity === 'idle' && state.fresh && !state.controlBusy;
        }, 'Owned Runner command control did not become ready for ' + text);
        const previousId = (await hub.observations.snapshot(connection)).results.at(-1)?.id ?? 0;
        await hub.submit('runner');
        return await commandReceipt(text, previousId);
      }
      async function commandReceipt(text, previousId) {
        let receipt, result;
        await browser.waitUntil(async () => {
          const snapshot = await hub.observations.snapshot(connection);
          result = snapshot.results.find(r => r.id > previousId && r.command === text);
          receipt = result?.phase === 'completed' ? result : null;
          assert.notEqual(result?.state, 'outcome-unknown', 'Command effect unknown; do not replay: ' + text);
          return !!receipt;
        }, { timeout: startupMs, timeoutMsg: 'Command receipt missing; do not replay: ' + text }).catch(async error => {
          const { records } = await hub.logs.history();
          error.message += ' ' + JSON.stringify({ state: result?.state,
            recentEvents: records.slice(-5).map(({ operation, actual, code }) => ({ operation, actual, code })) });
          throw error;
        });
        return receipt;
      }
      const helpReceipt = displayed ? await command('/help') : await commandReceipt('/help', 0);
      assert.equal(helpReceipt.state, 'accepted');
      assert.equal((await hub.observations.snapshot(connection)).results.filter(result => result.command === '/help').length, 1);
      const partialReceipt = displayed ? undefined : await command('/sta');
      const disabled = (await hub.observations.snapshot(connection)).observation?.commands
        .find(item => item.text === '/resume' && !item.enabled);
      const disabledReceipt = !displayed && disabled ? await command(disabled.text) : undefined;
      if (disabledReceipt) assert.ok(['rejected', 'failure'].includes(disabledReceipt.state), JSON.stringify(disabledReceipt));
      await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Help output missing');
      const publication = await terminal.buffer(), canonical = await terminal.canonicalRecords(connection);
      assert.ok(canonical.text.includes('/troubleshoot'));
      const normalize = text => text.replace(/\s/g, '');
      assert.ok(normalize(publication.full).includes(normalize(canonical.text)), 'Canonical durable output is physically present in full xterm buffer');
      const submissions = displayed ? undefined : {};
      if (submissions) {
        submissions.logEnter = await observeSubmissionViewport(hub, 'Terminal Enter', async () => {
          const editor = await browser.$('.terminal-host textarea');
          await browser.execute(node => node.focus(), editor);
          assert.equal(await browser.execute(node => document.activeElement === node, editor), true);
          await browser.keys('Enter');
        });
        submissions.emptyComposer = await observeSubmissionViewport(hub, 'Empty composer Enter', () => hub.submit('runner'));
      }
      let errorReceipt;
      const submitCommand = async () => { errorReceipt = await command('/files __hub_invalid_argument__'); };
      if (submissions) submissions.command = await observeSubmissionViewport(hub, 'Runner command', submitCommand);
      else await submitCommand();
      assert.ok(['rejected', 'failure'].includes(errorReceipt.state), JSON.stringify(errorReceipt));
      assert.match(errorReceipt.code ?? '', /^(RUNNER_COMMAND_USAGE_INVALID|UNKNOWN_SLASH_BLOCKED_BY_STATE)$/);
      await hub.wait(async () => normalize((await terminal.buffer()).full).includes(errorReceipt.code),
        'Correlated rejection code missing from terminal output: ' + errorReceipt.code);
      const after = await terminal.buffer();
      assert.ok(after.full.includes('/troubleshoot'), 'Help remains after subsequent error output');
      assert.ok(normalize(after.full).includes(errorReceipt.code));
      if (submissions) {
        await hub.wait(async () => normalize((await terminal.buffer()).visible).includes(errorReceipt.code),
          'The command output did not follow after returning to the latest log');
        const { visible, viewportY, baseY } = await terminal.buffer();
        assert.equal(viewportY, baseY);
        submissions.commandOutput = { viewportY, baseY, visible };
      }
      const logViewport = await observeLogViewport(hub);
      const trackPaging = await observeTrackPaging(hub);
      const scroll = await hub.terminal.scroll('top');
      assert.equal(scroll.viewportY, 0); assert.ok(scroll.baseY > 0);
      const editors = [];
      for (const single of displayed ? [false, true] : []) {
        if (single) await hub.selectSingleEntry();
        const surface = single ? 'single-entry' : 'runner';
        await hub.draft(surface, 'native viewport line\n'.repeat(120) + 'Final instruction line');
        editors.push(await browser.execute(() => {
          const input = document.querySelector('textarea[data-instruction]');
          input.scrollTop = input.scrollHeight;
          const editor = input.getBoundingClientRect();
          const wrapper = input.parentElement.getBoundingClientRect();
          const send = document.querySelector('.instruction-send').getBoundingClientRect();
          const rect = s => { const r = document.querySelector(s).getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, height: r.height }; };
          return { output: rect('.output'), composer: rect('.composer-area'), footer: rect('.hub-activity'),
            scroll: input.scrollTop, scrollRemaining: input.scrollHeight - input.clientHeight - input.scrollTop,
            fullWidth: editor.left === wrapper.left && editor.width === wrapper.width,
            scrollbarClear: send.right < editor.left + input.clientWidth,
            bottomInset: editor.bottom - send.bottom,
            finalLineClearance: parseFloat(getComputedStyle(input).paddingBottom) - (editor.bottom - send.top) };
        }));
        const last = editors.at(-1);
        assert.ok(last.scroll >= 200 && Math.abs(last.scrollRemaining) <= 1);
        assert.ok(last.fullWidth && last.scrollbarClear);
        assert.ok(Math.abs(last.bottomInset - 6) <= 1);
        assert.ok(last.finalLineClearance > 0);
        assert.ok(last.output.height >= 45 && last.output.bottom <= last.composer.top + 1);
        assert.ok(last.composer.bottom <= last.footer.top + 1);
        await hub.draft(surface, '');
      }
      await hub.selectRunner(tab);
      let shortcut;
      if (!displayed) {
        shortcut = await verifySingleEntryShortcut(hub);
        await hub.selectRunner(tab);
      }
      if (displayed) return { tab, session: connection.session, generation: connection.generation,
        help: helpReceipt.state, rejection: errorReceipt.code, logViewport, trackPaging, scroll, editors };
      return { connection, startup, idleChromeRows: 0, beforeHelp, helpReceipt, partialReceipt, disabledReceipt,
        publication, canonical, errorReceipt, after, logViewport, trackPaging, scroll, editors, submissions, shortcut };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const { settings } = hub;
      const colors = () => browser.execute(() => {
        const host = document.querySelector('.terminal-host');
        const background = selector => getComputedStyle(host.querySelector(selector)).backgroundColor;
        return { app: document.querySelector('.hub').dataset.theme,
          viewport: background('.xterm-viewport'), rows: background('.xterm-scrollable-element') };
      });
      const light = await colors();
      assert.deepEqual(light, { app: 'light', viewport: 'rgb(255, 255, 255)', rows: 'rgb(255, 255, 255)' });
      const before = await accountBuffer(hub, displayedConnection);
      const rejection = /RUNNER_COMMAND_USAGE_INVALID|UNKNOWN_SLASH_BLOCKED_BY_STATE/.exec(before.full);
      assert.ok(rejection, 'The earlier command rejection is present before the theme change');
      const durableEnd = before.full.indexOf('\n', rejection.index);
      assert.ok(durableEnd > 0);
      await settings.edit('terminalTheme', 'dark');
      const dark = await colors();
      assert.deepEqual(dark, { app: 'light', viewport: 'rgb(17, 18, 20)', rows: 'rgb(17, 18, 20)' });
      assert.ok((await accountBuffer(hub, displayedConnection)).full.startsWith(before.full.slice(0, durableEnd)),
        'Earlier command output remains intact across a theme change');
      await settings.edit('terminalTheme', 'follow');
      assert.deepEqual(await colors(), light);
      const observation = await browser.execute(() => {
        const terminal = document.querySelector('.terminal-host'), rect = terminal.getBoundingClientRect();
        const input = document.querySelector('.runner-composer textarea'), composer = input.getBoundingClientRect();
        return { width: rect.width, height: rect.height, visibility: getComputedStyle(terminal).visibility,
          composerHeight: composer.height, composerBelowTerminal: composer.top >= rect.bottom,
          semanticRenderers: document.querySelectorAll('.runner-semantic').length };
      });
      assert.ok(observation.width > 0 && observation.height > 100);
      assert.equal(observation.visibility, 'visible'); assert.ok(observation.composerBelowTerminal);
      assert.equal(observation.semanticRenderers, 0);
      const account = await verifyAccountOutput(hub, displayedConnection);
      return { ...observation, light, dark, account };
    }
  });
}

export function composerRejections(runnerRoot) {
  return defineNativeCase({
    id: 'composer-rejections', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const evidence = [];
      await hub.addRunner();
      const runner = await visibleConnection(browser, runnerRoot);
      await hub.edit('mode', 'task-run');
      await hub.wait(async () => (await hub.observations.snapshot(runner)).observation?.run_mode === 'task-run',
        'Runner Task Run configuration did not settle');
      for (const surface of ['runner', 'single-entry']) {
        if (surface === 'single-entry') {
          await hub.selectSingleEntry();
          await hub.selectEntrySetting('mode', 'task-run');
        }
        const instruction = 'Target\nOwner: Workspace\n\n  안녕 🌍  \n';
        await hub.draft(surface, instruction);
        await hub.submit(surface);
        const connection = surface === 'runner' ? runner : await visibleConnection(browser, runnerRoot);
        evidence.push(await composerWorkRejection(hub, browser, connection, surface, instruction));
        for (const command of ['  /hub-631-unknown  ', '/files __hub_invalid_argument__', '/resume']) {
          evidence.push(await composerCommandRejection(hub, browser, runnerRoot, surface, connection, command));
        }
      }
      return evidence;
    },
  });
}

export function composerNotIdle(runnerRoot) {
  return defineNativeCase({
    id: 'composer-not-idle', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        await hub.edit('mode', 'issue-run');
        await hub.wait(async () => (await hub.observations.snapshot(connection)).observation?.run_mode === 'issue-run',
          'Runner Issue Run configuration did not settle');
        const { observation } = await hub.observations.snapshot(connection);
        assert.equal(observation.target?.binding_state, 'unset', 'The owned Runner needs an unbound Issue Run');
        const instruction = 'Native Work admission check for an unbound Issue Run.';
        await hub.draft('runner', instruction);
        await hub.submit('runner');
        return await composerWorkRejection(hub, browser, connection, 'runner', instruction, 'RUNNER_NOT_IDLE');
      } finally { await stopWatching(browser); }
    },
  });
}

async function composerWorkRejection(hub, browser, connection, surface, instruction, code = 'TARGET_MALFORMED') {
  let attempt, state, terminalCode;
  await hub.wait(async () => {
    state = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction });
    attempt = state?.work.find(item => item.evidence?.code === code);
    terminalCode = await hub.terminal.find(code) >= 0;
    return !!attempt && terminalCode;
  }, code + ' did not reach Runner and appear in xterm').catch(async error => {
    const snapshot = await hub.observations.snapshot(connection);
    const outcomes = snapshot.features.results.filter(r => r.feature === 'work' && r.operation === 'work.submit');
    const references = snapshot.references?.results.map(r => [r.operation, r.state, r.code]);
    throw new Error(error.message + ' ' + JSON.stringify({ surface, state, terminalCode, outcomes, references }));
  });
  assert.ok(attempt.matchesInstruction && !attempt.notSent && !attempt.uncertain);
  assert.equal(attempt.requestId, attempt.evidence.submission_request_id);
  assert.equal(attempt.evidence.started_event_id, 0);
  assert.equal(attempt.evidence.presentation_disposition, 'runner_published');
  const output = (await hub.terminal.buffer()).full;
  const operation = code === 'RUNNER_NOT_IDLE' ? 'admit_instruction' : 'parse_target_block';
  const action = code === 'RUNNER_NOT_IDLE' ? '/target'
    : output.match(/(?:Add the missing Target fields|누락된 Target 필드를 추가)[^\n]*/)?.[0];
  assert.ok(output.includes(operation), 'Missing Runner rejection operation in xterm');
  assert.ok(action, 'Missing localized Runner Target corrective action in xterm');
  if (code === 'RUNNER_NOT_IDLE') assert.ok(output.slice(output.lastIndexOf(code)).includes(action));
  assert.equal(output.split(code).length - 1, 1);
  await expectComposerFeedback(hub, code, false);
  return { surface, instruction, requestId: attempt.requestId, code,
    terminal: { operation, action } };
}

export async function composerCommandRejection(hub, browser, runnerRoot, surface, original, command) {
  const snapshot = await hub.observations.snapshot(original);
  const prior = snapshot.results.at(-1)?.id ?? 0;
  const before = surface === 'runner' ? (await hub.terminal.buffer()).full : '';
  if (surface === 'single-entry') await hub.selectSingleEntry();
  await hub.draft(surface, command);
  await hub.submit(surface);
  const connection = surface === 'runner' ? original : await visibleConnection(browser, runnerRoot);
  let result;
  await hub.wait(async () => {
    const current = await hub.observations.snapshot(connection);
    result = current.results.find(item => item.command === command
      && (connection.session !== original.session || item.id > prior)
      && ['failure', 'rejected'].includes(item.state));
    return !!result?.code;
  }, 'Missing Runner rejection for exact command ' + JSON.stringify(command));
  await hub.wait(async () => {
    const output = (await hub.terminal.buffer()).full;
    return output.split(result.code).length > before.split(result.code).length;
  }, 'Runner rejection code did not appear in xterm: ' + result.code);
  assert.equal(result.presentation_disposition, 'runner_published');
  await expectComposerFeedback(hub, result.code, false);
  return { surface, command, requestId: result.id, code: result.code, terminal: result.code,
    presentationDisposition: result.presentation_disposition };
}

async function expectComposerFeedback(hub, code, visible) {
  await hub.wait(async () => visible === await hub.browser.execute(code =>
    Array.from(document.querySelectorAll('.runner-output-diagnostic, .runner-output-status, .hub-activity'))
      .some(node => node.textContent.includes(code)), code), 'Unexpected Hub feedback for Runner diagnostic: ' + code)
    .catch(async error => {
      const { full } = await hub.terminal.buffer();
      const diagnostic = full.lastIndexOf(code);
      throw new Error(error.message + '\n' + full.slice(Math.max(0, diagnostic - 250), diagnostic + 350));
    });
}
