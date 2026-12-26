import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { discardLegacyAccountUsage, transientHub } from './hubStorage';
import { checkpoint, retained, inventory, reportRendering } from './hubAttachment';
import { RunnerSessions } from './RunnerSessions';
import { ExportStatus } from './videoEditor/ExportStatus';
import { useHubWindowLifecycle } from './useHubWindowLifecycle';
import { Sidebar } from './Sidebar';
import { useProductRuns } from './ProductRunActions';
import { productRun } from './productRun';
import { SidebarDivider } from './SidebarDivider';
import { HubOperationPanel } from './HubOperationPanel';
import { useHubOperations } from './HubOperations';
import { useRunnerRestartOperations } from './RunnerRestartOperations';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Workspace } from './Workspace';
import { useHubFileDrop } from './hubFileDrop';
import { HubLog } from './HubLog';
import { createHubLogCapture } from './HubLogCapture';
import { HubPreferences } from './preferences';
import { AccountAvatarProvider } from './AccountAvatar';
import type { AccountAvatarAppearance } from './accountAvatars';
import { NotificationSoundPlayer } from './notificationSoundPlayback';
import { createNotificationDispatcher } from './notificationDispatch';
import { HubWorkNotifications } from './HubWorkNotifications';
import { useDesktopNotifications } from './desktopNotifications';
import { useWorkNotificationPopups } from './useWorkNotificationPopups';
import { HubAccountUsage } from './HubAccountUsage';
import { AccountUsageOperations } from './AccountUsageOperations';
import { useAccountUsageGroup } from './AccountUsage';
import { resolveTerminalTheme } from './terminalTheme';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { useProcessWindow } from './processManagement/window';
import { ApplicationMenu, type ApplicationPreferences } from './ApplicationMenu';
import { projectManagementAvailable, showProjectManagement, syncProjectManagementAppearance } from './projectManagement';
import { useHubProjectManagement } from './useHubProjectManagement';
import { useHubWorkloadManagement } from './useHubWorkloadManagement';
import { useHubWorkloadExport } from './useHubWorkloadExport';
import { InstallationDialog } from './InstallationDialog';
import { loadRunnerInstallation, type InstallationDraft, type RunnerInstallation } from './runnerInstallation';
import { defaultShortcuts, useHubShortcuts } from './shortcuts';
import type { RunnerView } from './model';
import { visibleRunners, type RunnerPlacement } from './RunnerNavigation';
import { RetainedSearch, SearchContext } from './retainedSearch';
import './hub.css';

