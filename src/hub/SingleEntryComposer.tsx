import { useHubTranslation, t } from './i18n';
import { rolePresentation } from './RunnerComposer';
import type { SingleEntry } from './singleEntry';
import { ComposerAttachments } from './ComposerAttachments';
import { ComposerPresentation } from './ComposerPresentation';
import { stageLabels } from './entryRecovery';
import { InstructionTextarea } from './InstructionTextarea';

const partLabels = { available: 'recovery.available', registered: 'recovery.registered',
  held: 'recovery.held', missing: 'recovery.missing' } as const;

export function SingleEntryComposer({ entry, location, onSelectRunner }: {
  entry: SingleEntry; location?: string; onSelectRunner: (id: string) => void;
}) {
  useHubTranslation();
  const { report, hint } = rolePresentation(entry.role);
  const drafts = entry.recovery.entries;
  return <>
    {drafts.length > 0 && <section className="entry-recovery" aria-label={t('recovery.open')}>
      <div>{t('recovery.swap')}</div>
      {drafts.map(draft => <div className="recovery-row" key={draft.ticket}>
        <div>
          <strong>{t(draft.stage ? 'recovery.unsent' : 'recovery.saved', { number: draft.number })}</strong>
          {draft.brief && <> · {t('recovery.brief')}</>}
          {draft.destination && <> · {draft.destination}</>}
          {draft.stage && <> · {t(stageLabels[draft.stage])}</>}
          {draft.completionUrl?.url && <> · {t('recovery.url')}</>}
          {(['available', 'registered', 'held', 'missing'] as const).map(key => draft[key].length > 0 &&
            <div key={key}>{t(partLabels[key], { items: draft[key].join(', ') })}</div>)}
        </div>
        <button disabled={!entry.attachments.available || entry.instructionHistory.composing}
          onClick={event => {
            const editor = event.currentTarget.closest('.workspace')?.querySelector<HTMLTextAreaElement>('textarea[data-instruction]');
            entry.recover(draft.ticket);
            editor?.focus();
          }}>{t(draft.stage ? 'recovery.open' : 'recovery.switch')}</button>
        <button onClick={() => entry.discard(draft.ticket)}>{t('recovery.discard')}</button>
      </div>)}
    </section>}
    <ComposerPresentation text={entry.draft} compact={entry.composerCompact}>
    <ComposerAttachments selection={entry.attachments} disabled={false}>
      {readClipboardText => <InstructionTextarea readClipboardText={readClipboardText}
        aria-label={t(entry.defaults.runMode === 'issue-run' ? 'brief.input' : 'entry.instructions')} rows={3} value={entry.draft}
        history={entry.instructionHistory} edit={value => entry.setDraft(value)}
        submit={briefRun => {
          if (!briefRun || entry.defaults.runMode === 'issue-run') void entry.submit(location, onSelectRunner, briefRun);
        }}
        disabled={!!report} placeholder={t(hint ?? 'entry.placeholder')} />}
    </ComposerAttachments>
    </ComposerPresentation>
  </>;
}
