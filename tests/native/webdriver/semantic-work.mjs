import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { interaction, planRequest, readyInstalledHub, stopWatching, visibleConnection, visibleConfiguration, watchObservations } from './runner-flow.mjs';
import { executionReleased, observeSession, workSubmissions, workObservations } from './runner-observations.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';
import { directPreference } from './provider-switch.mjs';
import { sameInstallation } from './config-contract.mjs';

async function quickDirect(browser, hub, connection, root) {
  const { admission, result } = await planRequest(browser, connection, { run_mode: 'pure-direct-run', root });
  const plan = result.reply;
  if (result.state !== 'accepted' || plan?.plan_status !== 'ready'
    || plan.impact?.direct_root_preference !== 'unchanged' || plan.steps?.length !== 0) {
    throw new BlockedPrerequisite('Quick settings work requires an already configured Pure Direct fixture context. '
      + JSON.stringify({ requestId: admission.id, state: result.state, status: plan?.plan_status,
        directRootPreference: plan?.impact?.direct_root_preference, errors: plan?.errors }));
  }
  const rootButton = '.quick-grid > button:nth-child(7)';
  await hub.wait(async () => (await mountedRunner(browser, 'quick-state'))?.quick, 'Runner quick settings did not settle');
  await hub.dom.click(rootButton);
  await hub.wait(() => browser.execute(root => document.querySelector('.quick-popover input')?.value === root, root),
    'Quick settings did not show the effective Direct Root');
  await hub.dom.click(rootButton);
  const current = await visibleConfiguration(browser, connection);
  assert.equal(current.current.run_mode, 'pure-direct-run');
  assert.equal(current.current.root, root);
  return current;
}

export async function awaitActiveReservation(hub, connection, timeout) {
  const samples = new Set();
  await hub.wait(async () => {
    const { observation, features } = await hub.observations.snapshot(connection);
    const application = observation?.session_config?.setting_application?.run_mode;
    const issueStatus = observation?.issue_run_execution?.status;
    const alive = observation?.execution.owned_execution_alive;
    const work = workSubmissions({ features }).at(-1);
    const mounted = (await mountedRunner(hub.browser, 'state'))?.work;
    samples.add(JSON.stringify({ mode: observation?.run_mode, application, issueStatus, alive,
      lifecycle: observation?.execution.lifecycle_state, work: work && [work.id, work.state, work.phase, work.code],
      initiation: features.results.filter(r => ['brief.stage', 'run.invoke'].includes(r.operation))
        .map(r => [r.operation, r.state, r.phase, r.code, r.reply?.code]),
      mounted: mounted && [mounted.state, mounted.terminal, mounted.outcome, mounted.code] }));
    if (['rejected', 'failure'].includes(work?.state) || mounted?.terminal && !alive && issueStatus !== 'running'
      && work && mounted.submission_request_id === work.id)
      throw new Error('Work did not start: ' + [...samples].at(-1));
    return (alive || issueStatus === 'running') && application === 'reservation';
  }, 'Active Run did not advertise a Run Mode reservation', timeout).catch(error => {
    throw new UnverifiedObservation(error.message + ' ' + [...samples].join(' '));
  });
}

// Opens every control in order; `keepOpen` leaves that field's menu open for a choice.
export async function openQuickMenus(hub, keepOpen) {
  for (const field of [1, 2, 3, 4, 5, 7, 6]) {
    const button = '.quick-grid > button:nth-child(' + field + ')';
    assert.equal(await hub.browser.execute(selector => document.querySelector(selector)?.getAttribute('aria-disabled'), button), 'false');
    await hub.dom.click(button);
    assert.ok(await hub.dom.state('.quick-popover'));
    if (field !== keepOpen) {
      await hub.dom.key('.quick-popover', 'Escape');
      assert.equal((await hub.dom.state(button)).focused, true);
    }
  }
}

export async function reserveDuringWork(hub, connection, requestedMode, label) {
  await awaitActiveReservation(hub, connection);
  await openQuickMenus(hub, 6);
  await hub.chooseQuickLabel(label);
  return reservationReceipt(hub.browser, hub, connection, requestedMode);
}

const answers = { yes: ['Yes', '예'], no: ['No', '아니요', '아니오'] };

