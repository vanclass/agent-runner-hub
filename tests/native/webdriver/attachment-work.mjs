import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PNG } from 'pngjs';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { inspection, readyInstalledHub, stopWatching, visibleConfiguration, visibleConnection } from './runner-flow.mjs';
import { workObservations, workSubmissions } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';

async function checkReceipt(hub, observe, original, code, submitted) {
  let evidence;
  await hub.wait(async () => {
    const snapshot = await observe();
    const ids = snapshot.references.results.filter(r => r.state === 'registered').map(r => r.reference.reference_id);
    const state = await submitted();
    const [first, second] = state.work;
    const input = second?.evidence;
    if (input?.state === 'rejected' || !input && (first.evidence?.terminal || state.draft && !state.submitting))
      throw new Error(JSON.stringify({ detail: state.detail, ids, receipt: second?.receiptCode, code: input?.code }));
    if (!input?.terminal) return false;
    assert.equal(input.work_id.kind, 'direct_input');
    assert.equal(ids.length, 2);
    assert.equal(input.state, 'delivered');
    assert.equal(input.outcome, 'succeeded');
    assert.equal(input.work_id.id, input.result.message_id);
    assert.equal(second.uncertain, false);
    assert.equal(input.execution_id, original.execution_id);
    assert.ok(input.result.turn_id && input.result.confirmed && !input.result.predecessor_exec_run_id);
    assert.deepEqual(input.result.reference_ids, ids);
    assert.equal(state.work.length, 2);
    evidence = { execution: original.execution_id, turn: input.result.turn_id,
      references: ids, message: input.work_id.id, submission: input.submission_request_id, observation: input.observation_id };
    return new RegExp('blue\\s+' + code, 'i').test((await hub.terminal.buffer()).full);
  }, 'Missing active-turn confirmation or content answer', 120_000);
  return evidence;
}

async function verifySteering(hub, observe, file, code, submitted) {
  let original;
  await hub.wait(async () => {
    const snapshot = await observe();
    const state = await submitted();
    original = state.work[0]?.evidence;
    if (original?.terminal || state.work[0]?.receiptState === 'rejected')
      throw new Error('Original turn ended before steering: ' + JSON.stringify(state.detail));
    return original?.started_event_id && snapshot.observation.execution.owned_execution_alive
      && (await hub.terminal.buffer()).full.includes('I_AM_READY');
  }, 'Active execution unavailable', 90_000);
  const files = hub.attachments;
  await files.stageFixturePaths('runner', [file, file]);
  await hub.wait(async () => (await files.inventory('runner')).items.length === 2, 'File staging failed');
  await files.remove('runner', 1);
  const bytes = PNG.sync.write({ width: 32, height: 32,
    data: Buffer.alloc(32 * 32 * 4, Buffer.from([0, 0, 255, 255])) });
  await files.pasteImage('runner', { bytes, name: 'probe.png', type: 'image/png' });
  await hub.wait(async () => (await files.inventory('runner')).items.length === 2, 'Mixed staging failed');
  const button = '.runner-composer .register-draft:enabled';
  let snapshot;
  try {
    await hub.wait(() => hub.dom.state(button), 'Active registration unavailable', 8000);
    await hub.dom.click(button);
    await hub.wait(async () => {
      snapshot = await observe();
      const rows = snapshot.references.results;
      if (rows.some(r => ['rejected', 'failure', 'outcome-unknown'].includes(r.state)))
        throw new Error('Registration refused');
      return rows.filter(r => r.state === 'registered').length === 2;
    }, 'Active registration did not settle', 15000);
  } catch (error) {
    snapshot ??= await observe();
    const receipts = snapshot.references.results.map(({ id, operation, state, code, diagnostics }) =>
      ({ id, operation, state, code, diagnostics }));
    throw new Error(error.message + ' ' + JSON.stringify({ receipts, execution: snapshot.observation.execution,
      detail: (await submitted()).detail }));
  }
  assert.equal((await submitted()).work.length, 1);
  await hub.draft('runner', 'Read only the attached text file. Reply with the image color in English followed by the file contents, separated by a space.');
  await hub.submit('runner');
  return checkReceipt(hub, observe, original, code, submitted);
}