export function Hub({ initialRunners = [] }: { initialRunners?: readonly RunnerView[] }) {
  const [fixtures, setRunners] = useState(() => [...initialRunners].sort((a, b) => a.createdOrder - b.createdOrder));
  const [preferences] = useState(() => {
    const store = new HubPreferences();
    initializeHubLanguage(store.value.language);
    return store;
  });
  const { t, tr } = useHubTranslation();
  const [, refreshPreferences] = useState(0);
  function commitAvatar(key: string, appearance?: AccountAvatarAppearance) {
    const saved = appearance ? preferences.saveAccountAvatar(key, appearance) : preferences.resetAccountAvatar(key);
    refreshPreferences(revision => revision + 1);
    return saved ? '' : preferences.issue || t('avatar.saveFailed');
  }
  const [accountUsage] = useState(() => new HubAccountUsage());
  useEffect(discardLegacyAccountUsage, []);
  const [sessions] = useState(() => {
    const owner = new RunnerSessions(preferences.value.singleEntry,
      singleEntry => preferences.update({ singleEntry }), preferences.value.runnerSelections,
      (id, value) => preferences.saveRunner(id, value), id => preferences.forgetRunner(id), accountUsage.receive, {
        initial: preferences.value.singleEntryCompletionUrl,
        enabled: () => preferences.workCompletionUrlEnabled,
        save: singleEntryCompletionUrl => { preferences.update({ singleEntryCompletionUrl }); },
      });
    owner.navigation.restoreDisplay(preferences.value.domainDisplay ?? 'unified');
    owner.setTerminalTheme(resolveTerminalTheme(preferences.terminalTheme, preferences.value.theme));
    owner.setPageCapacity(preferences.runnerPageRetentionCount);
    return owner;
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const liveRunners = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot);
  // The Hub also reads shared and selected session state that the rows do not present.
  const revision = useSyncExternalStore(sessions.subscribe, () => sessions.revision(selectedId));
  const warning = sessions.restarts.warning;
  const [usageOperations] = useState(() => new AccountUsageOperations(accountUsage, sessions.accountUsageConnections));
  useEffect(() => usageOperations.start(sessions.subscribe), [usageOperations, sessions]);
  const usageGroup = useAccountUsageGroup(accountUsage, usageOperations, preferences.value.accountUsageOrder, accountUsageOrder => {
    preferences.update({ accountUsageOrder });
    refreshPreferences(revision => revision + 1);
  });
  const operations = useHubOperations();
  const restart = useRunnerRestartOperations(sessions.restarts, sessions.subscribe, operations.update, operations.workerRestarts);
  const [hubLog] = useState(() => new HubLog(preferences.logRetentionDays));
  const [retentionDays, setRetentionDays] = useState(preferences.logRetentionDays);
  const [captureLog] = useState(() => createHubLogCapture(hubLog));
  useEffect(() => captureLog(sessions), [captureLog, sessions]);
  const domainDisplay = sessions.navigation.display;
  const allRunners = useMemo(() => [...fixtures, ...liveRunners], [fixtures, liveRunners]);
  const navigation = sessions.navigation.snapshot;
  const domains = useMemo(() => sessions.navigation.project(allRunners, domainDisplay),
    [sessions, allRunners, domainDisplay, navigation]);
  const runners = visibleRunners(domains);
  const [logSearch] = useState(() => new RetainedSearch(setSelectedId));
  useLayoutEffect(() => {
    logSearch.sync(runners.flatMap(({ id, name }) => {
      const pages = sessions.get(id)?.presentation.pages;
      return pages ? [{ id, name, pages }] : [];
    }), selectedId);
  });
  useLayoutEffect(() => () => logSearch.close(false), [logSearch]);
  const installation = sessions.poolSnapshot.installation;
  useLayoutEffect(() => {
    if (domainDisplay !== 'custom' || !installation || sessions.navigation.snapshot.customDomains) return;
    const restored = [...fixtures, ...sessions.getSnapshot()];
    const initial = sessions.navigation.project(restored, 'unified');
    sessions.navigation.transition('custom', visibleRunners(initial), t('sidebar.defaultDomain'));
  }, [domainDisplay, installation, fixtures, sessions, t]);
  const [setup, setSetup] = useState<InstallationDraft | null>();
  const [attachmentError, setAttachmentError] = useState<string>();
  const setupRequired = setup !== null;
  const [shortcuts, setShortcuts] = useState(preferences.value.shortcuts ?? defaultShortcuts);
  const [soundSelections, setSoundSelections] = useState(preferences.notificationSounds);
  const [soundPlayer] = useState(() => new NotificationSoundPlayer());
  const admitInstallation = useCallback((value: RunnerInstallation) => {
    const selected = retained<string>('selected');
    void checkpoint('installation', value);
    // Adoption already installed this exact object. A second explicit setup
    // would discard a live standby waiting for account selection.
    if (sessions.poolSnapshot.installation !== value) sessions.setInstallation(value);
    if (selected && sessions.get(selected)) setSelectedId(selected);
    setSetup(null);
  }, [sessions]);
  const startupInstallation = useRef<ReturnType<typeof loadRunnerInstallation>>();
  useEffect(() => {
    let active = true;
    const saved = inventory().length && retained<RunnerInstallation>('installation');
    const installation: ReturnType<typeof loadRunnerInstallation> = saved
      ? Promise.resolve({ installation: saved }) : startupInstallation.current ?? loadRunnerInstallation();
    startupInstallation.current ??= installation.then(async result => {
      if ('installation' in result) await sessions.attach(result.installation);
      return result;
    });
    void startupInstallation.current.then(result => {
      if (!active) return;
      if ('installation' in result) admitInstallation(result.installation);
      else setSetup(result);
    }).catch(reason => { if (active) setAttachmentError(String(reason)); });
    return () => { active = false; };
  }, [admitInstallation]);
  const [theme, setTheme] = useState<'light' | 'black'>(preferences.value.theme);
  const language = preferences.value.language;
  const openProcesses = useProcessWindow(language, theme, allRunners, preferences.value.processView, processView => {
    preferences.update({ processView });
    refreshPreferences(revision => revision + 1);
  });
  const closeBehavior = preferences.closeBehavior;
  useEffect(() => {
    if (transientHub) void invoke('hub_instance_language', { language }).catch(console.error);
  }, [language]);
  useEffect(() => {
    if (projectManagementAvailable()) void syncProjectManagementAppearance({ language, theme }).catch(() => {});
  }, [language, theme]);
  const desktopNotifications = useDesktopNotifications(theme, language, preferences, hubLog);
  const workCard = useWorkNotificationPopups(desktopNotifications.dismiss, liveRunners, sessions, setSelectedId, preferences);
  const [dispatchNotification] = useState(() => createNotificationDispatcher(
    desktopNotifications.show, () => preferences.notificationSoundsEnabled ? preferences.notificationSounds : null,
    sound => soundPlayer.notify(sound)));
  const [workNotifications] = useState(() => new HubWorkNotifications(dispatchNotification, workCard, desktopNotifications.dismiss));
  useEffect(() => workNotifications.subscribe(sessions), [sessions, workNotifications]);
  const projectStatus = useHubProjectManagement(hubLog, dispatchNotification, desktopNotifications.dismiss,
    destination => installation ?
      showProjectManagement(installation, { language, theme }, destination, true) :
      Promise.reject(new Error(t('project.connectionProblem'))), operations.revise);
  useEffect(() => sessions.retain(), [sessions]);
  const settleWorkloads = useHubWorkloadManagement(hubLog, dispatchNotification,
    { language, theme }, sessions.workloadDelivery, setSelectedId, operations.revise, operations.update,
    installation?.root, preferences.externalRunnerCount);
  const { exportRecent, dialog: workloadExport } = useHubWorkloadExport(operations.revise);
  const settleManagement = useCallback(async () => {
    await projectStatus.settle(await settleWorkloads());
  }, [projectStatus.settle, settleWorkloads]);
  const { issue: windowIssue, dialog: exitDialog, trayAvailable } =
    useHubWindowLifecycle(sessions, settleManagement, language, closeBehavior);
  useHubShortcuts(shortcuts, runners.map(runner => runner.id), selectedId === null && !!installation, {
    selectedId, logSearch,
    select: id => { setSelectedId(id); requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(id === null ? '.composer textarea' : '.runner-row.active .nav-row')?.focus();
    }); },
    assign: () => { void sessions.entry.submit(installation!.root, setSelectedId); },
  });
  useEffect(() => {
    if (setup === null) void checkpoint('selected', selectedId);
  }, [setup, selectedId]);
  useEffect(() => { sessions.view(selectedId); return () => sessions.view(null); }, [sessions, selectedId]);
  const [terminalTheme, setTerminalTheme] = useState(preferences.terminalTheme);
  const [confirmRemoval, setConfirmRemoval] = useState(preferences.value.confirmRunnerRemoval);
  const selected = allRunners.find(runner => runner.id === selectedId) ?? sessions.failures.find(runner => runner.id === selectedId);
  const session = sessions.get(selectedId ?? undefined) ?? sessions.getFailure(selectedId ?? undefined);
  const dropHost = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (workspace.current && !attachmentError && (setup === null || !inventory().length))
      return reportRendering(workspace.current);
  }, [attachmentError, setup]);
  const focusOperationWorkspace = useCallback(() => workspace.current
    ?.querySelector<HTMLButtonElement>('.sidebar .single-entry')?.focus({ preventScroll: true }), []);
  const dropSession = sessions.get(selectedId ?? undefined) ?? sessions.getFailure(selectedId ?? undefined);
  const fileDrop = useHubFileDrop(dropHost, selectedId === null ? {
    key: 'single-entry', selection: sessions.entry.attachments,
    disabled: () => setupRequired,
  } : dropSession ? {
    key: selectedId, selection: dropSession.references,
    disabled: () => setupRequired || !dropSession.canCompose,
  } : undefined);
  useEffect(() => { if (selectedId && !selected) setSelectedId(null); }, [selectedId, selected]);
  function rename(id: string, name: string) {
    const session = sessions.get(id);
    if (session) { session.rename(name); return; }
    setRunners(current => current.map(runner => runner.id === id ? { ...runner, name } : runner));
  }
  function createRunner(placement?: RunnerPlacement) {
    if (!installation) return;
    const { session } = sessions.add(installation.root, placement);
    setSelectedId(session.view.id);
  }
  useProductRuns(useCallback(value => {
    const run = productRun(value);
    if (!run || !installation || setupRequired) return;
    const { session } = sessions.add(installation.root, { kind: 'manual', mode: run.mode, productRun: run });
    setSelectedId(session.view.id);
    return session.view.name;
  }, [sessions, installation, setupRequired]));
  function closeRunner(id: string) {
    if (sessions.close(id)) selectAfterRemoval([id]);
  }
  function selectAfterRemoval(ids: readonly string[]) {
    if (!ids.length) return;
    const removed = new Set(ids);
    setSelectedId(current => {
      if (!current || !removed.has(current)) return current;
      const index = runners.findIndex(runner => runner.id === current);
      const next = runners.slice(index + 1).find(runner => !removed.has(runner.id))
        ?? runners.filter(runner => !removed.has(runner.id)).at(-1);
      return next?.id ?? null;
    });
  }
  const completionUrlEnabled = preferences.workCompletionUrlEnabled;
  const completionUrlTrigger = preferences.workCompletionLastTrigger;
  // The view reads live session state, so its revision stands for that state. The other
  // dependencies are the values that its properties present or capture.
  const selectedWorkspace = useMemo(() => <Workspace returnToProduct={() => {
    if (installation) void showProjectManagement(installation, { language, theme }, undefined, true)
      .catch(() => sessions.get(selectedId ?? undefined)?.showDiagnostic(t('project.connectionProblem')));
  }} runner={selected} ownsLog={owner => sessions.get(owner.view.id) === owner}
    completionUrl={completionUrlEnabled ? {
      scheduleOpenPage: desktopNotifications.scheduleOpenPage,
      lastTrigger: completionUrlTrigger,
      saveTrigger: workCompletionLastTrigger => { preferences.update({ workCompletionLastTrigger }); },
    } : undefined}
    fileDropActive={fileDrop.active} fileDropUnavailable={fileDrop.unavailable}
    session={session}
    recover={selectedId ? () => sessions.restarts.recover(selectedId) : undefined}
    failureActions={selectedId && sessions.getFailure(selectedId) ? {
      retry: () => sessions.retryFailure(selectedId),
      dismiss: sessions.canDismissFailure(selectedId) ? () => sessions.dismissFailure(selectedId) : undefined,
    } : undefined}
    installation={installation} hubLog={hubLog}
    entry={sessions.entry} onSelectRunner={setSelectedId} />,
  [revision, sessions, selectedId, selected, session, installation, language, theme, hubLog, preferences,
    completionUrlEnabled, completionUrlTrigger, fileDrop.active, fileDrop.unavailable]);
  const appPreferences: ApplicationPreferences = {
    installation, theme, terminalTheme, confirmRemoval, domainDisplay, retentionDays, shortcuts,
    runnerPageRetentionCount: preferences.runnerPageRetentionCount,
    onRunnerPageRetentionCount: runnerPageRetentionCount => {
      preferences.update({ runnerPageRetentionCount });
      sessions.setPageCapacity(preferences.runnerPageRetentionCount);
      refreshPreferences(revision => revision + 1);
    },
    externalRunnerCount: preferences.externalRunnerCount,
    onExternalRunnerCount: externalRunnerCount => {
      preferences.update({ externalRunnerCount });
      refreshPreferences(revision => revision + 1);
    },
    closeBehavior: trayAvailable ? closeBehavior : undefined,
    onCloseBehavior: value => { preferences.update({ closeBehavior: value }); refreshPreferences(revision => revision + 1); },
    notificationPopups: { desktopNotifications, preferences,
      onCompletionUrlEnabled: enabled => {
        preferences.update({ workCompletionUrlEnabled: enabled });
        refreshPreferences(revision => revision + 1);
      } },
    notificationSounds: { preferences, selections: soundSelections, player: soundPlayer, onSave: (category, sound) => {
        preferences.saveNotificationSound(category, sound);
        setSoundSelections(preferences.notificationSounds);
      } },
    allocationPolicy: sessions.entry.allocationPolicy,
    onAllocationPolicy: value => sessions.entry.setAllocationPolicy(value),
    onShortcutsSave: value => {
      preferences.update({ shortcuts: value });
      setShortcuts(preferences.value.shortcuts ?? defaultShortcuts);
      return preferences.issue;
    },
    onRetentionDays: value => {
      preferences.update({ hubLogRetentionDays: value });
      setRetentionDays(preferences.logRetentionDays);
      if (!preferences.issue) void hubLog.retention(preferences.logRetentionDays);
    },
    onDomainDisplay: value => {
      sessions.navigation.transition(value, runners, t('sidebar.defaultDomain'));
      preferences.update({ domainDisplay: value });
    },
    onConfirmRemoval: value => { preferences.update({ confirmRunnerRemoval: value }); setConfirmRemoval(value); },
    onLanguage: language => { preferences.update({ language }); initializeHubLanguage(language); },
    onTheme: value => {
      preferences.update({ theme: value });
      sessions.setTerminalTheme(resolveTerminalTheme(terminalTheme, value));
      setTheme(value);
    },
    onTerminalTheme: value => {
      preferences.update({ terminalTheme: value });
      sessions.setTerminalTheme(resolveTerminalTheme(value, theme));
      setTerminalTheme(value);
    },
    onVerified: value => {
      if (!setupRequired) return admitInstallation(value);
      setSetup(undefined);
      void sessions.attach(value).then(() => admitInstallation(value), reason => setAttachmentError(String(reason)));
    },
  };
  return <div ref={dropHost} className="hub" data-theme={theme}>
    <AccountAvatarProvider overrides={preferences.value.accountAvatars} commit={commitAvatar}>
    <header className="toolbar">
      <ExportStatus />
      {!setupRequired &&
        <ApplicationMenu {...appPreferences} workspace={workspace} projectStatus={projectStatus} videoDrop={fileDrop.videoDrop}
          openProcesses={openProcesses}
          onRestart={restart} />}
    </header>
    {preferences.issue && <p role="alert" className="runner-error preferences-error">{tr(preferences.issue)}</p>}
    {sessions.workspace.issue && <p role="alert" className="runner-error">{tr(sessions.workspace.issue)}</p>}
    {windowIssue && <p role="alert" className="runner-error">{tr(windowIssue)}</p>}
    {warning && <ConfirmationDialog title={t('restart.title')} describedBy="restart-warning"
      description={<p id="restart-warning">{t('restart.interruptWarning', { name: warning.name })}</p>}
      cancelLabel={t('workloads.cancel')} confirmLabel={t('tabMenu.restart')}
      onCancel={() => warning.answer(false)} onConfirm={() => warning.answer(true)}
      onPresentationError={() => warning.answer(false)} />}
    {exitDialog}
    {workloadExport}
    {attachmentError ? <p role="alert">{attachmentError}</p>
      : setup === undefined ? <p role="status">{t('location.verifying')}</p> : <div ref={workspace} className="shell-body">
      <Sidebar domains={domains} runners={allRunners} tabControls={sessions}
        managementGroups={[usageGroup]}
        selectedId={selectedId} onSelect={setSelectedId} onRename={rename}
        domainManagement={sessions.navigation}
        domainDeletionReason={id => sessions.domainDeletion.reason(id)}
        onDeleteDomain={(id, tabs) => selectAfterRemoval(sessions.domainDeletion.delete(id, tabs))}
        canDropRunner={(id, source, destination) => sessions.navigation.canDrop(domainDisplay, source, destination, !!sessions.get(id))}
        onDropRunner={drop => sessions.navigation.drop([...fixtures, ...sessions.getSnapshot()], domainDisplay, drop, !!sessions.get(drop.id))}
        onAdd={createRunner} addDisabled={!installation} onExport={exportRecent}
        onSettle={source => void sessions.workloadDelivery.settleDetachedTask(source, { language, theme })}
        onRemove={closeRunner} confirmRemoval={confirmRemoval} failures={sessions.failures} />
      <SidebarDivider width={preferences.value.sidebarWidth} onChange={sidebarWidth => {
        preferences.update({ sidebarWidth });
        refreshPreferences(revision => revision + 1);
      }} />
      <SearchContext.Provider value={logSearch}>{selectedWorkspace}</SearchContext.Provider>
      <HubOperationPanel rows={operations.rows} dismiss={operations.dismiss} externalUsage={operations.externalUsage}
        focusWorkspace={focusOperationWorkspace} />
    </div>}
    {setup && <InstallationDialog installation={installation} onVerified={appPreferences.onVerified}
      onClose={() => {}} setup={{ ...appPreferences, draft: setup, openProcesses }} />}
    </AccountAvatarProvider>
  </div>;
}
