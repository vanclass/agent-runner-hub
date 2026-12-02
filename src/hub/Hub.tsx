import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RunnerSessions } from './RunnerSessions';
import { useHubWindowLifecycle } from './useHubWindowLifecycle';
import { Sidebar } from './Sidebar';
import { RestartProgress } from './RestartProgress';
import { Workspace } from './Workspace';
import { useHubFileDrop, runnerAttachmentsDisabled } from './hubFileDrop';
import { HubLog } from './HubLog';
import { createHubLogCapture } from './HubLogCapture';
import { HubPreferences } from './preferences';
import { NotificationSoundPlayer } from './notificationSoundPlayback';
import { HubWorkNotifications } from './HubWorkNotifications';
import { useDesktopWorkToasts } from './desktopWorkToasts';
import { HubAccountUsage } from './HubAccountUsage';
import { AccountUsage } from './AccountUsage';
import { resolveTerminalTheme } from './terminalTheme';
import { errorText, initializeHubLanguage, useHubTranslation, type HubText } from './i18n';
import { ApplicationMenu, type ApplicationPreferences } from './ApplicationMenu';
import { InstallationDialog } from './InstallationDialog';
import { defaultShortcuts, useHubShortcuts } from './shortcuts';
import { DirectRootForm } from './DirectoryInput';
import { HubDialog } from './HubDialog';
import { runModeLabel } from './runModeLabel';
import type { RunnerView } from './model';
import type { DomainDisplay, RunMode } from './RunnerNavigation';
import './hub.css';