async function steerActive(hub, connection, root, provider) {
  const observe = () => hub.observations.snapshot(connection);
  await hub.wait(async () => {
    const observation = (await observe()).observation;
    return observation?.run_mode === 'pure-direct-run' && observation.selection.agent_id === provider;
  }, 'Pure Direct unavailable for ' + provider, 20000);
  const current = (await observe()).observation;
  if (current.selection.agent_id !== provider || current.context_location?.kind !== 'direct_root')
    throw new BlockedPrerequisite('Requires configured ' + provider + ' and saved Direct Root');
  const code = randomUUID().slice(0, 8);
  const dir = path.join(root, 'temp');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'steering-' + randomUUID() + '.txt');
  await fs.writeFile(file, code, { flag: 'wx' });
  try {
    await hub.draft('runner', 'Read-only test. Say I_AM_READY as a progress message. Run Start-Sleep -Seconds 20 once in PowerShell, then answer any steering received. Otherwise reply DONE. Do not change files or settings.');
    await hub.submit('runner');
    const submitted = () => mountedRunner(hub.browser, 'submission-state', connection.session);
    const evidence = await verifySteering(hub, observe, file, code, submitted);
    return { session: connection.session, verified: true, ...evidence };
  } finally {
    await fs.unlink(file);
  }
}

export function videoReferenceCase(runnerRoot, video, workRoot) {
  return defineNativeCase({
    id: 'video-reference-input', presentation: 'background',
    async ready(browser) {
      if (!video || !path.isAbsolute(video)) throw new BlockedPrerequisite('Supply an absolute --attachment-video fixture.');
      await readyInstalledHub(browser, runnerRoot);
    },
    async run(browser) {
      const hub = new HubActions(browser), surface = 'runner';
      const fixtures = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-reference-input-'));
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const { result: { reply: config } } = await inspection(browser, connection);
        await hub.selectProviderAccount(config.effective.agent_id, config.current.account);
        await hub.edit('mode', 'pure-direct-run').catch(error => { throw new BlockedPrerequisite(error.message); });
        await hub.edit('directRoot', workRoot);
        const observe = () => hub.observations.snapshot(connection);
        await hub.wait(async () => {
          const { observation } = await observe();
          const location = observation?.context_location;
          return observation?.run_mode === 'pure-direct-run' && location?.kind === 'direct_root'
            && path.normalize(location.path).toLowerCase() === path.normalize(workRoot).toLowerCase();
        }, 'Runner did not confirm the requested Pure Direct mode and root');
        const before = await observe();
        const paths = [path.join(fixtures, 'full.mp4'), path.join(fixtures, 'source.ts')];
        await fs.copyFile(video, paths[0]);
        await fs.writeFile(paths[1], 'export const fixture = true;\n');
        const { tab, session, generation } = connection;
        assert.equal(await mountedRunner(browser, 'stage-reference-fixtures', { tab, session, generation, paths }), true);
        assert.equal((await hub.attachments.inventory(surface)).items.length, paths.length);
        const instruction = 'Reply with the exact word VIDEO. Do not use tools or change files.';
        await hub.draft(surface, instruction);
        assert.equal((await hub.instructionState(surface)).value, instruction);
        await hub.submit(surface);
        try { return await observeVideoDelivery(hub, observe, before, connection, instruction); }
        catch (error) {
          if (error instanceof BlockedPrerequisite || error instanceof UnverifiedObservation) throw error;
          const status = await mountedRunner(browser, 'submission-state', connection);
          const receipts = (await observe()).references.results.map(({ id, operation, state, code }) => [id, operation, state, code]);
          throw new Error(`${error.message}. Hub: ${JSON.stringify(status?.detail ?? null)}. Runner receipts: ${JSON.stringify(receipts)}`);
        }
      } finally {
        await stopWatching(browser);
        await fs.rm(fixtures, { recursive: true, force: true });
      }
    },
  });
}

