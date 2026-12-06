
import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { ownedConnection, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased } from './runner-observations.mjs';

export function runnerPoolCase(runnerRoot) {
  return defineNativeCase({
    id: 'runner-pool', presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const ownedIds = () => browser.execute(() => Object.keys(window.__wg3Observation.snapshots));
      const poolEvents = async () => (await hub.logs.history()).records
        .filter(record => ['spare-prepared', 'spare-promoted'].includes(record.operation));
      try {
        let initialId;
        await hub.wait(async () => {
          const ids = await ownedIds();
          if (ids.length !== 1 || !(await poolEvents()).some(event => event.operation === 'spare-prepared')) return false;
          [initialId] = ids;
          return true;
        }, 'Initial assignable background Runner unavailable');
        const initial = await ownedConnection(browser, runnerRoot, initialId);
        assert.ok(executionReleased(initial.snapshot));
        assert.equal(await browser.execute(() => document.querySelectorAll('.runner-row').length), 0);
        const added = await hub.addRunner();
        const promoted = await visibleConnection(browser, runnerRoot);
        assert.equal(promoted.tab, added);
        assert.equal(promoted.session, initial.session, 'Sidebar Add must promote the prepared process');
        assert.equal(promoted.generation, initial.generation);
        await hub.draft('runner', '/help');
        await hub.submit('runner');

        let receipt, replacementId, prepared;
        await hub.wait(async () => {
          const events = await poolEvents();
          const assignment = events.find(event => event.operation === 'spare-promoted');
          const ids = (await ownedIds()).filter(id => id !== initialId);
          if (ids.length !== 1 || !assignment) return false;
          prepared = events.find(event => event.operation === 'spare-prepared' && event.sequence > assignment.sequence);
          const snapshot = await hub.observations.snapshot(promoted);
          receipt = snapshot.results.find(result => result.command === '/help' && result.phase === 'completed');
          [replacementId] = ids;
          return !!prepared && !!receipt;
        }, 'Replacement did not become assignable automatically after tab assignment');

        const replacement = await ownedConnection(browser, runnerRoot, replacementId);
        assert.ok(executionReleased(replacement.snapshot));
        assert.equal(receipt.state, 'accepted');
        assert.equal((await visibleConnection(browser, runnerRoot)).tab, promoted.tab);
        await hub.wait(async () => await hub.terminal.find('/troubleshoot') >= 0, 'Missing help in the original tab');
        await hub.wait(async () => await mountedRunner(browser, 'removal-risk') === 'settled',
          'Promoted Runner did not become verified idle before close');
        await hub.tabs.requestRemoval(promoted.tab);
        await hub.tabs.confirmRemoval();
        await hub.wait(() => hub.observations.exited(promoted.session), 'Closed idle Runner PTY did not terminate');
        await hub.draft('single-entry', '/status');
        await hub.submit('single-entry');
        const allocated = await visibleConnection(browser, runnerRoot);
        const newTab = allocated.tab;
        assert.equal(allocated.session, replacement.session);
        assert.equal(allocated.generation, replacement.generation);
        assert.notEqual(newTab, promoted.tab);
        assert.equal(await hub.terminal.find('/troubleshoot'), -1, 'New tab inherited a closed tab’s history');
        return { tab: promoted.tab, terminatedSession: promoted.session, promotedGeneration: initial.generation, newTab,
          replacementSession: replacement.session, replacementGeneration: replacement.generation,
          replacementReadyLogSequence: prepared.sequence, commandRequest: receipt.id };
      } finally { await stopWatching(browser); }
    },
  });
}
