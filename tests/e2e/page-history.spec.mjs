import { test, expect, transport, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test.beforeEach(async ({ page }) => {
  await transport(page);
  await page.goto('/');
});

test('history negotiates one location option per chain and scopes split Markdown to the page', async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { agentReference } = await import('/src/hub/agentReferences.ts');
    const calls = [], results = [];
    const snapshot = { generation: 1, work: { version: 1, history_version: 2, origins: ['api', 'terminal'],
      max_page_size: 100, operations: ['work.history'], run_modes: ['issue-run'] }, results: [] };
    const work = new RunnerWork({
      identity: () => ({ session: 's', generation: 1 }), available: () => true,
      submit: async (_, request) => {
        calls.push(request);
        const { page: { issue_run_id: key }, cursor } = request;
        const item = { sequence: 7, kind: 'markdown', text: cursor ? 'file.md)' : '[file](', style: '',
          execution_id: 'exec', content_id: 'c', final_fragment: !!cursor, terminate_line: false };
        const context = { kind: key === 'published' ? 'published' : 'execution', base: '/' + key,
          directory_id: ['123456789123456789', '987654321987654321', '0'], sequences: [7] };
        if (key === 'conflict' && cursor) context.base = '/other';
        const reply = { items: cursor ? [item] : [
          { ...item, kind: 'agent_message', text: 'echo', final_fragment: true, terminate_line: true }, item],
          coverage: 'observed', next_cursor: cursor ? '' : 'next',
          reference_contexts: key === 'missing' ? undefined : [context] };
        const id = calls.length;
        snapshot.results.push({ id, operation: request.operation, feature: 'work', state: 'accepted', phase: 'completed', reply });
        return { state: 'submitted', generation: 1, id };
      },
    }, () => {}, () => {});
    for (const key of ['a', 'b', 'published', 'conflict', 'missing', 'legacy']) {
      snapshot.work.reference_context_version = key === 'legacy' ? 0 : 1;
      work.observe('s', 'ready', snapshot, 'issue-run');
      const history = await work.history({ run_mode: 'issue-run', issue_run_id: key }, () => true);
      const { source, origin } = history.messages[0].markdown;
      const resolve = path => agentReference(path, source, origin).target;
      results.push([source, resolve('file.md'), resolve('%2e%2e/up.md')]);
    }
    return { results, calls };
  });
  expect(rows.calls).toHaveLength(12);
  for (const [i, call] of rows.calls.entries()) {
    expect(call.api_version).toBe(1);
    expect(call.cursor).toBe(i % 2 ? 'next' : '');
    if (i < 10) expect(call.reference_context_version).toBe(1);
    else expect(call).not.toHaveProperty('reference_context_version');
  }
  const raw = '[file](file.md)';
  const fallback = [raw, 'file.md', '%2e%2e/up.md'];
  expect(rows.results).toEqual([[raw, '/a/file.md', '/up.md'], [raw, '/b/file.md', '/up.md'],
    [raw, '/published/file.md', '%2e%2e/up.md'], fallback, fallback, fallback]);
});

