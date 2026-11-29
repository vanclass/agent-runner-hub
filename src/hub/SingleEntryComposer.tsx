import { useHubTranslation, t } from './i18n';
import type { SingleEntry } from './singleEntry';
import { ComposerAttachments } from './ComposerAttachments';
import { ComposerPresentation } from './ComposerPresentation';
import { InstructionTextarea } from './InstructionTextarea';
import { entryAttachmentsDisabled } from './hubFileDrop';

export function SingleEntryComposer({ entry, location, onSelectRunner }: {
  entry: SingleEntry; location?: string; onSelectRunner: (id: string) => void;
}) {
  return <ComposerPresentation text={entry.draft} compact={entry.composerCompact}>
    <ComposerAttachments selection={entry.attachments} disabled={entryAttachmentsDisabled(entry)}>
      <InstructionTextarea aria-label={t(entry.defaults.runMode === 'issue-run' ? 'brief.input' : 'entry.instructions')} rows={3} value={entry.draft} disabled={!entry.editable}
        history={entry.instructionHistory} edit={value => entry.setDraft(value)}
        submit={briefRun => {
          if (!briefRun || entry.defaults.runMode === 'issue-run') void entry.submit(location, onSelectRunner, briefRun);
        }}
        placeholder={t('entry.placeholder')} />
    </ComposerAttachments>
  </ComposerPresentation>;
}
