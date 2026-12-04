import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, observeConnection, observeSession, workObservations, workSubmissions } from './runner-observations.mjs';
import { bindFixture, interruptTask, reportOnly } from './task-interrupt-resume.mjs';
import { commandMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';

async function taskRuns(browser, hub, connection, project, fit) {
  await bindFixture(browser, connection, project);
  const results = [];
  for (const number of [1, 2]) {
    const start = await hub.terminal.buffer();
    const prefix = 'HubGeometryCheck' + number;
    const lines = Array.from({ length: 9 }, (_, i) => `${prefix} line ${i + 1} retains its original text.`);
    const opening = `${prefix} long line ${'contains the original geometry acceptance text '.repeat(3)}ends here.`;
    const instruction = [
      'Target', 'Owner: Project', 'Project: ' + project, '', 'Goal', opening, ...lines, '',
      'Fill in the required TaskRun report using this disposable project. Keep the task report-only and allow normal publication.',
    ].join('\n');
    await hub.draft('runner', instruction);
    await hub.wait(async () => (await hub.terminal.buffer()).rows < start.rows, 'Draft did not reduce the terminal height');
    const previous = workSubmissions(await observeSession(browser, connection.session)).at(-1)?.id ?? 0;
    await hub.submit('runner');
    let admission;
    await hub.wait(async () => {
      admission = workSubmissions(await observeSession(browser, connection.session)).find(result => result.id > previous);
      if (['rejected', 'failure', 'outcome-unknown'].includes(admission?.state))
        throw new Error('TaskRun submission did not settle: ' + admission.code);
      return admission?.id;
    }, 'TaskRun submission receipt missing');
    await hub.wait(async () => (await hub.terminal.buffer()).rows >= start.rows, 'Submission did not restore terminal height');
    console.log('TaskRun geometry fixture admitted', number, admission.id);
    const active = await waitForTask(browser, hub, connection, false, admission.id);
    const activeFits = number === 2 ? [
      await fit({ width: '525px' }, 'cols'), await fit({ flex: 'none', height: '180px' }, 'rows'),
    ] : [];
    const completed = await waitForTask(browser, hub, connection, true, active.submission_request_id);
    const contents = await mountedRunner(browser, 'buffer', prefix);
    const compact = text => text.replace(/\s+/g, '');
    for (const line of [opening, ...lines]) assert.equal(compact(contents.full).split(compact(line)).length, 2);
    assert.equal(contents.background, 0x303030);
    const printed = contents.full.split('\n');
    for (const line of lines) assert.ok(printed.some(row => row.trim() === line), 'Instruction line boundary changed');
    const revisionFields = contents.full.match(/\b[0-9a-f]{40}\b/g) ?? [];
    const durationFields = contents.full.match(/\b(?:\d+m\s+)?\d+(?:\.\d+)?s\b/g) ?? [];
    const retirement = { preparationRows: contents.visible.match(/Task Preparation/gi)?.length ?? 0,
      synchronizationRows: contents.visible.match(/SCM Sync/gi)?.length ?? 0 };
    const earlier = results.at(-1);
    if (earlier) assert.ok(earlier.lines.every(line => compact(contents.full).split(compact(line)).length === 2));
    results.push({ request: completed.submission_request_id, lines, activeFits,
      background: contents.background, revisionFields, durationFields, retirement });
    console.log('TaskRun geometry fixture settled', JSON.stringify({ number, request: completed.submission_request_id,
      revisionFields, durationFields, retirement }));
  }
  const scroll = await hub.terminal.scroll('top');
  assert.equal(scroll.viewportY, 0);
  assert.ok(scroll.baseY > 0);
  return results;
}

async function recoverExpiredFit(browser, hub, connection, trace) {
  if (!connection.snapshot.terminalGeometryRecoverySupported)
    throw new BlockedPrerequisite('Installed Runner does not advertise terminal_geometry.recover');
  const cursor = (await trace()).length;
  await browser.execute(() => {
    window.__holdGeometryFit = [];
    Object.assign(document.querySelector('.terminal-host').style, { flex: 'none', width: '620px' });
  });
  const entries = async () => (await trace()).slice(cursor);
  await hub.wait(async () => (await entries()).some(entry => entry.transition_phase === 'applying' &&
    entry.native_resize_settled), 'Native resize was not witnessed before expiry');
  await hub.wait(async () => (await mountedRunner(browser, 'geometry-state')).suspended &&
    (await entries()).some(entry => entry.transition_phase === 'unconfirmed' && entry.native_resize_settled),
  'Expired applied resize did not retain settlement evidence');
  await browser.execute(() => { document.querySelector('.terminal-host').style.width = '580px'; });
  await hub.draft('runner', '/help');
  await hub.submit('runner');
  await hub.wait(async () => await hub.terminal.find('/troubleshoot') >= 0, 'Durable help did not drain during suspension');
  const suspended = await mountedRunner(browser, 'geometry-state');
  const warning = await browser.execute(() => Array.from(document.querySelectorAll('.runner-output-diagnostic'))
    .find(node => node.getClientRects().length && node.textContent.includes('xterm-fit'))?.textContent);
  assert.ok(suspended.suspended && warning, 'The mounted Hub did not display its suspended-fit warning');
  assert.equal((await entries()).filter(entry => entry.transition_phase === 'preparing').length, 1);
  assert.equal((await entries()).filter(entry => entry.native_resize === 'submitted').length, 1);
  assert.equal((await entries()).some(entry => entry.transition_phase === 'recovered'), false);
  await browser.execute(() => {
    const held = window.__holdGeometryFit;
    delete window.__holdGeometryFit;
    for (const callback of held) callback();
  });
  await hub.wait(async () => !(await mountedRunner(browser, 'geometry-state')).suspended &&
    (await entries()).some(entry => entry.transition_phase === 'recovered'), 'Hub did not confirm recovery');
  const exchanges = await entries();
  const latest = exchanges.findLast(entry => entry.transition_phase === 'unconfirmed' && entry.native_resize_settled);
  const recovered = exchanges.find(entry => entry.transition_phase === 'recovered');
  assert.deepEqual([recovered.rows, recovered.cols], [latest.native_rows, latest.native_columns]);
  assert.deepEqual(await mountedRunner(browser, 'identity'), { tab: connection.tab, session: connection.session });
  return { suspended, warning, entries: exchanges };
}

export function terminalGeometryCase(runnerRoot, project, paused = false) {
  const spec = {
    id: paused ? 'terminal-geometry-paused' : 'terminal-geometry',
    presentation: 'nonactivating', configuredRunnerProfile: true,
    ready(browser) {
      if (paused && !project) throw new BlockedPrerequisite('Select an exact registered disposable Project with --task-target');
      return readyInstalledHub(browser, runnerRoot);
    },
    async run(browser, suspended) {
      const hub = new HubActions(browser);
      try {
        const tab = suspended?.connection.tab ?? await hub.addRunner();
        const connection = suspended?.connection ?? await visibleConnection(browser, runnerRoot);
        if (!connection.snapshot.terminalGeometrySupported)
          throw new BlockedPrerequisite('Installed Runner does not advertise terminal_geometry v1');
        if (paused && !suspended) return await startPausedTask(browser, hub, connection, project);
        assert.ok(await mountedRunner(browser, 'trace-geometry-marker'));
        const trace = () => browser.execute(() => window.__geometryTrace);
        const initial = await hub.terminal.buffer();
        assert.deepEqual(initial.identity, { tab, session: connection.session });
        const fit = async (style, axis) => {
          await hub.wait(async () => (await mountedRunner(browser, 'geometry-state'))?.fitting === false,
            'Previous terminal fit did not settle');
          const from = await hub.terminal.buffer();
          const cursor = (await trace()).length;
          await browser.execute(style => {
            Object.assign(document.querySelector('.terminal-host').style, { flex: 'none' }, style);
          }, style);
          await hub.wait(async () => {
            const entries = (await trace()).slice(cursor);
            if (entries.some(entry => entry.code === 'TERMINAL_GEOMETRY_UNCONFIRMED'))
              throw new Error('Installed Runner suspended terminal geometry');
            const state = await mountedRunner(browser, 'geometry-state');
            if (state.suspended) throw new Error('Hub suspended terminal geometry at ' + state.suspended);
            return !state.fitting && entries.some(entry => entry.transition_phase === 'finished') &&
              state[axis] !== from[axis] && state.cols === state.fit?.cols && state.rows === state.fit?.rows;
          }, 'Native Hub did not settle fit: ' + JSON.stringify(style)).catch(async error => {
            error.message += ' ' + JSON.stringify({ before: [from.cols, from.rows],
              state: await mountedRunner(browser, 'geometry-state'), exchanges: (await trace()).slice(cursor) });
            throw error;
          });
          const entries = (await trace()).slice(cursor);
          const applied = entries.findIndex(entry => entry.native_resize === 'submitted');
          const prepare = entries.findIndex(entry => entry.transition_phase === 'preparing');
          const finished = entries.findIndex(entry => entry.transition_phase === 'finished');
          const target = entries[finished];
          const readback = entries.findIndex((entry, index) => index > applied && entry.transition_phase === 'applying'
            && entry.native_resize_settled && entry.native_rows === target?.rows && entry.native_columns === target?.cols);
          const parsed = entries.findIndex(entry => entry.parsed && entry.cols === from.cols && entry.rows === from.rows);
          assert.ok(prepare >= 0 && applied > prepare && readback > applied && finished > readback,
            'Geometry receipt order: ' + JSON.stringify(entries));
          assert.ok(parsed >= 0 && applied > parsed, 'Marker must parse at the old fit: ' + JSON.stringify(entries));
          assert.equal(entries[applied].matchingMarker, true);
          assert.equal(entries.filter(entry => entry.native_resize === 'submitted').length, 1);
          assert.equal((await observeSession(browser, connection.session)).presentationGeneration,
            connection.snapshot.presentationGeneration);
          console.log('Terminal geometry trace', JSON.stringify({ from: [from.cols, from.rows], entries }));
          return entries;
        };
        if (paused && suspended) return await checkPausedFits(browser, hub, () => observeConnection(browser, connection), fit, suspended);
        const stages = [];
        stages.push(await fit({ width: '500px' }, 'cols'));
        stages.push(await fit({ flex: 'none', height: '200px' }, 'rows'));
        const text = (await hub.terminal.buffer()).full.replace(/\s+/g, '');
        assert.ok(text.includes(initial.full.replace(/\s+/g, '').trim()), 'Earlier terminal output survives both fits');
        await hub.selectSingleEntry();
        await hub.selectRunner(tab);
        assert.deepEqual(await mountedRunner(browser, 'identity'), initial.identity);
        await browser.execute(() => {
          const host = document.querySelector('.terminal-host');
          Object.assign(host.style, { width: '', height: '', flex: '' });
        });
        await hub.wait(async () => {
          const state = await mountedRunner(browser, 'geometry-state');
          return state && !state.fitting && !state.suspended &&
            state.rows === state.fit?.rows && state.cols === state.fit?.cols;
        }, 'Reattachment did not settle the visible host fit').catch(async error => {
          error.message += ' ' + JSON.stringify(await mountedRunner(browser, 'geometry-state'));
          throw error;
        });
        assert.ok((await hub.terminal.buffer()).full.replace(/\s+/g, '').includes(initial.full.replace(/\s+/g, '').trim()));
        const recovery = await recoverExpiredFit(browser, hub, connection, trace);
        stages.push(await fit({ width: '530px' }, 'cols'));
        const tasks = project ? await taskRuns(browser, hub, connection, project, fit) : [];
        return { session: connection.session, generation: connection.snapshot.presentationGeneration,
          initial: { cols: initial.cols, rows: initial.rows }, stages, recovery, tasks };
      } finally {
        await stopWatching(browser);
      }
    },
  };
  let prepared;
  return defineNativeCase({ ...spec,
    async run(browser) {
      if (paused) {
        prepared = await spec.run(browser);
        return { submission: prepared.submission, interrupt: prepared.interrupt };
      }
      const hub = new HubActions(browser);
      await hub.addRunner();
      prepared = { connection: await visibleConnection(browser, runnerRoot) };
      return { tab: prepared.connection.tab, session: prepared.connection.session };
    },
    observe: browser => spec.run(browser, prepared),
  });
}

async function startPausedTask(browser, hub, connection, project) {
  await bindFixture(browser, connection, project);
  const observe = () => observeConnection(browser, connection);
  const previous = workSubmissions(await observe()).at(-1)?.id ?? 0;
  const lines = Array.from({ length: 24 }, (_, i) => `Paused geometry history line ${i + 1}.`);
  await hub.draft('runner', ['Target', 'Owner: Project', 'Project: ' + project, '', 'Goal',
    'Observe a suspended TaskRun while the Hub resizes.', ...lines, '', reportOnly,
    'After authoring Task Info and Work Plan, use a harmless PowerShell Start-Sleep -Seconds 100. The tester will interrupt this Turn.',
  ].join('\n'));
  await hub.submit('runner');
  let submission;
  await hub.wait(async () => {
    submission = workSubmissions(await observe()).find(result => result.id > previous);
    if (['rejected', 'failure', 'outcome-unknown'].includes(submission?.state))
      throw new Error('TaskRun submission did not settle: ' + submission.code);
    return !!submission;
  }, 'TaskRun submission receipt missing');
  await waitForTask(browser, hub, connection, false, submission.id);
  const interrupt = await interruptTask(hub, observe);
  console.log('Suspended TaskRun', JSON.stringify({ session: connection.session, work: submission.id, interrupt: interrupt.id }));
  return { connection, lines, submission: submission.id, interrupt: interrupt.id };
}

async function pausedCheckpoint(browser, hub, observe) {
  const read = async () => {
    const snapshot = await observe();
    assert.ok(snapshot.observationCurrent, 'Paused TaskRun observation is stale');
    assert.equal(snapshot.observation.execution.lifecycle_state, 'TASK_SUSPENDED');
    const buffer = await hub.terminal.buffer();
    const pausedLine = /(?:Task|작업)\s+(\d+)\s*·\s*(?:Paused|일시정지됨)\s*\(([^)]+)\)/;
    const activity = buffer.visible.match(pausedLine);
    return { buffer, activity: activity && { task: activity[1], elapsed: activity[2].trim() },
      activityOutsideViewport: !activity && pausedLine.test(buffer.full),
      geometry: await mountedRunner(browser, 'geometry-state'), observationSerial: snapshot.observationSerial };
  };
  let checkpoint;
  await hub.wait(async () => {
    checkpoint = await read();
    return !!checkpoint.activity;
  }, 'Paused Activity is absent from the mounted xterm', commandMs).catch(async () => {
    checkpoint = await read();
  });
  return checkpoint;
}

