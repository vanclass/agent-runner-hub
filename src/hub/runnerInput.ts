import type { Terminal } from '@xterm/xterm';

const pasteStart = '\x1b[200~';
const pasteEnd = '\x1b[201~';
// Allow the tab and line separators in plain-text paste.
const terminalControls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;

function allowsTextKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.metaKey) return false;
  if ((event.ctrlKey || event.altKey) && !event.getModifierState('AltGraph')) return false;
  return event.keyCode === 229 || event.key === 'Process' || event.key === 'Dead'
    || event.key === 'AltGraph' || /^[^\p{Cc}]$/u.test(event.key);
}

function win32Text(text: string) {
  let records = '';
  // Win32 input records carry UTF-16 code units. xterm normalizes paste LF to CR.
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    records += unit === 10 || unit === 13 ? '\x1b[13;0;13;1;16;1_' : `\x1b[0;0;${unit};1;0;1_`;
  }
  return records;
}

export class RunnerInput {
  win32 = false;
  private readonly disposables;
  constructor(private readonly terminal: Terminal, send: (text: string) => void, changed: () => void) {
    // xterm 6's public onData merges user bytes and parser replies.
    // Keep the origin flag so protocol-shaped paste cannot be accepted as a reply.
    const core = (terminal as unknown as { _core: { coreService: {
      triggerDataEvent: (data: string, wasUserInput?: boolean) => void;
    } } })._core.coreService;
    const original = core.triggerDataEvent;
    core.triggerDataEvent = (data, wasUserInput = false) => {
      if (wasUserInput) {
        const bracketed = terminal.modes.bracketedPasteMode && !terminal.options.ignoreBracketedPasteMode
          && data.startsWith(pasteStart) && data.endsWith(pasteEnd);
        const text = bracketed ? data.slice(pasteStart.length, -pasteEnd.length) : data;
        if (!text || terminalControls.test(text)) return;
        send(this.win32 ? win32Text(text.replace(/\r\n/g, '\n')) : data);
      } else {
        send(data);
      }
      original.call(core, data, wasUserInput);
    };
    this.disposables = [
      { dispose: () => { core.triggerDataEvent = original; } },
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
        send(`\x1b[?9001;${this.win32 ? 1 : 2}$y`);
        return true;
      }),
    ];
    terminal.attachCustomKeyEventHandler(allowsTextKey);
  }
  get canSubmit() { return this.win32 || this.terminal.modes.bracketedPasteMode; }
  dispose() { this.disposables.forEach(value => value.dispose()); }
}
