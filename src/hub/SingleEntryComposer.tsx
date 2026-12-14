import { useHubTranslation, t } from './i18n';
import { rolePresentation } from './RunnerComposer';
import type { SingleEntry } from './singleEntry';
import { ComposerAttachments } from './ComposerAttachments';
import { ComposerPresentation } from './ComposerPresentation';
import { InstructionTextarea } from './InstructionTextarea';

export function SingleEntryComposer({ entry, location, onSelectRunner }: {
  entry: SingleEntry; location?: string; onSelectRunner: (id: string) => void;
}) {
  useHubTranslation();
  const { report, hint, action } = rolePresentation(entry.role);
  return <ComposerPresentation text={entry.draft} compact={entry.composerCompact}>
    {action && <button type="button" className="role-handoff" disabled={entry.role?.enabled === false}
      onClick={() => void entry.handoff(location, onSelectRunner)}>{t(action)}</button>}
    <ComposerAttachments selection={entry.attachments} disabled={false} draftEmpty={!entry.draft}
      restoreDraft={entry.failedDrafts.pending ? () => entry.restoreFailedDraft() : undefined}>
      {readClipboardText => <InstructionTextarea readClipboardText={readClipboardText}
        aria-label={t(entry.defaults.runMode === 'issue-run' ? 'brief.input' : 'entry.instructions')} rows={3} value={entry.draft}
        history={entry.instructionHistory} edit={value => entry.setDraft(value)}
        submit={briefRun => {
          if (!briefRun || entry.defaults.runMode === 'issue-run') void entry.submit(location, onSelectRunner, briefRun);
        }}
        disabled={!!report} placeholder={t(hint ?? 'entry.placeholder')} />}
    </ComposerAttachments>
  </ComposerPresentation>;
}
