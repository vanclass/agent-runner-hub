import { useHubTranslation, t } from './i18n';
import { ComposerPresentation } from './ComposerPresentation';
import type { RunnerSession } from './RunnerSessions';
import { ComposerAttachments } from './ComposerAttachments';
import { InstructionTextarea } from './InstructionTextarea';

export function RunnerComposer({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const text = session.view.draft ?? '';
  function foregroundKey(event: KeyboardEvent) {
    if (!session.foregroundInteraction || event.altKey || event.metaKey || event.shiftKey
      || event.getModifierState('AltGraph')) return false;
    if (event.ctrlKey) {
      if (text || event.key.toLowerCase() !== 'c') return false;
      if (!event.repeat) session.input.interruptForeground();
      return true;
    }
    return (event.key === 'Escape' || !text) && session.input.foregroundKey(event.key);
  }
  async function submit(briefRun = false) {
    if (briefRun && (session.control.snapshot.observation?.run_mode ?? session.requestedRunMode) !== 'issue-run') return;
    try { await session.submit(briefRun); }
    catch { /* The session publishes delivery failures to the Hub log. */ }
  }
  return <ComposerPresentation text={text} compact={session.composerCompact} className="runner-composer">
    <ComposerAttachments selection={session.references} disabled={!session.canCompose} draftEmpty={!text}
      restoreDraft={session.failedDrafts.pending ? () => session.restoreFailedDraft() : undefined}>
      {readClipboardText => <InstructionTextarea readClipboardText={readClipboardText}
        key={session.view.id} aria-label={t(session.requestedRunMode === 'issue-run' ? 'brief.input' : 'composer.runnerInstructions')} value={text} rows={3}
        disabled={!session.canCompose}
        history={session.instructionHistory} edit={value => session.setDraft(value)}
        terminalKey={foregroundKey}
        submit={briefRun => void submit(briefRun)}
        placeholder={t('composer.placeholder')} />}
    </ComposerAttachments>
  </ComposerPresentation>;
}
