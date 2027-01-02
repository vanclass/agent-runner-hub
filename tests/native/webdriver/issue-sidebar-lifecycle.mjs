import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { BlockedPrerequisite, UnverifiedObservation, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { pollMs, startupMs, commandMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { observeConnection } from './runner-observations.mjs';
import { HubActions } from './hub-actions.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { observePlayback } from './notification-sounds.mjs';
import { bundledSoundNames } from '../../fixtures/notification-audio.mjs';
import { reservationReceipt } from './semantic-work.mjs';
import { prepareDomainNavigation } from './domain-work-continuity.mjs';

const producerRevision = 'ab3f4bd4523e13916ab6ccfe6b617b397e9e7822';
const exactReply = 'Continue the same fixture Discussion.';
const command = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const observed = (stage, value) => console.log(JSON.stringify({ stage, value }));
const running = ['running', 'Running', 'rgb(59, 130, 246)', 'm10 8 6 4-6 4Z'];
const waiting = ['attention', 'IssueRun needs your response or approval', 'rgb(255, 214, 0)', 'M12 7v6m0 4h.01'];
const copyDependencies = `
from importlib.metadata import distribution
from pathlib import Path
from shutil import copytree
import json, sys

target = Path(sys.argv[1])
versions = {}
for name in ("prompt_toolkit", "tzlocal", "tzdata", "wcwidth"):
    package = distribution(name)
    files = package.files or ()
    metadata = next(item.parts[0] for item in files
                    if len(item.parts) == 2 and item.parts[1] == "METADATA")
    for folder in (name, metadata):
        source = Path(package.locate_file(folder))
        copytree(source, target / folder, ignore=lambda _, names: {"__pycache__"} & set(names))
    versions[name] = package.version
print(json.dumps(versions))
`;

export async function stageProducer(source, root, completion, bootstrapFile = './issue-sidebar-bootstrap.py') {
  if (!source || process.platform !== 'win32') throw new BlockedPrerequisite(
    'The isolated Discussion fixture requires Windows and --producer-source with the accepted local Git object.');
  const opts = { timeout: startupMs, windowsHide: true, env: {
    ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
  } };
  const archive = path.join(root, 'producer.tar');
  const envRoot = path.join(root, 'local/runtime/python-env');
  await fs.mkdir(path.join(root, 'signals'), { recursive: true });
  try {
    const selection = ['src', 'tests', 'docs', 'resources', '.agent', '.codex', 'AGENTS.md', 'config.json'];
    if (bootstrapFile === './task-recovery-bootstrap.py') selection.push('.gpt/task', '.gpt/hardlock');
    if (bootstrapFile === './provider-reasoning-bootstrap.py') selection.push('.gpt/instruction/fixed_format_rules.md');
    const located = await command('where.exe', ['git.exe'], opts);
    const git = located.stdout.trim().split(/\r?\n/)[0];
    assert.ok(path.isAbsolute(git));
    const revision = completion ? (await command(git, ['-C', source, 'rev-parse', 'HEAD'], opts)).stdout.trim() : producerRevision;
    await command(git, ['-C', source, 'archive', '-o', archive, revision, ...selection], opts);
    const archiveSha256 = digest(await fs.readFile(archive));
    await command('tar.exe', ['-xf', archive, '-C', root], opts);
    await fs.unlink(archive);
    // Canonical command discovery queries a Git index even in the isolated installation.
    await command(git, ['-C', root, 'init', '-b', 'main', '--template='], opts);
    await command(git, ['-C', root, 'config', 'core.longpaths', 'true'], opts);
    // Keep each archive root within the existing command limit and identify
    // the affected path even when Git exits without a diagnostic.
    for (const entry of selection) {
      await command(git, ['-C', root, '-c', 'core.autocrlf=false', 'add', '-f', '--', entry], opts);
    }
    await fs.writeFile(path.join(root, 'signals/toolchain.json'), JSON.stringify({ git, completion }), { flag: 'wx' });
    await command('python', ['-I', '-m', 'venv', '--without-pip', envRoot], opts);
    const packages = path.join(envRoot, 'Lib/site-packages');
    const dependencies = await command('python', ['-I', '-c', copyDependencies, packages], opts);
    await fs.writeFile(path.join(packages, 'hub-fixture.pth'),
      path.join(root, 'src') + '\n' + root + '\n', { flag: 'wx' });
    const bootstrap = await fs.readFile(new URL(bootstrapFile, import.meta.url));
    // Only the disposable installation's entry-point composition is overlaid.
    await fs.writeFile(path.join(root, 'src/runner/__main__.py'), bootstrap);
    return { revision, archiveSha256, bootstrapSha256: digest(bootstrap),
      installation: root, envRoot, dependencies: JSON.parse(dependencies.stdout) };
  } catch (error) {
    throw new BlockedPrerequisite('Staging the accepted local producer failed: ' + (error.stderr || error.message));
  }
}

async function record(root, name) {
  try { return JSON.parse(await fs.readFile(path.join(root, 'signals', name + '.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function ownedPath(root, value) {
  const relative = path.relative(root, value);
  return !!relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

async function markerSample(browser, tab) {
  const selector = `[data-runner-id="${tab}"] .status-dot`;
  const appearance = await browser.execute(selector => {
    const dot = document.querySelector(selector);
    if (!dot) return null;
    const style = getComputedStyle(dot);
    const rect = dot.getBoundingClientRect();
    return { state: [...dot.classList], color: style.color, shape: dot.querySelector('path')?.getAttribute('d'),
      visible: !!(rect.width && rect.height && style.visibility === 'visible' && style.display !== 'none') };
  }, selector);
  if (!appearance) return null;
  const marker = await browser.$(selector);
  return { ...appearance, role: await marker.getComputedRole(), label: await marker.getComputedLabel() };
}

function matchesMarker(marker, [state, label, color, shape]) {
  return marker?.visible && marker.state.includes(state) && marker.role === 'img' &&
    marker.label === label && marker.color === color && marker.shape === shape;
}

function feature(browser, connection, request, feature = 'work') {
  return browser.execute(({ id, request }) => window.__TAURI_INTERNALS__.invoke('runner_feature',
    { epoch: window.__HUB_EPOCH__, id, request }), { id: connection.session, request: { feature, request } });
}

async function sample(browser, connection) {
  const current = await observeConnection(browser, connection);
  const { issue_run_user_action: action, issue_run_execution: execution, attention } = current.observation ?? {};
  return { activity: current.activity, action, execution, attention, serial: current.observationSerial, age: current.observationAgeMs,
    marker: await markerSample(browser, connection.tab) };
}

const matched = s => s.execution?.issue_run_id && s.execution.issue_run_id === s.action?.issue_run_id &&
  s.execution.state_revision === s.action.state_revision;

function live(s) {
  return s.activity === 'running' && matched(s) && s.execution.status === 'running' && s.action.status === 'not_required' &&
    s.execution.interpreter?.turn_id && matchesMarker(s.marker, running);
}

function discussion(s, previous, id) {
  return s.activity === 'attention' && matched(s) && s.execution.issue_run_id === id && s.execution.state_revision > previous &&
    s.execution.status === 'idle' && s.action.status === 'required' &&
    s.action.requirements?.length === 1 && s.action.requirements[0].kind === 'discussion' &&
    matchesMarker(s.marker, waiting);
}

async function waitSample(browser, connection, root, description, predicate, timeout = startupMs) {
  let last, failure;
  await browser.waitUntil(async () => {
    failure = await record(root, 'failure');
    if (failure) return true;
    last = await sample(browser, connection);
    return predicate(last);
  }, { timeout, interval: pollMs, timeoutMsg: description }).catch(error => {
    throw new UnverifiedObservation(error.message + ': ' + JSON.stringify(last));
  });
  if (failure) throw new UnverifiedObservation(description + ': ' + failure.error);
  return last;
}

async function workResult(browser, connection, request) {
  const admission = await feature(browser, connection, request);
  assert.equal(admission.state, 'submitted', JSON.stringify(admission));
  assert.equal(admission.generation, connection.generation);
  let receipt;
  await browser.waitUntil(async () => {
    const current = await observeConnection(browser, connection);
    receipt = current.features.results.find(r => r.id === admission.id && r.feature === 'work' &&
      r.operation === request.operation && r.phase === 'completed');
    return !!receipt;
  }, { timeout: commandMs, interval: pollMs, timeoutMsg: 'Missing correlated ' + request.operation + ' receipt' });
  assert.equal(receipt.state, 'accepted', JSON.stringify(receipt));
  return { admission, receipt };
}

function assertIssuePanel(view, execution) {
  assert.equal(view.coverage, 'complete');
  assert.ok(view.gaps.every(gap => Math.abs(gap - 6) < 0.001), JSON.stringify(view.gaps));
  assert.equal(view.presenting, true);
  const roots = view.records.filter(r => r.kind === 'issue');
  assert.equal(roots.length, 1);
  const [root] = roots;
  assert.equal(root.associations.run_id, execution.issue_run_id);
  assert.equal(root.parent_id, null);
  assert.ok(Number.isFinite(root.elapsed?.active_seconds));
  const roles = view.records.filter(r => r.kind === 'issue_role');
  const running = !!execution.interpreter;
  assert.equal(roles.length, running ? 1 : 0);
  assert.equal(root.elapsed.running, running);
  assert.equal(root.status, running ? 'running' : 'waiting_for_input');
  if (running) {
    const [child] = roles;
    assert.equal(child.parent_id, root.activity_id);
    assert.equal(child.parentage, 'known');
    assert.equal(child.associations.invocation_id, execution.interpreter.invocation_id);
    assert.equal(child.associations.turn_id, execution.interpreter.turn_id);
    assert.equal(child.associations.thread_id, execution.interpreter.thread_id);
    assert.ok(child.elapsed?.running && Number.isFinite(child.elapsed.active_seconds));
    const row = view.rows.find(r => r.kind === 'issue_role' && r.child === 'true');
    const ordinal = child.invocation_ordinal;
    assert.equal(row?.label.split('\n')[0], ordinal > 1 ? 'Interpreter #' + ordinal : 'Interpreter');
  }
  return root;
}

function assertDiscussionAnswers({ view, turns, markdown }, ...executions) {
  for (let n = 1; n <= executions.length; n++) {
    assert.deepEqual(turns[n - 1], { commentary: 1, answers: 1 });
    const answer = 'Answer ' + n + ' with ';
    const messages = view.messages.filter(message => message.text.startsWith(answer));
    assert.equal(messages.length, 1);
    assert.equal(messages[0].bound, true);
    const { issue_run_id, interpreter } = executions[n - 1];
    assert.deepEqual(JSON.parse(messages[0].id).slice(0, 3),
      ['issue-run-discussion:' + issue_run_id + ':' + n, interpreter.turn_id, 'agent_message']);
    assert.equal(messages[0].text, answer + '**detail**\n\n[Source](https://example.org/' + n + ')');
    const articles = markdown.filter(article => article.text.startsWith(answer));
    assert.equal(articles.length, 1);
    assert.equal(articles[0].detail, 'detail');
    assert.equal(articles[0].label, 'Source');
    assert.equal(articles[0].text.replace(/\s+/g, ' '), answer + 'detail Source');
  }
}

async function checkIssueMode(hub, connection, root, ready, scenario) {
  const { browser } = hub;
  const read = () => hub.observations.snapshot(connection);
  const trigger = '.quick-grid button[name="mode"]';
  const selectTask = async () => {
    await hub.dom.click(trigger);
    await hub.chooseQuickLabel('Task Run');
  };
  await hub.draft('runner', '.');
  await hub.submit('runner');
  const first = await waitSample(browser, connection, root, 'New Discussion', live);
  const detach = scenario === 'mode-detach';
  const active = (await read()).observation.session_config.setting_application.run_mode;
  observed('active-mode', active);
  if (detach) {
    assert.equal(active, 'reservation');
    for (const [label, outcome] of [['Task Run', 'registered'], ['Direct Run', 'replaced'],
      ['Issue Run', 'cancelled'], ['Task Run', 'registered']]) {
      const after = Math.max(0, ...(await read()).features.results.map(row => row.id));
      await hub.dom.click(trigger);
      const mode = await hub.chooseRunModeReservation(label);
      const pending = outcome === 'cancelled' ? undefined : mode;
      await hub.wait(async () => {
        const { features, observation } = await read();
        const result = features.results.findLast(row => row.id > after && row.operation === 'session_config.apply');
        return result?.reply?.results?.some(step => step.setting === 'run_mode' && step.reservation_outcome === outcome)
          && observation.run_mode === 'issue-run' && observation.session_config.pending_settings.run_mode === pending
          && !!await hub.dom.state(trigger + ' .quick-reserved') === !!pending;
      }, 'Missing reservation evidence for ' + label + ' ' + outcome, commandMs);
    }
  }
  await hub.wait(async () => !await fs.stat(ready.release).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  }), 'The scripted discussion did not reach its release gate', startupMs);
  await releasePeer(ready);
  await waitSample(browser, connection, root, 'Waiting Discussion',
    s => discussion(s, first.execution.state_revision, first.execution.issue_run_id));
  if (detach) {
    await hub.tabs.openMenu(connection.tab);
    const item = '.hub-context-menu [data-context-item="detach"]';
    await hub.wait(async () => (await hub.dom.state(item))?.disabled === false, 'Detach unavailable')
      .catch(async error => {
        const { features, activity, observation } = await read();
        const inspect = features.results.filter(row => row.operation === 'workload.detach.inspect').at(-1);
        throw new UnverifiedObservation(error.message + ' ' + JSON.stringify({
          menu: (await hub.dom.state('.hub-context-menu'))?.text, activity,
          execution: observation.execution, capability: features.workloadDetach, inspect,
        }));
      });
    await hub.dom.click(item);
    const confirm = '.tab-close-dialog[open] .tab-close-confirm';
    await hub.wait(() => hub.dom.state(confirm), 'Missing detach confirmation');
    await hub.dom.click(confirm);
    await hub.wait(async () => (await read()).features.results.some(row =>
      row.operation === 'workload.detach' && row.reply?.detach_status === 'detached'), 'Missing detach receipt');
  } else {
    await hub.draft('runner', '/clear');
    await hub.submit('runner');
    await hub.wait(async () => (await read()).results.some(row => row.command === '/clear'
      && row.phase === 'completed' && row.state === 'accepted'), 'Missing clear receipt', commandMs);
    const decision = (await read()).observation.session_config.setting_application.run_mode;
    observed('clear-mode', decision);
    assert.equal(decision, 'immediate');
    await selectTask();
  }
  await hub.wait(async () => {
    const { observation: o, activity } = await read();
    return o.run_mode === 'task-run' && !o.session_config.pending_settings.run_mode
      && activity === 'idle' && o.execution.fresh_work_eligible && !await hub.dom.state(trigger + ' .quick-reserved')
      && (await hub.field('mode')).value === 'task-run';
  }, 'Task did not become ready', commandMs);
  assert.equal(await hub.tabs.active(), connection.tab);
  // /clear explicitly removed the Target. Bind the disposable Workspace again before new work.
  if (!detach) {
    await hub.edit('target', { binding_state: 'bound', owner: 'Workspace', project: '' });
    await hub.wait(async () => (await read()).observation.target.owner === 'Workspace', 'Cannot restore cleared Target');
  }
  await hub.dom.click(trigger);
  await hub.chooseQuickLabel('Issue Run');
  await hub.wait(async () => {
    const { observation } = await read();
    return observation.run_mode === 'issue-run' && observation.execution.fresh_work_eligible
      && observation.target.owner === 'Workspace';
  }, 'Cannot switch again');
  await hub.draft('runner', 'Discuss the next fixture goal.');
  await hub.submit('runner');
  const next = await waitSample(browser, connection, root, 'Next Discussion', live)
    .catch(async error => {
      const snapshot = await read();
      throw new UnverifiedObservation(error.message + ' ' + JSON.stringify({
        target: snapshot.observation.target, execution: snapshot.observation.execution,
        diagnostic: (await hub.dom.state('.runner-output-diagnostic'))?.text,
        receipt: snapshot.features.results.at(-1)?.code,
      }));
    });
  assert.notEqual(next.execution.issue_run_id, first.execution.issue_run_id);
  await releasePeer(ready);
  await waitSample(browser, connection, root, 'Next Discussion committed',
    s => discussion(s, next.execution.state_revision, next.execution.issue_run_id), subagentCompletionMs);
  return { scenario, active, tab: connection.tab, next: next.execution.issue_run_id };
}

async function releasePeer(ready) {
  await fs.writeFile(ready.release, 'release\n', { flag: 'wx' });
}

async function stageGoal(browser, hub, connection) {
  const stage = await feature(browser, connection,
    { operation: 'brief.stage', api_version: 1, body: 'Implement the fixture goal.' }, 'brief');
  assert.equal(stage.state, 'submitted', JSON.stringify(stage));
  let receipt;
  await hub.wait(async () => {
    const current = await observeConnection(browser, connection);
    receipt = current.features.results.find(r => r.id === stage.id && r.phase === 'completed');
    return receipt?.reply?.staging_status === 'staged'
      && current.observation?.commands.some(c => c.text === '/run' && c.visible && c.enabled);
  }, 'Fixture Brief did not make argument-free Run available', commandMs);
  return stage;
}

async function runFromTabMenu(browser, connection) {
  const hub = new HubActions(browser);
  const menuRun = '.hub-context-menu [data-context-item="run"]';
  const draft = 'This composer draft must stay local.';
  const stage = await stageGoal(browser, hub, connection);
  await hub.draft('runner', draft);
  await hub.tabs.selectSingleEntry();
  await hub.tabs.openMenu(connection.tab);
  await hub.wait(async () => (await hub.dom.state(menuRun))?.rect.width > 0,
    'Run was absent from the background Runner menu', commandMs);
  await hub.dom.click(menuRun);
  assert.equal(await hub.tabs.active(), null);
  let snapshot, runs;
  await hub.wait(async () => {
    snapshot = await observeConnection(browser, connection);
    runs = snapshot.features.results.filter(r => r.operation === 'run.invoke');
    return runs.some(r => r.phase === 'completed');
  }, 'Missing native typed Run receipt after tab menu invocation', commandMs);
  assert.equal(runs.length, 1);
  const [run] = runs;
  assert.equal(run.state, 'accepted', JSON.stringify(run));
  assert.equal(run.reply.receipt, 'request_accepted');
  assert.equal(run.reply.run.invocation_request_id, run.id);
  assert.deepEqual(snapshot.features.results.filter(r => r.operation === 'brief.stage').map(r => r.id), [stage.id]);
  assert.ok(!snapshot.results.some(r => r.command === '/run'));
  await hub.tabs.select(connection.tab);
  assert.equal((await hub.dom.state('.runner-composer textarea')).value, draft);
  await hub.wait(async () => (await mountedRunner(browser, 'typed-run-observation', {
    session: connection.session, generation: connection.generation,
  }))?.some(item => item.invocation_request_id === run.id && item.request_status === 'accepted'),
  'Invoking Runner tab did not observe its accepted Run', commandMs);
  assert.equal(await hub.dom.state('.runner-output-diagnostic'), null);
  return { stagingId: stage.id, run };
}

async function restartDuringWork(browser, hub, installation, idle) {
  const { tabs, observations } = hub;
  let previous;
  const progress = async () => {
    const state = await tabs.inspectRestartProgress();
    const current = JSON.stringify(state?.members);
    if (current !== previous) {
      previous = current;
      observed('restart', { members: state?.members, progress: state?.progress,
        outcomes: await browser.execute(() => Array.from(document.querySelectorAll('.operation-children .operation-outcome'),
          node => node.textContent)) });
    }
    return state;
  };
  await tabs.restartAll();
  let mixed;
  await hub.wait(async () => {
    mixed = await progress();
    return mixed?.count === 1 && mixed.members.filter(s => s === 'pending').length === 1
      && !mixed.members.includes('running') && await observations.exited(idle.session);
  }, 'Expected one reservation alongside completed replacements');
  const first = await visibleConnection(browser, installation);
  assert.equal(first.tab, idle.tab);
  assert.notEqual(first.session, idle.session);
  assert.ok(await observations.exited(idle.session));
  await tabs.restartAll();
  await hub.wait(async () => (await progress())?.count === 2, 'Missing second restart group');
  await hub.wait(async () => {
    const state = await progress();
    return state?.progress[0] === mixed.progress[0] && !state.members.includes('running')
      && state.members.filter(s => s === 'pending').length === 1 && await observations.exited(first.session);
  }, 'Second restart did not settle independently');
  const second = await visibleConnection(browser, installation);
  assert.equal(second.tab, idle.tab);
  assert.notEqual(second.session, first.session);
  return { tab: idle.tab, sessions: [idle.session, first.session, second.session],
    initial: mixed.members, progress: mixed.progress, settled: (await progress()).members };
}

async function checkCorrection(browser, hub, { root, signals, binding, connection, toast,
  tabName, sound, producer, executableSha256, initial, executionMs }) {
  const incidents = [];
  const state = () => mountedRunner(browser, 'state');
  const starts = () => browser.execute(() => window.notificationProbe.starts);
  for (let pass = 1; pass <= 3; pass++) {
    let reservation, active;
    const lastIncident = incidents.at(-1)?.scope.interruption_event_id ?? 0;
    await hub.wait(async () => {
      reservation = await record(root, 'correction-' + pass);
      active = await state();
      if (active.work?.terminal || active.work?.interruption_event_id > lastIncident) return true;
      if (!reservation || !active.work) return false;
      // Re-entering the same reserved preparation does not prove a successful resume.
      return pass > 1 || active.sidebar === 'running' && active.work?.outcome === 'pending';
    }, 'Missing active Planner correction ' + pass, subagentCompletionMs);
    const activity = (await observeConnection(browser, connection)).activity;
    observed('correction', { reservation, work: active.work, sidebar: active.sidebar, activity });
    assert.ok(reservation && !active.work.terminal && active.work.interruption_event_id <= lastIncident,
      'Unexpected settlement before correction ' + pass + ': ' + JSON.stringify(active.work));
    assert.equal(reservation.issue, initial.work_id.id);
    assert.equal(reservation.reservation, 'reserved');
    assert.equal(reservation.planners.length, 1);
    if (pass > 1) {
      assert.equal(reservation.actionId, incidents[0].scope.action_id);
      assert.deepEqual(reservation.planners, incidents[0].reservation.planners);
    }
    assert.equal(active.work.observation_id, initial.observation_id);
    assert.equal(active.work.started_event_id, initial.started_event_id);
    assert.equal(await starts(), pass - 1);
    await fs.writeFile(path.join(signals, 'continue-' + pass), '', { flag: 'wx' });
    if (pass === 3) break;
    let stop;
    await hub.wait(async () => {
      stop = await state();
      return stop.work?.outcome === 'interrupted' && stop.work.interruption_event_id > active.work.event_id;
    }, 'Missing interruption after correction failure', commandMs);
    const { work } = stop;
    observed('correction-stop', { work, sidebar: stop.sidebar });
    let snapshot;
    await hub.wait(async () => {
      snapshot = await observeConnection(browser, connection);
      return snapshot.activity === 'suspended';
    }, 'Missing suspended Activity', commandMs);
    const marker = await markerSample(browser, binding.tab);
    const { panel, rows } = await mountedRunner(browser, 'activity');
    const runs = await mountedRunner(browser, 'typed-run-observation', binding);
    const run = runs.find(item => item.issue_run_id === initial.work_id.id);
    observed('correction-ui', { activity: snapshot.activity, marker, panel, rows, run });
    assert.equal(work.state, 'suspended');
    assert.equal(work.observation_id, initial.observation_id);
    assert.equal(work.started_event_id, initial.started_event_id);
    const [scope] = work.result.interruptions;
    assert.equal(scope.action, 'INVOKE_PLANNER_CORRECTION');
    assert.equal(scope.action_id, reservation.actionId);
    assert.equal(scope.work_group_id, '');
    assert.equal(scope.interruption_event_id, work.interruption_event_id);
    assert.match(scope.actual_result, /Fixture correction input unavailable/);
    const popup = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Interrupted',
      id: JSON.stringify(['work', binding.tab, pass]) });
    const playback = () => browser.execute(i => window.notificationProbe.playbacks[i], pass - 1);
    await hub.wait(playback, 'No completed interruption playback', commandMs);
    const audio = await playback();
    observed('correction-delivery', { popup, audio });
    assert.ok(audio.hasSignal && audio.state === 'running' && audio.elapsed >= audio.duration);
    assert.equal(run?.initiation_status, 'started');
    assert.equal(marker.label, 'Suspended');
    assert.ok(marker.visible && marker.state.includes('suspended'));
    assert.match(panel, /Work interrupted/);
    const observe = await workResult(browser, connection, { operation: 'work.observe',
      api_version: 1, observation_id: work.observation_id });
    const list = await workResult(browser, connection, { operation: 'work.list',
      api_version: 1, after_event_id: 0, limit: snapshot.features.work.max_page_size });
    assert.deepEqual(observe.receipt.reply.work, work);
    assert.deepEqual(list.receipt.reply.works.find(row => row.observation_id === work.observation_id), work);
    assert.equal(await starts(), pass);
    incidents.push({ reservation, before: { work: active.work, activity, sidebar: active.sidebar },
      work, scope, activity: snapshot.activity, popup, audio, marker, panel, rows, run });
    await hub.draft('runner', '/resume');
    await hub.submit('runner');
  }
  await hub.wait(async () => {
    const resumed = await state();
    return resumed.sidebar === 'running' && resumed.work?.observation_id === initial.observation_id
      && resumed.work.outcome === 'pending' && resumed.work.interruption_event_id === 0;
  }, 'Successful correction did not retire the stopped Work', subagentCompletionMs);
  let final;
  await hub.wait(async () => {
    final = await state();
    if (final.work?.interruption_event_id > 0) return true;
    return final.work?.terminal && final.sidebar === 'idle' && !(await mountedRunner(browser, 'activity')).panel;
  }, 'Correction did not settle', executionMs);
  observed('correction-final', { work: final.work, sidebar: final.sidebar });
  assert.equal(final.work.observation_id, initial.observation_id);
  assert.equal(final.work.outcome, 'succeeded');
  const completed = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Completed' });
  assert.equal(await starts(), incidents.length);
  return { producer, executableSha256, binding, initial, incidents, sound, final: final.work, completed };
}

async function executionStatus(browser, binding) {
  const blue = ['transition', 'rgb(40, 95, 165)'];
  const green = ['success', 'rgb(35, 115, 71)'];
  const orange = ['exception', 'rgb(174, 73, 0)'];
  const cases = [
    ['running', null, 'Running', ...green],
    ['waiting_result', 'unsettled', 'Checking result', ...blue],
    ['waiting_result', 'settled', 'Checking result', ...blue],
    ['completed', 'unsettled', 'Completed · Cleanup pending', ...blue],
    ['settling', 'unsettled', 'Cleaning up resources', ...blue],
    ['completed', 'settled', 'Completed', ...green],
    ['unverified', null, 'Status unverified', ...orange],
    ['interrupted', 'settled', 'Interrupted', ...orange],
    ['failed', 'unsettled', 'Failed · Cleanup pending', 'failure', 'rgb(181, 56, 56)'],
  ];
  const frames = await mountedRunner(browser, 'execution-status', {
    binding, steps: cases.map(([status, settlement]) => [status, settlement]),
  });
  observed('execution-status', frames);
  assert.deepEqual(frames.map(({ status, settlement, text, tone, color }) =>
    [status, settlement, text, tone, color]), cases);
  return frames;
}

export function issueSidebarLifecycle(source, removalPresentation = false) {
  const sidebar = !removalPresentation;
  const correction = removalPresentation === 'correction';
  const validation = correction || removalPresentation === 'validation';
  const statusProbe = removalPresentation === 'status';
  const activity = statusProbe || removalPresentation === 'activity' || validation;
  // Exercise typed delivery with the main Hub hidden. The Worker case covers a displayed Hub.
  const displayedActivity = activity && !correction;
  if (activity) removalPresentation = false;
  const soundOnly = removalPresentation === 'sound';
  const startupDefaults = removalPresentation === 'startup-defaults';
  const settingsReservation = startupDefaults || removalPresentation === 'settings-reservation';
  const tabRun = removalPresentation === 'tab-run';
  const domainContinuity = removalPresentation === 'domain-continuity';
  const repeatRestart = removalPresentation === 'restart-all-again';
  const modeCase = ['mode-clear', 'mode-detach'].includes(removalPresentation) && removalPresentation;
  const completion = !!modeCase || repeatRestart || tabRun || settingsReservation || soundOnly || removalPresentation === 'completion';
  if (completion || domainContinuity) removalPresentation = false;
  let installation, producer, executableSha256, sound;
  return defineNativeCase({
    id: statusProbe ? 'execution-status' : modeCase ? 'issue-' + modeCase : correction ? 'issue-correction-notifications' : validation ? 'issue-validation-notifications'
      : activity ? 'issue-activity' : startupDefaults ? 'startup-defaults' : repeatRestart ? 'restart-all-again' : tabRun ? 'issue-tab-run' : settingsReservation ? 'issue-settings-reservation' : soundOnly ? 'issue-completion-sound' : completion ? 'issue-completion-toast'
      : domainContinuity ? 'domain-work-continuity'
        : removalPresentation ? 'runner-removal-presentation' : 'issue-sidebar-lifecycle',
    presentation: removalPresentation || displayedActivity ? 'nonactivating' : 'background',
    async ready(browser, { profile, executable }) {
      installation = path.join(profile, 'issue-sidebar');
      producer = await stageProducer(source, installation, completion || activity || sidebar);
      if (activity) {
        producer.pythonSha256 = digest(await fs.readFile(path.join(producer.envRoot, 'Scripts/python.exe')));
        await fs.writeFile(path.join(installation, 'signals/retained'), '', { flag: 'wx' });
      }
      if (settingsReservation || modeCase === 'mode-detach')
        await fs.writeFile(path.join(installation, 'signals/settings'), '', { flag: 'wx' });
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(executable)) hash.update(chunk);
      executableSha256 = hash.digest('hex');
      if (correction) await fs.writeFile(path.join(installation, 'signals/correction'), '', { flag: 'wx' });
      if (validation) await fs.writeFile(path.join(installation, 'signals/validation'), '', { flag: 'wx' });
      if (soundOnly || validation) {
        sound = (await bundledSoundNames())[0];
        assert.ok(sound, 'A bundled notification sound is required');
        await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.installation-setup[open]')));
        await browser.execute((name, category) => {
          const key = 'agent-runner-hub.preferences.v1';
          const current = JSON.parse(localStorage.getItem(key) ?? '{}');
          localStorage.setItem(key, JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {},
            ...current, desktopWorkPopups: false,
            notificationSounds: { [category]: name } }));
        }, sound, validation ? 'workInterrupted' : 'workCompleted');
        await browser.refresh();
      }
      await readyInstalledHub(browser, installation);
      if (soundOnly || validation) await browser.execute(observePlayback, false);
    },
    async run(browser, displayed = false) {
      if (displayedActivity && displayed !== true) return {};
      let root, ready, captures, holdingForCapture = false;
      try {
        const { tabs, terminal, settings } = new HubActions(browser);
        if (removalPresentation) {
          await settings.edit('language', 'en');
          await settings.edit('confirmRemoval', false);
          assert.equal((await settings.saved()).confirmRunnerRemoval, false);
        }
        await tabs.add();
        // The retained fixture prepares its disposable repository before attaching Local Control.
        const connection = await visibleConnection(browser, installation, activity ? subagentCompletionMs : startupMs);
        let session;
        await browser.waitUntil(async () => {
          const buffer = await terminal.buffer();
          if (buffer.identity.tab !== connection.tab || buffer.identity.session !== connection.session) return false;
          session = /Hub fixture ([a-f0-9]{32})/.exec(buffer.full)?.[1];
          return !!session;
        }, { timeout: commandMs, interval: pollMs, timeoutMsg: 'Missing fixture identity on the exact native PTY' });
        root = path.join(installation, 'children', session);
        const signals = path.join(root, 'signals');
        ready = await record(root, 'ready');
        assert.ok(ready?.pid > 0 && ready.runnerSession === session && ownedPath(installation, producer.envRoot) &&
          [ready.root, ready.remote, ready.release, ready.profile, ready.workspaceLocal,
            ready.workspaceRuns, ready.workspaceGit].every(value => ownedPath(root, value)),
        'Fixture process and disposable effect owners must be known before Work');
        assert.equal(ready.inputOwner, correction ? 'run.invoke'
          : validation ? 'Runner.dispatch_user_input' : 'InteractiveDiscussionHarness.submit');
        const observation = connection.snapshot.observation;
        assert.equal(observation.run_mode, 'issue-run');
        assert.deepEqual(observation.target, { owner: 'Workspace', project: 'agent-workspace', binding_state: 'bound' });
        assert.equal(observation.issue_run_execution?.status, 'idle');
        assert.equal(observation.issue_run_user_action?.status, 'not_required');
        assert.ok(connection.snapshot.features.work?.operations.includes('work.submit'), 'Canonical Work unavailable');
        const idle = await waitSample(browser, connection, root, 'Verified idle marker', s =>
          s.activity === 'idle' && s.execution?.status === 'idle' && !s.execution.issue_run_id && s.action?.status === 'not_required' &&
          s.marker?.visible && s.marker.role === 'img' && s.marker.label === 'Verified idle' &&
          s.marker.state.includes('idle'));
        const binding = { tab: connection.tab, session: connection.session, generation: connection.generation };
        if (statusProbe) return { executableSha256, producer, binding, frames: await executionStatus(browser, binding) };
        observed('before-work', { executableSha256, producer, isolation: ready, binding, idle });

        if (modeCase) {
          let previous, failure;
          if (modeCase === 'mode-clear') {
            await fs.writeFile(path.join(signals, 'complete-issue'), '', { flag: 'wx' });
            await browser.waitUntil(async () => {
              failure = await record(root, 'failure');
              if (failure) return true;
              previous = await record(root, 'completed-issue');
              return !!previous;
            }, { timeout: subagentCompletionMs, interval: pollMs, timeoutMsg: 'Missing completed Issue fixture' });
            if (failure) throw new Error(failure.error);
            assert.equal(previous.status, 'finalized');
          }
          const transition = await checkIssueMode(new HubActions(browser), connection, root, ready, modeCase);
          return { executableSha256, producer, binding, previous, transition };
        }
        if (tabRun) return { executableSha256, producer, binding, ...await runFromTabMenu(browser, connection) };
        if (repeatRestart) {
          const hub = new HubActions(browser);
          await tabs.add('runner');
          const idleRunner = await visibleConnection(browser, installation);
          await tabs.select(connection.tab);
          await hub.draft('runner', 'Discuss the fixture goal.');
          await hub.submit('runner');
          const first = await waitSample(browser, connection, root, 'Live Interpretation', live, subagentCompletionMs);
          await tabs.select(idleRunner.tab);
          const repeated = await restartDuringWork(browser, hub, installation, idleRunner);
          const current = await observeConnection(browser, connection);
          assert.equal(current.observation.issue_run_execution.status, 'running');
          assert.equal(current.observation.issue_run_execution.issue_run_id, first.execution.issue_run_id);
          await tabs.openMenu(connection.tab);
          await hub.dom.click('.hub-context-menu [data-context-item="pending"]');
          await hub.wait(async () => !(await tabs.restartStatus()).pending, 'Reservation did not retire');
          await releasePeer(ready);
          return { executableSha256, producer, binding, repeated, issueRun: first.execution.issue_run_id };
        }
        if (settingsReservation) {
          const hub = new HubActions(browser);
          await hub.wait(async () => {
            const catalog = await mountedRunner(browser, 'quick-state', connection.session);
            return catalog?.options.run_modes.includes('direct-run')
              && catalog.options.targets.some(row => row.project === 'alpha');
          }, 'Idle Issue fixture did not supply the mode and target catalog', 30000).catch(async error => {
            const state = await hub.observations.snapshot(connection);
            const receipts = state.features.results.filter(row => row.feature === 'session_config')
              .map(({ operation, state, code }) => ({ operation, state, code }));
            throw new Error(JSON.stringify({ message: error.message, receipts,
              quick: await mountedRunner(browser, 'quick-state') }));
          });
          await hub.draft('runner', 'Discuss the fixture goal.');
          await hub.submit('runner');
          const first = await waitSample(browser, connection, root, 'Live Interpretation', live, subagentCompletionMs);
          const { observation } = await hub.observations.snapshot(connection);
          assert.equal(observation.session_config.setting_application.target, 'reservation');
          if (startupDefaults) {
            await hub.dom.click('.quick-grid button[name="mode"]');
            const row = '.quick-option[value="direct-run"] + .quick-star';
            await hub.wait(() => browser.execute(selector =>
              document.querySelector(selector)?.getAttribute('aria-disabled') === 'false', row), 'Startup mode unavailable')
              .catch(async error => {
                error.message += ' ' + await browser.execute(() => document.querySelector('.quick-popover')?.innerText);
                throw error;
              });
            await hub.dom.click(row);
            await hub.wait(() => browser.execute(selector =>
              document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', row), 'Mode did not persist');
            const current = (await hub.observations.snapshot(connection)).observation;
            assert.equal(current.issue_run_execution.status, 'running');
            assert.equal(current.run_mode, 'issue-run');
            assert.deepEqual(current.session_config.pending_settings, observation.session_config.pending_settings);
            await hub.dom.click('.quick-grid button[name="mode"]');
          }
          await hub.dom.click('.quick-grid button[name="location"]');
          await hub.chooseQuickLabel('alpha');
          const reservation = await reservationReceipt(browser, hub, connection, step => step.setting === 'target');
          const pending = (await hub.observations.snapshot(connection)).observation;
          assert.equal(pending.issue_run_execution.status, 'running');
          assert.equal(pending.target.owner, 'Workspace');
          assert.equal(pending.session_config.pending_settings.target, 'project:alpha');
          await releasePeer(ready);
          await waitSample(browser, connection, root, 'Committed Discussion',
            s => discussion(s, first.execution.state_revision, first.execution.issue_run_id), subagentCompletionMs);
          await hub.draft('runner', '/abort');
          await hub.submit('runner');
          let action;
          await hub.wait(async () => {
            const { observation } = await hub.observations.snapshot(connection);
            action = observation.session_config.post_run_actions.find(row =>
              row.run_id === reservation.run && row.action_id === reservation.action);
            return !!action?.settlement && observation.target.project === 'alpha';
          }, 'IssueRun reservation did not settle after abort');
          assert.equal(action.run_phase, 'released');
          assert.equal(action.settlement.outcome, 'completed');
          if (startupDefaults) {
            const script = [
              'import sys, uuid',
              'from runner.cli import build_parser, build_inputs_from_args',
              'from runner.lifecycle import Runner',
              'args = build_parser(run_only=True).parse_args(["run", "--repo-root", sys.argv[1], "--session-id", uuid.uuid4().hex])',
              'runner = Runner(build_inputs_from_args(args, require_instruction_path=False))',
              'print(runner.inputs.startup_run_mode)',
            ].join('\n');
            const env = { ...process.env };
            delete env.AGENT_RUNNER_CONFIG_PATH;
            const fresh = await command(path.join(producer.envRoot, 'Scripts/python.exe'),
              ['-I', '-c', script, ready.root], { cwd: ready.root, env, windowsHide: true, timeout: startupMs });
            assert.equal(fresh.stdout.trim(), 'direct-run');
            observed('fresh-startup', { mode: fresh.stdout.trim() });
          }
          return { executableSha256, producer, binding, first, reservation, action };
        }
        if (completion || validation) {
          const hub = new HubActions(browser);
          const toast = soundOnly ? undefined : await prepareRunnerToast(browser, hub, 'background', true);
          if (soundOnly) {
            const preferences = await settings.saved();
            assert.equal(preferences.desktopWorkPopups, false);
            assert.equal(preferences.notificationSounds.workCompleted, sound);
            assert.deepEqual(await browser.execute(() => window.notificationProbe.playbacks), []);
          }
          const tabName = await browser.execute(() => document.querySelector('.runner-row.active .runner-name').textContent);
          if (validation && !correction) {
            // Exercise terminal /run independently of the composer's typed run.invoke.
            await stageGoal(browser, hub, connection);
            await fs.writeFile(path.join(signals, 'run'), '', { flag: 'wx' });
          } else {
            await hub.draft('runner', 'Implement the fixture goal.');
            await hub.submit('runner', { brief: true });
          }
          const interruptions = [];
          // Allow one existing role deadline per serial phase, including repository preparation.
          const executionMs = validation ? 4 * subagentCompletionMs : subagentCompletionMs;
          if (validation) {
            assert.equal((await settings.saved()).notificationSounds.workInterrupted, sound);
            let failure;
            async function failed() {
              const error = await record(root, 'failure');
              const result = await record(root, 'returned');
              failure = error?.error ?? (result && result.failure_code !== 'FIXTURE_RESULT_VALIDATION_FAILED'
                ? JSON.stringify(result) : null);
              return !!failure;
            }
            const activity = async (issue, group, running) => {
              let view;
              let previous;
              await hub.wait(async () => {
                view = await mountedRunner(browser, 'activity');
                const statuses = view?.records.map(row => [row.kind, row.status, row.elapsed?.running]);
                if (JSON.stringify(statuses) !== previous) {
                  observed('activity', { statuses, panel: view?.panel });
                  previous = JSON.stringify(statuses);
                }
                return view?.presenting && view.coverage === 'complete' && view.panel
                  && view.records.some(row => row.associations.run_id === issue && row.elapsed?.running === running
                    && (!group || row.associations.work_group_id === group))
                  && (running ? !view.panel.includes('Work interrupted') : view.panel.includes('Work interrupted'));
              }, 'Expected matching structured Activity ' + JSON.stringify({ issue, group, running }), commandMs);
              return { rows: view.rows, timers: view.records.map(({ kind, status, elapsed }) => ({ kind, status, elapsed })) };
            };
            await hub.wait(async () => {
              const state = await mountedRunner(browser, 'state');
              return await failed() || state?.work?.started_event_id > 0 && state.sidebar === 'running';
            }, 'IssueRun did not publish started Work', subagentCompletionMs);
            assert.ifError(failure);
            const initial = (await mountedRunner(browser, 'state')).work;
            assert.equal(initial.origin, 'terminal');
            assert.equal(initial.submission_request_id, null);
            assert.equal(initial.work_id.kind, 'issue');
            if (correction) return await checkCorrection(browser, hub, { root, signals, binding, connection, toast,
              tabName, sound, producer, executableSha256, initial, executionMs });
            observed('started', { initial, activity: await activity(initial.work_id.id, null, true) });
            captures = await fs.mkdtemp(path.resolve('temp/native-probe/issue-interruption-'));
            observed('captures', captures);
            for (let pass = 1; pass <= 2; pass++) {
              let stop;
              let last, progressed = performance.now();
              await hub.wait(async () => {
                stop = await mountedRunner(browser, 'state');
                if (await failed()) return true;
                const status = JSON.stringify({ sidebar: stop.sidebar, event: stop.work?.event_id,
                  outcome: stop.work?.outcome, incident: stop.work?.interruption_event_id,
                  revision: stop.observation?.issue_run_execution?.state_revision });
                if (status !== last) {
                  observed('validation-progress', JSON.parse(status));
                  progressed = performance.now();
                  last = status;
                }
                if (performance.now() - progressed > subagentCompletionMs) return true;
                return stop.work?.outcome === 'interrupted' && stop.sidebar === 'suspended'
                  && stop.work.interruption_event_id > (interruptions.at(-1)?.incident ?? 0);
              }, 'Expected a fresh suspended Work after validation', executionMs);
              assert.ifError(failure);
              assert.ok(performance.now() - progressed <= subagentCompletionMs, 'Validation stopped advancing: ' + last);
              const work = stop.work, incident = work.interruption_event_id;
              assert.equal(work.observation_id, initial.observation_id);
              assert.deepEqual(work.work_id, initial.work_id);
              assert.equal(work.started_event_id, initial.started_event_id);
              const [scope] = work.result.interruptions;
              assert.equal(scope.interruption_event_id, incident);
              assert.equal(scope.action, 'EXECUTE_WORKER');
              assert.equal(scope.failure_code, 'FIXTURE_RESULT_VALIDATION_FAILED');
              assert.ok(work.started_event_id > 0 && incident > work.started_event_id);
              observed('stop-' + pass, { work, sidebar: stop.sidebar, activity: stop.activity });
              const worker = await record(root, 'worker-' + pass);
              observed('worker-' + pass, worker);
              const playback = () => browser.execute(i => window.notificationProbe.playbacks[i], pass - 1);
              const popup = () => verifyRunnerToast(browser, toast, { tabName, heading: 'Work Interrupted',
                id: JSON.stringify(['work', binding.tab, pass]) });
              const card = await popup();
              observed('card-' + pass, card);
              await hub.wait(playback, 'Interruption sound did not finish', commandMs);
              const audio = await playback();
              observed('sound-' + pass, audio);
              assert.equal(worker.worker, 'completed');
              assert.equal(worker.actionId, scope.action_id);
              assert.equal(worker.reservation, 'reserved');
              assert.ok(audio.hasSignal && audio.state === 'running' && audio.duration > 0 && audio.elapsed >= audio.duration);
              assert.equal(worker.issue, work.work_id.id);
              assert.deepEqual(worker.executions, [worker.invocation]);
              assert.ok(worker.digest && worker.handoff);
              const panel = await activity(worker.issue, worker.group, false);
              await browser.saveScreenshot(path.join(captures, 'stopped-' + pass + '.png'));
              const repeated = await mountedRunner(browser, 'state');
              assert.equal(repeated.work.interruption_event_id, incident);
              await popup();
              if (pass === 2) assert.equal(scope.action_id, interruptions[0].action);
              interruptions.push({ incident, action: scope.action_id, card, audio, panel });
              observed('delivery-' + pass, interruptions.at(-1));
              assert.equal(await browser.execute(() => window.notificationProbe.starts), pass);
              await hub.draft('runner', '/resume');
              await hub.submit('runner');
              let resumed;
              await hub.wait(async () => {
                resumed = await mountedRunner(browser, 'state');
                return resumed.work?.observation_id === work.observation_id && resumed.sidebar === 'running'
                  && resumed.work.outcome === 'pending' && resumed.work.interruption_event_id === 0
                  && resumed.work.event_id > work.event_id;
              }, 'Original interruption was not retired', subagentCompletionMs);
              const active = await activity(worker.issue, worker.group, true).catch(error => ({ error: error.message }));
              await browser.saveScreenshot(path.join(captures, 'resumed-' + pass + '.png'));
              interruptions.at(-1).resume = { work: resumed.work, sidebar: resumed.sidebar, active };
              observed('resumed-' + pass, { work: resumed.work, sidebar: resumed.sidebar, active });
              await fs.writeFile(path.join(signals, 'continue-' + pass), '', { flag: 'wx' });
            }
            let settled;
            await hub.wait(async () => {
              settled = await mountedRunner(browser, 'state');
              return settled.work?.terminal && settled.sidebar === 'idle'
                && !(await mountedRunner(browser, 'activity')).panel;
            }, 'Work did not settle and retire Activity', executionMs);
            assert.equal(settled.work.outcome, 'succeeded');
            assert.equal(settled.work.observation_id, initial.observation_id);
            assert.equal(settled.work.interruption_event_id, 0);
            const checks = await Promise.all([1, 2, 3].map(i => record(root, 'worker-' + i)));
            for (const { revision, ...identity } of checks) {
              assert.ok(revision > 0);
              assert.deepEqual({ ...identity, revision: checks[0].revision }, checks[0]);
            }
            const card = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Completed' });
            assert.equal(await browser.execute(() => window.notificationProbe.starts), 2);
            await fs.writeFile(path.join(signals, 'settled'), '', { flag: 'wx' });
            let terminal;
            await hub.wait(async () => {
              return await failed() || !!(terminal = await record(root, 'final'));
            }, 'Missing Runner settlement evidence', commandMs);
            assert.ifError(failure);
            observed('settled', terminal);
            assert.equal(terminal.status, 'finalized');
            assert.equal(terminal.reason, 'issue_run_finalized');
            assert.equal(terminal.issue, initial.work_id.id);
            assert.deepEqual(terminal.workers, [checks[0].invocation]);
            assert.deepEqual(terminal.published, [terminal.receipt]);
            for (const { resume } of interruptions) assert.ifError(resume.active.error);
            return { executableSha256, producer, binding, initial, interruptions, checks, card, sound,
              final: settled.work, sidebar: settled.sidebar, terminal };
          }
          let final;
          await hub.wait(async () => {
            const runs = await mountedRunner(browser, 'typed-run-observation', binding);
            final = runs?.find(run => run.initiation_status === 'started' && run.lifecycle_terminal);
            return !!final;
          }, 'Missing committed IssueRun terminal receipt', executionMs);
          assert.equal(final.lifecycle_status, 'finalized');
          assert.equal(final.terminal_reason, 'issue_run_finalized');
          if (soundOnly) {
            const playbacks = () => browser.execute(() => window.notificationProbe.playbacks);
            await hub.wait(async () => (await playbacks()).length > 0, 'Issue completion sound did not finish', commandMs);
            const observed = await playbacks();
            assert.equal(observed.length, 1);
            const [playback] = observed;
            assert.ok(playback.duration > 0 && playback.elapsed >= playback.duration && playback.state === 'running');
            assert.equal(playback.hasSignal, true, 'The decoded event sound must contain nonzero samples');
            assert.ok(!(await browser.getWindowHandles()).includes('desktop-notifications'));
            return { executableSha256, producer, binding, final, sound, playback, popupSuppressed: true,
              output: 'Unmodified WebView audio destination', audibleOutput: 'unobserved' };
          }
          const card = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Completed' });
          return { executableSha256, producer, binding, final, card, interruptions };
        }

        const navigate = domainContinuity ? await prepareDomainNavigation(new HubActions(browser), connection) : undefined;
        const initial = await workResult(browser, connection, {
          operation: 'work.submit', api_version: 1, instruction: 'Discuss the fixture goal.',
        });
        const first = await waitSample(browser, connection, root, 'Initial live Interpretation', live,
          activity ? subagentCompletionMs : startupMs);
        const work = await workResult(browser, connection, { operation: 'work.status', api_version: 1,
          submission_request_id: initial.admission.id });
        assert.equal(work.receipt.reply.work.started_event_id, 0, 'Live Interpreter must precede retrospective Work start');
        observed('initial-live', { initial, first, work });
        if (activity) {
          observed('panel', await mountedRunner(browser, 'activity'));
          await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.execution-activity')),
            { timeout: commandMs, timeoutMsg: 'No presentation grant during Interpretation' });
          await mountedRunner(browser, 'track-issue-grant');
          await fs.writeFile(path.join(signals, 'peer'), '', { flag: 'wx' });
          await browser.waitUntil(() => browser.execute(() => {
            document.querySelector('.execution-row[aria-expanded=false]')?.click();
            return !!document.querySelector('.execution-tree');
          }), { timeout: commandMs, timeoutMsg: 'Missing concurrent Activity' });
          await browser.waitUntil(async () => (await mountedRunner(browser, 'activity')).rows
            .some(row => row.kind === 'operation'), { timeout: commandMs, timeoutMsg: 'Missing independent peer' });
          const expanded = await mountedRunner(browser, 'activity');
          observed('expanded', expanded);
          assertIssuePanel(expanded, first.execution);
          captures = await fs.mkdtemp(path.resolve('temp/native-probe/issue-activity-'));
          await browser.saveScreenshot(path.join(captures, 'active.png'));
        }
        if (removalPresentation) {
          await tabs.requestRemoval(connection.tab);
          assert.ok(await tabs.removalPrompt(), 'Active work must confirm with the preference disabled');
          holdingForCapture = true;
          return { executableSha256, producer, binding, first, work };
        }
        const id = first.execution.issue_run_id;
        const original = first.execution.interpreter;
        const continuity = await navigate?.(async () => {
          const current = await observeConnection(browser, connection);
          const execution = current.observation?.issue_run_execution;
          assert.equal(current.activity, 'running');
          assert.equal(execution?.status, 'running');
          assert.equal(execution?.issue_run_id, id);
          assert.equal(execution.interpreter?.thread_id, original.thread_id);
          assert.equal(execution.interpreter?.turn_id, original.turn_id);
          return { session: connection.session, generation: connection.generation, issueRun: id,
            thread: original.thread_id, turn: original.turn_id };
        });
        await releasePeer(ready);
        const wait = await waitSample(browser, connection, root, 'Committed ordinary Discussion wait',
          s => discussion(s, first.execution.state_revision, id));
        if (continuity) return { executableSha256, producer, binding, initial, first, work, continuity, wait };
        const gate = { issueRun: id, revision: wait.execution.state_revision, thread: original.thread_id,
          turn: original.turn_id, turnCount: 1 };
        observed('before-reply', { wait, gate });
        if (activity) {
          const hub = new HubActions(browser);
          const inspect = async () => {
            const log = (await terminal.buffer()).full;
            const markdown = await browser.execute(() => [...document.querySelectorAll('.mixed-output .output-message')]
              .filter(node => node.checkVisibility()).map(node => ({
                detail: node.querySelector('strong')?.textContent,
                label: node.querySelector('button.agent-reference')?.textContent,
                text: node.innerText.trim(),
              })));
            return { view: await mountedRunner(browser, 'activity'), markdown,
              turns: [1, 2].map(n => ({ commentary: log.split('Checking ' + n).length - 1,
                answers: log.split('Answer ' + n).length - 1 })) };
          };
          await hub.wait(() => browser.execute(() =>
            !!document.querySelector('.execution-state[data-status=waiting_for_input]')), 'Missing input wait');
          const answerReady = n => browser.waitUntil(() => browser.execute(n =>
            [...document.querySelectorAll('.mixed-output .output-message')].some(node =>
              node.checkVisibility() && node.innerText.includes('Answer ' + n + ' with detail')), n),
          { timeout: commandMs, timeoutMsg: 'Missing rendered Discussion answer ' + n });
          await answerReady(1);
          const waiting = await inspect();
          observed('wait-panel', waiting);
          await browser.saveScreenshot(path.join(captures, 'waiting.png'));
          const peerTime = view => view.rows.find(r => r.kind === 'operation')?.time;
          await browser.waitUntil(async () => {
            const time = peerTime(await mountedRunner(browser, 'activity'));
            return time && time !== peerTime(waiting.view);
          }, { timeout: commandMs, timeoutMsg: 'Independent operation clock did not advance' });
          const concurrent = await inspect();
          observed('concurrent', concurrent);
          const submission = performance.now();
          await hub.draft('runner', exactReply);
          await hub.submit('runner');
          const resumed = await waitSample(browser, connection, root, 'Live after Hub reply', s =>
            live(s) && s.execution.issue_run_id === id && s.execution.interpreter.turn_id !== original.turn_id,
            subagentCompletionMs);
          const resumeMs = performance.now() - submission;
          const continuing = await inspect();
          observed('resumed-panel', { resumeMs, continuing });
          await releasePeer(ready);
          const settled = await waitSample(browser, connection, root, 'Second input wait',
            s => discussion(s, resumed.execution.state_revision, id));
          await answerReady(2);
          const second = await inspect();
          observed('second-panel', second);
          const frozen = assertIssuePanel(waiting.view, wait.execution);
          const still = assertIssuePanel(concurrent.view, wait.execution);
          const running = assertIssuePanel(continuing.view, resumed.execution);
          const final = assertIssuePanel(second.view, settled.execution);
          assert.equal(frozen.elapsed.active_seconds, still.elapsed.active_seconds);
          const issueTime = view => view.rows.find(r => r.kind === 'issue')?.time;
          assert.match(issueTime(waiting.view), /^\d+:\d\d(:\d\d)?$/);
          assert.equal(issueTime(concurrent.view), issueTime(waiting.view));
          for (const root of [still, running, final]) assert.equal(root.activity_id, frozen.activity_id);
          assert.ok(running.elapsed.active_seconds >= still.elapsed.active_seconds);
          assert.ok(final.elapsed.active_seconds > frozen.elapsed.active_seconds);
          assert.equal(resumed.execution.interpreter.thread_id, original.thread_id);
          assert.notEqual(resumed.execution.interpreter.invocation_id, original.invocation_id);
          const peer = view => view.records.find(r => r.associations.operation_category === 'workload_export');
          for (const { view } of [waiting, concurrent, continuing, second]) {
            assert.equal(peer(view).activity_id, peer(waiting.view).activity_id);
            assert.equal(peer(view).elapsed.running, true);
          }
          assertDiscussionAnswers(waiting, first.execution);
          assertDiscussionAnswers(second, first.execution, resumed.execution);
          assert.equal(await mountedRunner(browser, 'stop-issue-grant'), 0, 'Lost grant during Discussion');
          return { executableSha256, producer, binding, captures, first, waiting, concurrent,
            resumeMs, resumed, continuing, settled, second };
        }
        // Atomic one-shot delivery of authority only. The bootstrap owns the sole text.
        const staged = path.join(signals, 'reply.tmp');
        await fs.writeFile(staged, JSON.stringify(gate), { flag: 'wx' });
        await fs.rename(staged, path.join(signals, 'reply.json'));
        const resumed = await waitSample(browser, connection, root, 'Renewed live Interpretation', s =>
          live(s) && s.execution.issue_run_id === id && s.execution.state_revision > gate.revision &&
          s.execution.interpreter.thread_id === original.thread_id &&
          s.execution.interpreter.turn_id !== original.turn_id);
        assert.deepEqual(await record(root, 'reply-started'), gate);
        observed('renewed-live', resumed);
        await releasePeer(ready);
        const settled = await waitSample(browser, connection, root, 'New committed Discussion wait',
          s => discussion(s, resumed.execution.state_revision, id));
        let committed;
        await browser.waitUntil(async () => !!(committed = await record(root, 'reply-committed')),
          { timeout: commandMs, interval: pollMs, timeoutMsg: 'Missing canonical committed input' });
        assert.equal(committed.exactText, exactReply);
        assert.equal(committed.inputArtifacts.length, 1);
        assert.equal(committed.issueRun, id);
        assert.equal(committed.revision, settled.execution.state_revision);
        assert.equal(committed.thread, original.thread_id);
        assert.equal(committed.turn, resumed.execution.interpreter.turn_id);
        observed('reply-settled', { committed, settled });
        await fs.writeFile(path.join(signals, 'stop'), '', { flag: 'wx' });
        let closure;
        await browser.waitUntil(async () => !!(closure = await record(root, 'closed')),
          { timeout: commandMs, interval: pollMs, timeoutMsg: 'Fixture Runner did not settle' });
        assert.deepEqual(closure, { pid: ready.pid, runnerStopped: true });
        return { executableSha256, producer, isolation: ready, binding, idle,
          initial, first, work, wait, gate, resumed, committed, settled, closure };
      } catch (error) {
        if ((settingsReservation || activity) && !ready) {
          const children = path.join(installation, 'children');
          for (const name of await fs.readdir(children).catch(() => [])) {
            if (!/^[a-f0-9]{32}$/.test(name)) continue;
            const failure = await record(path.join(children, name), 'failure');
            if (failure) throw new Error(failure.error, { cause: error });
          }
        }
        throw error;
      } finally {
        // Unblock outstanding fixture work before the existing native owner closes its job.
        // The fixture also releases the peer when the owned control channel closes after capture.
        if (!holdingForCapture && ready && ownedPath(root, ready.release)) {
          await fs.writeFile(ready.release, 'release\n');
          await fs.writeFile(path.join(root, 'signals', 'stop'), '');
        }
        if (activity) await browser.execute(() => window.__wg3Observation?.unsubscribe?.());
        await stopWatching(browser);
      }
    },
    async observe(browser) {
      if (displayedActivity) return this.run(browser, true);
      const dialog = await browser.execute(() => {
        const node = document.querySelector('.tab-close-dialog[open]');
        if (!node) return null;
        const text = selector => node.querySelector(selector)?.textContent;
        const { width, height } = node.getBoundingClientRect();
        const actions = node.querySelector('.tab-close-actions');
        const confirm = actions.lastElementChild.getBoundingClientRect();
        return { title: text('h2'), target: text('dd'), label: text('dt'), width, height,
          consequence: text('#tab-close-consequence'),
          otherTabs: actions.previousElementSibling.textContent,
          focus: document.activeElement?.textContent,
          confirmLabel: actions.lastElementChild.textContent,
          rightGap: actions.getBoundingClientRect().right - confirm.right,
          buttonHeight: confirm.height,
          running: !!document.querySelector('.runner-row.active .status-dot.running') };
      });
      assert.ok(dialog?.running && dialog.target && dialog.target !== dialog.title);
      assert.equal(dialog.title, 'Close Runner tab');
      assert.equal(dialog.label, 'Target tab');
      assert.match(dialog.consequence, /unresolved work/);
      assert.equal(dialog.otherTabs, 'Other Runner tabs stay open.');
      assert.equal(dialog.focus, 'Keep tab open');
      assert.equal(dialog.confirmLabel, 'Stop work and close tab');
      assert.ok(Math.abs(dialog.rightGap) <= 1);
      assert.ok(dialog.buttonHeight >= 36 && dialog.buttonHeight <= 40);
      assert.equal(dialog.width, 460);
      assert.ok(dialog.height >= 260 && dialog.height <= 280, 'Active dialog height: ' + dialog.height);
      return dialog;
    },
  });
}
