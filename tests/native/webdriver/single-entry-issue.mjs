import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PNG } from 'pngjs';
import { BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import fs from 'node:fs/promises';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { HubActions } from './hub-actions.mjs';
import { observeConnection } from './runner-observations.mjs';

const input = 'textarea[data-instruction]';
const png = [...PNG.sync.write({width: 1, height: 1, data: Buffer.from([31,87,201,255])})];
const wait = (browser, action, label, timeout = 60000) =>
  browser.waitUntil(action, { timeout, interval: 200, timeoutMsg: label });
const snapshot = observeConnection;

const readInputs = `
import hashlib, json, sys
from pathlib import Path
from runner.issue_run.references import bundles
from runner.storage import RunnerStoragePaths
repo, issue, kind, authority, include_response = Path(sys.argv[1]), *sys.argv[2:]
root = RunnerStoragePaths(repo).resolve_issue_run_root(issue)
paths = sorted((root / 'artifacts' / kind / 'inputs').glob('*.json'))
assert len(paths) <= 4, 'Probe must read only its own single-submission workload'
records = []
for file in paths:
    raw = file.read_bytes()
    data = json.loads(raw)
    assert data['issue_run_id'] == issue
    schema = data['schema_version']
    assert schema in (('issue-run-brief-input-v1', 'issue-run-brief-input-v2') if kind == 'brief'
                      else ('issue-run-discussion-input-v2',))
    body = [item['body'] for item in data['entries']] if kind == 'brief' else [data['prompt']]
    binding = data.get('reference_bundle')
    assert kind != 'brief' or bool(binding) == (schema == 'issue-run-brief-input-v2')
    delivery = bundles(root).delivery(binding['bundle_id'], expected_sha256=binding['sha256']) if binding else []
    records.append(dict(bodies=body, referenceIds=[item.reference.reference_id for item in delivery],
                        artifact=file.as_posix(), sha256=hashlib.sha256(raw).hexdigest(), bundle=binding,
                        actionId=data.get('action_id')))
    if include_response:
        response = json.loads((root / 'artifacts' / 'discussion' / 'responses' / file.name).read_bytes())
        assert response['issue_run_id'] == issue and response['action_id'] == data['action_id']
        assert response['schema_version'] == 'issue-run-discussion-response-v1'
        records[-1]['response'] = {key: response[key] for key in ('sequence', 'thread_id', 'turn_id')}
        records[-1]['response']['text'] = response['response']['response_text']
if kind == 'brief':
    assert len(records) == 1
    files = sorted((root / 'artifacts' / 'lifecycle' / 'shoot').glob('*.json'))
    assert len(files) == 1
    raw = files[0].read_bytes()
    assert hashlib.sha256(raw).hexdigest() == authority
    grant = json.loads(raw)
    assert (grant['schema_version'], grant['issue_run_id'], grant['source']) == (
        'issue-run-shoot-authority-v1', issue, 'run')
    assert grant['brief_inputs'] == [{'name': 'brief_input:' + paths[0].stem, 'sha256': records[0]['sha256']}]
    records[0]['initiationAuthority'] = {'path': files[0].as_posix(), 'sha256': authority}
print(json.dumps(records))
`;

export function acceptedInputs(runnerRoot, issue, brief, authority = '', includeResponse = false, repository = runnerRoot) {
  if (!/^ir-[1-9][0-9]*$/.test(issue)) throw new UnverifiedObservation('Invalid native test IssueRun identity');
  const python = path.join(runnerRoot, 'local/runtime/python-env/Scripts/python.exe');
  return JSON.parse(execFileSync(python, ['-B', '-X', 'utf8', '-c', readInputs,
    repository, issue, brief ? 'brief' : 'discussion', authority, includeResponse ? 'yes' : ''], {
    encoding: 'utf8', timeout: 10_000, env: { ...process.env, PYTHONPATH: path.join(runnerRoot, 'src') }
  }));
}

export function singleEntryLocationCase(source, interrupted = false) {
  let installation, producer;
  return {
    id: interrupted ? 'single-entry-interrupted' : 'single-entry-issue-location', presentation: 'background',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'issue-location');
      producer = await stageProducer(source, installation, true);
      const signal = interrupted ? 'exit-before-connect' : 'settings';
      await fs.writeFile(path.join(installation, 'signals', signal), '', { flag: 'wx' });
      await readyInstalledHub(browser, installation);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        const gap = () => browser.execute(() => {
          const settings = document.querySelector('.runner-quick-settings');
          const area = settings.nextElementSibling;
          if (!area.matches('.composer-area')) throw Error('Unexpected content below Quick Settings');
          return area.getBoundingClientRect().top - settings.getBoundingClientRect().bottom;
        });
        if (interrupted) {
          await hub.selectSingleEntry();
          const normalGap = await gap();
          const text = '  연결 중단\nInterrupted delivery  ';
          await hub.draft('single-entry', text);
          await hub.submit('single-entry');
          await hub.wait(() => hub.dom.state('.runner-output-diagnostic'), 'Missing startup diagnostic');
          const runnerGap = await gap();
          await hub.selectSingleEntry();
          const failureGap = await gap();
          assert.equal(normalGap, runnerGap);
          assert.equal(failureGap, runnerGap);
          assert.equal((await hub.instructionState('single-entry')).value, '');
          await hub.dom.key(input, 'z', { ctrlKey: true });
          assert.equal((await hub.instructionState('single-entry')).value, text);
          await hub.dom.key(input, 'y', { ctrlKey: true });
          assert.equal((await hub.instructionState('single-entry')).value, '');
          return { normalGap, runnerGap, failureGap, textUndoRedo: true };
        }
        await hub.addRunner();
        const connection = await visibleConnection(browser, installation);
        assert.equal(connection.snapshot.observation.run_mode, 'issue-run');
        const session = /Hub fixture ([a-f0-9]{32})/.exec((await hub.terminal.buffer()).full)?.[1];
        assert.ok(session);
        const child = path.join(installation, 'children', session);
        const ready = JSON.parse(await fs.readFile(path.join(child, 'signals/ready.json'), 'utf8'));
        assert.equal(ready.runnerSession, session);
        assert.equal(await fs.realpath(ready.root), await fs.realpath(path.join(child, 'owner')));
        const root = path.join(child, 'missing-directory');
        const desired = { target: 'project:alpha' };
        assert.ok(await mountedRunner(browser, 'retain-work-session', connection));
        await hub.wait(async () => {
          const catalog = await mountedRunner(browser, 'quick-state', connection.session);
          return catalog?.options.targets.some(row => row.project === 'alpha');
        }, 'Missing fixture Project');
        // Exercise the rejected plan on this disposable session without applying it.
        const rejection = await browser.execute(async desired => {
          const { config } = window.__wg3Observation.workSession.control;
          config.resetDraft();
          config.setDraft(desired);
          const state = await config.createPlan();
          const errors = config.plan?.errors;
          config.resetDraft();
          return { state, errors };
        }, { ...desired, run_mode: 'issue-run', root });
        console.log('Invalid combined Issue plan', rejection);
        await hub.settings.edit('domainDisplay', 'custom');
        await hub.settings.edit('allocationPolicy', 'reuse-idle');
        await hub.selectSingleEntry();
        await hub.selectEntrySetting('mode', 'direct-run');
        await hub.dom.click('.quick-grid button[name="location"]');
        await hub.dom.changeValue('.quick-popover input', root);
        await hub.dom.click('.quick-popover button[type="submit"]');
        await hub.wait(async () => (await hub.field('directRoot'))?.value === root, 'Missing retained Root');
        await hub.selectEntrySetting('mode', 'issue-run');
        await hub.selectEntrySetting('location', desired.target);
        const normalGap = await gap();
        const body = 'Discuss the fixture goal.';
        await hub.draft('single-entry', body);
        await hub.attachments.pasteImage('single-entry', { bytes: png, name: 'issue.png', type: 'image/png' });
        await wait(browser, async () => (await hub.attachments.inventory('single-entry'))?.items.length === 1,
          'Single Entry image card unavailable');
        await hub.submit('single-entry');
        const assigned = await visibleConnection(browser, installation);
        assert.equal(assigned.session, connection.session);
        const mode = await browser.execute(() => document.querySelector('.quick-grid button[name="mode"]')?.textContent);
        console.log('Assigned Runner', assigned.tab, mode);
        assert.equal(mode, 'Issue Run');
        let state;
        await wait(browser, async () => {
          state = await snapshot(browser, assigned);
          const execution = state.observation.issue_run_execution;
          return !!execution?.issue_run_id && !!execution.interpreter?.invocation_id;
        }, 'Missing assigned IssueRun discussion invocation').catch(async error => {
          console.log(await mountedRunner(browser, 'config-trace', connection.session),
            await browser.execute(() => document.querySelector('.runner-output-diagnostic')?.textContent));
          throw error;
        });
        const evidence = await browser.execute(() => {
          const { config, work } = window.__wg3Observation.workSession.control;
          const application = config.latestApplication;
          return { desired: application?.plan.desired, impact: application?.plan.impact.direct_root_preference,
            applied: application?.result?.apply_status, verification: application?.verification,
            submissions: work.attempts.filter(a => a.instruction).map(a => a.instruction) };
        });
        console.log('Assignment evidence', evidence);
        const issue = state.observation.issue_run_execution.issue_run_id;
        const deliveries = acceptedInputs(installation, issue, false, '', false, ready.root);
        assert.deepEqual(deliveries.map(d => d.bodies), [[body]]);
        assert.equal(deliveries[0].referenceIds.length, 1);
        assert.equal(deliveries[0].actionId, state.observation.issue_run_execution.interpreter.invocation_id);
        assert.deepEqual(evidence, { desired, impact: 'unchanged', applied: 'applied',
          verification: 'verified', submissions: [body] });
        assert.ok(rejection.errors?.includes('DIRECT_WORKING_PATH_INVALID'), JSON.stringify(rejection));
        const runnerGap = await gap();
        assert.equal(normalGap, runnerGap);
        await hub.settings.edit('allocationPolicy', 'always-new');
        await hub.selectSingleEntry();
        await hub.dom.key(input, 'z', { ctrlKey: true });
        assert.equal((await hub.instructionState('single-entry')).value, body);
        assert.equal((await hub.attachments.inventory('single-entry')).items.length, 0);
        await hub.dom.key(input, 'y', { ctrlKey: true });
        assert.equal((await hub.instructionState('single-entry')).value, '');
        await hub.selectEntrySetting('mode', 'direct-run');
        await hub.wait(async () => (await hub.field('directRoot'))?.value === root, 'Missing Direct Root');
        const unsent = '  Invalid Direct Root\nkeep this draft  ';
        await hub.draft('single-entry', unsent);
        await hub.attachments.pasteImage('single-entry', { bytes: png, name: 'unsent.png', type: 'image/png' });
        await wait(browser, async () => (await hub.attachments.inventory('single-entry'))?.items.length === 1,
          'Missing submitted image');
        await hub.submit('single-entry');
        await wait(browser, () => browser.execute(() => !!document.querySelector('.runner-output-diagnostic')),
          'Missing failed assignment notice');
        await hub.selectSingleEntry();
        const failureGap = await gap();
        assert.equal(failureGap, runnerGap);
        assert.equal((await hub.instructionState('single-entry')).value, '');
        await hub.dom.key(input, 'z', { ctrlKey: true });
        assert.equal((await hub.instructionState('single-entry')).value, unsent);
        assert.equal((await hub.attachments.inventory('single-entry')).items.length, 0);
        await hub.dom.key(input, 'y', { ctrlKey: true });
        assert.equal((await hub.instructionState('single-entry')).value, '');
        return { revision: producer.revision, mode, issue, rejection, evidence, deliveries,
          normalGap, runnerGap, failureGap, textOnlyUndo: true };
      } finally { await stopWatching(browser); }
    }
  };
}

