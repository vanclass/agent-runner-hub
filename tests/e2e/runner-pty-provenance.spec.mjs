import { test, expect, useRunnerTestSettings, transport } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function setup(page, deferInitialOutput) {
  await transport(page, undefined, { auto: true, work: true, tray: true, deferInitialOutput });
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    await session.control.fresh();
    await session.references.verifyAssignment();
    const host = document.createElement('div');
    document.body.append(host);
    session.terminal.resize(36, 5);
    session.terminal.open(host);
    const stream = (digit, workspace = '/verified/workspace') => ({ streamId: digit.repeat(32), workspace });
    const original = stream('1'), successor = stream('2');
    const frame = ({ streamId }, writer_id, event, fields) => '\x1b]6975;'
      + JSON.stringify({ v: 1, stream_id: streamId, writer_id, event, ...fields }) + '\x1b\\';
    const packet = (stream, config) => {
      const { origin = 'live', batch, writer = 'writer', identity, text, start = 0, end = [...text].length,
        placed = true, closing = 0, count = 1, commit = true, keyOrder = false } = config;
      const mark = (event, fields) => frame(stream, writer, event, { batch, ...fields });
      const source = identity === null ? null : {
        owner: keyOrder ? { task_number: '9', run_mode: 'task-run' } : { run_mode: 'task-run', task_number: '9' },
        binding: { role_id: 'main', work: 'work' }, publication_identity: identity,
        start_offset: start, end_offset: end, final_fragment: true, acceptance_sequence: 1,
        journal_sequence: origin === 'live' ? null : 15,
      };
      return mark('range', { index: 0, origin, placed, source }) + text
        + (placed ? mark('end', { index: closing }) : '') + (commit ? mark('commit', { count }) : '');
    };
    const native = window.__nativeFixture;
    const send = async (target, data, identity, fragmented = false) => {
      const id = target.pty.id;
      if (fragmented) {
        const bytes = new TextEncoder().encode(data);
        for (let offset = 0; offset < bytes.length; offset += 3)
          native.emit(id, [...bytes.slice(offset, offset + 3)], offset === 0 ? identity : undefined);
      } else native.emit(id, data, identity);
      await target.presentation.drained();
    };
    const view = target => {
      const { terminal } = target, b = terminal.buffer.normal;
      const lines = Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true));
      const styled = lines.map((line, i) => ({ line, bold: !!b.getLine(i).getCell(0).isBold(),
        color: b.getLine(i).getCell(0).getFgColor() }));
      return { lines, styled, cursor: [b.cursorX, b.cursorY], visible: lines.slice(b.baseY), base: b.baseY };
    };
    const flush = 'after-1\r\nafter-2\r\nafter-3\r\nafter-4\r\nafter-5\r\n';
    window.__provenance = { session, owner, original, successor, send, packet, frame, view, flush, stream };
  });
}

