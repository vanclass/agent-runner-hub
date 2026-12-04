import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { installedFixtureRequest, waitTerminalFixture } from './runner-terminal-fixture.mjs';

const fixture = fileURLToPath(new URL('./runner-replay-fixture.py', import.meta.url));
const publication = 'identical live publication';
const historicalOnly = 'missing historical publication';
const count = (text, phrase) => text.split(phrase).length - 1;

async function controlledLaunch(hub, original, root, trace) {
  const { browser, tabs, dom, terminal } = hub;
  const help = async () => {
    await hub.draft('runner', '/help');
    await hub.submit('runner');
  };
  const first = (await trace()).stream;
  assert.match(first?.streamId ?? '', /^[0-9a-f]{32}$/);
  assert.equal(await mountedRunner(browser, 'trace-pty-provenance'), true);
  await help();
  await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Controlled Runner help was absent');
  const restart = '.hub-context-menu [data-context-item="ready"]';
  await hub.wait(async () => {
    await tabs.openMenu(original.tab);
    if (await dom.state(restart)) return true;
    await dom.key('.hub-context-menu', 'Escape');
    return false;
  }, 'Same-tab restart unavailable');
  await dom.click(restart);
  await hub.wait(async () => {
    const identity = await mountedRunner(browser, 'identity');
    return identity?.tab === original.tab && identity.session && identity.session !== original.session;
  }, 'Same tab did not bind a successor PTY');
  const next = await visibleConnection(browser, root);
  assert.equal(next.tab, original.tab);
  await hub.wait(async () => !(await tabs.restartStatus()).pending, 'Successor restart did not settle');
  const second = (await trace()).stream;
  assert.match(second?.streamId ?? '', /^[0-9a-f]{32}$/);
  assert.notEqual(second.streamId, first.streamId);
  assert.equal(second.workspace, first.workspace);
  const existing = (await trace()).frames.length;
  await help();
  await hub.wait(async () => (await trace()).frames.slice(existing).some(f =>
    f.stream_id === second.streamId && f.event === 'commit'), 'Successor output did not reach the OSC parser');
  const frames = (await trace()).frames;
  assert.ok(frames.some(f => f.stream_id === first.streamId && f.event === 'commit'));
  return { workspace: second.workspace, tab: next.tab, originalPty: original.session, replacementPty: next.session,
    freshStreams: true, parsedInstalledOutput: true };
}

export function replayProvenanceCase(root) {
  let journal;
  return defineNativeCase({
    id: 'runner-replay-provenance', presentation: 'background',
    async ready(browser, { profile }) {
      await readyInstalledHub(browser, root);
      journal = path.join(profile, 'replay-journal');
      await mkdir(journal, { recursive: true });
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const trace = () => mountedRunner(browser, 'pty-provenance-state');
      try {
        await hub.addRunner();
        const original = await visibleConnection(browser, root);
        const controlled = await controlledLaunch(hub, original, root, trace);
        console.log('Controlled Runner launches', JSON.stringify(controlled));
        assert.equal(await mountedRunner(browser, 'retire-runner-for-fixture'), true);
        const base = await installedFixtureRequest(controlled.workspace, fixture);
        const checkpoints = [];
        for (const origin of ['live', 'replay']) {
          const streamId = randomBytes(16).toString('hex');
          const provenance = { streamId, workspace: controlled.workspace };
          const request = { ...base, args: [...base.args, journal, origin],
            env: { ...base.env, AGENT_RUNNER_PTY_PROVENANCE: streamId } };
          const launch = await mountedRunner(browser, 'open-terminal-fixture', { request, provenance });
          assert.ok(launch?.id, JSON.stringify(launch));
          const cursor = await waitTerminalFixture(hub);
          const buffer = await hub.terminal.buffer();
          const seen = await trace();
          const frames = seen.frames.filter(f => f.stream_id === streamId);
          const ranges = frames.filter(f => f.event === 'range' && f.origin === origin && f.placed);
          assert.ok(ranges.length >= 2, 'Producer did not place distinct publications: ' + JSON.stringify(frames));
          for (const range of ranges) {
            const match = f => f.writer_id === range.writer_id && f.batch === range.batch;
            assert.ok(frames.some(f => match(f) && f.event === 'end' && f.index === range.index));
            assert.ok(frames.some(f => match(f) && f.event === 'commit' && f.count > range.index));
          }
          assert.equal(count(buffer.full, publication), 2, JSON.stringify({ origin, frames, removedRows: seen.removedRows }));
          assert.equal(count(buffer.full, historicalOnly), origin === 'replay' ? 1 : 0, 'Missing output must remain available');
          assert.equal(count(buffer.full, 'publication_identity'), 0, 'OSC metadata appeared in xterm');
          const styled = await mountedRunner(browser, 'buffer', publication);
          checkpoints.push({ origin, pty: launch.id, tab: styled.identity.tab, cursor, removedRows: seen.removedRows,
            foreground: styled.foreground, placedRanges: ranges.length });
        }
        const [live, replay] = checkpoints;
        assert.notEqual(live.pty, replay.pty);
        assert.equal(live.tab, replay.tab);
        assert.ok(replay.removedRows - live.removedRows >= 2);
        assert.equal(replay.foreground, live.foreground);
        const tail = await mountedRunner(browser, 'buffer', 'fixture-tail');
        assert.equal(tail.foreground, 0x112233, 'Successor ANSI state changed: ' + tail.visible.slice(-1000));
        const nativeCursor = JSON.parse(await readFile(path.join(journal, 'cursor.json'), 'utf8'));
        assert.deepEqual(replay.cursor, nativeCursor, 'Native ConPTY and xterm cursor diverged');
        return { controlled, checkpoints, nativeCursor, tailForeground: tail.foreground };
      } finally {
        const closed = await mountedRunner(browser, 'close-terminal-fixture');
        await stopWatching(browser);
        assert.notEqual(closed, false, 'Owned replay fixture PTY did not settle');
      }
    },
  });
}