// Answers Runner's own confirmation interaction; only receipts after `after` are considered.
export async function reservationReceipt(browser, hub, connection, mode, { answer = 'yes', after = 0 } = {}) {
  let answered = false, reservation, result;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    result = snapshot.features.results.findLast(r => r.id > after
      && ['session_config.confirm_reservation', 'session_config.apply'].includes(r.operation));
    if (answer === null) assert.notEqual(result?.operation, 'session_config.confirm_reservation');
    if (!answered && result?.state === 'pending-interaction') {
      const { interaction: view } = await interaction(hub, connection, { operation: 'interaction.observe' });
      const choice = view?.choices?.find(c => c.enabled && answers[answer].includes(c.label));
      if (!choice || !view.actions.includes('confirm')) return false;
      answered = true;
      await interaction(hub, connection, { operation: 'interaction.respond', action: 'confirm',
        interaction_id: view.interaction_id, choice_id: choice.choice_id });
    }
    if (answer === 'no') return answered && result?.phase === 'completed' && result.state !== 'pending-interaction';
    const matches = typeof mode === 'function' ? mode : step => step.reserved?.run_mode === mode;
    reservation = result?.reply?.results?.find(step => step.reservation_outcome === 'registered' && matches(step));
    return !!reservation;
  }, 'Run Mode reservation did not deliver an authoritative ' + (answer === 'no' ? 'declined' : 'registration') + ' receipt')
    .catch(async error => {
      const shown = await browser.execute(() => ({
        composer: document.querySelector('.runner-composer textarea')?.disabled,
        feedback: [...document.querySelectorAll('.runner-output-diagnostic')].map(n => n.textContent) }));
      throw new Error(error.message + ' ' + JSON.stringify({ answered, shown, result: result && {
        id: result.id, operation: result.operation, state: result.state, phase: result.phase, code: result.code,
        reply: result.reply && { status: result.reply.status, code: result.reply.code, apply_status: result.reply.apply_status } } }));
    });
  if (answer === 'no') return { declined: answered, id: result.id, state: result.state,
    code: result.code ?? result.reply?.code, operation: result.operation };
  return { run: reservation.run_id, action: reservation.action_id, confirmed: answered, id: result.id };
}


async function geometry(browser) {
  return browser.execute(() => {
    const input = document.querySelector('textarea[data-instruction]');
    const terminal = document.querySelector('.terminal-host');
    const rect = element => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height, width: r.width };
    };
    return { input: rect(input), terminal: rect(terminal), draftLength: input?.value.length };
  });
}

