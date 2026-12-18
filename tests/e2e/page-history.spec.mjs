import { test, expect, transport, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test.beforeEach(async ({ page }) => {
  await transport(page);
  await page.goto('/');
});

test('one history cursor chain uses the original mode without touching work progress', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const selector = { run_mode: 'pure-direct-run', session_id: 'session', direct_generation_id: 'generation', direct_turn_id: 'two' };
    const requests = [], notifications = [];
    const snapshot = { generation: 1, work: { version: 1, origins: ['api', 'terminal'], max_page_size: 100,
      run_modes: ['pure-direct-run'], operations: ['work.history'] }, results: [] };
    const work = new RunnerWork({
      identity: () => ({ session: 'new', generation: 1 }), available: () => true,
      submit: async (_, request) => {
        const id = requests.push(request);
        const fragment = { kind: 'instruction', style: 'class:runner-submitted-card', sequence: 1,
          text: '  authored', final_fragment: false, terminate_line: false };
        const reply = id === 1 ? { coverage: 'incomplete', next_cursor: 'second', items: [fragment] }
          : { coverage: 'observed', next_cursor: '', items: [
            { ...fragment, text: '  \n  body', final_fragment: true, terminate_line: true },
            { ...fragment, sequence: 2, kind: 'completion', text: 'done 17s · retained', style: '', final_fragment: true }] };
        snapshot.results.push({ id, operation: request.operation, feature: 'work', state: 'accepted', phase: 'completed', reply });
        return { state: 'submitted', generation: 1, id };
      },
    }, () => {}, () => notifications.push('notified'));
    work.observe('new', 'ready', snapshot, 'task-run');
    const first = work.history(selector, () => true);
    const shared = first === work.history({ ...selector }, () => true);
    const busy = work.busy;
    const { text, incomplete } = await first;
    return { shared, busy, text: text.replace(/\x1b\[[0-9;]*m/g, ''), incomplete, notifications,
      progress: !!work.progress, attempts: work.presentedAttempts.length,
      requests: requests.map(r => [r.operation, r.cursor, r.page.direct_turn_id]) };
  });
  expect(result).toEqual({ shared: true, busy: false, text: '  authored  \r\n  body\r\ndone 17s · retained',
    incomplete: true, notifications: [], progress: false, attempts: 0,
    requests: [['work.history', '', 'two'], ['work.history', 'second', 'two']] });
});

test('history closes messages independently of transport and style boundaries', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const span = (sequence, text, final_fragment = true, terminate_line = false, style = '') =>
      ({ sequence, text, final_fragment, terminate_line, kind: 'agent_message', style });
    const code = 'class:presentation-inline-code';
    const read = async (...pages) => {
      const history = await readHistory({ run_mode: 'direct-run' }, async cursor => ({
        state: 'accepted', phase: 'completed', reply: { coverage: 'incomplete',
          items: pages[+cursor], next_cursor: +cursor + 1 < pages.length ? String(+cursor + 1) : '' },
      }));
      const slice = ({ start, end }) => history.text.slice(start, end).replace(/\x1b\[[\d;]*m/g, '');
      return [history.incomplete, history.messages?.map(m => [slice(m), m.code?.map(slice) ?? []]) ?? [],
        history.text.includes('\x1b]')];
    };
    const done = { ...span(9, '**done**', true, true), kind: 'completion' };
    const good = span(1, '**valid**', true, true);
    return [
      await read([good, span(2, '**한', false)], [span(2, '글**\n\n'), span(2, 'x', false, false, code)],
        [span(2, '😊', true, false, code), span(2, '  end', true, true), span(3, 'next', true, true), done]),
      await read([good, span(2, 'cut', false)]),
      await read([good, span(2, 'cut'), span(3, 'tail', true, true), span(4, 'safe', true, true), done]),
      await read([good, span(2, 'cut', false), span(3, 'wrong', true, true)]),
      await read([good, span(2, 'bad', false, true)]),
      await read([good, span(2, '\x1b]x', true, true, 'unknown'), done]),
    ];
  });
  const valid = ['**valid**', []];
  expect(result[0]).toEqual([true, [valid, ['**한글**\r\n\r\nx😊  end', ['x😊']], ['next', []]], false]);
  expect(result[2]).toEqual([true, [valid, ['safe', []]], false]);
  for (const index of [1, 3, 4, 5]) expect(result[index]).toEqual([true, [valid], false]);
});