export function singleEntryIssueCase(runnerRoot, project, brief) {
  return {
    id: brief ? 'native-single-entry-delayed-brief' : 'native-single-entry-issue-work',
    presentation: 'background',
    ready: browser => {
      if (!runnerRoot || !project) throw new BlockedPrerequisite('Select the Runner installation and the exact authorized IssueRun probe target');
      return readyInstalledHub(browser, runnerRoot);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const body = (brief ? 'Brief' : 'Work') + ' Windows acceptance ' + randomUUID() + '. Describe the attached one-pixel image in one sentence. Make no file, code, repository, or setting changes. Do not use tools. Ask me to confirm before any implementation. Do not publish or modify anything.';
      await hub.addRunner();
      const initial = await visibleConnection(browser, runnerRoot);
      await hub.edit('mode', 'issue-run').catch(error => { throw new BlockedPrerequisite(error.message); });
      const target = (await hub.field('target'))?.options.find(({ value, disabled }) =>
        !disabled && value?.binding_state === 'bound' && value.owner === 'Project' && value.project === project)?.value;
      if (!target) throw new BlockedPrerequisite('Exact IssueRun probe target was absent from the Runner catalog');
      await hub.edit('target', target);
      await hub.wait(async () => (await snapshot(browser, initial)).observation?.target.project === project,
        'Explicit IssueRun Target was not confirmed');
      await hub.settings.edit('allocation', 'reuse-idle');
      await hub.selectSingleEntry();
      await hub.selectEntrySetting('mode', 'issue-run');
      await hub.draft('single-entry', body);
      await hub.attachments.pasteImage('single-entry', { bytes: png, name: 'native-acceptance.png', type: 'image/png' });
      await wait(browser, async () => (await hub.attachments.inventory('single-entry'))?.items.length === 1,
        'Single Entry image card unavailable');
      await browser.execute(({ input, brief }) => {
        const element = document.querySelector(input);
        let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
        for (; fiber && !fiber.memoizedProps?.entry; fiber = fiber.return) {}
        const entry = fiber?.memoizedProps.entry;
        if (!entry) throw new Error('Failed to bind originating entry');
        const trace = window.__entryProbe = { entry, settlement: null, lastLive: null, held: [], invoked: [], restore: () => {} };
        const changed = entry.changed, observeEntry = entry.observe, dispatch = entry.dispatch;
        const sample = () => {
          const control = trace.session?.control;
          const snapshot = control?.snapshot;
          return { activity: control?.observationFresh ? snapshot?.observation?.issue_run_execution : null,
            serial: snapshot?.observationSerial, session: control?.sessionId, generation: snapshot?.features?.generation,
            draft: entry.draft, cards: entry.attachments.candidates.filter(card => !card.submitted).map(card => card.key),
            work: control?.work.current?.work, brief: control?.brief.result?.initiation };
        };
        const noteSettlement = () => {
          const current = sample();
          const { session } = trace, control = session?.control;
          const attempt = control?.work.current;
          const delivered = brief ? control?.brief.result?.status === 'completed'
            : attempt && control.work.delivery(attempt, control.observationFresh ? control.snapshot.observation : undefined) === 'delivered';
          if (!delivered && current.activity?.status === 'running') trace.lastLive = current;
          if (!trace.settlement && delivered && !session.assignmentReserved) trace.settlement = current;
        };
        entry.changed = () => { noteSettlement(); return changed(); };
        entry.observe = function () {
          noteSettlement();
          const value = observeEntry.call(this);
          noteSettlement();
          return value;
        };
        entry.dispatch = function (submission, session, provider) {
          trace.session = session;
          if (brief) {
            const owner = session.control.brief, observe = owner.observe, run = owner.port.run;
            owner.observe = function (snapshot) {
              const held = snapshot.features?.results.filter(result => result.operation === 'run.status');
              if (held?.length && !trace.release) {
                trace.held = held.map(result => result.id);
                return observe.call(this, { ...snapshot, features: { ...snapshot.features,
                  results: snapshot.features.results.filter(result => result.operation !== 'run.status') } });
              }
              return observe.call(this, snapshot);
            };
            owner.port.run = async (...args) => {
              const admission = await run(...args);
              // Bound only the initial observation wait inside this owned WebView.
              // The actual Run and read-only status requests still use normal native IPC.
              if (args[1].operation === 'run.invoke') owner.port.completionMs = 4_000;
              trace.invoked.push({ request: args[1], admission });
              return admission;
            };
            trace.restore = () => { owner.observe = observe; owner.port.run = run; };
          }
          return dispatch.call(this, submission, session, provider);
        };
      }, { input, brief });
      await hub.submit('single-entry', { brief });
      const connection = await visibleConnection(browser, runnerRoot);
      const readEntry = () => browser.execute(() => {
        const trace = window.__entryProbe;
        return { detail: trace.entry.detail, draft: trace.entry.draft,
          held: trace.held, started: trace.settlement, before: trace.lastLive, cards: trace.entry.attachments.candidates.filter(c => !c.submitted).length,
          invoked: trace.invoked, brief: trace.session?.control.brief.result,
          work: trace.session?.control.work.attempts.filter(attempt => !!attempt.instruction)
            .map(a => ({ instruction: a.instruction, identity: a.identity, submissionId: a.submissionId, work: a.work })) };
      });
      if (brief) {
        await wait(browser, async () => (await readEntry()).brief?.status !== undefined,
          'The original Brief observation did not settle', 115000);
        const before = await readEntry();
        console.log('Initial Brief result:', JSON.stringify(before));
        if (before.brief?.status !== 'unknown' || !before.held.length || !before.brief.runRequest)
          throw new UnverifiedObservation('Did not reach the native late-settlement gate');
        assert.equal(before.draft, '');
        assert.equal(before.cards, 0);
        await wait(browser, async () => {
          const { before } = await readEntry();
          return before?.activity?.status === 'running';
        }, 'No fresh Runner-owned Interpreter activity while the original Brief invocation was retained', 30_000)
          .catch(error => console.log(error.message));
        await browser.execute(() => { window.__entryProbe.release = true; });
      }
      await wait(browser, async () => {
        const state = await readEntry();
        return !!state.started
          || state.brief?.status === 'rejected' || state.work.some(attempt => attempt.work?.code === 'TARGET_BINDING_REQUIRED');
      },
        'No settled origin state from the original authenticated submission', 90000).catch(async error => {
        console.log('Unsettled origin:', JSON.stringify(await readEntry()));
        throw new UnverifiedObservation(error.message);
      });
      const final = await readEntry();
      console.log('Origin observation:', JSON.stringify(final));
      const observed = await snapshot(browser, connection);
      const registrations = observed.references?.results.filter(result => result.operation === 'references.register')
        .map(result => ({ id: result.id, state: result.state, reference: result.reference?.reference_id }));
      console.log('Authenticated binding:', JSON.stringify({ session: connection.session, generation: connection.generation,
        activity: observed.observation.issue_run_execution, registrations }));
      if (!final.started) throw new UnverifiedObservation('The original submission did not report a verified start');
      await hub.tabs.selectSingleEntry();
      const origin = await browser.execute(input => ({ draft: document.querySelector(input)?.value,
        cards: document.querySelectorAll('.attachment-chip').length }), input);
      assert.deepEqual(origin, { draft: '', cards: 0 });
      const registered = registrations?.filter(r => r.state === 'registered' && r.reference).map(r => r.reference) ?? [];
      const started = final.started, live = started?.activity;
      const issue = brief ? final.brief?.initiation?.issue_run_id : final.work[0]?.work?.work_id?.id;
      if (!issue) throw new UnverifiedObservation('No receiving IssueRun identity bound to the original request');
      const deliveries = acceptedInputs(runnerRoot, issue, brief, final.brief?.initiation?.authority_digest);
      console.log('Immutable receiving input:', JSON.stringify(deliveries));
      assert.equal(registered.length, 1);
      assert.equal(deliveries.length, 1);
      assert.deepEqual(deliveries[0].bodies, [body]);
      assert.deepEqual(deliveries[0].referenceIds, registered);
      if (live?.status !== 'running' || final.before?.activity?.status !== 'running')
        throw new UnverifiedObservation('No fresh native Interpreter before and at origin cleanup');
      assert.equal(live.issue_run_id, issue);
      assert.equal(final.before.activity.issue_run_id, issue);
      assert.deepEqual(final.before.activity.interpreter, live.interpreter);
      assert.equal(started.session, connection.session);
      assert.equal(started.generation, connection.generation);
      assert.equal(final.before.draft, '');
      assert.deepEqual(final.before.cards, []);
      assert.deepEqual(started.cards, []);
      if (brief) {
        assert.equal(final.invoked.filter(r => r.request.operation === 'run.invoke').length, 1);
        assert.equal(final.brief.initiation.invocation_request_id, final.brief.runRequest.id);
        assert.equal(final.brief.initiation.initiation_status, 'started');
      } else {
        assert.equal(final.work.length, 1);
        assert.equal(final.work[0].instruction, body);
        assert.equal(started.work?.started_event_id, 0);
        assert.equal(deliveries[0].actionId, live.interpreter.invocation_id);
        assert.equal(final.work[0].work.submission_request_id, final.work[0].submissionId);
      }
      await browser.execute(() => window.__entryProbe.restore());
      return { session: connection.session, generation: connection.generation, origin, registrations, deliveries, result: final };
    }
  };
}