async function checkPausedFits(browser, hub, observe, fit, { lines, submission, interrupt }) {
  const markers = lines.map(line => line.replace(/\s+/g, ''));
  let historyPrefix;
  const record = async stage => {
    const { buffer, ...status } = await pausedCheckpoint(browser, hub, observe);
    const text = buffer.full.replace(/\s+/g, '');
    const firstMarker = text.indexOf(markers[0]);
    historyPrefix ??= firstMarker < 0 ? '' : text.slice(0, firstMarker);
    const historyPreserved = text.startsWith(historyPrefix) && markers.every(line => text.split(line).length === 2);
    const entry = { stage, ...status, historyPreserved, scrollback: buffer.baseY };
    console.log('Paused geometry checkpoint', JSON.stringify(entry));
    return entry;
  };
  const before = await record('before-resize');
  const checkpoints = [before];
  const fits = [];
  for (const [style, axis] of [[{ width: '525px' }, 'cols'], [{ flex: 'none', height: '200px' }, 'rows']]) {
    try {
      fits.push(await fit(style, axis));
    } catch (error) {
      checkpoints.push(await record('after-' + axis));
      throw new Error(error.message + ' Paused observations: ' + JSON.stringify(checkpoints), { cause: error });
    }
    // Let at least one whole displayed elapsed second pass before the final comparison.
    if (axis === 'rows') await delay(1_000);
    checkpoints.push(await record('after-' + axis));
  }
  assert.ok(before.activity, 'Paused Activity was absent before resizing: ' + JSON.stringify(checkpoints));
  for (const entry of checkpoints) {
    assert.deepEqual(entry.activity, before.activity, 'Displayed Paused Activity changed at ' + entry.stage);
    assert.equal(entry.geometry.suspended, false, 'Terminal fitting suspended at ' + entry.stage);
    assert.ok(entry.historyPreserved && entry.scrollback > 0, 'Committed output or scrollback missing at ' + entry.stage);
  }
  return { submission, interrupt, checkpoints, fits };
}

async function waitForTask(browser, hub, connection, terminal, request) {
  let work;
  await hub.wait(async () => {
    const state = await mountedRunner(browser, 'state');
    if (!state || state.identity.session !== connection.session) return false;
    const snapshot = await observeSession(browser, connection.session);
    work = state.work?.submission_request_id === request ? state.work
      : workObservations(snapshot).findLast(candidate => candidate.submission_request_id === request);
    if (!work?.terminal && work?.state !== 'active') {
      const { records } = await hub.logs.history();
      if (records.some(record => record.operation === 'work-outcome' && record.code === 'failed'))
        throw new Error('The admitted TaskRun failed before active observation. Inspect the owned Runner session.');
    }
    if (!work) return false;
    if (work.terminal && work.outcome !== 'succeeded') throw new Error('Fixture TaskRun failed: ' + work.code);
    if (!terminal && work.terminal) throw new Error('TaskRun settled before the active geometry checkpoint');
    return terminal ? work.terminal && state.activity === 'idle' && !state.controlBusy
      && executionReleased(snapshot)
      : work.state === 'active';
  }, terminal ? 'TaskRun did not complete and release' : 'TaskRun did not become active', subagentCompletionMs);
  return work;
}
