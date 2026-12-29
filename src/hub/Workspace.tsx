import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useHubTranslation, t } from './i18n';
import type { RunnerView } from './model';
import type { RunnerSession } from './RunnerSession';
import { RunnerTerminal } from './RunnerTerminal';
import { HubLogView } from './HubLogView';
import type { HubLog } from './HubLog';
import { RunnerComposer } from './RunnerComposer';
import { RunnerImagePreviews } from './RunnerImagePreviews';
import { RunnerQuickSettings } from './RunnerQuickSettings';
import { SingleEntryQuickSettings } from './SingleEntryQuickSettings';
import type { RunnerInstallation } from './runnerInstallation';
import type { SingleEntry } from './singleEntry';
import { SingleEntryComposer } from './SingleEntryComposer';
import { HubActivity } from './HubActivity';
import { ExecutionActivity } from './ExecutionActivity';
import { QuickSettings } from './QuickSettings';
import { WorkCompletionUrlSettings } from './WorkCompletionUrlSettings';
import type { WorkCompletionTrigger } from './workCompletionUrl';

export function Workspace({ returnToProduct, runner, session, ownsLog, installation, entry, onSelectRunner, hubLog,
  fileDropActive = false, fileDropUnavailable = false, recover, completionUrl }: {
  returnToProduct: () => void;
  runner?: RunnerView; session?: RunnerSession; ownsLog: (session: RunnerSession) => boolean;
  installation: RunnerInstallation | null;
  entry: SingleEntry; onSelectRunner: (id: string) => void;
  hubLog: HubLog;
  fileDropActive?: boolean; fileDropUnavailable?: boolean;
  recover?: () => void;
  completionUrl?: {
    lastTrigger: WorkCompletionTrigger;
    saveTrigger: (trigger: WorkCompletionTrigger) => void;
    scheduleOpenPage: <T>(open: () => Promise<T>) => Promise<T>;
  };
}) {
  useHubTranslation();
  // WebView2 can keep reporting a visible document when Windows minimizes the Hub.
  // Track the native client area once across Runner switches, independently of PTY sizing.
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    if (!isTauri() || !navigator.userAgent.includes('Windows')) return;
    let disposed = false;
    const listener = getCurrentWindow().onResized(({ payload }) => {
      if (!disposed) setMinimized(payload.width === 0 && payload.height === 0);
    }).catch(console.error);
    return () => {
      disposed = true;
      void listener.then(stop => stop?.());
    };
  }, []);
  const singleEntry = !runner;
  const workspaceKey = runner?.id ?? 'single-entry';
  const retired = session?.retiredTab;
  const urlOwner = singleEntry ? entry : session?.hasWorkspaceTab || retired ? session : undefined;
  const bookmark = completionUrl && urlOwner
    ? <WorkCompletionUrlSettings owner={urlOwner} readOnly={!!retired} {...completionUrl} /> : undefined;
  return <main className={`workspace${fileDropActive ? ' attachment-drop-active' : ''}`} aria-label={singleEntry ? t('workspace.singleLabel') : t('workspace.runnerLabel')}>
    {fileDropActive && <div className="attachment-drop-hint" role="status">
      {t(singleEntry ? 'attachments.dropEntry' : 'attachments.dropRunner')}
    </div>}
    {fileDropUnavailable && <p className="attachment-drop-hint" role="alert">{t('attachments.fallback')}</p>}
    <div className="workspace-log-area">
    <section className="output" aria-label={t('workspace.outputLabel')}>
      {singleEntry && <HubLogView log={hubLog} bookmark={bookmark} />}
      {session ? <RunnerTerminal session={session} ownsLog={ownsLog}
        recover={recover} bookmark={bookmark} /> : !singleEntry && <div className="empty-workspace">
        <div className="workspace-symbol" aria-hidden="true">›_</div>
        <h2>{t('workspace.connection')}</h2>
        <p>{t('workspace.noStream')}</p>
        <span className="empty-note">{t('workspace.previewDisconnected')}</span>
      </div>}
    </section>
    {session && <div className="workspace-context" key={'images-' + workspaceKey}>
      <RunnerImagePreviews images={session.control.images}
        inline={session.control.snapshot.presentationContent === true} />
    </div>}
    {!singleEntry && session?.supportsActivityPanel &&
      <ExecutionActivity key={workspaceKey} activity={session.presentation.pages.activity} minimized={minimized}
        interruption={session.control.work.interruptedIssue}
        resume={session.groupResumes.presentation()} />}
    </div>
    {singleEntry ? <SingleEntryQuickSettings entry={entry} onSelectRunner={onSelectRunner} installationRoot={installation?.root} />
      : retired ? <QuickSettings {...retired.display} unavailable onChange={() => {}} />
      : !session?.hasWorkspaceTab ? null
      : <RunnerQuickSettings key={session.control.sessionId ?? session.view.id}
          session={session} returnToProduct={returnToProduct} />}
    {session?.hasWorkspaceTab ? <RunnerComposer key={'composer-' + workspaceKey} session={session} /> : singleEntry ? <SingleEntryComposer entry={entry}
      location={installation?.root} onSelectRunner={onSelectRunner} /> : <section className="composer-area" aria-label={t('composer.label')}>
        <div className="composer"><textarea aria-label={t('composer.runnerInstructions')} disabled rows={3} />
        </div><p className="composer-note">{t('workspace.attachmentsUnavailable')}</p></section>}
    <HubActivity key={'activity-' + workspaceKey} config={session?.control.config} progress={session?.hubProgress}
      entryStatus={singleEntry || session ? entry.activity(session) : undefined}
      changeActive={!!(session?.quick.changeActive || session?.quick.confirmation.interactionBusy || session?.quick.restoration.active)} />
  </main>;
}