async function observeVideoDelivery(hub, observe, before, { session }, instruction) {
  const priorReferences = new Set(before.references.results.map(result => result.id));
  await hub.wait(async () => (await observe()).references.results.some(result =>
    result.operation === 'references.register' && !priorReferences.has(result.id)), 'Video registration was not admitted');
  let registrations, attempt, work;
  await hub.wait(async () => {
    const snapshot = await observe();
    registrations = snapshot.references.results.filter(result =>
      result.operation === 'references.register' && !priorReferences.has(result.id));
    for (const receipt of registrations) {
      assert.notEqual(receipt.state, 'pending-interaction', 'Full media must bypass the chooser');
      if (['failure', 'rejected', 'outcome-unknown'].includes(receipt.state))
        throw new Error(`Registration ${receipt.state}: ${receipt.code}`);
    }
    const presentation = await mountedRunner(hub.browser, 'submission-state', { session, instruction });
    const submissions = presentation?.work ?? [];
    assert.ok(submissions.length <= 1, 'Only the original instruction should be submitted');
    attempt = submissions[0];
    if (attempt) assert.ok(attempt.matchesInstruction);
    if (attempt?.receiptState === 'rejected') throw new BlockedPrerequisite('Work rejected: ' + attempt.receiptCode);
    if (attempt?.uncertain) throw new UnverifiedObservation('Original Work outcome unknown');
    work = attempt?.evidence;
    return work?.terminal && work.submission_request_id === attempt.requestId;
  }, 'Original video instruction did not reach an authoritative terminal observation', subagentCompletionMs);
  assert.deepEqual(registrations.map(({ state, reference }) => [state, reference.display_name, reference.media_kind]),
    [['registered', 'full.mp4', 'video'], ['registered', 'source.ts', null]]);
  assert.ok(work.started_event_id > 0);
  assert.equal(work.outcome, 'succeeded');
  await hub.wait(async () => /^\s*VIDEO[.!]?\s*$/m.test((await hub.terminal.buffer()).full), 'Provider reply missing');
  return { session, registrations: registrations.map(({ id }) => id), requestId: attempt.requestId,
    startedEventId: work.started_event_id, outcome: work.outcome };
}

export function attachmentTileCase(runnerRoot) {
  const names = ['image.png', 'paper.pdf', 'movie.mp4', 'a-very-long-attachment-name-that-needs-an-ellipsis.txt',
    'data.json', 'source.ts', 'files.zip', 'generic.bin', 'table.csv'];
  return defineNativeCase({
    id: 'attachment-tiles-presentation', presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    observe: browser => observeTiles(browser, names),
    async run(browser) {
      const hub = new HubActions(browser);
      const fixtures = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-attachment-tiles-'));
      try {
        const paths = names.map(name => path.join(fixtures, name));
        await fs.writeFile(paths[0], PNG.sync.write({ width: 32, height: 16,
          data: Buffer.alloc(32 * 16 * 4, Buffer.from([32, 88, 202, 255])) }));
        await Promise.all(paths.slice(1).map(file => fs.writeFile(file, 'Attachment tile fixture\n')));
        await hub.addRunner();
        await visibleConnection(browser, runnerRoot);
        const observations = {};
        for (const surface of ['runner', 'single-entry']) {
          if (surface === 'single-entry') await hub.selectSingleEntry();
          assert.equal(await hub.attachments.stageFixturePaths(surface, paths), true);
          await hub.wait(async () => (await hub.attachments.inventory(surface))?.items[0]?.thumbnail?.width === 32,
            'Native attachment thumbnail did not load');
          await hub.settings.setTheme('light');
          const light = await observeTiles(browser, names);
          await hub.settings.setTheme('black');
          const dark = await observeTiles(browser, names);
          assert.notEqual(light.background, dark.background);
          observations[surface] = { light, dark };
        }
        return observations;
      } finally {
        await stopWatching(browser);
        await fs.rm(fixtures, { recursive: true, force: true });
      }
    },
  });
}

async function observeTiles(browser, names) {
  const { entries, background } = await browser.execute(() => {
    const tiles = Array.from(document.querySelectorAll('.attachment-tile'));
    return {
      background: getComputedStyle(tiles[0].querySelector('.attachment-open')).backgroundColor,
      entries: tiles.map(tile => {
        const opener = tile.querySelector('.attachment-open'), name = tile.querySelector('.attachment-name');
        const bounds = tile.getBoundingClientRect(), icon = tile.querySelector('svg');
        return {
          name: name.title, type: icon?.dataset.fileType ?? 'image', truncated: name.scrollWidth > name.clientWidth,
          size: [bounds.width, bounds.height], radius: getComputedStyle(opener).borderRadius,
          filenameGap: bounds.bottom - name.getBoundingClientRect().bottom,
          iconCenter: icon && [icon.getBoundingClientRect().x - bounds.x, icon.getBoundingClientRect().y - bounds.y],
        };
      }),
    };
  });
  assert.deepEqual(entries.map(tile => tile.name), names);
  assert.deepEqual(entries.map(tile => tile.type), ['image', 'pdf', 'video', 'text', 'json', 'source', 'archive', 'file', 'spreadsheet']);
  for (const tile of entries) {
    assert.ok(tile.size.every(size => Math.abs(size - 112) < 0.5));
    assert.equal(tile.radius, '14px');
    assert.ok(Math.abs(tile.filenameGap - 9) < 0.5);
    if (tile.iconCenter) assert.ok(tile.iconCenter.every(offset => Math.abs(offset - 36) < 0.5));
  }
  assert.equal(entries[3].truncated, true);
  return { entries, background };
}

