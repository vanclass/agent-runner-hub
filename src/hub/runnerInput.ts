import type { Terminal } from '@xterm/xterm';
import { HubError, msg } from './i18n';

const pasteStart = '\x1b[200~';
const pasteEnd = '\x1b[201~';
// Allow the tab and line separators in plain-text paste.
const terminalControls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const escape = '\x1b';
const enter = '\r';
const interrupt = '\x03';

function win32Key(key: number, unit: number, modifiers = 0) {
  return `\x1b[${key};0;${unit};1;${modifiers};1_`;
}

function win32Text(text: string) {
  let records = '';
  // Win32 input records carry UTF-16 code units.
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    records += win32Key(0, unit);
  }
  return records;
}

export class RunnerInput {
  win32 = false;
  private readonly disposables;
  private pasting = false;
  private textareaBound = false;

  constructor(private readonly terminal: Terminal, private readonly send: (text: string) => void, changed: () => void,
    handleLogKey: (event: KeyboardEvent) => boolean, jumpToLatest: () => void,
    private readonly failed: (reason: unknown) => void) {
    // xterm 6's public onData merges user bytes and parser replies.
    // Keep the origin flag so protocol-shaped paste cannot be accepted as a reply.
    const core = (terminal as unknown as { _core: { coreService: {
      triggerDataEvent: (data: string, wasUserInput?: boolean) => void;
    } } })._core.coreService;
    const original = core.triggerDataEvent;
    core.triggerDataEvent = (data, wasUserInput = false) => {
      if (wasUserInput) {
        const bracketed = this.pasting && terminal.modes.bracketedPasteMode && !terminal.options.ignoreBracketedPasteMode
          && data.startsWith(pasteStart) && data.endsWith(pasteEnd);
        const text = bracketed ? data.slice(pasteStart.length, -pasteEnd.length) : data;
        if (this.pasting) {
          if (text && !terminalControls.test(text)) this.sendTerminal(this.win32 && !bracketed
            ? win32Text(text) : data);
        } else {
          this.sendTerminal(this.encodeKeys(data));
        }
      } else {
        this.sendTerminal(data);
      }
      original.call(core, data, wasUserInput);
    };
    this.disposables = [
      { dispose: () => { core.triggerDataEvent = original; } },
      terminal.onKey(({ key, domEvent }) => {
        if (key === enter && domEvent.key === 'Enter' && !domEvent.shiftKey && !domEvent.ctrlKey
          && !domEvent.altKey && !domEvent.metaKey && !domEvent.isComposing && domEvent.keyCode !== 229)
          jumpToLatest();
      }),
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, params => {
        if (params.includes(9001)) { this.win32 = true; changed(); }
        return params.length === 1 && params[0] === 9001;
      }),
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, params => {
        if (params.includes(9001)) { this.win32 = false; changed(); }
        return params.length === 1 && params[0] === 9001;
      }),
      terminal.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, params => {
        if (params[0] !== 9001) return false;
        this.sendTerminal(`\x1b[?9001;${this.win32 ? 1 : 2}$y`);
        return true;
      }),
    ];
    terminal.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && !event.defaultPrevented && handleLogKey(event)) {
        event.preventDefault();
        return false;
      }
      return !event.defaultPrevented;
    });
  }

  private encodeKeys(data: string) {
    if (!this.win32) return data;
    if (data === escape) return win32Key(27, 27);
    if (data === enter) return win32Key(13, 13);
    if (data === interrupt) return win32Key(67, 3, 8);
    return terminalControls.test(data) || data === '\t' ? data : win32Text(data);
  }

  submitForeground(text: string) {
    // A single code point can act as a terminal shortcut. A second Enter
    // would be another action against whatever surface the shortcut opens.
    if (!text || /^[^\p{Cc}]$/u.test(text))
      return this.send(this.encodeKeys(text || enter));
    if (terminalControls.test(text) || !this.terminal.modes.bracketedPasteMode)
      throw new HubError(msg('runtime.session.framingUnavailable'));
    // In foreground mode, Runner may ignore pastes on non-text surfaces.
    // Only a separate empty Enter may then accept the current selection.
    this.send(pasteStart + text + pasteEnd);
  }

  foregroundKey(event: KeyboardEvent) {
    const directions: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D' };
    const actions: Record<string, string> = { Tab: '\t', Backspace: '\x7f', Delete: '\x1b[3~',
      Home: '\x1b[H', End: '\x1b[F', PageUp: '\x1b[5~', PageDown: '\x1b[6~' };
    const direction = directions[event.key];
    const ctrlC = event.ctrlKey && event.key.toLowerCase() === 'c';
    if (event.altKey || event.metaKey || event.shiftKey || event.ctrlKey && !ctrlC) return false;
    const data = ctrlC ? interrupt : event.key === 'Escape' ? escape
      : direction ? escape + (this.terminal.modes.applicationCursorKeysMode ? 'O' : '[') + direction
      : actions[event.key];
    if (!data) return false;
    this.sendTerminal(this.encodeKeys(data));
    return true;
  }

  private sendTerminal(data: string) {
    try { this.send(data); }
    catch (reason) { this.failed(reason); }
  }

  bindTextarea() {
    const { element, textarea } = this.terminal;
    if (this.textareaBound || !element || !textarea) return;
    this.textareaBound = true;
    const beforeinput = (event: InputEvent) => {
      if (!event.isComposing && /^(delete|history|insert(LineBreak|Paragraph))/.test(event.inputType))
        event.preventDefault();
    };
    const input = (event: Event) => {
      if (event.target === textarea && event instanceof InputEvent && !event.isComposing
        && event.data && terminalControls.test(event.data))
        event.stopPropagation();
    };
    // xterm takes its composition start offset from the helper value's length.
    const compositionstart = () => { textarea.setSelectionRange(textarea.value.length, textarea.value.length); };
    const paste = (event: ClipboardEvent) => {
      event.stopPropagation();
      if (event.defaultPrevented || !event.clipboardData) return;
      event.preventDefault();
      this.pasting = true;
      try { this.terminal.paste(event.clipboardData.getData('text/plain')); }
      finally { this.pasting = false; }
    };
    textarea.addEventListener('beforeinput', beforeinput);
    textarea.addEventListener('compositionstart', compositionstart, true);
    // Capture on the parent, before xterm's input listener on the textarea.
    element.addEventListener('input', input, true);
    element.addEventListener('paste', paste, true);
    this.disposables.push({ dispose: () => {
      textarea.removeEventListener('beforeinput', beforeinput);
      textarea.removeEventListener('compositionstart', compositionstart, true);
      element.removeEventListener('input', input, true);
      element.removeEventListener('paste', paste, true);
    } });
  }
  get canSubmit() { return this.win32 || this.terminal.modes.bracketedPasteMode; }
  dispose() { this.disposables.forEach(value => value.dispose()); }
}
