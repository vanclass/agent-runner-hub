import { useHubTranslation, t } from './i18n';
import { ComposerPresentation } from './ComposerPresentation';
import type { RunnerSession } from './RunnerSessions';
import { ComposerAttachments } from './ComposerAttachments';
import { InstructionTextarea } from './InstructionTextarea';
import { runnerAttachmentsDisabled } from './hubFileDrop';

export function RunnerComposer({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const text = session.view.draft ?? '';
  const available = !session.view.closing && !session.recoveringCrash && session.view.status === 'running';
  async function submit(briefRun = false) {
    try { await session.submit(briefRun); }
    catch { /* The session publishes delivery failures to the Hub log. */ }
  }
  return <ComposerPresentation text={text} compact={session.composerCompact} className="runner-composer">
    <ComposerAttachments selection={session.references} disabled={runnerAttachmentsDisabled(session)} draftEmpty={!text}
      restoreDraft={session.failedDrafts.pending ? () => session.restoreFailedDraft() : undefined}>
      <InstructionTextarea key={session.view.id} aria-label={t(session.requestedRunMode === 'issue-run' ? 'brief.input' : 'composer.runnerInstructions')} value={text} rows={3} disabled={!available}
        history={session.instructionHistory} edit={value => session.setDraft(value)}
        submit={briefRun => void submit(briefRun)}
        placeholder={t('composer.placeholder')} />
    </ComposerAttachments>
  </ComposerPresentation>;
}