export function attachmentWorkCase(runnerRoot, workRoot, steering = false, provider = 'codex') {
  return defineNativeCase({
    id: steering ? provider === 'claude' ? 'attachment-steering-claude' : 'attachment-steering' : 'attachment-work',
    presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const surface = 'runner';
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const config = await visibleConfiguration(browser, connection);
        await hub.selectProviderAccount(config.effective.agent_id, config.current.account);
        if (steering && config.effective.agent_id !== provider) {
          await hub.edit('provider', provider === 'claude' ? 'Claude' : 'Codex');
          await hub.wait(async () => (await hub.observations.snapshot(connection)).observation?.selection.agent_id === provider,
            'Configured provider did not become effective');
        }
        await hub.edit('mode', 'pure-direct-run').catch(error => { throw new BlockedPrerequisite(error.message); });
        if (steering) return await steerActive(hub, connection, workRoot, provider);
        await hub.edit('directRoot', workRoot);

        const instruction = 'Name the solid color of the attached image in one English word. Use UNKNOWN if there is no image. Do not use tools or change any files or settings.';
        await hub.draft(surface, '');
        assert.equal((await hub.attachments.pasteText(surface, instruction)).inserted, true);
        assert.equal((await hub.instructionState(surface)).value, instruction);
        const bytes = PNG.sync.write({ width: 32, height: 32,
          data: Buffer.alloc(32 * 32 * 4, Buffer.from([0, 0, 255, 255])) });
        await hub.attachments.pasteImage(surface, { bytes, name: 'attachment-probe.png', type: 'image/png' });
        await hub.wait(async () => {
          const state = await hub.attachments.inventory(surface);
          return state?.items.length === 1 && state.items[0].thumbnail?.width === 32 && !state.items[0].status;
        }, 'Clipboard image did not stage in the selected Runner');
        const observe = () => hub.observations.snapshot(connection);
        const before = await observe();
        const priorWork = new Set(before.features.results.map(result => result.id));
        const priorReferences = new Set(before.references.results.map(result => result.id));
        await hub.submit(surface);

        let registration, submitted, work;
        await hub.wait(async () => {
          const snapshot = await observe();
          const references = snapshot.references.results.filter(result => !priorReferences.has(result.id));
          registration ??= references.find(result => result.operation === 'references.register'
            && result.state === 'registered' && result.reference?.kind === 'file'
            && /^image-[a-f0-9]{32}\.png$/i.test(result.reference.display_name));
          const attempts = workSubmissions(snapshot).filter(result => !priorWork.has(result.id));
          assert.ok(new Set(attempts.map(result => result.id)).size <= 1, 'Only one Work submission');
          submitted = attempts.at(-1) ?? submitted;
          if (submitted?.state === 'rejected') throw new BlockedPrerequisite('Work rejected: ' + submitted.code);
          if (submitted?.state === 'outcome-unknown') throw new UnverifiedObservation('Original Work outcome unknown');
          work = submitted && workObservations(snapshot)
            .find(item => item?.submission_request_id === submitted.id && item.terminal);
          return !!work;
        }, 'Original attachment Work did not reach an authoritative terminal observation', subagentCompletionMs);
        assert.ok(registration?.reference.reference_id, 'Missing committed registration identity');
        assert.equal((await observe()).references.results.filter(result => !priorReferences.has(result.id)
          && result.operation === 'references.register').length, 1);
        assert.ok(work.started_event_id > 0, 'Original Work start must be confirmed');
        assert.equal(work.outcome, 'succeeded');
        await hub.wait(async () => (await hub.instructionState(surface)).value === ''
          && (await hub.attachments.inventory(surface)).items.length === 0, 'Confirmed delivery did not retire the draft and card');
        await hub.wait(async () => /^\s*blue[.!]?\s*$/im.test((await hub.terminal.buffer()).full),
          'Provider reply did not identify the submitted image color');
        return { tab: connection.tab, session: connection.session, generation: connection.generation,
          registrationId: registration.id, referenceId: registration.reference.reference_id,
          workId: submitted.id, startedEventId: work.started_event_id,
          outcome: work.outcome, providerColor: 'blue' };
      } finally {
        await stopWatching(browser);
      }
    }
  });
}