test('only usable work history survives a broken cursor chain', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const read = async text => {
      try {
        return await readHistory({ run_mode: 'issue-run', issue_run_id: 'exact' }, async cursor => {
          if (cursor) throw Error('Unreadable continuation');
          return { state: 'accepted', phase: 'completed', reply: { coverage: 'observed', next_cursor: 'more',
            items: [{ kind: 'reporter', sequence: 1, final_fragment: true, terminate_line: true, style: '', text }] } };
        });
      } catch { return null; }
    };
    return [await read('Report'), await read(' \t\n\x00'), await read(null)];
  });
  expect(result).toEqual([{ text: 'Report\r\n', incomplete: true }, null, null]);
});

test('a cold response cannot establish an empty committed terminal', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const read = reply => readHistory({ run_mode: 'task-run' }, async () => reply).catch(error => error.status);
    const empty = { items: [], next_cursor: '', coverage: 'observed' };
    return Promise.all([
      read(undefined), read({ state: 'outcome-unknown' }),
      read({ state: 'accepted', phase: 'completed', reply: empty }),
      read({ state: 'accepted', phase: 'completed', reply: { ...empty, coverage: 'incomplete' } }),
      read({ state: 'rejected', phase: 'completed', code: 'WORK_HISTORY_UNAVAILABLE' }),
      read({ state: 'rejected', phase: 'completed', code: 'INVALID_HISTORY_CURSOR' }),
    ]);
  });
  expect(results).toEqual(['unverified', 'unverified', 'unverified', 'incomplete', 'unavailable', 'failed']);
});

