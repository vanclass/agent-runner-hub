import assert from 'node:assert/strict';
import { mountedRunner } from './mounted-runner.mjs';

export async function prepareDomainNavigation(hub, connection) {
  const { tabs, terminal, dom } = hub;
  const { tab, session } = connection;
  const inventory = async () => (await tabs.inventory()).domains.map(domain => ({
    id: domain.id, tabs: domain.tabs.map(tab => tab.id),
  }));
  const heading = async id => await tabs.domainSelector(id) + ' .custom-domain-label';
  const menu = '.hub-context-menu:not(.hub-context-flyout)';
  async function chooseDomainAction(id, action, target) {
    await dom.rightClick(await heading(id));
    await dom.click(menu + ' [data-context-item="' + action + '"]');
    await dom.click('.hub-context-flyout [data-context-item="' + target + '"]');
  }

  await hub.settings.edit('domainDisplay', 'custom');
  const [source] = await inventory();
  await dom.rightClick(await heading(source.id));
  await dom.click(menu + ' [data-context-item="add-domain"]');
  await dom.key('.domain-rename input', 'Enter');
  const [, peer] = await inventory();
  const peerTab = await tabs.add(peer.id);
  await tabs.select(tab);

  return async checkLive => {
    const draft = 'Unsent draft during domain navigation';
    await hub.draft('runner', draft);
    const priorOutput = (await terminal.buffer()).full.split('\n').find(line => line.trim());
    assert.ok(priorOutput, 'The original Runner terminal must contain visible fixture output');
    const steps = [];
    async function check(step, expected) {
      assert.deepEqual(await inventory(), expected);
      assert.equal(await tabs.active(), tab);
      assert.deepEqual(await mountedRunner(hub.browser, 'identity'), { tab, session });
      assert.equal((await dom.state('textarea[data-instruction]')).value, draft);
      assert.ok((await terminal.buffer()).full.includes(priorOutput));
      steps.push({ step, live: await checkLive() });
    }

    await tabs.reorder(tab, peer.id);
    await check('tab movement', [{ id: source.id, tabs: [] }, { id: peer.id, tabs: [peerTab, tab] }]);
    await chooseDomainAction(peer.id, 'move-domain', 'top');
    await check('domain reordering', [{ id: peer.id, tabs: [peerTab, tab] }, { id: source.id, tabs: [] }]);
    await chooseDomainAction(peer.id, 'merge-domain', source.id);
    await check('domain merge', [{ id: source.id, tabs: [peerTab, tab] }]);
    return steps;
  };
}

