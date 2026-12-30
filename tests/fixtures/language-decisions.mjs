// Deterministic control replies for Hub-only interaction and layout checks.
export async function startDiscussion(page, bridge, work, catalog) {
  const target = { project: 'local', product: 'side', product_id: 'b'.repeat(32) };
  const concept = { name: '첫 이름 | 🚀', id: 'existing', revision: 2 };
  const features = {
    languageRun: { version: 1, domains: ['system'],
      operations: ['product','bind','subject','detail','run','resume','leave'].map(op => 'language.' + op),
      subjects: ['new','list','inspect','exact','modify','rename','fresh','copy'],
      details: ['response','summary','review','exact'], decisions: ['approve','reject','withdraw','renew'] },
    interaction: { version: 1, operations: ['interaction.observe','interaction.respond'] },
    work: { version: 1, operations: ['work.submit','work.status','work.list','work.observe'], run_modes: ['language-run'],
      product_discussion: true, discussion_run_id: true, origins: ['api','terminal'], max_page_size: 100 },
  };
  const calls = [];
  let next = 0, pending;
  const view = { mode: 'language-run', target, domain: 'system', state: 'ready_for_review', checkpoint: 'C',
    discussion_run_id: 'first', operation: 'new', concept, consultation_ready: true, approval_eligible: true, proposal_id: 'P' };
  const set = (state, extra = {}) => Object.assign(view, { state, checkpoint: 'C' + next, next_action: null,
    withdrawal_available: false, approval_eligible: state === 'ready_for_review', ...extra });
  const document = value => ({ content: JSON.stringify(value), offset: 0, next_offset: null, sha256: 'a'.repeat(64) });
  await page.exposeFunction('languageCall', request => {
    const { operation, action } = request;
    const reply = { request_id: ++next, status: 'accepted', phase: 'completed' };
    calls.push(request);
    if (operation === 'work.submit' || operation === 'work.status') return work(request, reply);
    if (operation === 'language.resume') set('ready_for_review');
    if (operation === 'language.leave') return { ...reply, run_mode: 'task-run' };
    if (operation === 'observe') return { observation: { language_run: view } };
    if (operation === 'language.product') return { ...reply, target: { ...target, binding: 'H' } };
    if (operation === 'language.detail') return { ...reply, language_run: view,
      document: document({ summary: '고정 문구 · 변경하지 마세요' }) };
    if (action === 'list') return { ...reply, language_run: view,
      document: document({ target: request.product ? { ...target, product: request.product, product_id: 'A' } : target,
        concepts: catalog ?? [{ ...concept, scope: ['inbox'], subject: { name: '사용자' } }] }) };
    if (action === 'inspect') return { ...reply, language_run: view, document: document({ summary: 'Committed r2' }) };
    if (operation === 'interaction.observe') return { ...reply, interaction: pending.menu };
    if (operation === 'interaction.respond') {
      const { original, menu, change } = pending;
      pending = undefined;
      if (request.interaction_id !== menu.interaction_id) throw Error('stale');
      const chosen = menu.choices.find(c => c.choice_id === request.choice_id)?.decision;
      if (chosen === 'yes') change();
      else if (chosen !== 'resume') Object.assign(original, { status: 'rejected', code: 'CANCELLED' });
      return { ...reply, original: { ...original, language_run: view } };
    }
    if (operation === 'language.subject' || ['withdraw','approve'].includes(action)) {
      const decision = operation === 'language.subject' ? 'replace' : action;
      const options = decision === 'replace' ? ['no','resume','yes'] : ['no','yes'];
      const menu = { state: 'active', kind: 'confirmation', prompt: decision, context: 'Side', interaction_id: 'I' + next,
        actions: ['confirm','back'], consequences: [{ text: 'Review consequences', role: 'effect', details: [] }],
        language_run: { ...view, decision, proposal_id: decision === 'replace' ? null : view.proposal_id },
        choices: options.map(key => ({ label: key, decision: key, enabled: true, default: key === 'no', choice_id: 'choice-' + key })) };
      pending = { menu, original: reply, change: () => {
        if (decision === 'replace') set('ready_for_review', { operation: action, discussion_run_id: 'D' + next,
          concept: { ...concept, name: request.name }, proposal_id: 'P' + next });
        if (decision === 'approve') set('publication_pending', { next_action: 'resume', withdrawal_available: true });
        if (decision === 'withdraw') set('withdrawn', { next_action: 'renew' });
      } };
      return { ...reply, phase: 'awaiting_interaction', status: 'pending-interaction' };
    }
    if (action === 'renew') set('ready_for_review', { proposal_id: 'renewed' });
    if (action === 'reject') set('rejected', { proposal_id: null });
    return { ...reply, language_run: view };
  });
  await bridge(page, features);
  return { calls, set };
}