test('cold recovery gate, unsupported and unavailable history and late admission', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const selector = { run_mode: 'issue-run', issue_run_id: 'exact' };
    const results = {};
    for (const scenario of ['live', 'empty', 'interrupted', 'unresolved', 'idle', 'unsupported', 'unavailable',
      'new', 'replaced', 'partial', 'aborted', 'paused', 'closed', 'stream', 'target', 'blank', 'overlap', 'independent']) {
      const presentation = new RunnerTerminalPresentation();
      const { pages } = presentation;
      let resolve, calls = 0;
      const control = {
        observationFresh: true, sessionId: 'fixture',
        snapshot: { state: 'ready', observation: { execution: { owned_execution_alive: false },
          attention: { suspension_status: 'inactive' } } },
        work: { restartEvidence: 'settled', historyReady: true, presentedAttempts: [],
          supports: () => scenario !== 'unsupported', history: () => { calls++; return new Promise(r => { resolve = r; }); } },
        recovery: { contextReconciled: scenario !== 'unresolved',
          connectedLifecycle: scenario === 'interrupted' ? { terminal: false } : scenario === 'idle' ? { idleConversation: true } : undefined },
      };
      if (['partial', 'aborted', 'paused'].includes(scenario)) {
        const partial = scenario === 'partial', paused = scenario === 'paused';
        const outcome = partial ? 'incomplete' : 'interrupted';
        const current = { work: { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'exact' },
          admission: 'admitted', terminal: !paused, event_id: 1, state: paused ? 'suspended' : outcome, outcome,
          owner: paused ? 'issue_user_pause' : 'issue_lifecycle' } };
        Object.assign(control.work, { current, presentedAttempts: [current],
          activity: partial || paused ? 'attention' : 'interrupted',
          restartEvidence: partial || paused ? 'attention' : 'settled' });
      }
      if (scenario === 'overlap' || scenario === 'independent') {
        control.recovery.outcome = 'recovered';
        control.recovery.saved = { reference: { family: 'issue-run', issue_run_id: scenario === 'overlap' ? 'exact' : 'other' } };
        control.recovery.connectedLifecycle = { terminal: false };
      }
      if (scenario === 'unsupported') control.snapshot.features = { work: { version: 1, operations: [] } };
      pages.bind(control, scenario === 'empty' ? undefined : selector, scenario !== 'live', () => {});
      pages.observe(control);
      pages.observe(control);
      pages.setCapacity(1);
      pages.follow();
      await new Promise(done => presentation.terminal.write('before restore', done));
      if (scenario === 'new') control.work.latestLiveAllocation = {};
      if (scenario === 'replaced') pages.bind({ ...control }, selector, false, () => {});
      if (scenario === 'closed') control.tabClosing = true;
      if (scenario === 'stream') pages.begin('next');
      if (scenario === 'target') control.recovery.saved = { reference: { family: 'issue-run', issue_run_id: 'other' } };
      resolve?.(scenario === 'unavailable' ? undefined : { text: scenario === 'blank' ? ' ' : 'exact', incomplete: false });
      await Promise.resolve();
      if (scenario === 'unsupported' && presentation.notifications.entries[0]?.text.key !== 'lifecycle.historyUnsupported')
        throw Error('Missing unsupported operation');
      if (scenario === 'unavailable' && presentation.notifications.entries[0]?.text.key !== 'lifecycle.historyUnverified')
        throw Error('A missing response cannot prove absence');
      if (['blank', 'unavailable', 'unsupported'].includes(scenario)
        && (pages.count !== 1 || presentation.notifications.entries.length !== 1)) throw Error('Unexpected history diagnostic');
      if (pages.viewer || pages.index !== 0 || pages.removable(0) || pages.selector(0)
        || presentation.terminal.buffer.normal.getLine(0).translateToString(true) !== 'before restore')
        throw Error('Idle live page lost');
      pages.delete(0, false);
      if (pages.state().pages.length !== pages.count - 1) throw Error('Idle page retained');
      pages.select(1);
      const viewer = pages.viewer?.terminal;
      if (viewer) await new Promise(done => viewer.write('', done));
      const text = viewer?.buffer.normal.getLine(0).translateToString(true);
      if (viewer) {
        if (pages.index !== 1 || pages.selector(1).issue_run_id !== 'exact') throw Error('Wrong restored page');
        presentation.terminal.options.scrollback = 1;
        await new Promise(done => presentation.terminal.write('live\r\n'.repeat(100), done));
        if (viewer.buffer.normal.getLine(0).translateToString(true) !== text) throw Error('History changed');
      }
      if (viewer && pages.viewer?.terminal !== viewer) throw Error('Background output switched pages');
      pages.delete(1, false);
      if (pages.index !== 0 || pages.viewer) throw Error('Live page missing after deletion');
      pages.observe(control);
      results[scenario] = [calls, text === 'exact' ? 'exact' : text ? 'diagnostic' : 'none', pages.count, !!pages.latest];
      presentation.dispose();
    }
    return results;
  });
  for (const name of ['live', 'interrupted', 'unresolved']) expect(results[name]).toEqual([0, 'none', 1, true]);
  expect(results.empty).toEqual([0, 'none', 1, false]);
  for (const name of ['new', 'replaced']) expect(results[name]).toEqual([1, 'none', 1, true]);
  for (const name of ['idle', 'partial', 'aborted']) expect(results[name]).toEqual([1, 'exact', 1, false]);
  expect(results.paused).toEqual([0, 'none', 1, true]);
  expect(results.independent).toEqual([1, 'exact', 1, false]);
  for (const name of ['overlap', 'unsupported']) expect(results[name]).toEqual([0, 'none', 1, true]);
  for (const name of ['closed', 'target', 'stream', 'blank', 'unavailable']) expect(results[name]).toEqual([1, 'none', 1, true]);
});
