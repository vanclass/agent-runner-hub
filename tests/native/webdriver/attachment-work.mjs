import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { PNG } from 'pngjs';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConfiguration, visibleConnection } from './runner-flow.mjs';
import { workObservations, workSubmissions } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';

export function videoReferenceCase(runnerRoot, video) {
  return defineNativeCase({
    id: 'video-reference-input', presentation: 'background', configuredRunnerProfile: true,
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
        const references = async () => (await hub.observations.snapshot(connection)).references.results;
        const snapshot = await hub.observations.snapshot(connection);
        if (!snapshot.references.mediaCapability?.media_selections.includes('interactive'))
          throw new BlockedPrerequisite('Installed Runner does not advertise interactive media registration');
        const paths = ['full.mp4', 'range.mp4', 'cancel.mp4'].map(name => path.join(fixtures, name));
        await Promise.all(paths.map(file => fs.copyFile(video, file)));
        const { tab, session, generation } = connection;
        assert.equal(await mountedRunner(browser, 'stage-reference-fixtures', { tab, session, generation, paths }), true);
        assert.equal((await hub.attachments.inventory(surface)).items.length, paths.length);
        await hub.draft(surface, 'Reply with the word VIDEO. Do not use tools or change files.');
        await hub.submit(surface);
        try { return await exerciseVideoInput(hub, references, connection); }
        catch (error) {
          const status = await mountedRunner(browser, 'submission-state', connection);
          const receipts = (await references()).map(({ id, operation, state, code }) => [id, operation, state, code]);
          throw new Error(`${error.message}. Hub: ${JSON.stringify(status?.detail ?? null)}. Runner receipts: ${JSON.stringify(receipts)}`);
        }
      } finally {
        await stopWatching(browser);
        await fs.rm(fixtures, { recursive: true, force: true });
      }
    },
  });
}

async function exerciseVideoInput(hub, references, connection) {
  const submit = async text => {
    await hub.draft('runner', text);
    await hub.submit('runner');
  };
  const register = async (after, state, id) => {
    let receipt;
    await hub.wait(async () => {
      receipt = (await references()).find(item => item.operation === 'references.register' && item.id > after
        && (id === undefined || item.id === id));
      if (receipt && receipt.state !== state && ['failure', 'rejected', 'outcome-unknown', 'registered'].includes(receipt.state))
        throw new Error(`Registration ${receipt.state}: ${receipt.code}`);
      return receipt?.state === state;
    }, `Runner registration did not reach ${state}`);
    return receipt;
  };
  const videoMenu = file => hub.wait(async () => {
    const { visible } = await hub.terminal.buffer();
    return /Video reference|영상 참조/.test(visible) && visible.includes(file);
  }, `Runner did not display the chooser for ${file}`);
  const full = await register(0, 'pending-interaction');
  await videoMenu('full.mp4');
  await submit('1');
  const original = await register(0, 'registered', full.id);
  assert.equal(original.reference.media_kind, 'video');
  assert.equal(original.reference.display_name, 'full.mp4');
  console.log('Installed Runner registered the full video from lower-composer input, request ' + full.id);
  const range = await register(full.id, 'pending-interaction');
  await videoMenu('range.mp4');
  await submit('2');
  await enterRange(hub, submit);
  const trim = await register(full.id, 'registered', range.id);
  assert.equal(trim.reference.media_kind, 'video');
  console.log('Installed Runner registered the selected range, request ' + range.id);
  const cancel = await register(range.id, 'pending-interaction');
  await videoMenu('cancel.mp4');
  await hub.dom.key('.runner-composer textarea', 'Escape', { code: 'Escape' });
  const cancelled = await register(range.id, 'rejected', cancel.id);
  assert.equal(cancelled.code, 'REFERENCE_SELECTION_CANCELLED');
  assert.deepEqual(workSubmissions(await hub.observations.snapshot(connection)), []);
  return { session: connection.session, full: original.reference, range: trim.reference, cancelled: cancelled.id };
}

async function enterRange(hub, submit) {
  const prompt = title => hub.wait(async () => title.test((await hub.terminal.buffer()).visible), `Runner prompt missing: ${title}`);
  await prompt(/Trim start|구간 시작/);
  await submit('0.0');
  await submit('');
  await prompt(/Trim end|구간 끝/);
  await submit('1.0');
  await submit('');
  await prompt(/Cut mode|자르기 방식/);
  await submit('2');
}

export function attachmentWorkCase(runnerRoot, workRoot) {
  return defineNativeCase({
    id: 'attachment-work', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const surface = 'runner';
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const config = await visibleConfiguration(browser, connection);
        await hub.selectProviderAccount(config.effective.agent_id, config.current.account);
        await hub.edit('mode', 'pure-direct-run').catch(error => { throw new BlockedPrerequisite(error.message); });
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

        let registration, inventory, submitted, work;
        await hub.wait(async () => {
          const snapshot = await observe();
          const references = snapshot.references.results.filter(result => !priorReferences.has(result.id));
          registration ??= references.find(result => result.operation === 'references.register'
            && result.state === 'registered' && result.reference?.kind === 'file'
            && /^image-[a-f0-9]{32}\.png$/i.test(result.reference.display_name));
          inventory ??= registration && references.find(result => result.operation === 'references.list'
            && result.id > registration.id && result.inventory?.total_count === 1
            && result.inventory.references[0]?.reference_id === registration.reference.reference_id);
          const attempts = workSubmissions(snapshot).filter(result => !priorWork.has(result.id));
          assert.ok(new Set(attempts.map(result => result.id)).size <= 1, 'Only one Work submission');
          submitted = attempts.at(-1) ?? submitted;
          if (submitted?.state === 'rejected') throw new BlockedPrerequisite('Work rejected: ' + submitted.code);
          if (submitted?.state === 'outcome-unknown') throw new UnverifiedObservation('Original Work outcome unknown');
          work = submitted && workObservations(snapshot)
            .find(item => item?.submission_request_id === submitted.id && item.terminal);
          return !!work;
        }, 'Original attachment Work did not reach an authoritative terminal observation', subagentCompletionMs);
        assert.ok(registration && inventory, 'Authoritative registration and pre-delivery inventory must agree');
        assert.ok(work.started_event_id > 0, 'Original Work start must be confirmed');
        assert.equal(work.outcome, 'succeeded');
        await hub.wait(async () => (await hub.instructionState(surface)).value === ''
          && (await hub.attachments.inventory(surface)).items.length === 0, 'Confirmed delivery did not retire the draft and card');
        await hub.wait(async () => /^\s*blue[.!]?\s*$/im.test((await hub.terminal.buffer()).full),
          'Provider reply did not identify the submitted image color');
        return { tab: connection.tab, session: connection.session, generation: connection.generation,
          registrationId: registration.id, referenceId: registration.reference.reference_id,
          inventoryId: inventory.id, workId: submitted.id, startedEventId: work.started_event_id,
          outcome: work.outcome, providerColor: 'blue' };
      } finally {
        await stopWatching(browser);
      }
    }
  });
}