test('one history cursor chain uses the original mode without touching work progress', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const selector = { run_mode: 'pure-direct-run', session_id: 'session', direct_generation_id: 'generation', direct_turn_id: 'two' };
    const requests = [], notifications = [];
    const snapshot = { generation: 1, work: { version: 1, history_version: 2, origins: ['api', 'terminal'], max_page_size: 100,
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

test('an image inventory read between receipts does not cut a history record', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { RunnerControl } = await import('/src/hub/runnerControl.ts');
    const control = new RunnerControl(() => {});
    control.start('test');
    const selector = { run_mode: 'task-run', repository_namespace: 'repo', task_number: '1', task_workload_id: 'a' };
    const features = { generation: 1, work: { version: 1, history_version: 2, origins: ['api', 'terminal'],
      max_page_size: 100, run_modes: ['task-run'], operations: ['work.history'] }, results: [] };
    const requests = [];
    const ipc = window.__TAURI_INTERNALS__, invoke = ipc.invoke;
    let release;
    ipc.invoke = async (name, args) => {
      if (name === 'runner_images_inventory' && !args.page) return { images: [], revision: 'live' };
      if (name === 'runner_images_inventory') return new Promise(resolve => {
        release = () => resolve({ images: [], revision: 1 });
      });
      if (name !== 'runner_feature') return invoke(name, args);
      const { cursor, page } = args.request.request;
      const id = requests.push([cursor, JSON.stringify(page) === JSON.stringify(selector)]);
      const reply = { coverage: 'observed', next_cursor: cursor ? '' : 'next',
        items: [{ sequence: 51, kind: 'output', style: '', text: cursor ? 'body' : 'command ',
          final_fragment: !!cursor, terminate_line: !!cursor }] };
      features.results = [{ id, operation: 'work.history', feature: 'work', state: 'accepted', phase: 'completed', reply }];
      return { id, state: 'submitted', generation: 1 };
    };
    control.snapshot = { state: 'ready', results: [], features, generatedImagesSupported: true,
      generatedImageInventory: { retainedWorkPage: true }, generatedImageFiles: { retainedWorkPage: true },
      coverage: ['generated_images.inventory_changed'] };
    control.work.observe('test', 'ready', features, 'task-run');
    control.images.observe(true, true, false, true, true, true);
    await new Promise(resolve => setTimeout(resolve, 0));
    // Publishing completion schedules retained inventory and starts history in the same turn.
    control.images.syncPages([{ identity: {}, selector, number: 1, completed: true }]);
    const pending = control.work.history(selector, () => true);
    await new Promise(resolve => setTimeout(resolve, 0));
    const busy = control.images.busy;
    release();
    const history = await pending;
    ipc.invoke = invoke;
    return { busy, requests, history };
  });
  expect(result).toEqual({ busy: true, requests: [['', true], ['next', true]],
    history: { text: 'command body\r\n', incomplete: false } });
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
      await read([good, span(2, '**한', false)], [span(2, '글**\n\n', false), span(2, 'x', false, false, code)],
        [span(2, '😊', false, false, code), span(2, '  end', true, true), span(3, 'next', true, true), done]),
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
  expect(result).toEqual([{ text: 'Report\r\n', incomplete: true, retrievalFailure: 'unverified' }, null, null]);
});

test('history v2 retains tied records, advisory ends and exact Unicode image handles', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { readHistory, historySource } = await import('/src/hub/runnerPageHistory.ts');
    const { projectHistoryImages } = await import('/src/hub/runnerPageImages.ts');
    const selector = { run_mode: 'subagent-run', role_id: 'design_advisor', workload_name: 'design_advisor_1',
      subagent_run_id: 'original-run', invocation_id: 'original-invocation', original_session_id: 'original-session' };
    const prefix = '🚀 **Read** https://example.com\n\n';
    const raw = '![preview](<C:/render.png>)';
    const imageId = 'a'.repeat(32), executionId = 'successor';
    const item = (kind, text, fields = {}) => ({ kind, text, sequence: 4, style: '',
      final_fragment: true, terminate_line: true, ...fields });
    const markdown = { content_id: 'message', execution_id: executionId, terminate_line: false };
    const first = [item('instruction', '  Original'), item('output', 'Work Group 1'), item('output', 'same'),
      item('output', 'same'), item('output', ''), item('agent_message', 'terminal echo'),
      item('markdown', prefix, { ...markdown, final_fragment: false })];
    const second = [item('markdown', raw, markdown), item('attachment', '', { terminate_line: false,
      execution_id: executionId, image_id: imageId, start_offset: Array.from(prefix).length,
      end_offset: Array.from(prefix + raw).length }), item('attachment', '', { reference_id: 'issue-ref' }),
      item('reporter', 'Reporter result', { sequence: 2 }), item('output', 'Resumed · 17s · 500 tokens', { sequence: 1 })];
    const history = await readHistory(selector, async cursor => ({ state: 'accepted', phase: 'completed',
      reply: { coverage: 'observed', items: cursor ? second : first, next_cursor: cursor ? '' : 'forward' } }));
    const images = await projectHistoryImages(selector, history);
    return { text: history.text, incomplete: history.incomplete, source: historySource(history, history.messages[0]),
      reference: history.attachments[1].referenceId, inline: [...images.inline.values()][0].get(0).raw,
      binding: images.bindings[0].retained, samePage: images.bindings[0].retained.page === selector };
  });
  expect(result.text).toBe('  Original\r\nWork Group 1\r\nsame\r\nsame\r\n\r\nterminal echo\r\nReporter result\r\nResumed · 17s · 500 tokens\r\n');
  expect(result.incomplete).toBe(false);
  expect(result.reference).toBe('issue-ref');
  expect(result.inline).toBe('![preview](<C:/render.png>)');
  expect(result.source).toContain('🚀 **Read**');
  expect(result.binding.executionId).toBe('successor');
  expect(result.binding.page.invocation_id).toBe('original-invocation');
  expect(result.samePage).toBe(true);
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