export function Hub({ initialRunners = [] }: { initialRunners?: readonly RunnerView[] }) {
  const [fixtures, setRunners] = useState(() => [...initialRunners].sort((a, b) => a.createdOrder - b.createdOrder));
  const [preferences] = useState(() => {
    const store = new HubPreferences();
    initializeHubLanguage(store.value.language);
    return store;
  });
  const { t, tr } = useHubTranslation();
  const [accountUsage] = useState(() => new HubAccountUsage());
  const [sessions] = useState(() => {
    const owner = new RunnerSessions(preferences.value.singleEntry,
      singleEntry => preferences.update({ singleEntry }), preferences.value.runnerSelections,
      (id, value) => preferences.saveRunner(id, value), id => preferences.forgetRunner(id), accountUsage.receive);
    owner.setTerminalTheme(resolveTerminalTheme(preferences.terminalTheme, preferences.value.theme));
    return owner;
  });
  const liveRunners = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot);
  const restart = sessions.restarts.snapshot;
  const restartActive = restart.pending + restart.running > 0;
  const restartFailed = restart.failed + restart.restorationFailed + restart.restorationUncertain;
  const [restartDismissed, setRestartDismissed] = useState(false);
  const restartButton = useRef<HTMLButtonElement>(null);
  function restartAll() {
    const retrying = sessions.restarts.pending;
    if (sessions.restartAll() && !retrying) setRestartDismissed(false);
  }
  const [hubLog] = useState(() => new HubLog(preferences.logRetentionDays));
  const [retentionDays, setRetentionDays] = useState(preferences.logRetentionDays);
  const [captureLog] = useState(() => createHubLogCapture(hubLog));
  useEffect(() => captureLog(sessions), [captureLog, sessions]);
  const [domainDisplay, setDomainDisplay] = useState<DomainDisplay>(preferences.value.domainDisplay ?? 'unified');
  const allRunners = [...fixtures, ...liveRunners];
  const domains = sessions.navigation.project(allRunners, domainDisplay);
  const runners = domains.flatMap(domain => domain.runners);
  const spare = sessions.spareSnapshot;
  const installation = spare.installation;
  const [setupRequired, setSetupRequired] = useState(true);
  const [shortcuts, setShortcuts] = useState(preferences.value.shortcuts ?? defaultShortcuts);
  const [soundSelections, setSoundSelections] = useState(preferences.notificationSounds);
  const [soundPlayer] = useState(() => new NotificationSoundPlayer());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'black'>(preferences.value.theme);
  const desktopToasts = useDesktopWorkToasts(sessions, liveRunners, theme, preferences.value.language, setSelectedId, preferences);
  const [workNotifications] = useState(() => new HubWorkNotifications(
    () => preferences.notificationSounds, sound => soundPlayer.notify(sound), desktopToasts.show));
  useEffect(() => workNotifications.subscribe(sessions), [sessions, workNotifications]);
  const [launching, setLaunching] = useState(false);
  const launchPending = useRef(false);
  const [launchError, setLaunchError] = useState<HubText>('');
  const [rootRequest, setRootRequest] = useState<{ runner: RunnerView; mode: RunMode; value: string }>();
  const resolveRoot = useRef<(value?: string) => void>();
  useEffect(() => () => { resolveRoot.current?.(); resolveRoot.current = undefined; }, []);
  function pickRoot(runner: RunnerView, mode: RunMode, value: string) {
    return new Promise<string | undefined>(resolve => {
      if (resolveRoot.current) { resolve(undefined); return; }
      resolveRoot.current = resolve;
      setRootRequest({ runner, mode, value });
    });
  }
  function finishRoot(value?: string) {
    resolveRoot.current?.(value);
    resolveRoot.current = undefined;
    setRootRequest(undefined);
  }
  useEffect(() => sessions.retain(), [sessions]);
  const windowIssue = useHubWindowLifecycle(sessions);
  useHubShortcuts(shortcuts, runners.map(runner => runner.id), selectedId === null && !!installation, {
    selectedId,
    select: id => { setSelectedId(id); requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(id === null ? '.composer textarea' : '.runner-row.active .nav-row')?.focus();
    }); },
    assign: () => { void sessions.entry.submit(installation!.root, setSelectedId); },
  });
  useEffect(() => { sessions.view(selectedId); return () => sessions.view(null); }, [sessions, selectedId]);
  const [terminalTheme, setTerminalTheme] = useState(preferences.terminalTheme);
  const [confirmRemoval, setConfirmRemoval] = useState(preferences.value.confirmRunnerRemoval);
  const selected = allRunners.find(runner => runner.id === selectedId) ?? sessions.failures.find(runner => runner.id === selectedId);
  const dropHost = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const dropSession = sessions.get(selectedId ?? undefined) ?? sessions.getFailure(selectedId ?? undefined);
  const fileDrop = useHubFileDrop(dropHost, selectedId === null ? {
    key: 'single-entry', selection: sessions.entry.attachments,
    disabled: () => setupRequired,
  } : dropSession ? {
    key: selectedId, selection: dropSession.references,
    disabled: () => setupRequired || runnerAttachmentsDisabled(dropSession),
  } : undefined);
  useEffect(() => { if (selectedId && !selected) setSelectedId(null); }, [selectedId, selected]);
  function rename(id: string, name: string) {
    const session = sessions.get(id);
    if (session) { session.rename(name); return; }
    setRunners(current => current.map(runner => runner.id === id ? { ...runner, name } : runner));
  }
  async function createRunner(mode?: RunMode) {
    if (!installation || launchPending.current) return;
    launchPending.current = true;
    setLaunching(true); setLaunchError('');
    try {
      const { session, launched } = sessions.allocate(installation.root, undefined, mode, undefined, pickRoot);
      setSelectedId(session.view.id);
      await launched;
    } catch (reason) { setLaunchError(errorText(reason)); }
    finally { launchPending.current = false; setLaunching(false); }
  }
  function closeRunner(id: string) {
    const index = runners.findIndex(runner => runner.id === id);
    if (!sessions.close(id)) return;
    const remaining = runners.filter(runner => runner.id !== id);
    const next = remaining[index] ?? remaining.at(-1);
    setSelectedId(current => current === id ? next?.id ?? null : current);
  }
  const appPreferences: ApplicationPreferences = {
    installation, theme, terminalTheme, confirmRemoval, domainDisplay, retentionDays, shortcuts,
    notificationSounds: { desktopToasts, selections: soundSelections, player: soundPlayer, onSave: (category, sound) => {
      preferences.saveNotificationSound(category, sound);
      setSoundSelections(preferences.notificationSounds);
    } },
    allocationPolicy: sessions.entry.allocationPolicy,
    onAllocationPolicy: value => sessions.entry.setDefault('allocationPolicy', value),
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
    onDomainDisplay: value => { preferences.update({ domainDisplay: value }); setDomainDisplay(value); },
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
      sessions.setInstallation(value);
      if (setupRequired) { setSetupRequired(false); setSelectedId(null); }
    },
  };
  return <div ref={dropHost} className="hub" data-theme={theme}>
    <header className="toolbar">
      {!setupRequired && <>
        <ApplicationMenu {...appPreferences} workspace={workspace} />
        <button ref={restartButton} type="button" className="toolbar-restart" aria-label={t('restart.action')} title={t('restart.action')}
          aria-busy={restartActive} onClick={restartAll}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
            <path d="M8 16H3v5" />
          </svg>
        </button>
        {(restartActive || (restartFailed > 0 && !restartDismissed)) &&
          <RestartProgress snapshot={restart} failed={restartFailed} onDismiss={() => {
            restartButton.current?.focus();
            setRestartDismissed(true);
          }} />}
      </>}
    </header>
    {preferences.issue && <p role="alert" className="runner-error preferences-error">{tr(preferences.issue)}</p>}
    {sessions.workspace.issue && <p role="alert" className="runner-error">{tr(sessions.workspace.issue)}</p>}
    {windowIssue && <p role="alert" className="runner-error">{tr(windowIssue)}</p>}
    {launchError && <p role="alert" className="runner-error">{tr(launchError)}</p>}
    <div ref={workspace} className="shell-body">
      <Sidebar domains={domains} runners={allRunners} domainDisplay={domainDisplay}
        accountUsage={<AccountUsage store={accountUsage} />}
        selectedId={selectedId} onSelect={setSelectedId} onRename={rename}
        canDropRunner={(id, source, destination) => sessions.canDropRunner(id, source, destination)}
        onDropRunner={drop => void sessions.dropRunner(fixtures, domainDisplay, drop, pickRoot)}
        onAdd={mode => void createRunner(mode)} addDisabled={!installation || launching} adding={launching}
        onRemove={closeRunner} confirmRemoval={confirmRemoval} failures={sessions.failures} />
      <Workspace key={selectedId ?? 'single-entry'} runner={selected}
        fileDropActive={fileDrop.active} fileDropUnavailable={fileDrop.unavailable}
        session={sessions.get(selectedId ?? undefined) ?? sessions.getFailure(selectedId ?? undefined)}
        recover={selectedId ? () => sessions.recover(selectedId) : undefined}
        failureActions={selectedId && sessions.getFailure(selectedId) ? {
          retry: () => sessions.retryFailure(selectedId),
          dismiss: () => sessions.dismissFailure(selectedId),
        } : undefined}
        installation={installation} hubLog={hubLog}
        entry={sessions.entry} onSelectRunner={setSelectedId} />
    </div>
    {rootRequest && <HubDialog className="installation-dialog" title={runModeLabel(rootRequest.mode)}
      description={rootRequest.runner.name} onClose={() => finishRoot()}>
      <DirectRootForm scope={rootRequest.runner.id} value={rootRequest.value} onApply={finishRoot}
        onChange={value => setRootRequest({ ...rootRequest, value })} />
    </HubDialog>}
    {setupRequired && <InstallationDialog installation={installation} onVerified={appPreferences.onVerified}
      onClose={() => {}} setup={appPreferences} />}
  </div>;
}
