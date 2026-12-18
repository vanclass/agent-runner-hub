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
  const { report, hint } = rolePresentation(entry.role);
  return <ComposerPresentation text={entry.draft} compact={entry.composerCompact}>
    <ComposerAttachments selection={entry.attachments} disabled={false} draftEmpty={!entry.draft}
      rejection={entry.failedDrafts.rejection}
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
