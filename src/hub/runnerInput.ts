import type { Terminal } from '@xterm/xterm';
import { HubError, msg } from './i18n';
import type { RunnerControl } from './runnerControl';
import type { RunnerReferenceSelection } from './referenceSelection';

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

export function foregroundInteraction(control: Pick<RunnerControl,
  'observationFresh' | 'snapshot' | 'config' | 'work' | 'taskTabActionPending' | 'recovery'>,
  references: Pick<RunnerReferenceSelection, 'results'>) {
  return control.observationFresh && !!control.snapshot.observation?.attention.foreground_interaction_active
    || control.recovery.pendingInteraction !== undefined
    || control.config.progress?.state === 'pending-interaction'
    || control.work.progress?.state === 'pending-interaction'
    || control.snapshot.results.some(r => r.state === 'pending-interaction')
    || control.taskTabActionPending && control.snapshot.features?.results.some(r =>
      r.operation === 'workload.settle' && r.state === 'pending-interaction')
    || references.results.some(r => r.state === 'pending-interaction');
}

export class RunnerInput {
  win32 = false;
  private readonly disposables;

  constructor(private readonly terminal: Terminal, private readonly write: (bytes: Uint8Array) => void, changed: () => void,
    private readonly failed: (reason: unknown) => void) {
    // xterm 6 disables both user bytes and replies with disableStdin.
    // Route only terminal-generated replies before that gate.
    const core = (terminal as unknown as { _core: { coreService: {
      triggerDataEvent: (data: string, wasUserInput?: boolean) => void;
    } } })._core.coreService;
    const original = core.triggerDataEvent;
    core.triggerDataEvent = (data, wasUserInput = false) => {
      if (!wasUserInput) this.sendTerminal(data);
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
        this.sendTerminal(`\x1b[?9001;${this.win32 ? 1 : 2}$y`);
        return true;
      }),
    ];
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

  interruptForeground() {
    this.sendTerminal(this.encodeKeys(interrupt));
  }

  foregroundKey(key: string) {
    const directions: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D' };
    const actions: Record<string, string> = { Tab: '\t', Backspace: '\x7f', Delete: '\x1b[3~',
      Home: '\x1b[H', End: '\x1b[F', PageUp: '\x1b[5~', PageDown: '\x1b[6~', Escape: escape };
    const direction = directions[key];
    const data = direction
      ? escape + (this.terminal.modes.applicationCursorKeysMode ? 'O' : '[') + direction
      : actions[key];
    if (!data) return false;
    this.sendTerminal(this.encodeKeys(data));
    return true;
  }

  private send(data: string) { this.write(new TextEncoder().encode(data)); }

  private sendTerminal(data: string) {
    try { this.send(data); }
    catch (reason) { this.failed(reason); }
  }

  get canSubmit() { return this.win32 || this.terminal.modes.bracketedPasteMode; }
  dispose() { this.disposables.forEach(value => value.dispose()); }
}
