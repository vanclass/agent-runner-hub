import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useHubTranslation, t } from './i18n';
import { releaseForLanguage, releaseNeeded } from './productRun';
import type { RunnerView } from './model';
import type { RunnerSession } from './RunnerSession';
import { RunnerTerminal } from './RunnerTerminal';
import { HubLogView } from './HubLogView';
import type { HubLog } from './HubLog';
import { RunnerComposer } from './RunnerComposer';
import { RunnerImagePreviews } from './RunnerImagePreviews';
import { LanguagePanel } from './LanguagePanel';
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
        resume={session.groupResumes.presentation()} />}
    </div>
    {singleEntry ? <SingleEntryQuickSettings entry={entry} onSelectRunner={onSelectRunner} installationRoot={installation?.root} />
      : retired ? <QuickSettings {...retired.display} unavailable onChange={() => {}} />
      : !session?.hasWorkspaceTab ? null
      : session?.pendingProduct ? <div className="composer-note" role="status">
        {session.pendingProduct.product} · {t(session.quick.initializationFailed || session.view.status === 'failed'
          || session.view.status === 'exited' || session.control.snapshot.state === 'disconnected'
          ? 'quick.productFailed' : 'quick.productStarting')}
        {session.pendingProduct.mode === 'language-run' && session.quick.initializationFailed && <>
          <p>{t(session.control.language.available ? 'language.setup' : 'language.unsupported')} {session.control.language.error}</p>
          {session.control.snapshot.observationFailure && <p>{t('lifecycle.observationDiagnostic', {
            request: session.control.snapshot.observationFailure.requestId,
            code: session.control.snapshot.observationFailure.code ?? session.control.snapshot.observationFailure.status,
          })}</p>}
          {session.control.snapshot.state === 'disconnected' && session.control.snapshot.detail &&
            <p>{t('runtime.control.compatibility', { detail: session.control.snapshot.detail })}</p>}
          {releaseNeeded(session.control) && <button disabled={session.control.busy}
            onClick={async () => {
              try { if (await releaseForLanguage(session.control)) session.quick.retryMode(); }
              catch (error) { session.control.language.report(error); }
            }}>{t('quick.releaseContext')}</button>}
          <button disabled={session.control.busy} onClick={() => session.quick.retryMode()}>{t('language.refresh')}</button>
        </>}
      </div> : session?.control.snapshot.observation?.run_mode === 'language-run' || session?.control.language.confirming
        ? <LanguagePanel key={JSON.stringify([session.view.id, session.control.authenticatedConnection])}
          language={session.control.language} leave={returnToProduct} />
        : session && <RunnerQuickSettings key={session.control.sessionId ?? session.view.id} session={session} />}
    {session?.hasWorkspaceTab ? <RunnerComposer key={'composer-' + workspaceKey} session={session} /> : singleEntry ? <SingleEntryComposer entry={entry}
      location={installation?.root} onSelectRunner={onSelectRunner} /> : <section className="composer-area" aria-label={t('composer.label')}>
        <div className="composer"><textarea aria-label={t('composer.runnerInstructions')} disabled rows={3} />
        </div><p className="composer-note">{t('workspace.attachmentsUnavailable')}</p></section>}
    <HubActivity key={'activity-' + workspaceKey} config={session?.control.config} progress={session?.hubProgress}
      entryStatus={singleEntry || session ? entry.activity(session) : undefined}
      changeActive={!!(session?.quick.changeActive || session?.quick.confirmation.interactionBusy || session?.quick.restoration.active)} />
  </main>;
}