// One explicit harmless Provider instruction; inherit the verified startup account/model.
async function semanticWork(browser, hub, connection, workRoot, route, presentation, popupMode,
  { primaryDisplayOnly = false, expectedOutcome = 'succeeded', preconfigured = false, snapshot: nativeSnapshot,
    followShape } = {}) {
  const { terminal } = hub;
  const fresh = route === 'single-entry-fresh';
  const single = fresh || route === 'single-entry';
  const backgroundToast = popupMode === 'background';
  const quick = route === 'runner-quick';
  const surface = single ? 'single-entry' : 'runner';
  let canonicalConfig;
  if (single) {
    await hub.wait(async () => {
      canonicalConfig = await mountedRunner(browser, 'quick-state', connection.session);
      return canonicalConfig?.current?.account && canonicalConfig.model_catalog_status === 'available';
    }, 'The assigned-work probe needs the startup Account and Model catalog from Hub');
  }
  const quickSettings = quick ? await quickDirect(browser, hub, connection, workRoot) : undefined;
  if (!single && !quick && !preconfigured) {
    const { observation, activity } = connection.snapshot;
    const mode = observation?.run_mode;
    const location = observation?.context_location;
    const supportedMode = mode === 'pure-direct-run' || (followShape && mode === 'direct-run');
    if (!supportedMode || location?.kind !== 'direct_root'
      || !location.path || !await stat(location.path).then(info => info.isDirectory(), () => false)) {
      const requiredMode = followShape ? 'Direct or Pure Direct' : 'Pure Direct';
      throw new BlockedPrerequisite('Work requires a startup ' + requiredMode + ' session with a usable working directory. '
        + JSON.stringify({ mode, location }));
    }
    if (activity !== 'idle' || !executionReleased(connection.snapshot)
      || !observation.selection?.account || !observation.selection?.model) {
      throw new BlockedPrerequisite('The startup Direct session has no verified idle account and model for Work.');
    }
  }
  let entryEffort, entryOriginMode;
  if (single) {
    await hub.settings.edit('allocationPolicy', fresh ? 'always-new' : 'reuse-idle');
    await hub.selectSingleEntry();
    await hub.selectEntrySetting('mode', 'pure-direct-run');
    const { account, model } = canonicalConfig.current;
    entryEffort = canonicalConfig.options.models.find(choice => choice.id === model.id)?.reasoning_efforts
      .find(effort => effort !== model.reasoning_effort);
    if (!entryEffort) throw new BlockedPrerequisite('Startup model does not advertise another reasoning effort');
    await hub.selectEntrySetting('provider', account.agent_id);
    await hub.selectEntrySetting('account', account.profile_name);
    await hub.selectEntrySetting('model', model.id);
    await hub.selectEntrySetting('reasoning', entryEffort);
    const { observation } = await hub.observations.snapshot(connection);
    entryOriginMode = observation.run_mode;
    assert.ok(entryOriginMode);
    assert.equal(entryOriginMode, canonicalConfig.current.run_mode);
    assert.equal(observation.selection.next_reasoning_effort ?? observation.selection.reasoning_effort, model.reasoning_effort);
  }
  const followReply = 'HUB_VIEWPORT_REPLY';
  const followTail = 'HUB_INSTRUCTION_TAIL';
  if (followShape) {
    await hub.draft(surface, '/help');
    await hub.submit(surface);
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Help output missing from native history');
    const { viewportY, baseY } = await terminal.scroll('top');
    assert.ok(viewportY < baseY, 'Submission must start with historical output in view');
  }
  const readOnly = `Reply with exactly ${followReply}. Do not use tools or change files or settings.`;
  const instruction = followShape === 'wrapped'
    ? [readOnly, 'Additional read-only context. '.repeat(330), followTail].join(' ')
    : followShape === 'multiline'
    ? [readOnly, ...Array.from({ length: 85 }, (_, i) => `Read-only context line ${i + 1}.`), followTail].join('\n')
    : primaryDisplayOnly
    ? 'Reply with exactly HUB_CLAUDE_WORK_OK. Do not use tools or change files or settings.'
    : single
    ? 'Reply HUB_SINGLE_ENTRY_ACCEPTANCE. No tools or file/settings changes.'
    : ['Reply with exactly HUB_LONG_COMPOSER_ACCEPTANCE. Do not use tools, modify files, run commands or change settings.',
      ...Array.from({ length: 24 }, (_, i) => `읽기 전용 확인 ${i + 1}: Korean/English multiline presentation check only.`)].join('\n');
  const compact = presentation ? await geometry(browser) : undefined;
  const compactRows = followShape ? (await terminal.buffer()).rows : undefined;
  const retainedLine = presentation && !single
    ? (await terminal.buffer()).full.split('\n').find(line => line.trim()) : undefined;
  await hub.draft(surface, instruction);
  assert.equal((await hub.instructionState(surface)).value, instruction);
  if (followShape) await hub.wait(async () => (await terminal.buffer()).rows < compactRows,
    'Expanded composer did not reduce the native terminal row count');
  const editing = presentation ? await geometry(browser) : undefined;
  const observedSessions = await browser.execute(() => {
    return Object.keys(window.__wg3Observation.snapshots);
  });
  const priorSnapshots = await Promise.all(observedSessions.map(id => observeSession(browser, id)));
  const priorBySession = new Map(observedSessions.map((id, index) =>
    [id, new Set(workSubmissions(priorSnapshots[index]).map(result => result.id))]));
  const checkSidebar = !single && !quick && !presentation && !primaryDisplayOnly && !backgroundToast;
  if (checkSidebar) await browser.execute(tab => {
    const row = [...document.querySelectorAll('.runner-row')].find(row => row.dataset.runnerId === tab);
    const states = [];
    const sample = () => {
      const state = row.querySelector('.status-dot')?.classList[1];
      if (state && states.at(-1)?.state !== state) states.push({ state, at: performance.now() });
    };
    const observer = new MutationObserver(sample);
    sample();
    observer.observe(row, { subtree: true, attributes: true, childList: true, attributeFilter: ['class'] });
    window.__sidebarWork = { states, observer };
  }, connection.tab);
  const popup = popupMode ? await prepareRunnerToast(browser, hub, popupMode, primaryDisplayOnly) : undefined;
  const tabName = popup ? await browser.execute(id => [...document.querySelectorAll('.runner-row')]
    .find(row => row.dataset.runnerId === id)?.querySelector('.runner-name').textContent, connection.tab) : undefined;
  const originatingTab = connection.tab;
  const foregroundBefore = await nativeSnapshot?.();
  if (followShape) assert.ok(await mountedRunner(browser, 'start-log-follow-trace', retainedLine));
  if (followShape === 'wrapped') await hub.dom.click('.runner-composer .instruction-send');
  else await hub.submit(surface);
  const entered = presentation ? await geometry(browser) : undefined;
  connection = await visibleConnection(browser);
  const identity = { tab: connection.tab, session: connection.session, generation: connection.generation };
  const reservation = quick ? await reserveDuringWork(hub, connection, 'task-run', 'Task Run') : undefined;
  if (backgroundToast) {
    assert.equal(identity.tab, originatingTab, 'Submission must retain the originating Runner tab');
    // Single Entry unmounts the Runner pane but completion still belongs to this session.
    assert.ok(await mountedRunner(browser, 'retain-work-session', identity), 'Must bind the submitted Work session');
    await hub.selectSingleEntry();
  }
  let submitted, completed, instructionPublication, live;
  let activeStatus;
  const continuationStatus = () => browser.execute(() => ({
    mounted: !!document.querySelector('.terminal-host'),
    incident: [...document.querySelectorAll('.runner-status-incident')]
      .some(row => row.textContent.includes('DIRECT_CONTINUATION_UNVERIFIED')),
  }));
  const admissionDeadline = performance.now() + startupMs;
  await browser.waitUntil(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    submitted ??= workSubmissions(snapshot).find(r => !priorBySession.get(connection.session)?.has(r.id));
    if (!submitted && performance.now() > admissionDeadline)
      return true;
    if (submitted?.state === 'rejected') throw new BlockedPrerequisite('Read-only work rejected: ' + submitted.code);
    if (submitted?.state === 'outcome-unknown') throw new UnverifiedObservation('Work effect unknown; do not replay');
    completed = submitted && workObservations(snapshot).find(work => work.submission_request_id === submitted.id && work.terminal);
    if (submitted && !completed) {
      let work;
      if (backgroundToast) {
        work = await mountedRunner(browser, 'retained-work', { ...identity, requestId: submitted.id });
      } else {
        const mounted = await mountedRunner(browser, 'state');
        if (mounted?.identity.session === connection.session) work = mounted.work;
      }
      if (work?.submission_request_id === submitted.id && work.terminal) completed = work;
      if (fresh && work?.submission_request_id === submitted.id && work.started_event_id > 0
        && work.run_mode === 'pure-direct-run' && !work.terminal && !activeStatus?.incident)
        activeStatus = await continuationStatus();
    }
    if (presentation && !instructionPublication) {
      const buffer = await terminal.buffer();
      if (buffer.full.replace(/\s/g, '').includes(instruction.replace(/\s/g, '')))
        instructionPublication = { buffer, workTerminal: !!completed };
    }
    if (presentation && single && !completed && snapshot.activity === 'running') {
      const mounted = await mountedRunner(browser, 'state');
      if (mounted?.identity.session === connection.session && mounted.generation === snapshot.presentationGeneration
        && mounted.serial === snapshot.observationSerial) {
        const activityVisible = /(?:\bActivity\b|• Agent: Main)/.test((await terminal.buffer()).visible);
        if (!live || activityVisible) live = { native: snapshot.activity, sidebar: mounted.sidebar, activityVisible };
      }
    }
    return !!completed;
  }, { timeout: subagentCompletionMs, timeoutMsg: 'Original work completion unverified; do not resubmit' }).catch(error => {
    error.message += ': ' + JSON.stringify({ identity: { tab: connection.tab, session: connection.session,
      generation: connection.generation }, requestId: submitted?.id, state: submitted?.state,
      geometry: { compact, editing, entered } });
    if (error instanceof BlockedPrerequisite) throw error;
    throw new UnverifiedObservation(error.message);
  });
  if (!submitted) throw new UnverifiedObservation('Original work admission was not observed; do not resubmit');
  if (followShape && completed.outcome !== expectedOutcome) {
    const trace = await mountedRunner(browser, 'finish-log-follow-trace');
    throw new UnverifiedObservation(JSON.stringify({ outcome: completed.outcome, code: completed.code,
      rendered: trace.filter(sample => sample.event === 'render').slice(0, 12) }));
  }
  assert.equal(completed.outcome, expectedOutcome, 'Unexpected authoritative Work outcome');
  const settlement = { originalRequestId: submitted.id, started: completed.started_event_id,
    outcome: completed.outcome, workId: completed.work_id, identity };
  if (popup) {
    try {
      let unreadCompletion;
      if (backgroundToast) {
        assert.ok(completed.started_event_id > 0, 'Canonical work start must be observed');
        await hub.wait(async () => {
          const sidebar = await hub.tabs.inventory();
          const rows = sidebar.domains.flatMap(domain => domain.tabs);
          const origin = rows.find(row => row.id === identity.tab);
          if (!sidebar.singleEntry || sidebar.active !== null || !origin?.unreadCompletion) return false;
          assert.ok(tabName, 'Originating Runner must have a rendered name');
          assert.deepEqual(rows.filter(row => row.name === tabName).map(row => row.id), [identity.tab],
            'Popup title must uniquely identify the originating Runner tab');
          unreadCompletion = { tab: origin.id, selectedView: 'single-entry', selector: '.unread-completion' };
          return true;
        }, 'Inactive originating Runner did not display its unread Work marker');
      }
      const language = primaryDisplayOnly ? await browser.execute(() => document.documentElement.lang) : undefined;
      const headings = language === 'ko' ? ['작업 완료', '작업 중단'] : ['Work Completed', 'Work Interrupted'];
      const heading = primaryDisplayOnly ? headings[expectedOutcome === 'failed' ? 1 : 0] : undefined;
      const observedPopup = await verifyRunnerToast(browser, popup, { tabName, heading });
      const after = await nativeSnapshot?.();
      if (foregroundBefore) {
        assert.ok(foregroundBefore.foreground && foregroundBefore.foregroundAbove,
          'A foreground application must be above the Hub before submission');
        assert.equal(after.foreground, foregroundBefore.foreground, 'The foreground application changed during Work');
        assert.equal(after.activationObserved, false, 'A Hub window acquired foreground activation');
      }
      return { ...settlement, unreadCompletion, popup: observedPopup,
        ...(foregroundBefore && { foregroundPreserved: after.foreground }) };
    } catch (error) {
      if (!primaryDisplayOnly) throw error;
      throw new UnverifiedObservation('Work settled but popup observation failed: '
        + JSON.stringify(settlement) + '. ' + error.message);
    }
  }
  assert.ok(completed.started_event_id > 0, 'Canonical work start must be observed');
  let entryApplyRequestId;
  if (single) {
    assert.equal(completed.run_mode, 'pure-direct-run');
    if (fresh || entryOriginMode !== 'pure-direct-run') {
      assert.notEqual(connection.tab, originatingTab, 'Always-new or a different mode requires another Runner');
      const tabs = (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs);
      assert.ok(tabs.some(tab => tab.id === originatingTab), 'Original Runner must remain open');
    } else assert.equal(connection.tab, originatingTab, 'Single Entry reused the eligible Runner');
    const snapshot = await hub.observations.snapshot(connection);
    const configured = snapshot.features.results.find(result => result.operation === 'session_config.apply'
      && result.phase === 'completed' && result.reply?.apply_status === 'applied'
      && result.reply.results.some(step => step.committed?.model?.reasoning_effort === entryEffort));
    assert.ok(configured && configured.id < submitted.id, 'Assigned settings committed before work admission');
    entryApplyRequestId = configured.id;
  }
  const result = { ...settlement, draftCleared: true,
    ...(single && { entryApplyRequestId, entryOriginMode, originatingTab, assignedMode: completed.run_mode }) };
  if (!presentation) {
    await hub.wait(async () => {
      return executionReleased(await hub.observations.snapshot(connection));
    }, 'Completed work did not release its owned execution');
    if (fresh) {
      const settledStatus = await continuationStatus();
      if (!activeStatus) throw new UnverifiedObservation('No active Pure Direct observation before settlement');
      result.continuation = { activeStatus, settledStatus };
      for (const status of [activeStatus, settledStatus]) assert.deepEqual(status, { mounted: true, incident: false });
    }
    if (single) await hub.selectSingleEntry();
    assert.equal((await hub.instructionState(surface)).value, '', 'Canonical start clears the originating draft');
    if (quickSettings) {
      let action;
      await hub.wait(async () => {
        const { observation } = await hub.observations.snapshot(connection);
        action = observation?.session_config?.post_run_actions?.find(row =>
          row.run_id === reservation.run && row.action_id === reservation.action);
        return !!action?.settlement;
      }, 'No settlement for the exact registered Run Mode reservation');
      assert.equal(action.run_phase, 'released');
      assert.equal(action.settlement.outcome, 'completed', action.settlement.evidence);
      const verified = await visibleConfiguration(browser, connection);
      assert.equal(verified.current.run_mode, 'task-run');
      assert.equal(verified.current.root, quickSettings.current.root);
      return { ...result, executionReleased: true, reservation, action };
    }
    if (checkSidebar) {
      await hub.wait(() => browser.execute(() => window.__sidebarWork.states.at(-1)?.state === 'idle'),
        'Settled execution did not return the sidebar to verified Idle');
      const states = await browser.execute(() => {
        const { states, observer } = window.__sidebarWork;
        observer.disconnect();
        delete window.__sidebarWork;
        return states;
      });
      const running = states.findIndex(entry => entry.state === 'running');
      const lastRunning = states.findLastIndex(entry => entry.state === 'running');
      if (running < 0 || states.slice(running, lastRunning).some(entry => entry.state === 'unknown'))
        throw new UnverifiedObservation('Sidebar did not stay authoritative during the work: ' + JSON.stringify(states));
      return { ...result, executionReleased: true, sidebarTransitions: states };
    }
    return { ...result, executionReleased: true };
  }
  const reply = followShape ? followReply : single ? 'HUB_SINGLE_ENTRY_ACCEPTANCE' : 'HUB_LONG_COMPOSER_ACCEPTANCE';
  await hub.wait(async () => await terminal.find(reply) >= 0, 'Provider reply missing from terminal buffer');
  const confirmed = await geometry(browser);
  assert.equal(confirmed.draftLength, 0, 'Canonical start clears the unchanged draft');
  if (!single) {
    assert.ok(editing.input.height > compact.input.height, 'Long editing expands');
    assert.ok(entered.input.height < editing.input.height, 'Enter compacts');
    assert.ok(entered.input.top >= entered.terminal.bottom, 'Composer does not cover output');
  }
  let originalInstructionBufferCount;
  if (single) {
    const normalize = text => text.replace(/\s/g, '');
    originalInstructionBufferCount = normalize((await terminal.buffer()).full).split(normalize(instruction)).length - 1;
    if (originalInstructionBufferCount !== 1) throw new UnverifiedObservation(
      'Original instruction exact buffer count ' + originalInstructionBufferCount + '; no synthetic echo: '
      + JSON.stringify({ requestId: submitted.id, started: completed.started_event_id, outcome: completed.outcome,
        tab: connection.tab, session: connection.session, generation: connection.generation }));
    assert.equal(originalInstructionBufferCount, 1, 'Original PTY instruction retained');
  }
  let released;
  await browser.waitUntil(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    const observation = snapshot.observation;
    const marker = await browser.execute(tab => {
      const row = [...document.querySelectorAll('.runner-row')].find(r => r.dataset.runnerId === tab);
      const dot = row?.querySelector('.status-dot');
      return dot && { activity: dot.className, label: dot.getAttribute('aria-label'), color: getComputedStyle(dot).color };
    }, connection.tab);
    released = { observation, activity: snapshot.activity, marker, age: snapshot.observationAgeMs };
    return executionReleased(snapshot) && snapshot.activity === 'idle' && marker?.activity === 'status-dot idle';
  }, { timeout: startupMs, timeoutMsg: 'Completed work did not produce verified released Idle sidebar authority' });
  assert.equal(released.marker.color, 'rgb(34, 197, 94)');
  assert.equal(released.marker.label, 'Verified idle');
  const buffer = await terminal.buffer(), output = buffer.full;
  const follow = followShape ? await mountedRunner(browser, 'finish-log-follow-trace') : undefined;
  if (followShape) {
    assert.ok(follow?.length, 'Missing native viewport trace');
    const details = JSON.stringify({ followShape, rows: buffer.rows, viewportY: buffer.viewportY,
      baseY: buffer.baseY, follow: follow.filter(sample => sample.event !== 'scroll').slice(-24) });
    assert.equal(buffer.viewportY, buffer.baseY, details);
    assert.ok(buffer.visible.split('\n').some(line => line.trim().replace(/^•\s*/, '') === reply),
      'Provider reply must remain visible. ' + details);
    assert.ok(follow.some(sample => sample.event === 'render' && sample.tail && sample.viewportY === sample.baseY
      && sample.rows === sample.availableRows && sample.tailRow === sample.rows - 3),
      'The rendered instruction tail was never visible at the bottom. ' + details);
    assert.ok(follow.some(sample => sample.event === 'render' && sample.tail && sample.nextRow === sample.tailRow + 3
      && sample.viewportY === sample.baseY && sample.nextRow === sample.rows - 2),
      'Preparation did not follow the instruction on the expanded screen. ' + details);
  }
  const canonical = await terminal.canonicalRecords(connection);
  const scrollback = { rows: buffer.length, startupRetained: output.includes(retainedLine) };
  if (followShape) {
    // Work start opens a new page. Check the previous page through expansion
    // and the entire instruction in the new page below.
    const growth = follow.find(sample => sample.event === 'resize' && sample.rows > follow[0].rows);
    assert.ok(growth?.startupRetained, 'Startup scrollback lost during expansion: ' + JSON.stringify(growth));
    if (!scrollback.startupRetained) assert.notEqual(follow.at(-1).page, growth.page, 'Expected work page rotation');
  } else if (!single) assert.ok(scrollback.startupRetained, 'Original startup scrollback retained');
  const normalize = text => text.replace(/\s/g, '');
  const count = normalize(output).split(normalize(instruction)).length - 1;
  assert.equal(normalize(canonical.text).split(normalize(instruction)).length - 1, 1, 'Canonical instruction appears once');
  assert.equal(count, 1, 'Original instruction appears once in canonical output: '
    + JSON.stringify({ requestId: submitted.id, started: completed.started_event_id, outcome: completed.outcome,
      identity: { tab: connection.tab, session: connection.session, generation: connection.generation },
      matchingRows: output.split('\n').filter(line => /Reply|HUB_SINGLE|tools|changes/.test(line)) }));
  return { originalRequestId: submitted.id, started: completed.started_event_id > 0, outcome: completed.outcome,
    terminalReplyObserved: true, instructionCount: count, buffer, canonical, released,
    ...(single ? { live: live ?? null, entryApplyRequestId } : {}),
    originalInstructionBufferCount,
    identity: { tab: connection.tab, session: connection.session, generation: connection.generation },
    geometry: { compact, editing, entered, confirmed }, instructionPublication, follow,
    scrollback,
    accountAndModel: single ? 'explicit Single Entry choices verified before admission' : 'inherited from the owned Runner session' };
}

