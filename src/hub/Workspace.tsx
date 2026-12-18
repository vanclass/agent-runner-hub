import { useHubTranslation, t } from './i18n';
import type { RunnerView } from './model';
import type { RunnerSession } from './RunnerSession';
import { RunnerTerminal, type FailureActions } from './RunnerTerminal';
import { HubLogView } from './HubLogView';
import type { HubLog } from './HubLog';
import { RunnerComposer } from './RunnerComposer';
import { OutputImages, RunnerImagePreviews } from './RunnerImagePreviews';
import { RunnerQuickSettings } from './RunnerQuickSettings';
import { SingleEntryQuickSettings } from './SingleEntryQuickSettings';
import type { RunnerInstallation } from './runnerInstallation';
import type { SingleEntry } from './singleEntry';
import { SingleEntryComposer } from './SingleEntryComposer';
import { HubActivity } from './HubActivity';
import { WorkCompletionUrlSettings } from './WorkCompletionUrlSettings';
import type { WorkCompletionTrigger } from './workCompletionUrl';

export function Workspace({ runner, session, installation, entry, onSelectRunner, hubLog,
  fileDropActive = false, fileDropUnavailable = false, failureActions, recover, completionUrl }: {
  runner?: RunnerView; session?: RunnerSession;
  installation: RunnerInstallation | null;
  entry: SingleEntry; onSelectRunner: (id: string) => void;
  hubLog: HubLog;
  fileDropActive?: boolean; fileDropUnavailable?: boolean;
  failureActions?: FailureActions;
  recover?: () => void;
  completionUrl?: {
    lastTrigger: WorkCompletionTrigger;
    saveTrigger: (trigger: WorkCompletionTrigger) => void;
    scheduleOpenPage: <T>(open: () => Promise<T>) => Promise<T>;
  };
}) {
  useHubTranslation();
  const singleEntry = !runner;
  const urlOwner = singleEntry ? entry : session;
  const bookmark = completionUrl && urlOwner
    ? <WorkCompletionUrlSettings owner={urlOwner} {...completionUrl} /> : undefined;
  return <main className={`workspace${fileDropActive ? ' attachment-drop-active' : ''}`} aria-label={singleEntry ? t('workspace.singleLabel') : t('workspace.runnerLabel')}>
    {fileDropActive && <div className="attachment-drop-hint" role="status">
      {t(singleEntry ? 'attachments.dropEntry' : 'attachments.dropRunner')}
    </div>}
    {fileDropUnavailable && <p className="attachment-drop-hint" role="alert">{t('attachments.fallback')}</p>}
    <section className="output" aria-label={t('workspace.outputLabel')}>
      {singleEntry && <HubLogView log={hubLog} bookmark={bookmark} />}
      {session ? <OutputImages.Provider value={{ images: session.control.images }}>
        <RunnerTerminal session={session} failureActions={failureActions} recover={recover}
          bookmark={bookmark} />
      </OutputImages.Provider> : !singleEntry && <div className="empty-workspace">
        <div className="workspace-symbol" aria-hidden="true">›_</div>
        <h2>{t('workspace.connection')}</h2>
        <p>{t('workspace.noStream')}</p>
        <span className="empty-note">{t('workspace.previewDisconnected')}</span>
      </div>}
    </section>
    {session && <div className="workspace-context">
      <RunnerImagePreviews images={session.control.images}
        inline={session.control.snapshot.presentationContent === true} />
    </div>}
    {singleEntry ? <SingleEntryQuickSettings entry={entry} onSelectRunner={onSelectRunner} installationRoot={installation?.root} />
      : session?.pendingProduct ? <div className="composer-note" role="status">
        {session.pendingProduct.product} · {t(session.quick.initializationFailed || session.view.status === 'failed'
          || session.view.status === 'exited' || session.control.snapshot.state === 'disconnected'
          ? 'quick.productFailed' : 'quick.productStarting')}
      </div> : session && <RunnerQuickSettings key={session.control.sessionId ?? session.view.id} session={session} />}
    {session ? <RunnerComposer session={session} /> : singleEntry ? <SingleEntryComposer entry={entry}
      location={installation?.root} onSelectRunner={onSelectRunner} /> : <section className="composer-area" aria-label={t('composer.label')}>
        <div className="composer"><textarea aria-label={t('composer.runnerInstructions')} disabled rows={3} />
        </div><p className="composer-note">{t('workspace.attachmentsUnavailable')}</p></section>}
    <HubActivity config={session?.control.config} settlement={session?.control.settlementActivity}
      entryStatus={singleEntry ? entry.detail : undefined}
      changeActive={!!(session?.quick.changeActive || session?.quick.confirmation.interactionBusy || session?.quick.restoration.active)} />
  </main>;
}
