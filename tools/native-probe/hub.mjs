import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeSuite } from './suite.mjs';
import { installationEntry } from '../../tests/native/webdriver/installation.mjs';
import { productSelection } from '../../tests/native/webdriver/product-selection.mjs';
import { accountReservationPresentation, configurationSelection, designSelection, configurationPresentation, configurationActivity } from '../../tests/native/webdriver/configuration.mjs';
import { accountUsageReadOnly, customDomainDeletion, domainLocalAdd, runnerReadOnly } from '../../tests/native/webdriver/runner-read-only.mjs';
import { rendererProbe } from '../../tests/native/webdriver/probe.mjs';
import { languageCase } from '../../tests/native/webdriver/language.mjs';
import { partialIssueCase, notificationSoundsCase, notificationSoundEventsCase, issueInterruptionCase, subagentBindingCase } from '../../tests/native/webdriver/notification-sounds.mjs';
import { desktopWorkToastsCase, desktopWorkToastClickCase, desktopWorkToastZOrderCase,
  desktopReplacementCase, workloadExportToastCase } from '../../tests/native/webdriver/desktop-work-toasts.mjs';
import { hubLogCase, pageRetentionCase } from '../../tests/native/webdriver/hub-log.mjs';
import { subagentRun } from '../../tests/native/webdriver/subagent.mjs';
import { composerNotIdle, composerRejections, terminalCommands, terminalShortcut } from '../../tests/native/webdriver/terminal-presentation.mjs';
import { terminalGeometryCase } from '../../tests/native/webdriver/terminal-geometry.mjs';
import { parallelRecoveryCase, runnerToastCase, semanticWorkCase } from '../../tests/native/webdriver/semantic-work.mjs';
import { replayProvenanceCase } from '../../tests/native/webdriver/runner-replay-provenance.mjs';
import { claudeResumptionCase } from '../../tests/native/webdriver/claude-resumption.mjs';
import { singleEntryIssueCase, singleEntryLocationCase } from '../../tests/native/webdriver/single-entry-issue.mjs';
import { directEntryCase, singleEntrySettingsCase } from '../../tests/native/webdriver/single-entry-settings.mjs';
import { issueSidebarLifecycle } from '../../tests/native/webdriver/issue-sidebar-lifecycle.mjs';
import { taskPreparationToast, taskRecoveryToast } from '../../tests/native/webdriver/task-recovery-toast.mjs';
import { domInteractions } from '../../tests/native/webdriver/dom-interactions.mjs';
import { attachmentTileCase, attachmentWorkCase, videoReferenceCase } from '../../tests/native/webdriver/attachment-work.mjs';
import { backgroundWorkspace, restartOperationPanel } from '../../tests/native/webdriver/background-workspace.mjs';
import { runnerPoolCase } from '../../tests/native/webdriver/runner-pool.mjs';
import { processManagementCase } from '../../tests/native/webdriver/process-management.mjs';
import { retainedTabMenu, runnerTabMenu } from '../../tests/native/webdriver/runner-tab-menu.mjs';
import { hubModalInteractions } from '../../tests/native/webdriver/hub-modal-interactions.mjs';
import { controlledReplacementCase } from '../../tests/native/webdriver/controlled-replacement.mjs';
import { pageCase } from '../../tests/native/webdriver/work-pages.mjs';
import { directRecovery } from '../../tests/native/webdriver/direct-recovery.mjs';
import { controlLossRecovery } from '../../tests/native/webdriver/control-loss-recovery.mjs';
import { historyCase } from '../../tests/native/webdriver/page-history.mjs';
import { replacementCase } from '../../tests/native/webdriver/replacement.mjs';
import { providerNavigationCase, providerReservationCase, providerSwitchCase, providerWorkCase } from '../../tests/native/webdriver/provider-switch.mjs';
import { usageOrderCase } from '../../tests/native/webdriver/account-usage-order.mjs';
import { menuPresentation } from '../../tests/native/webdriver/menu-presentation.mjs';
import { videoEditorDuringCommand, videoEditorDuringProviderWork } from '../../tests/native/webdriver/video-editor.mjs';
import { quickSettings, reasoningFit } from '../../tests/native/webdriver/quick-settings.mjs';
import { runnerIssueSubmission, issueResubmission, taskTargetRelease } from '../../tests/native/webdriver/runner-issue-submission.mjs';
import { taskDeferredRestart } from '../../tests/native/webdriver/task-deferred-restart.mjs';
import { taskAvailability } from '../../tests/native/webdriver/task-availability.mjs';
import { accountConsent } from '../../tests/native/webdriver/account-consent.mjs';
import { taskActivity } from '../../tests/native/webdriver/task-activity.mjs';
import { taskInterruptCase } from '../../tests/native/webdriver/task-interrupt-resume.mjs';
import { recoveredTaskCrossProjectExport, taskCrossProjectExport, verifyRecoveredDirectZip } from '../../tests/native/webdriver/task-cross-project-export.mjs';
import { externalQueryDeletionCase, projectManagementCase } from '../../tests/native/webdriver/project-management.mjs';
import { workloadDeletionCase } from '../../tests/native/webdriver/workload-deletion.mjs';
import { workloadSettlementBatchCase } from '../../tests/native/webdriver/workload-settlement-batch.mjs';
import { externalWorkPoolCase, workloadActionsCase, workloadManagementCase, workloadRunnerBatchesCase, workloadWarningsCase } from '../../tests/native/webdriver/workload-management.mjs';
import { instanceStorage } from '../../tests/native/webdriver/instance-storage.mjs';
import { composerClipboardCase } from '../../tests/native/webdriver/composer-clipboard.mjs';

