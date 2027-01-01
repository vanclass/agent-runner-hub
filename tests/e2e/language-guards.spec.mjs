import { test, expect } from './runner-test-setup.mjs';

test('Repeated observation failures resolve in the originating tab only', async ({ page }) => {
  await page.goto('/');
  const counts = await page.evaluate(async () => {
    const { RunnerTabSubmission } = await import('/src/hub/RunnerTabSubmission.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const tab = () => {
      const notifications = new RunnerStatusNotifications();
      const control = { attachments: { draftKey: '' }, snapshot: { state: 'ready', observation: { run_mode: 'design-run' } } };
      const host = { read: () => ({ connected: true, view: { status: 'running', draft: 'Keep' } }),
        changed() {}, patch() {} };
      const submission = new RunnerTabSubmission(control, {}, {}, { notifications }, {}, {}, host);
      return { notifications, control, submission };
    };
    const a = tab(), b = tab();
    a.notifications.publish({}, { tone: 'error', text: 'Unrelated' });
    for (const { submission } of [a, b, a, b]) await submission.submit(false, false);
    const sizes = () => [a.notifications.entries.length, b.notifications.entries.length];
    const before = sizes();
    a.control.observationFresh = true;
    a.submission.observe();
    return [before, sizes(), a.notifications.entries[0]?.text];
  });
  expect(counts).toEqual([[2, 1], [1, 1], 'Unrelated']);
});

test('Language accepts a checkpointed follow-up only under the current dialogue disposition', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerLanguage } = await import('/src/hub/RunnerLanguage.ts');
    const { isWork, isInputDelivery } = await import('/src/hub/runnerWork.ts');
    const execution = { work_disposition: 'dialogue_input' };
    const connection = { snapshot: { observation: { execution, attention: {} } } };
    const language = new RunnerLanguage(connection);
    Object.defineProperty(language, 'view', { value: { consultation_ready: false, checkpoint: 'active' } });
    const calls = [];
    await language.consult(async checkpoint => calls.push(checkpoint));
    execution.work_disposition = 'blocked';
    const receipt = { observation_id: 'api:1', origin: 'api', submission_request_id: 1,
      admission: 'admitted', event_id: 2, started_event_id: 0, owner_revision: 0,
      code: '', owner: 'input_delivery', execution_id: '', work_id: { kind: 'dialogue_input', id: 'message' },
      state: 'delivered', outcome: 'succeeded', terminal: true };
    const modes = ['language-run', 'art-run', 'design-run', 'subagent-run', 'task-run'];
    return [calls, language.canConsult, isInputDelivery(receipt), modes.map(run_mode => isWork({ ...receipt, run_mode }))];
  });
  expect(result).toEqual([['active'], false, true, [true, true, true, true, false]]);
});

test('Language pages reject delayed identity, digest and cursor changes before presentation', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { readLanguageDocument } = await import('/src/hub/languageRun.ts');
    const view = { mode: 'language-run', discussion_run_id: 'A', checkpoint: 'C', proposal_id: 'P',
      target: { project: 'game', product: 'side', product_id: '1' } };
    const prefix = '{"name":"한🚀', offset = [...prefix].length;
    const seen = [];
    for (const change of ['ok', 'late', 'digest', 'offset', 'checkpoint', 'discussion_run_id', 'proposal_id', 'target']) {
      let current = true;
      try {
        const document = await readLanguageDocument(view, { operation: 'language.detail', action: 'exact' }, async request => {
          if (request.offset === 0) return { language_run: view, document: {
            sha256: 'a'.repeat(64), offset: 0, next_offset: offset, content: prefix } };
          if (request.offset !== offset) throw Error('bad offset');
          await Promise.resolve();
          current = change !== 'late';
          return { language_run: change in view ? { ...view, [change]: 'B' } : view, document: {
            sha256: (change === 'digest' ? 'b' : 'a').repeat(64), offset: change === 'offset' ? offset + 1 : offset,
            next_offset: null, content: ' | 글"}' } };
        }, () => current);
        seen.push(document.value.name);
      } catch (error) { seen.push(error.message); }
    }
    return seen;
  });
  expect(result).toEqual(['한🚀 | 글', ...Array(7).fill('LANGUAGE_REFRESH_REQUIRED')]);
});

