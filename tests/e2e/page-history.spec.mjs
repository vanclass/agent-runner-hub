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

test('cold recovery gate, unsupported and unavailable history and late admission', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const selector = { run_mode: 'issue-run', issue_run_id: 'exact' };
    const results = {};
    for (const scenario of ['live', 'empty', 'interrupted', 'unresolved', 'idle', 'unsupported', 'unavailable',
      'new', 'replaced', 'partial', 'aborted', 'paused']) {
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
      pages.bind(control, scenario === 'empty' ? undefined : selector, scenario !== 'live', () => {});
      pages.observe(control);
      pages.observe(control);
      pages.setCapacity(1);
      pages.follow();
      await new Promise(done => presentation.terminal.write('before restore', done));
      if (scenario === 'new') control.work.latestLiveAllocation = {};
      if (scenario === 'replaced') pages.bind({ ...control }, selector, false, () => {});
      resolve?.(scenario === 'unavailable' ? undefined : { text: 'exact', incomplete: false });
      await Promise.resolve();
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
  expect(results.unsupported).toEqual([0, 'diagnostic', 1, false]);
  expect(results.unavailable).toEqual([1, 'diagnostic', 1, false]);
});