export async function runProbe(args, { smoke = false } = {}) {
  const root = await fs.realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const help = args.length === 1 && args[0] === '--help';
  const ids = [], values = new Map();
  for (let i = 0; !help && i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!['--case', '--runner-root', '--target-dir', '--issue-target', '--task-target', '--task-next-target', '--producer-source', '--direct-root', '--attachment-video'].includes(flag) || !value) throw new Error('Use --help');
    if (flag === '--case') ids.push(value);
    else {
      const project = ['--issue-target', '--task-target', '--task-next-target'].includes(flag);
      if (values.has(flag) || !project && !path.isAbsolute(value))
        throw new Error('Use one value per option and absolute paths; see --help');
      values.set(flag, project ? value : path.resolve(value));
    }
  }
  const runnerRoot = values.get('--runner-root');
  const defaults = [installationEntry, configurationSelection(runnerRoot, root), runnerReadOnly(runnerRoot)];
  const languagePresentation = languageCase(true);
  const cases = [...defaults, rendererProbe, languageCase(), languagePresentation,
    hubLogCase(runnerRoot), hubLogCase(runnerRoot, true), subagentRun(runnerRoot),
    subagentRun(runnerRoot, 'single-entry-report', values.get('--task-target')),
    subagentRun(runnerRoot, 'single-entry-role'), subagentRun(runnerRoot, 'subagent-input'), subagentRun(runnerRoot, 'subagent-handoff', values.get('--task-target')),
    terminalCommands(runnerRoot), terminalCommands(runnerRoot, true),
    productSelection(runnerRoot),
    designSelection(runnerRoot, values.get('--task-target')), designSelection(runnerRoot, values.get('--task-target'), true),
    configurationPresentation(runnerRoot), domInteractions, notificationSoundsCase, notificationSoundEventsCase(runnerRoot)];
  if (process.platform === 'win32') {
    cases.push(pageRetentionCase(runnerRoot), desktopReplacementCase, partialIssueCase(runnerRoot),
      issueInterruptionCase(runnerRoot, runnerRoot ? undefined : values.get('--producer-source')), subagentBindingCase(runnerRoot));
    for (const shape of ['multiline', 'wrapped']) cases.push(semanticWorkCase(runnerRoot, root, 'runner', true, shape));
    cases.push(accountReservationPresentation(runnerRoot, values.get('--direct-root')), configurationActivity(runnerRoot),
      composerNotIdle(runnerRoot), composerRejections(runnerRoot), terminalShortcut(runnerRoot));
    cases.push(composerClipboardCase(runnerRoot));
    cases.push(directEntryCase(runnerRoot, false), directEntryCase(runnerRoot, true));
    cases.push(...['fresh', 'promotion', 'target-mismatch'].map(allocation => singleEntrySettingsCase(runnerRoot, allocation)));
    cases.push(hubModalInteractions(runnerRoot), reasoningFit(runnerRoot));
    cases.push(usageOrderCase(runnerRoot, 'light'), usageOrderCase(runnerRoot, 'black'));
    cases.push(accountUsageReadOnly(runnerRoot), runnerTabMenu(runnerRoot), retainedTabMenu(runnerRoot), instanceStorage(runnerRoot), desktopWorkToastsCase, desktopWorkToastClickCase,
      desktopWorkToastZOrderCase, workloadExportToastCase, workloadManagementCase(runnerRoot), workloadDeletionCase(runnerRoot),
      workloadDeletionCase(runnerRoot, true), externalWorkPoolCase(runnerRoot),
      workloadManagementCase(runnerRoot, 'workload-management-settlement'), workloadWarningsCase(runnerRoot),
      workloadActionsCase(runnerRoot), workloadActionsCase(runnerRoot, 'workload-reissue'), workloadRunnerBatchesCase(runnerRoot),
      workloadSettlementBatchCase(runnerRoot), workloadSettlementBatchCase(runnerRoot, { single: true }),
      workloadActionsCase(runnerRoot, 'workload-recovery'), workloadActionsCase(runnerRoot, 'workload-issue-recovery'),
      workloadActionsCase(runnerRoot, 'workload-existing-recovery'),
      workloadActionsCase(runnerRoot, 'issue-tab-detach'), workloadActionsCase(runnerRoot, 'issue-tab-incomplete'),
      workloadActionsCase(runnerRoot, 'recovered-direct-run-tab-zip', verifyRecoveredDirectZip),
      projectManagementCase(runnerRoot), projectManagementCase(runnerRoot, false),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'godot' }),
      projectManagementCase(runnerRoot, true, false, false, { notifications: true }),
      projectManagementCase(runnerRoot, true, false, false, { updates: true }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'multi' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'repository' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'managed' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'input' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'flows' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'recovery' }),
      projectManagementCase(runnerRoot, true, false, false, { registration: 'settings-recovery' }),
      projectManagementCase(runnerRoot, true, true), projectManagementCase(runnerRoot, true, false, true),
      projectManagementCase(runnerRoot, true, false, false, { rename: true }),
      projectManagementCase(runnerRoot, true, false, false, { refresh: true }),
      projectManagementCase(runnerRoot, true, false, false, { cancel: true }),
      projectManagementCase(runnerRoot, true, false, false, { workspaceApply: true }),
      projectManagementCase(runnerRoot, true, false, false, { workspaceApply: true, language: 'ko' }),
      projectManagementCase(runnerRoot, true, false, false, { buildWeave: true }),
      projectManagementCase(runnerRoot, true, false, false, { mixedFifo: true }),
      externalQueryDeletionCase(runnerRoot));
    for (const mode of ['background', 'minimized', 'tray', 'disabled']) {
      cases.push(runnerToastCase(runnerRoot, root, mode));
    }
    cases.push(runnerToastCase(runnerRoot, root, 'background', 'claude', values.get('--direct-root')));
  }
  cases.push(semanticWorkCase(runnerRoot, root, 'single-entry-fresh'));
  for (const surface of ['runner', 'single-entry']) {
    cases.push(semanticWorkCase(runnerRoot, root, surface));
    cases.push(semanticWorkCase(runnerRoot, root, surface, true));
  }
  if (process.platform === 'win32') cases.push(singleEntryLocationCase(values.get('--producer-source')),
    singleEntryLocationCase(values.get('--producer-source'), true));
  cases.push(singleEntryIssueCase(runnerRoot, values.get('--issue-target'), false));
  cases.push(singleEntryIssueCase(runnerRoot, values.get('--issue-target'), true));
  cases.push(issueSidebarLifecycle(values.get('--producer-source')));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'status'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'activity'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'validation'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'correction'));
  if (process.platform === 'win32') cases.push(taskRecoveryToast(values.get('--producer-source')),
    taskRecoveryToast(values.get('--producer-source'), true),
    taskRecoveryToast(values.get('--producer-source'), false, 'observed'),
    taskRecoveryToast(values.get('--producer-source'), false, 'incomplete'),
    taskRecoveryToast(values.get('--producer-source'), false, true),
    taskPreparationToast(values.get('--producer-source')));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'domain-continuity'));
  cases.push(issueSidebarLifecycle(values.get('--producer-source'), true));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'tab-run'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'completion'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'settings-reservation'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'mode-clear'),
    issueSidebarLifecycle(values.get('--producer-source'), 'mode-detach'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'startup-defaults'));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'sound'));
  cases.push(attachmentWorkCase(runnerRoot, root), attachmentWorkCase(runnerRoot, root, true),
    attachmentWorkCase(runnerRoot, root, true, 'claude'));
  if (process.platform === 'win32') cases.push(attachmentTileCase(runnerRoot));
  cases.push(videoReferenceCase(runnerRoot, values.get('--attachment-video'), root));
  cases.push(backgroundWorkspace(runnerRoot), restartOperationPanel(runnerRoot), runnerPoolCase(runnerRoot), domainLocalAdd(runnerRoot));
  if (process.platform === 'win32') cases.push(processManagementCase(runnerRoot));
  if (process.platform === 'win32') cases.push(issueSidebarLifecycle(values.get('--producer-source'), 'restart-all-again'));
  if (process.platform === 'win32') cases.push(customDomainDeletion(runnerRoot));
  cases.push(parallelRecoveryCase(runnerRoot, root));
  cases.push(replayProvenanceCase(runnerRoot));
  cases.push(claudeResumptionCase(runnerRoot));
  cases.push(menuPresentation(runnerRoot));
  if (process.platform === 'win32') cases.push(videoEditorDuringCommand(runnerRoot));
  if (process.platform === 'win32' && process.arch === 'x64') cases.push(videoEditorDuringProviderWork(runnerRoot));
  cases.push(quickSettings(runnerRoot), quickSettings(runnerRoot, true), quickSettings(runnerRoot, false, true));
  cases.push(quickSettings(runnerRoot, false, false, true));
  cases.push(taskInterruptCase(runnerRoot, values.get('--task-target')));
  cases.push(taskTargetRelease(runnerRoot, values.get('--task-target'), values.get('--task-next-target')));
  if (process.platform === 'win32') cases.push(taskDeferredRestart(runnerRoot),
    taskActivity(values.get('--producer-source')),
    taskActivity(values.get('--producer-source'), 'task-menu-resume'),
    taskActivity(values.get('--producer-source'), 'task-duplicate'),
    taskActivity(values.get('--producer-source'), 'task-duplicate-unreadable'),
    taskActivity(values.get('--producer-source'), 'task-instruction-routing'),
    taskActivity(values.get('--producer-source'), 'task-reference-resubmission'),
    taskActivity(values.get('--producer-source'), 'task-interrupted-recovery'),
    taskActivity(values.get('--producer-source'), 'task-control-fault'),
    taskActivity(values.get('--producer-source'), 'task-live-output'),
    taskActivity(values.get('--producer-source'), 'task-supervision'),
    taskActivity(values.get('--producer-source'), 'task-cleanup-failure'),
    taskActivity(values.get('--producer-source'), 'task-detach-recover'),
    accountConsent(values.get('--producer-source')),
    accountConsent(values.get('--producer-source'), true),
    taskAvailability(values.get('--producer-source'), false, true),
    taskAvailability(values.get('--producer-source')), taskAvailability(values.get('--producer-source'), true));
  cases.push(taskInterruptCase(runnerRoot, values.get('--task-target'), true));
  cases.push(taskInterruptCase(runnerRoot, values.get('--task-target'), 'replacement'));
  if (process.platform === 'win32') cases.push(
    taskInterruptCase(runnerRoot, values.get('--task-target'), 'notification'),
    taskInterruptCase(runnerRoot, values.get('--task-target'), 'settings-reservation'),
    taskCrossProjectExport(runnerRoot), recoveredTaskCrossProjectExport(runnerRoot),
    recoveredTaskCrossProjectExport(runnerRoot, 'task-tab-detach'),
    recoveredTaskCrossProjectExport(runnerRoot, 'task-tab-finalize-settle'));
  cases.push(terminalGeometryCase(runnerRoot, values.get('--task-target')));
  cases.push(terminalGeometryCase(runnerRoot, values.get('--task-target'), true));
  cases.push(runnerIssueSubmission(runnerRoot, false, false, values.get('--issue-target')),
    runnerIssueSubmission(runnerRoot, true, false, values.get('--issue-target')),
    runnerIssueSubmission(runnerRoot, false, false, values.get('--issue-target'), true),
    ...(values.has('--producer-source')
      ? ['', '-references', '-additional', '-brief'].map(suffix => issueResubmission(values.get('--producer-source'), suffix))
      : [runnerIssueSubmission(runnerRoot, false, true), runnerIssueSubmission(runnerRoot, false, 'references')]),
    runnerIssueSubmission(runnerRoot, false, 'task-run'));
  cases.push(semanticWorkCase(runnerRoot, root, 'runner-quick'));
  cases.push(replacementCase(values.get('--producer-source')));
  cases.push(controlledReplacementCase(values.get('--producer-source')));
  if (process.platform === 'win32') for (const mode of ['direct-run', 'pure-direct-run'])
    cases.push(directRecovery(values.get('--producer-source'), mode));
  if (process.platform === 'win32') cases.push(controlLossRecovery(values.get('--producer-source')));
  cases.push(pageCase(values.get('--producer-source')), historyCase(values.get('--producer-source')),
    historyCase(values.get('--producer-source'), true), historyCase(values.get('--producer-source'), false, true));
  if (process.platform === 'win32') cases.push(historyCase(values.get('--producer-source'), false, false, true));
  cases.push(pageCase(values.get('--producer-source'), true));
  if (process.platform === 'win32') cases.push(pageCase(values.get('--producer-source'), false, true));
  if (process.platform === 'win32') cases.push(pageCase(values.get('--producer-source'), false, false, true));
  cases.push(providerSwitchCase(runnerRoot), providerNavigationCase(runnerRoot),
    providerNavigationCase(undefined, { source: values.get('--producer-source') }),
    providerNavigationCase(undefined, { source: values.get('--producer-source'), artDirector: true }),
    providerNavigationCase(undefined, { source: values.get('--producer-source'), startupDefaults: true }));
  cases.push(providerReservationCase(runnerRoot, values.get('--direct-root')));
  const providerWork = [providerWorkCase(runnerRoot, 'runner'), providerWorkCase(runnerRoot, 'single-entry')];
  cases.push(...providerWork);
  if (help) {
    console.log('npm run test:native:probe -- [--case <id>] [--runner-root <absolute existing Runner installation>] [--target-dir <absolute Cargo cache>]');
    console.log('Repeat --case to select cases. Without selectors the npm entry runs the displayed smoke cases; the direct hub.mjs entry runs the installation/configuration/read-only cases.');
    for (const spec of cases) console.log('  ' + spec.id + ' (' + spec.presentation + ')');
    console.log('  provider-work (both Quick Settings work cases)');
    console.log('  --task-target <registered disposable Project> is required for task-interrupt-resume, task-tab-interrupt-resume, task-restart-recent-export and terminal-geometry-paused');
    console.log('  runner-task-target-release requires two distinct Targets via --task-target and --task-next-target (workspace or a registered Project key eligible for a report-only Task Run).');
    console.log('  terminal-geometry uses the configured Runner profile. --task-target adds two TaskRun publications.');
    console.log('  --direct-root <absolute directory> supplies the test Root for account-reservation-presentation and optionally selects the candidate Root for provider-reservation and desktop-work-toast-claude.');
    console.log('See tools/native-probe/README.md for case prerequisites and Provider work effects.');
    return;
  }
  const selected = ids.length ? ids.flatMap(id => {
    if (id === 'provider-work') return providerWork;
    const spec = cases.find(c => c.id === id);
    if (!spec) throw new Error('Unknown case: ' + id + '; see --help');
    return spec;
  }) : smoke ? [rendererProbe, languagePresentation] : defaults;
  nativeSuite(selected, { root, target: values.get('--target-dir') ?? path.join(root, 'local/native-probe/target') });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runProbe(process.argv.slice(2));
}
