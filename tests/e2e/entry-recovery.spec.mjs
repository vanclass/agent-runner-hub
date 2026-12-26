import { test, expect, transport, configure, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('allocation failures keep independent editable drafts and URL triggers through checkpoint replacement', async ({ page }) => {
  await transport(page);
  await configure(page);
  const result = await page.evaluate(async () => {
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const urls = [{ url: 'https://chatgpt.com/c/12345678-1234-1234-1234-123456789abc', trigger: 'send-revision' },
      { url: 'https://example.org/second', trigger: 'none' }, { url: 'https://example.org/latest', trigger: 'none' }];
    let saved;
    const make = () => new SingleEntry(() => [], () => { throw Error('No Runner'); }, () => {},
      {}, undefined, undefined, undefined, { enabled: () => true, initial: saved, save: value => { saved = value; } });
    const entry = make();
    const submit = i => {
      entry.setWorkCompletionUrl(urls[i]);
      entry.attachments.select(['/fixture/' + i + '.txt']);
      entry.setDraft('  text\n' + i + '  ');
      return entry.submit();
    };
    const pending = [submit(0), submit(1)];
    const immediate = [entry.draft, entry.attachments.hasDraft, saved.url, saved.trigger];
    entry.setWorkCompletionUrl(urls[2]);
    entry.setDraft('new');
    await Promise.all(pending);
    await entry.checkpoint();
    const restored = make();
    restored.restoreEdits();
    const read = i => [restored.draft, restored.attachments.candidates.map(item => item.path),
      saved.url === urls[i].url && saved.trigger === urls[i].trigger];
    const [first, second] = restored.recovery.entries;
    const newer = read(2);
    restored.recover(second.ticket);
    const two = read(1);
    restored.recover(first.ticket);
    const one = read(0);
    restored.recover(restored.recovery.entries.find(row => row.text === 'new').ticket);
    return { immediate, newer, one, two, latest: read(2), stages: [first.stage, second.stage] };
  });
  expect(result).toEqual({ immediate: ['', false, '', 'none'], stages: ['allocation', 'allocation'],
    newer: ['new', [], true], latest: ['new', [], true],
    one: ['  text\n0  ', ['/fixture/0.txt'], true], two: ['  text\n1  ', ['/fixture/1.txt'], true] });
});

test('only confirmed restored negatives allow recovery, and committed Brief stays on its Runner', async ({ page }) => {
  await transport(page);
  await configure(page);
  const result = await page.evaluate(async () => {
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const { checkpoint, inventory, retained } = await import('/src/hub/hubAttachment.ts');
    const connection = { id: 'original', runnerSessionId: 'same', generation: 4, connectionGeneration: 1 };
    const receipts = [['stage', 'brief.stage', 'failure'], ['staged', 'brief.stage', 'accepted'],
      ['invoke', 'run.invoke', 'rejected'], ['stale', 'brief.stage', 'rejected'],
      ['unknown', 'brief.stage', 'outcome-unknown'], ['work', 'work.submit', 'not-sent']]
      .map(([ticket, operation, outcome], id) => ({ id, ticket, operation, outcome, connection: 1, generation: 4 }));
    inventory().push({ id: connection.id, receipts });
    const inputs = receipts.map(({ ticket }) => ({ ticket, tab: ticket, text: ticket, brief: ticket !== 'work',
      items: [{ path: '/fixture/already-registered.txt', phase: 'staged' }], connection }));
    inputs.push({ ticket: 'lost', tab: 'lost', connection, text: 'lost' });
    await checkpoint('entry', { draft: 'keep', references: [], inputs });
    const sessions = inputs.map(({ ticket }) => ({ view: { id: ticket }, showDiagnostic() {},
      control: { snapshot: {}, work: { attempts: [] }, authenticatedConnection: ticket === 'stale'
        ? { ...connection, generation: 5 } : connection } }));
    const entry = new SingleEntry(() => sessions, () => { throw Error('no launch'); }, () => {});
    entry.restoreEdits();
    entry.observe();
    entry.observe();
    await entry.checkpoint();
    return { draft: entry.draft, held: sessions.filter(s => s.restoredAssignment).map(s => s.view.id),
      available: entry.recovery.entries.map(d => [d.ticket, d.items.length]),
      pending: retained('entry').inputs.map(item => item.ticket) };
  });
  const held = ['staged', 'stale', 'unknown', 'lost'];
  expect(result).toEqual({ draft: 'keep', held, pending: held, available: [['stage', 0], ['work', 0]] });
});