test('ordered PTY provenance reconciles settled replay after replacing the same tab', async ({ page }) => {
  await setup(page, ['pty-2']);
  const before = await page.evaluate(async () => {
    const { owner, session, original, send, packet, view } = window.__provenance;
    const style = '\x1b[1;38;2;11;22;33m';
    await send(session, '\r\n' + packet(original, { batch: 1, identity: 'one', text: style + '🐣one\x1b[0m\r\n', end: 5 })
      + packet(original, { batch: 2, identity: 'one', text: 'two\r\n', start: 5, end: 9 }), original, true);
    const state = view(session);
    owner.restarts.restart(session.view.id);
    return state;
  });
  expect(before.lines).toContain('🐣one');
  await expect.poll(() => page.evaluate(() => {
    const { owner, session } = window.__provenance;
    return owner.get(session.view.id)?.pty?.id;
  })).toBe('pty-2');
  const result = await page.evaluate(async () => {
    const { owner, session, original, successor, send, packet, frame, view, flush } = window.__provenance;
    const next = owner.get(session.view.id);
    const native = window.__nativeFixture;
    native.emit(next.pty.id, JSON.stringify({
      event: 'runner_generation_cache_waiting', operation: 'acquire cache lock',
    }) + '\r\n', successor);
    native.emit(next.pty.id, 'stale-stream-output', original);
    const firstOutputAcknowledged = native.acknowledgements
      .some(ack => ack.id === next.pty.id && ack.sequence === 1);
    await send(next, frame(successor, 'writer', 'coverage', { status: 'incomplete' })
      + packet(successor, { batch: 1, origin: 'replay', identity: 'one', text: '🐣one\r\ntwo\r\n', end: 9, keyOrder: true })
      + packet(successor, { batch: 2, origin: 'replay', identity: 'different', text: '🐣one\r\ntwo\r\n', end: 9 })
      + 'historical-only\r\n' + flush + '\x1b[1;31m\x1b7\x1b[A\x1b8next');
    const last = view(next);
    const { session: other, launched } = owner.create('/fixture/install');
    await launched;
    await send(other, packet(successor, { batch: 1, origin: 'replay', identity: 'one', text: '🐣one\r\n', end: 5 })
      + flush, successor);
    const isolated = view(other).lines;
    const sameTerminal = next.terminal === session.terminal;
    await owner.dispose();
    return { last, isolated, sameTerminal, firstOutputAcknowledged };
  });
  expect(result.sameTerminal).toBe(true);
  expect(result.firstOutputAcknowledged).toBe(true);
  expect(result.last.lines.join('')).not.toContain('stale-stream-output');
  expect(result.last.lines.join('')).not.toContain('runner_generation_cache_waiting');
  expect(result.last.lines.filter(line => line === '🐣one')).toHaveLength(2);
  expect(result.last.lines.filter(line => line === 'two')).toHaveLength(2);
  expect(result.last.lines.filter(line => line === 'historical-only')).toHaveLength(1);
  expect(result.last.lines.indexOf('historical-only')).toBeGreaterThan(result.last.lines.lastIndexOf('two'));
  expect(result.last.lines.join('\n')).not.toContain('publication_identity');
  expect(result.last.styled.find(entry => entry.line === '🐣one')).toMatchObject({ bold: true, color: 0x0b1621 });
  expect(result.last.styled.find(entry => entry.line === 'next')).toMatchObject({ bold: true, color: 1 });
  expect(result.last.visible).toEqual(['after-2', 'after-3', 'after-4', 'after-5', 'next']);
  expect(result.last.cursor).toEqual([4, 4]);
  expect(result.isolated.filter(line => line === '🐣one')).toHaveLength(1);
});

test('a presentation fit remaps verified replay coverage across soft wraps', async ({ page }) => {
  await setup(page);
  const lines = await page.evaluate(async () => {
    const { owner, session, original, packet, send, view, flush } = window.__provenance;
    const source = { identity: 'reflow', text: 'verified replay coverage\r\n' };
    await send(session, '\r\n' + packet(original, { ...source, batch: 1 }), original);
    session.presentation.resize(15, 5);
    await send(session, packet(original, { ...source, batch: 2, origin: 'replay' }) + flush);
    const result = view(session).lines;
    await owner.dispose();
    return result;
  });
  expect(lines.filter(line => line.startsWith('verified'))).toHaveLength(1);
  expect(lines.join('')).toContain('verified replay coverage');
});

