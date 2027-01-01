import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useHubTranslation, t } from './i18n';
import { ComposerPresentation } from './ComposerPresentation';
import type { RunnerSession } from './RunnerSession';
import { ComposerAttachments } from './ComposerAttachments';
import { InstructionTextarea } from './InstructionTextarea';
import { InstructionHistory } from './instructionHistory';

export function rolePresentation(role: RunnerSession['roles']['committed']) {
  const report = role?.handoff && !role.dialogue && !role.specialist;
  const hint = report ? 'quick.reportHint' : role?.specialist
    ? role.dialogue ? 'quick.consultHint' : 'quick.researchHint'
    : role?.dialogue ? 'quick.dialogueHint' : undefined;
  return { report, hint, action: role?.handoff && (report ? 'quick.chooseReport' : 'quick.formalInput') } as const;
}

export function RunnerComposer({ session }: { session: RunnerSession }) {
  useHubTranslation();
  const text = session.view.draft ?? '';
  const { report, hint } = rolePresentation(session.roles.committed);
  const foreground = session.foregroundInteraction;
  const { observation } = session.control.snapshot;
  const scope = observation?.scoped_direct;
  const destination = scope?.scoped_destination;
  const capability = scope ?? observation?.execution;
  const selection = session.references;
  const ready = session.control.observationFresh && (!scope || !!destination);
  const needsSelection = ready && text && !foreground && !text.trimStart().startsWith('/')
    && observation?.execution.work_disposition !== 'dialogue_input' && !session.control.commands.productReady;
  const guidance = !foreground && (session.quick.initializationFailed && session.initializingMode
    ? 'assignment.initializeMode' : session.quick.confirmation.pendingConfigInteraction !== undefined
      ? 'quick.interactionPending' : session.roles.pending || session.quick.confirmation.handoffPending
        ? 'runtime.control.finishPending' : undefined);
  const controls = <>
    {guidance && <div className="composer-destination" role="status">{t(guidance)}</div>}
    {!guidance && needsSelection && (observation?.run_mode === 'design-run' || observation?.run_mode === 'art-run') &&
      <div className="composer-destination" role="status">
        {t(observation.run_mode === 'art-run' ? 'quick.artDraft' : 'quick.designDraft')}
      </div>}
    {scope && <div className="composer-destination" role="status">{destination
      ? t('work.conflictEdit', { id: destination.exec_run_id }) : t('work.scopeUnavailable')}</div>}
    {selection.hasDraft && selection.capable && !foreground &&
      <button type="button" className="register-draft"
        disabled={!ready || !session.canCompose || !selection.available || selection.candidates.every(item => item.referenceId)}
        onClick={() => void selection.registerDraft()}>
        {t(selection.candidates.every(item => item.referenceId) ? 'work.registered' : 'work.register')}
      </button>}
  </>;
  const answering = foreground && (session.control.taskTabActionPending || session.quick.confirmation.handoffPending
    || session.quick.confirmation.hasContinuation || session.quick.confirmation.pendingConfigInteraction !== undefined
    || session.roles.pending || report);
  const previous = useRef(false);
  const waitingForRole = answering && session.roles.pending;
  useLayoutEffect(() => {
    if ((previous.current || answering) && !waitingForRole && document.activeElement === document.body)
      document.querySelector<HTMLTextAreaElement>('.runner-composer textarea[data-instruction]')?.focus();
    previous.current = !!answering;
  }, [answering, waitingForRole]);
  function foregroundKey(event: KeyboardEvent, input = text) {
    if (!session.foregroundInteraction || event.altKey || event.metaKey || event.shiftKey
      || event.getModifierState('AltGraph')) return false;
    if (event.ctrlKey) {
      if (input || event.key.toLowerCase() !== 'c') return false;
      if (!event.repeat) {
        session.input.interruptForeground();
        session.presentation.pages.follow();
      }
      return true;
    }
    if ((event.key !== 'Escape' && input) || !session.input.foregroundKey(event.key)) return false;
    session.presentation.pages.follow();
    return true;
  }
  async function submit(briefRun = false) {
    const workspace = document.activeElement?.closest('main');
    try {
      const field = await session.submit(briefRun);
      if (field && workspace?.isConnected) {
        const trigger = workspace.querySelector<HTMLButtonElement>(`.quick-grid button[name="${field}"]`);
        if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
      }
    }
    catch { /* The session publishes delivery failures to the Hub log. */ }
  }
  return <ComposerPresentation text={text} compact={session.composerCompact} className="runner-composer">
    <ComposerAttachments key={session.control.attachments.draftKey} controls={controls}
      selection={selection} disabled={!session.canCompose}>
      {readClipboardText => answering
        ? <ForegroundReply key={session.view.id} session={session} readClipboardText={readClipboardText} foregroundKey={foregroundKey} />
        : <InstructionTextarea readClipboardText={readClipboardText} attachments={selection}
        key={session.view.id} aria-label={t(session.requestedRunMode === 'issue-run' ? 'brief.input' : 'composer.runnerInstructions')} value={text} rows={3}
        disabled={!session.canCompose || !!report || session.roles.pending || session.quick.confirmation.handoffPending}
        history={session.instructionHistory} edit={value => session.setDraft(value)}
        terminalKey={foregroundKey}
        submit={briefRun => void submit(briefRun)}
        placeholder={t(hint ?? (ready && capability?.active_text_input
          ? capability.active_reference_input ? 'work.steerFiles' : 'work.steer' : 'composer.placeholder'))} />}
    </ComposerAttachments>
  </ComposerPresentation>;
}

function ForegroundReply({ session, readClipboardText, foregroundKey }: { session: RunnerSession;
  readClipboardText: () => Promise<string | undefined>; foregroundKey: (event: KeyboardEvent, input: string) => boolean }) {
  const [text, edit] = useState('');
  const history = useMemo(() => new InstructionHistory(), []);
  return <InstructionTextarea autoFocus aria-label={t('quick.respond')} rows={3} value={text}
    readClipboardText={readClipboardText} disabled={!session.canCompose} history={history} edit={edit}
    terminalKey={event => foregroundKey(event, text)} submit={briefRun => {
      if (briefRun) return;
      if (session.respondForeground(text)) edit('');
    }} />;
}
