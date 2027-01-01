import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import { t } from './i18n';
import type { InstructionHistory } from './instructionHistory';
import { instructionKey } from './instructionKey';

type Props = Omit<ComponentPropsWithoutRef<'textarea'>, 'value' | 'onChange'> & {
  value: string;
  history: InstructionHistory;
  attachments?: import('./referenceSelection').RunnerReferenceSelection;
  edit: (value: string) => void;
  submit: (run: boolean) => void;
  readClipboardText: () => Promise<string | undefined>;
  terminalKey?: (event: KeyboardEvent) => boolean;
};

export function InstructionTextarea({ history, value, edit, submit, readClipboardText, terminalKey, attachments, ...props }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const unavailable = props.disabled || props.readOnly;
  useLayoutEffect(() => () => history.finishComposition(), [history]);

  async function paste() {
    const target = input.current;
    if (!target || unavailable || history.composing || document.querySelector('dialog[open]')) return;
    target.focus({ preventScroll: true });
    const { value: before, selectionStart, selectionEnd } = target;
    const text = await readClipboardText();
    if (!text || input.current !== target || document.activeElement !== target || target.disabled
      || target.readOnly || history.composing || document.querySelector('dialog[open]')
      || target.value !== before || target.selectionStart !== selectionStart || target.selectionEnd !== selectionEnd) return;
    target.setRangeText(text.replace(/\r\n?/g, '\n'), selectionStart, selectionEnd, 'end');
    history.record(before, target.value);
    edit(target.value);
  }

  return <div className="instruction-editor">
    <textarea {...props} ref={input} data-instruction="true" value={value}
      onChange={event => {
        const next = event.currentTarget.value;
        history.record(value, next);
        edit(next);
      }}
      onCompositionStart={() => history.beginComposition(value)}
      onCompositionEnd={event => {
        if (!history.composing) return;
        const next = event.currentTarget.value;
        history.finishComposition(next);
        if (next !== value) edit(next);
      }}
      onBlur={() => history.finishComposition()}
      onKeyDown={event => {
        if (unavailable || history.composing || event.defaultPrevented
          || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
          || event.currentTarget !== document.activeElement || document.querySelector('dialog[open]')) return;
        instructionKey(event, submit, action => {
          const next = history.move(action, value);
          if (next !== undefined) edit(next);
        });
        if (!event.defaultPrevented && terminalKey?.(event.nativeEvent))
          event.preventDefault();
      }} />
    <div className="instruction-actions" onMouseDown={event => {
      if (event.button === 0) event.preventDefault();
    }}>
      <button type="button" title={t('composer.paste')} aria-label={t('composer.paste')}
        disabled={unavailable} onClick={() => void paste()}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3" />
          <rect x="9" y="2" width="6" height="6" rx="2" />
          <path d="M8 15h8m-3-3 3 3-3 3" />
        </svg>
      </button>
      {attachments && <>
        <button type="button" title={t('attachments.chooseFiles')} aria-label={t('attachments.chooseFiles')}
          disabled={unavailable || !attachments.available} onClick={() => void attachments.choose(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11 11 20a6 6 0 0 1-8-9l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 0 1-3-3l8-8" /></svg>
        </button>
        <button type="button" title={t('attachments.chooseFolder')} aria-label={t('attachments.chooseFolder')}
          disabled={unavailable || !attachments.available} onClick={() => void attachments.choose(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" /></svg>
        </button>
      </>}
      <button type="button" className="instruction-send" title={t('composer.send')} aria-label={t('composer.send')}
        disabled={unavailable} onClick={() => {
          if (!history.composing && !document.querySelector('dialog[open]')) submit(false);
        }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
      </button>
    </div>
  </div>;
}