export function runnerToastCase(runnerRoot, workRoot, mode, provider, directRoot, expectedOutcome = 'succeeded') {
  const displayed = mode !== 'disabled';
  const exercise = async (browser, snapshot) => {
    const hub = new HubActions(browser);
    try {
      await hub.addRunner();
      const connection = await visibleConnection(browser, runnerRoot);
      if (provider === 'claude' && connection.snapshot.observation.selection.agent_id !== provider) {
        await hub.edit('provider', 'Claude');
        await hub.wait(async () => (await hub.observations.snapshot(connection)).observation?.selection.agent_id === provider,
          'Configured Claude selection did not become effective');
      }
      const selection = (await hub.observations.snapshot(connection)).observation.selection;
      const preference = provider ? await directPreference(runnerRoot) : undefined;
      try {
        const savedRootValid = preference && await stat(preference.root).then(info => info.isDirectory(), () => false);
        const root = directRoot ?? (savedRootValid ? preference.root : workRoot);
        const { observation } = await hub.observations.snapshot(connection);
        const location = observation?.context_location;
        const preconfigured = savedRootValid && root === preference.root && observation?.run_mode === 'pure-direct-run'
          && location?.kind === 'direct_root'
          && location.path.replaceAll('\\', '/').toLowerCase() === root.replaceAll('\\', '/').toLowerCase();
        if (preference && !preconfigured) {
          const { result } = await planRequest(browser, connection, { run_mode: 'pure-direct-run', root });
          const plan = result.reply;
          const impact = plan?.impact?.direct_root_preference;
          if (result.state !== 'accepted' || plan?.plan_status !== 'ready') {
            throw new BlockedPrerequisite('Claude Pure Direct configuration could not be planned: '
              + JSON.stringify({ root, state: result.state, code: result.code, status: plan?.plan_status, errors: plan?.errors }));
          }
          if (impact !== 'unchanged' && !(impact === 'official_owner_update' && root === preference.root)) {
            throw new BlockedPrerequisite('Runner did not plan a preference-preserving selection for ' + root
              + ' (direct_root_preference: ' + impact + '). Use an isolated Runner with this Root already configured.');
          }
          assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed during preflight');
        }
        const evidence = await semanticWork(browser, hub, connection, root, 'runner', false, mode,
          { primaryDisplayOnly: provider === 'claude', expectedOutcome, preconfigured,
            snapshot: provider === 'claude' ? snapshot : undefined });
        return { ...evidence, provider: selection.agent_id, runMode: 'pure-direct-run' };
      } finally {
        if (preference) assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed');
      }
    } finally { await stopWatching(browser); }
  };
  return defineNativeCase({
    id: 'desktop-work-toast-' + (provider ?? mode),
    presentation: displayed ? 'nonactivating' : 'background',
    configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    run: displayed ? async () => {} : exercise,
    ...(displayed && { observe: exercise }),
  });
}

