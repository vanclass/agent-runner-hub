import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('IssueRun report pages discard delayed lists and distinguish empty from unavailable', async ({ page }) => {
  await page.goto('/');
  const states = await page.evaluate(async () => {
    const { RunnerReports } = await import('/src/hub/RunnerReports.ts');
    const features = { results: [], generation: 1 };
    const control = { authenticatedConnection: { id: 'tab', generation: 1 }, snapshot: { features, results: [] },
      work: {}, recovery: {}, when: async read => read() };
    let change, release;
    const pages = { index: 0, controlsRevision: 0, subscribe: callback => { change = callback; },
      selector: index => ({ run_mode: 'issue-run', issue_run_id: 'ir-' + index }) };
    window.__TAURI_INTERNALS__ = { invoke: async (_, { request: { request: { operation, page } } }) => {
      const id = page.issue_run_id === 'ir-0' ? 1 : 2;
      if (id === 1) await new Promise(resolve => { release = resolve; });
      features.results.push({ id, feature: 'issue_reports', operation, phase: 'completed', state: 'accepted',
        reply: { page, reports: [], diagnostics: [], coverage: 'observed', total_count: 0, next_offset: null,
          unaccepted_interim_count: 0, completion_status: null, issue_status: 'interrupted', final_report_status: 'none' } });
      return { state: 'submitted', generation: 1, id };
    }};
    const owner = new RunnerReports(control, pages, () => {});
    owner.observe();
    const unavailable = owner.state;
    features.issueReports = { version: 1, operations: ['issue_reports.list'] };
    owner.observe();
    pages.index++;
    pages.controlsRevision++;
    change();
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    return [unavailable, owner.state];
  });
  expect(states[0]).toMatchObject({ empty: false, error: 'issue_reports.list unavailable' });
  expect(states[1]).toMatchObject({ empty: true, canRead: false, page: { issue_run_id: 'ir-1' } });
});