export async function exerciseDecisions(page, bridge, expect) {
  const { calls, set } = await startDiscussion(page, bridge);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const decision = async name => {
    const dialog = page.locator('.workload-confirmation');
    await expect(dialog).toContainText('Review consequences');
    await expect(page.locator('.runner-quick-settings + .runner-composer textarea')).toBeDisabled();
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  const bar = page.locator('.quick-popover'), sheet = page.locator('.language-sheet');
  await page.setViewportSize({ width: 980, height: 700 });
  const trigger = page.locator('.quick-grid [name=product]');
  await expect(trigger).toContainText('Ready for review');
  for (const field of ['mode', 'location'])
    await expect(page.locator(`.quick-grid [name=${field}]`)).toHaveAttribute('aria-disabled', 'true');
  for (const field of ['provider', 'account', 'model', 'reasoning', 'fast']) {
    const button = page.locator(`.quick-grid [name=${field}]`);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('.runner-quick-settings + .runner-composer')).toBeVisible();
  await page.evaluate(() => {
    const store = window.languageActivity;
    if (!store.canPresent(false)) throw Error('Language activity panel unavailable');
    store.publish({ stream: 'discussion', version: 1, coverage: 'complete', reasons: [],
      records: new Map([['advisor', { activity_id: 'advisor', parent_id: null, kind: 'operation',
        name: 'Consultation', detail: 'Checking wording', parentage: 'root', status: 'running',
        elapsed: null, received: performance.now(), order: 0, associations: {} }]]) });
  });
  const panel = page.locator('.execution-activity');
  await expect(panel).toBeVisible();
  const position = await trigger.boundingBox();
  expect((await panel.boundingBox()).y).toBeLessThan(position.y);
  await trigger.click();
  await click('Advisor response');
  await expect(sheet).toContainText('고정 문구');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await click('Preparation review');
  await click('Back to consultation');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  expect(await trigger.boundingBox()).toEqual(position);
  await trigger.press('Enter');
  for (const [action, choice] of [['Rename','resume'],['Rename','yes'],['Fresh replacement','yes'],['Independent copy','yes']]) {
    await click('Language Concepts');
    await click(action);
    const copy = action === 'Independent copy';
    if (copy) await page.getByLabel('Source Product').selectOption('local');
    await click('Registered concepts · ' + (copy ? 'local' : 'side'));
    await page.getByRole('radio').check();
    if (!copy) {
      await click('Committed summary');
      await expect(sheet).toContainText('Committed r2');
    }
    await page.getByLabel('Concept name').fill(action + ' | 한글');
    if (action !== 'Rename') {
      await page.getByLabel('Persistent subdomain (optional)').fill('작업 | 영역');
      await page.getByLabel('Why this subdomain is needed').fill('일반 화면 🚀');
    }
    await click('Begin · ' + action);
    await decision(choice);
    await expect(sheet).toHaveCount(0);
    await expect(bar).toContainText(choice === 'resume' ? '첫 이름' : action + ' | 한글');
  }
  expect(calls.find(r => r.action === 'copy')).toMatchObject({ id: 'existing', product: 'local',
    name: 'Independent copy | 한글', subdomain: '작업 | 영역', reason: '일반 화면 🚀' });
  await click('Proposal and changes');
  await expect(sheet).toContainText('고정 문구');
  await click('Register proposal');
  await decision('yes');
  await expect(bar).toContainText('Publication pending');
  expect(calls.some(r => r.operation === 'language.resume')).toBe(false);
  await click('Withdraw unpublished registration');
  await decision('no');
  await expect(bar).toContainText('Publication pending');
  await click('Withdraw unpublished registration');
  await decision('yes');
  await click('Renew review');
  await click('Proposal and changes');
  await click('Reject draft');
  await expect(bar).toContainText('Draft rejected');
  expect(calls.filter(r => r.operation === 'language.run').map(r => r.action))
    .toEqual(['approve','withdraw','withdraw','renew','reject']);
  set('interrupted', { next_action: 'resume', recoverable: true });
  await click('Refresh state');
  await click('Restore discussion');
  await expect(bar).toContainText('Ready for review');
  expect(calls.filter(request => request.operation === 'language.resume')).toHaveLength(1);
  await click('Complete proposal');
  await expect(sheet).toContainText('고정 문구');
  await click('Back to consultation');
  await click('Language Concepts');
  await page.getByLabel('Concept name').fill('New draft');
  await click('Begin · New concept');
  await decision('yes');
  await expect(bar).toContainText('New draft');
  await click('Return to Product Settings');
  await expect(trigger).toHaveCount(0);
  expect(calls.some(request => request.operation === 'language.leave')).toBe(true);
}
