// This observer qualifies a small, append-only VT subset. The original bytes
// always go to xterm. Its parser must independently acknowledge every boundary.
const prefix = '\x1b]6975;';
const st = '\x1b\\';
const maxWitnessLength = 64 * 1024;
const frameControl = /[\x07\x18\x1a\x1b]/;
const sgr = /\x1b\[[0-9:;]*m/g;

export type PtyExtentWitness = {
  body: string;
  token: symbol;
  previous?: symbol;
  hardLines: number;
  splitTerminator: boolean;
};

function hardLines(payload: string | undefined) {
  if (!payload) return 0;
  const plain = payload.replace(sgr, '');
  if (!plain.endsWith('\r\n') || /[\x00-\x1f\x7f-\x9f\ufffd]/.test(plain.replaceAll('\r\n', ''))) return 0;
  return plain.split('\r\n').length - 1;
}

export class RunnerPtyExtents {
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  private tail = '';
  private payload?: string;
  private last?: symbol;
  private awaitingSlash = false;

  private append(text: string) {
    if (this.payload === undefined) return;
    this.payload = this.payload.length + text.length <= maxWitnessLength
      ? this.payload + text : undefined;
  }

  scan(bytes: Uint8Array) {
    let text = this.tail + this.decoder.decode(bytes, { stream: true });
    this.tail = '';
    const previousTerminated = this.awaitingSlash ? bytes[0] === 0x5c : undefined;
    this.awaitingSlash = false;
    if (previousTerminated) text = text.slice(1);
    else if (previousTerminated === false) { this.last = undefined; this.payload = undefined; }
    const frames: PtyExtentWitness[] = [];
    while (text) {
      const start = text.indexOf(prefix);
      if (start < 0) {
        const escape = text.lastIndexOf('\x1b');
        if (escape >= 0 && prefix.startsWith(text.slice(escape))) {
          this.tail = text.slice(escape);
          text = text.slice(0, escape);
        }
        this.append(text);
        break;
      }
      this.append(text.slice(0, start));
      text = text.slice(start + prefix.length);
      const control = text.search(frameControl);
      if (control < 0) {
        if (text.length <= maxWitnessLength) this.tail = prefix + text;
        else { this.last = undefined; this.payload = undefined; }
        break;
      }
      // xterm calls the OSC handler on ESC, even when ST's backslash arrives
      // in the next write. Match that callback and attest the backslash separately.
      const splitTerminator = control === text.length - 1 && text[control] === '\x1b';
      if (!(splitTerminator || text.startsWith(st, control)) || control > maxWitnessLength) {
        this.last = undefined;
        this.payload = undefined;
        text = text.slice(control + (text[control] === '\x1b' ? 0 : 1));
        continue;
      }
      const token = Symbol();
      frames.push({ body: text.slice(0, control), token, previous: this.last,
        hardLines: hardLines(this.payload), splitTerminator });
      this.awaitingSlash = splitTerminator;
      this.last = token;
      this.payload = '';
      text = text.slice(control + st.length);
    }
    return { frames, previousTerminated };
  }
}