export function semanticWorkCase(runnerRoot, workRoot, route = 'runner', presentation = false, followShape) {
  const id = route === 'single-entry' ? 'single-entry-work' : route === 'runner-quick' ? 'quick-settings-work' : 'semantic-work';
  return defineNativeCase({
    id: route === 'single-entry-fresh' ? 'single-entry-fresh-continuation'
      : followShape ? 'runner-log-follow-' + followShape : presentation ? id + '-presentation' : id,
    presentation: presentation ? 'nonactivating' : 'background',
    configuredRunnerProfile: !!followShape || route === 'single-entry' || route === 'single-entry-fresh',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        if (followShape && connection.snapshot.observation?.run_mode === 'task-run') {
          const preference = await directPreference(runnerRoot);
          await hub.edit('mode', 'pure-direct-run');
          await hub.wait(async () => {
            const snapshot = await hub.observations.snapshot(connection);
            if (snapshot.observation?.run_mode !== 'pure-direct-run') return false;
            const root = await hub.field('directRoot');
            return root && !root.disabled && !(await hub.observations.active()).controlBusy;
          }, 'Pure Direct mode did not expose an editable Direct Root');
          const current = await hub.observations.snapshot(connection);
          if (!sameInstallation(current.observation.context_location?.path ?? '', preference.root))
            await hub.edit('directRoot', preference.root);
          await hub.wait(async () => {
            const snapshot = await hub.observations.snapshot(connection);
            if (snapshot.observation?.run_mode !== 'pure-direct-run' || snapshot.activity !== 'idle'
              || !sameInstallation(snapshot.observation.context_location?.path ?? '', preference.root)
              || !snapshot.observationCurrent || !executionReleased(snapshot)) return false;
            connection.snapshot = snapshot;
            return true;
          }, 'Runner did not confirm Pure Direct for the viewport probe');
          assert.deepEqual(await readFile(preference.file), preference.bytes, 'Saved Direct Root changed');
        }
        return await semanticWork(browser, hub, connection, workRoot, route, presentation, undefined, { followShape });
      } finally { await stopWatching(browser); }
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const terminal = await hub.dom.state('.terminal-host');
      const composer = await hub.instructionState('runner');
      assert.ok(terminal.rect.width > 0 && terminal.rect.height > 100);
      assert.ok(composer.rect.top >= terminal.rect.bottom);
      const rendered = await browser.execute(follow => {
        const mixed = follow && document.querySelector('.mixed-output[aria-hidden="false"]');
        const output = mixed || document.querySelector('.terminal-host');
        const visible = output.checkVisibility({ visibilityProperty: true });
        return { visibility: visible && (!mixed || mixed.innerText.includes('HUB_VIEWPORT_REPLY')) ? 'visible' : 'hidden',
          semanticRenderers: document.querySelectorAll('.runner-semantic').length };
      }, !!followShape);
      assert.deepEqual(rendered, { visibility: 'visible', semanticRenderers: 0 });
      return { terminal: terminal.rect, composer: composer.rect };
    }
  });
}