test('ordered PTY provenance keeps uncertain output through overwrite, eviction and resize', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { owner, session, original, packet, send, view, flush, stream } = window.__provenance;
    const live = (batch, identity, extra = {}) => packet(original, { batch, identity, text: identity + '\r\n', ...extra });
    const replay = (batch, identity, extra = {}) => live(batch, identity, { origin: 'replay', ...extra });
    await send(session, live(1, 'incomplete', { commit: false })
      + live(2, 'wrong-end', { closing: 1 }) + live(3, 'wrong-count', { count: 2 })
      + live(4, 'partial', { end: 2 }) + live(5, 'not-placed', { placed: false })
      + live(6, 'superseded', { writer: 'replacement', commit: false })
      + live(7, 'stale', { writer: 'writer' }), original);
    await send(session, ['incomplete', 'wrong-end', 'wrong-count', 'partial', 'not-placed', 'superseded', 'stale']
      .map((identity, i) => replay(i + 1, identity, { writer: 'final' })).join('') + flush);
    const uncertain = view(session).lines;
    await send(session, live(8, 'overwritten', { writer: 'final' }));
    await send(session, '\x1b[A\roverwritten\r\n' + replay(9, 'overwritten', { writer: 'final' }) + flush);
    const overwritten = view(session).lines;
    await send(session, live(10, 'after-resize', { writer: 'final' }));
    session.terminal.resize(32, 6);
    await send(session, replay(11, 'after-resize', { writer: 'final' }) + flush);
    const resized = view(session).lines;
    await send(session, live(12, 'scope-proof', { writer: 'final' }));
    const foreign = stream('3', '/another/workspace');
    await send(session, packet(foreign, { batch: 1, origin: 'replay', identity: 'scope-proof', text: 'scope-proof\r\n' })
      + flush, foreign);
    const scoped = view(session).lines;
    session.terminal.options.scrollback = 6;
    await send(session, packet(foreign, { batch: 2, identity: 'evicted', text: 'evicted\r\n' })
      + 'unmapped\r\n'.repeat(16));
    const evictedBefore = view(session).lines;
    await send(session, packet(foreign, { batch: 3, origin: 'replay', identity: 'evicted', text: 'evicted\r\n' }) + flush);
    const evictedAfter = view(session).lines;
    await owner.dispose();
    return { uncertain, overwritten, resized, scoped, evictedBefore, evictedAfter };
  });
  for (const marker of ['incomplete', 'wrong-end', 'wrong-count', 'partial', 'not-placed', 'superseded', 'stale'])
    expect(result.uncertain.filter(line => line === marker), marker).toHaveLength(2);
  expect(result.overwritten.filter(line => line === 'overwritten')).toHaveLength(2);
  expect(result.resized.filter(line => line === 'after-resize')).toHaveLength(2);
  expect(result.scoped.filter(line => line === 'scope-proof')).toHaveLength(2);
  expect(result.evictedBefore).not.toContain('evicted');
  expect(result.evictedAfter.filter(line => line === 'evicted')).toHaveLength(1);
});

test('ordered PTY provenance keeps wrap topology and uses only a complete parsed receipt', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { owner, session, original, packet, send, view, flush } = window.__provenance;
    const wrapped = 'a'.repeat(36) + 'wrapped-continuation\r\n';
    await send(session, packet(original, { batch: 1, identity: 'wrapped', text: wrapped }) + flush, original);
    const replay = packet(original, { batch: 2, identity: 'wrapped', text: wrapped, origin: 'replay' });
    const commit = replay.lastIndexOf('\x1b]6975;');
    // The replay is already in scrollback when xterm sees the commit on ESC.
    await send(session, replay.slice(0, commit) + flush + replay.slice(commit, -1));
    const before = view(session).lines;
    await send(session, replay.slice(-1));
    const after = view(session).lines;
    const buffer = session.terminal.buffer.normal;
    const row = after.indexOf('wrapped-continuation');
    const wraps = buffer.getLine(row)?.isWrapped;
    const blank = (batch, identity, origin = 'live') =>
      packet(original, { batch, identity, origin, text: '\r\n' });
    await send(session, blank(3, 'blank') + flush);
    await send(session, 'shared start\r\n' + blank(4, 'blank', 'replay') + '\x1b[A'
      + blank(5, 'second blank') + 'shared end\r\n' + flush);
    const shared = view(session).lines;
    await owner.dispose();
    return { before, after, wraps, shared };
  });
  expect(result.before.filter(line => line === 'wrapped-continuation')).toHaveLength(2);
  expect(result.after.filter(line => line === 'wrapped-continuation')).toHaveLength(1);
  expect(result.wraps).toBe(true);
  const start = result.shared.indexOf('shared start');
  expect(result.shared.slice(start, start + 3)).toEqual(['shared start', '', 'shared end']);
});