test('publication retires the restored execution and refreshes only its original page once', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const { TaskOperations } = await import('/src/hub/runnerWork.ts');
    const { agentReference } = await import('/src/hub/agentReferences.ts');
    const presentation = new RunnerTerminalPresentation();
    const { pages } = presentation;
    const operations = new TaskOperations();
    const selector = { run_mode: 'task-run', task_workload_id: 'w', task_number: '1', repository_namespace: 'project' };
    const requests = [];
    const work = { presentedAttempts: [], supports: () => true, capability: { reference_context_version: 1 },
      historyReady: true, history(page) {
        requests.push(page);
        const kind = requests.length === 1 ? 'execution' : 'published';
        const row = { sequence: 4, text: '[Task report](reports/report_1008.md)', style: '',
          terminate_line: true, final_fragment: true };
        return readHistory(page, async () => ({ state: 'accepted', phase: 'completed', reply: {
          items: [{ ...row, kind: 'agent_message' }, { ...row, kind: 'markdown', execution_id: 'a', content_id: 'm' }],
          coverage: 'observed', next_cursor: '', reference_contexts: [
            { kind, base: '/' + kind, sequences: [4], directory_id: ['1', '2', '0'] }],
        } }), true);
      } };
    const control = { sessionId: 'fixture', work, operations, recovery: {},
      snapshot: { state: 'ready', runnerSessionId: 'runner', results: [], features: { generation: 1, results: [] } } };
    operations.observe(control.sessionId, control.snapshot);
    pages.bind(control, selector, false, () => {}, undefined, [{ selector, completed: true }]);
    pages.select(1);
    const current = () => pages.searchSource(pages.identity(1)).history.messages[0].markdown;
    const wait = () => new Promise(resolve => setTimeout(resolve, 0));
    await wait();
    const old = current();
    for (const id of ['other', 'w', 'w']) {
      operations.receive({ operation_id: id, kind: 'settle', task_workload_id: id,
        task_number: '1', outcome: 'succeeded', published_revision: 'abcdef123456' });
      pages.observe(control);
      await wait();
    }
    const { source, origin } = current();
    pages.select(0);
    pages.select(1);
    await wait();
    const target = agentReference('reports/report_1008.md', source, origin).target;
    presentation.dispose();
    return [requests.map(row => row.task_workload_id), old.origin.lifetime.signal.aborted, target, source];
  });
  expect(result).toEqual([['w', 'w'], true, '/published/reports/report_1008.md', '[Task report](reports/report_1008.md)']);
});

test('retained pages keep selection through an in-flight read and Runner reconnection', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const presentation = new RunnerTerminalPresentation();
    const { pages } = presentation;
    const older = { run_mode: 'issue-run', issue_run_id: 'older' };
    const newer = { run_mode: 'issue-run', issue_run_id: 'newer' };
    const requests = [];
    let pending;
    const work = { presentedAttempts: [], supports: () => true, get historyReady() { return !pending; },
      history(selector, current) {
        requests.push(selector.issue_run_id);
        return new Promise(resolve => { pending = text => {
          const stillCurrent = current();
          pending = undefined;
          resolve({ text, incomplete: false });
          return stillCurrent;
        }; });
      } };
    const control = { sessionId: 'first', work, recovery: {}, snapshot: { state: 'connecting', features: { generation: 1 } } };
    // A retained tab may reconnect later instead of launching at Hub startup.
    pages.bind(control, newer, false, () => {}, undefined, [older, newer].map(selector => ({ selector, completed: true })));
    pages.select(1);
    if (requests.length || pages.count !== 3) throw Error('Retained pages were not available during reconnect');
    control.snapshot.state = 'ready';
    pages.observe(control);
    pages.select(2);
    const selected = pages.identity(2);
    const first = pending('Newer transcript');
    await new Promise(resolve => setTimeout(resolve, 0));
    const switched = pages.identity(pages.index) === selected && !pages.searchSource(selected)?.history;
    control.snapshot.state = 'disconnected';
    pages.observe(control);
    control.sessionId = 'replacement';
    control.snapshot = { state: 'ready', features: { generation: 2 } };
    pages.observe(control);
    const stale = pending('Stale older transcript');
    await new Promise(resolve => setTimeout(resolve, 0));
    const final = pending('Older transcript after reconnect');
    await new Promise(resolve => setTimeout(resolve, 0));
    const history = pages.searchSource(selected)?.history?.text;
    const other = pages.searchSource(pages.identity(1))?.history?.text;
    presentation.dispose();
    return { first, switched, stale, final, requests, history, other };
  });
  expect(result).toEqual({ first: true, switched: true, stale: false, final: true,
    requests: ['newer', 'older', 'older'], history: 'Older transcript after reconnect', other: 'Newer transcript' });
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