test('Language Product setup denies ambiguous owners, unsupported capabilities, providers and replaced registrations', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { bindProduct } = await import('/src/hub/productRun.ts');
    const { RunnerLanguage } = await import('/src/hub/RunnerLanguage.ts');
    const results = [];
    for (const scenario of ['ambiguous', 'missing', 'work', 'interaction', 'provider', 'registration']) {
      const features = { languageRun: { version: 1, domains: ['system'],
        operations: ['bind','product','subject','run','leave','resume','detail'].map(op => 'language.' + op) },
        interaction: { version: 1, operations: ['interaction.observe', 'interaction.respond'] },
        work: { version: 1, product_discussion: true, discussion_run_id: true, run_modes: ['language-run'],
          operations: ['work.submit','work.status'] } };
      if (scenario in features) delete features[scenario];
      const target = { project: 'game', owner: 'Project', binding_state: 'bound', id: 'project:game' };
      const targets = scenario === 'missing' ? [] : scenario === 'ambiguous' ? [target, { ...target, project: 'side' }] : [target];
      const snapshot = { features, observation: { target, selection: { agent_id: scenario === 'provider' ? 'other' : 'codex' } } };
      const language = new RunnerLanguage({ snapshot, authenticated: { generation: 1 } });
      const calls = [];
      language.send = async request => {
        calls.push(request.operation);
        return { target: { project: 'game', product: 'side', product_id: 'replaced', binding: 'B' } };
      };
      const control = { language, snapshot, observationFresh: true, config: { currentCatalog: { options: { targets } },
        settings: { target: target.id }, pendingSettings: {} } };
      const ok = await bindProduct(control, { mode: 'language-run', product: 'side', registration: 'original',
        members: ['game','side'] }, () => true);
      results.push({ ok, calls });
    }
    return results;
  });
  expect(results).toEqual([...Array(5).fill({ ok: false, calls: [] }), { ok: false, calls: ['language.product'] }]);
});

test('Language disconnect drops pending consent and unverified eligibility without replay', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerLanguage } = await import('/src/hub/RunnerLanguage.ts');
    const target = { project: 'game', product: 'game', product_id: '1' };
    const view = { mode: 'language-run', domain: 'system', target, checkpoint: 'C', proposal_id: 'P',
      operation: 'new', state: 'ready_for_review', concept: { id: 'A' } };
    const features = { languageRun: { version: 1, domains: ['system'],
      operations: ['bind','product','subject','run','leave','resume','detail'].map(op => 'language.' + op) },
      interaction: { version: 1, operations: ['interaction.observe', 'interaction.respond'] },
      work: { version: 1, product_discussion: true, discussion_run_id: true, run_modes: ['language-run'],
        operations: ['work.submit','work.status'] } };
    const snapshot = { features, state: 'ready', observationCurrent: true, observation: { run_mode: 'language-run',
      language_run: view, target: { project: 'game', owner: 'Project', binding_state: 'bound' } } };
    const connection = { authenticated: { runnerSessionId: 'A' }, snapshot };
    const calls = [];
    const language = new RunnerLanguage(connection, { request: async request => calls.push(request) }, null, () => {});
    language.target = target;
    language.session = 'A';
    const eligible = language.view.approval_eligible;
    const prompt = language.prompt = { menu: { actions: ['confirm'], choices: [{ choice_id: 'Y', enabled: true }] } };
    language.waiting = true;
    language.turn = { attempt: { submissionId: 7 }, view };
    connection.authenticated = undefined;
    language.observe();
    await language.respond(prompt, { action: 'confirm', choice_id: 'Y' });
    const cleared = !language.turn && !language.prompt && !language.view;
    connection.authenticated = { runnerSessionId: 'B' };
    language.observe();
    return [eligible !== true, cleared, !language.view, calls.length];
  });
  expect(result).toEqual([true, true, true, 0]);
});

test('Language approval requires fresh explicit evidence and exact current foreground choice', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { RunnerLanguage } = await import('/src/hub/RunnerLanguage.ts');
    const { decisionMenu } = await import('/src/hub/languageRun.ts');
    const view = { target: { product: 'side' }, concept: { id: 'concept' }, operation: 'modify',
      checkpoint: 'checkpoint', proposal_id: 'proposal', discussion_run_id: 'discussion', state: 'ready_for_review' };
    const menu = { interaction_id: 'I', kind: 'confirmation', state: 'active', actions: ['confirm','back'],
      language_run: { ...view, decision: 'approve' }, consequences: [],
      choices: ['no','yes'].map(decision => ({ decision, default: decision === 'no', choice_id: decision, enabled: true })) };
    const seen = [];
    const interactions = { request: async request => {
      seen.push(request.operation);
      return { state: 'accepted', reply: { interaction: structuredClone(menu) } };
    } };
    const language = new RunnerLanguage({ authenticated: { generation: 1 },
      snapshot: { observation: { language_run: view } } }, interactions, null, () => {});
    language.send = async request => seen.push(request.action);
    for (const approval_eligible of [undefined, null, false, true]) {
      language.reobserve = async () => ({ ...view, approval_eligible });
      await language.act(view, { operation: 'language.run', action: 'approve' });
    }
    language.waiting = true;
    const input = { action: 'confirm', choice_id: 'yes' };
    const respond = async stale => {
      const prompt = language.prompt = { view, decision: 'approve', menu: structuredClone(menu), sending: false };
      if (stale) menu.interaction_id = 'next';
      await Promise.all([language.respond(prompt, input), language.respond(prompt, input)]);
    };
    await respond(true);
    await respond(false);
    for (const key of ['operation', 'concept', 'checkpoint', 'target', 'proposal_id', 'decision']) {
      const changed = { ...menu, language_run: { ...menu.language_run, [key]: null } };
      if (decisionMenu({ interaction: changed }, view, 'approve')) seen.push(key);
    }
    return seen;
  });
  expect(results).toEqual(['approve', 'interaction.observe', 'interaction.observe', 'interaction.respond']);
});