test('IssueRun report pages, pagination, exact copy, restoration and failed transfers', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerReports } = await import('/src/hub/RunnerReports.ts');
    const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
    const json = ' \r\n{\n  "한글": "🚀 /resume C:\\\\path ' + '문'.repeat(100000) + '", "x": 1.00\n}\n';
    const bytes = new TextEncoder().encode(json);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      b => b.toString(16).padStart(2, '0')).join('');
    const pages = ['ir-1', 'ir-2'].map(issue_run_id => ({ run_mode: 'issue-run', issue_run_id }));
    const features = { generation: 1, results: [], issueReports: { version: 1, operations: ['issue_reports.list', 'issue_reports.read'] } };
    const control = { authenticatedConnection: { id: 'tab', generation: 1 }, snapshot: { features, results: [] },
      work: {}, recovery: {}, when: async read => read() };
    const selection = { index: 0, selector: i => pages[i], subscribe: () => () => {} };
    const writing = Promise.withResolvers();
    let fault, clipboard, next = 0, writes = 0, release, changed = true, final = 'pending';
    const calls = [];
    const meta = (page, report_id, purpose = 'interim') => ({ page, purpose, report_id,
      creation_order: report_id === 'a' ? '9007199254740993' : report_id === 'b' ? '9007199254740992' : '10000000000000000',
      created_at: '2026-12-28T00:00:00Z' });
    window.__TAURI_INTERNALS__ = { invoke: async (name, args) => {
      if (name === 'plugin:clipboard-manager|write_text') {
        if (fault === 'clipboard') throw Error('write failed');
        if (fault === 'writeDelay') await new Promise(resolve => writing.resolve(resolve));
        clipboard = args.text;
        writes++;
        return;
      }
      if (name !== 'runner_feature' || args.request.feature !== 'issue_reports') throw Error(name);
      const { operation, page, offset, purpose, report_id, sha256, api_version } = args.request.request;
      calls.push([operation, offset]);
      if (api_version !== 1) throw Error('version');
      let reply;
      if (operation === 'issue_reports.list') {
        const rows = [meta(page, 'b'), meta(page, 'a')];
        if (final === 'accepted') rows.push(meta(page, 'f', 'final'));
        reply = { page, reports: rows.slice(offset, offset + 1), total_count: rows.length + Number(changed),
          coverage: 'incomplete', unaccepted_interim_count: 1, final_report_status: final,
          completion_status: 'Partial', issue_status: 'interrupted', diagnostics: [],
          next_offset: offset + 1 < rows.length ? offset + 1 : null };
        if (reply.next_offset === null) reply.diagnostics.push({ code: 'REPORT_ORDER_UNVERIFIED' });
        changed = false;
      } else {
        if (sha256 !== (offset ? digest : '')) throw Error('continuation digest');
        if (fault === 'delay') await new Promise(resolve => { release = resolve; });
        if (offset && fault === 'interrupted') throw Error('disconnected');
        const end = Math.min(bytes.length, offset + 32767);
        reply = { report: meta(page, fault === 'crossed' ? 'other' : report_id, purpose),
          sha256: digest, total_bytes: bytes.length, offset, next_offset: end === bytes.length ? null : end,
          data_base64: btoa(String.fromCharCode(...bytes.slice(offset, end))) };
        if (fault === 'digest' && end === bytes.length) reply.data_base64 = btoa('x'.repeat(end - offset));
      }
      const id = ++next;
      features.results = [{ id, operation, feature: 'issue_reports', phase: 'completed', state: fault === 'reject'
        ? 'rejected' : 'accepted', code: fault === 'reject' ? 'REPORT_PROTECTED_CONTENT' : undefined, reply }];
      return { id, state: 'submitted', generation: 1 };
    }};
    const open = async saved => {
      const owner = new RunnerReports(control, selection, () => {}, saved);
      owner.observe();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!owner.state?.reports.length) throw Error(owner.state?.error ?? 'no reports');
      return owner;
    };
    const first = await open();
    first.observe();
    const offsets = calls.map(c => c[1]);
    if (first.state.final_report_status !== 'pending' || first.state.empty) throw Error('pending');
    const [b, a] = first.state.reports;
    const failures = [];
    for (fault of ['clipboard', 'crossed', 'digest', 'reject', 'interrupted']) {
      if (await first.copy(b) || first.state.reports[0].copied || writes) throw Error(fault);
      failures.push(first.state.copyError);
    }
    fault = undefined;
    if (!await first.copy(a) || !await first.copy(a) || clipboard !== json) throw Error(first.state.copyError);
    first.dismiss(b);
    const workspace = new RunnerWorkspace();
    if (!workspace.save([{ id: crypto.randomUUID(), name: 'reports', createdOrder: 1,
      installationRoot: '/fixture', launchOnOpen: true, reportMarks: first.saved }])) throw Error('save');
    const saved = new RunnerWorkspace().load()[0].reportMarks;
    first.dispose();
    final = 'failed';
    const restored = await open(saved);
    if (restored.state.final_report_status !== 'failed' || restored.state.empty) throw Error('final failure');
    const marks = restored.state.reports.map(r => [r.report_id, r.copied, r.dismissed]);
    final = 'accepted';
    control.authenticatedConnection = { id: 'new', generation: 1 };
    restored.observe();
    await new Promise(resolve => setTimeout(resolve, 0));
    const accepted = restored.state;
    if (!await restored.copy(accepted.reports[2])) throw Error('final');
    fault = 'delay';
    const delayed = restored.copy(a);
    selection.index = 1;
    restored.observe();
    release();
    if (await delayed) throw Error('stale transfer');
    await new Promise(resolve => setTimeout(resolve, 0));
    selection.index = 0;
    const independent = await open();
    fault = 'writeDelay';
    const confirmation = independent.copy(a);
    const confirmWrite = await writing.promise;
    selection.index = 1;
    independent.observe();
    confirmWrite();
    if (await confirmation || independent.saved) throw Error('stale clipboard confirmation');
    selection.index = 0;
    independent.observe();
    await new Promise(resolve => setTimeout(resolve, 0));
    selection.index = 1;
    return { offsets, marks, writes, failures, final: accepted.final_report_status, empty: accepted.empty,
      diagnostic: accepted.diagnostics[0].code, selected: restored.state.page.issue_run_id,
      clean: [...independent.state.reports, ...restored.state.reports].every(r => !r.copied && !r.dismissed) };
  });
  expect(result.offsets).toEqual([0, 1, 0, 1]);
  expect(result.marks).toEqual([['b', false, true], ['a', true, false]]);
  expect(result.failures.join(' ')).toContain('REPORT_PROTECTED_CONTENT');
  expect(result.failures.join(' ')).toContain('REPORT_DIGEST_MISMATCH');
  expect(result).toMatchObject({ writes: 4, final: 'accepted', empty: false, clean: true,
    selected: 'ir-2', diagnostic: 'REPORT_ORDER_UNVERIFIED' });
});