export function parallelRecoveryCase(runnerRoot, workRoot) {
  const workspaceTabs = browser => browser.execute(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs);
  return defineNativeCase({
    id: 'parallel-workspace-recovery', presentation: 'background',
    async ready(browser) {
      await browser.waitUntil(() => browser.execute(() => document.readyState === 'complete'
        && !!document.querySelector('.installation-setup[open], .shell-body')));
    },
    async run(browser) {
      await readyInstalledHub(browser, runnerRoot);
      const hub = new HubActions(browser), retained = [];
      try {
        for (let index = 0; index < 2; index++) {
          await hub.addRunner();
          const connection = await visibleConnection(browser, runnerRoot);
          await semanticWork(browser, hub, connection, workRoot, 'runner', false);
          let tab;
          await hub.wait(async () => {
            tab = (await workspaceTabs(browser)).find(tab => tab.id === connection.tab);
            return tab?.recovery?.reference?.family === 'direct-run';
          }, 'Completed work did not publish an exact Direct recovery reference');
          retained.push({ id: tab.id, reference: tab.recovery.reference });
        }
        assert.notDeepEqual(retained[0].reference, retained[1].reference);
        return { retained };
      } finally { await stopWatching(browser); }
    },
    async afterRestart(browser, { retained }) {
      const hub = new HubActions(browser);
      await watchObservations(browser);
      try {
        await hub.wait(() => browser.execute(() => document.querySelectorAll('.runner-row').length === 2),
          'Hub did not restore both tabs');
        await browser.execute(() => { const add = document.querySelector('.add-runner'); add.click(); add.click(); });
        const nativeSessions = [];
        await hub.wait(async () => (await workspaceTabs(browser)).length === 4, 'Rapid Add did not persist both tabs');
        for (const tab of await workspaceTabs(browser)) {
          await hub.tabs.select(tab.id);
          const connection = await visibleConnection(browser, runnerRoot);
          nativeSessions.push(connection.session);
          const saved = retained.find(item => item.id === tab.id);
          if (!saved) continue;
          await hub.wait(async () => await hub.terminal.find('HUB_LONG_COMPOSER_ACCEPTANCE') >= 0,
            'Runner-owned replay did not reach the restored terminal');
          await hub.wait(async () => (await mountedRunner(browser, 'quick-state'))?.quick,
            'Recovered Runner Quick Settings are unavailable');
          assert.deepEqual((await workspaceTabs(browser)).find(item => item.id === tab.id).recovery.reference, saved.reference);
          const snapshot = await hub.observations.snapshot(connection);
          assert.equal(workSubmissions(snapshot).length, 0);
          assert.ok(executionReleased(snapshot));
          assert.equal((await hub.instructionState('runner')).disabled, false);
        }
        assert.equal(new Set(nativeSessions).size, 4);
        return { restoredTabs: retained.map(tab => tab.id), distinctPtySessions: nativeSessions.length, autoResume: false };
      } finally { await stopWatching(browser); }
    }
  });
}
