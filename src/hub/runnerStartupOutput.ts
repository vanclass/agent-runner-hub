import { i18n, msg } from './i18n';
import type { RunnerView } from './model';
import type { IMarker } from '@xterm/xterm';
import type { PtyProvenance } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import type { RunnerTerminalPresentation } from './RunnerTerminalPresentation';

const newline = 0x0a;
const objectStart = 0x7b;
const escape = 0x1b;
const csiStart = 0x5b;
const candidateLimit = 8192;
const provenancePrefix = new TextEncoder().encode('\x1b]6975;');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type CacheWait = { elapsedMs?: number };

export function startupProgress(wait: CacheWait | undefined, status: RunnerView['status'], connecting: boolean) {
  if (wait) return msg('lifecycle.startupCacheWait', { elapsed: wait.elapsedMs === undefined ? undefined
    : msg('lifecycle.startupCacheElapsed', { seconds: new Intl.NumberFormat(i18n.language).format(wait.elapsedMs / 1000) }) });
  if (status === 'starting') return msg('lifecycle.starting');
  if (status === 'running' && connecting) return msg('lifecycle.connecting');
}

function recognize(line: Uint8Array): CacheWait | undefined {
  try {
    const event = JSON.parse(decoder.decode(line));
    if (event?.event !== 'runner_generation_cache_waiting' || event.operation !== 'acquire cache lock') return;
    const elapsed = event.elapsed_wait_ms;
    return { elapsedMs: typeof elapsed === 'number' && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined };
  } catch {
    return undefined;
  }
}

export class RunnerStartupOutput {
  private readonly candidate = new Uint8Array(candidateLimit);
  private length = 0;
  private lineStart = true;
  private controlPrefix: 'text' | 'escape' | 'csi' = 'text';
  private provenanceOffset = 0;
  private framed = false;

  private leadingControls(bytes: Uint8Array) {
    // ConPTY can send startup queries and cursor positioning before the first
    // printed line. Forward those controls without losing the text boundary.
    let offset = 0;
    for (const byte of bytes) {
      if (this.controlPrefix === 'text' && byte === escape) this.controlPrefix = 'escape';
      else if (this.controlPrefix === 'escape' && byte === csiStart) this.controlPrefix = 'csi';
      else if (this.controlPrefix === 'csi' && byte >= 0x20 && byte <= 0x3f) {
        // CSI parameter or intermediate byte.
      } else if (this.controlPrefix === 'csi' && byte >= 0x40 && byte <= 0x7e) this.controlPrefix = 'text';
      else break;
      offset++;
    }
    return offset;
  }

  private observeForwarded(bytes: Uint8Array) {
    if (bytes.length) this.lineStart = bytes[bytes.length - 1] === newline;
    if (this.framed) return;
    for (const byte of bytes) {
      this.provenanceOffset = byte === provenancePrefix[this.provenanceOffset] ? this.provenanceOffset + 1
        : byte === provenancePrefix[0] ? 1 : 0;
      // The controlled writer can place multiline output inside provenance frames.
      // Leave that stream to the existing xterm provenance owner.
      if (this.provenanceOffset === provenancePrefix.length) {
        this.framed = true;
        break;
      }
    }
  }

  flush() {
    const pending = this.candidate.slice(0, this.length);
    this.length = 0;
    this.observeForwarded(pending);
    return pending;
  }

  push(bytes: Uint8Array): { output: Uint8Array; wait?: CacheWait } {
    if (this.framed) return { output: bytes };
    const retained = this.length;
    const output: Uint8Array[] = [];
    let wait: CacheWait | undefined;
    const forward = (part: Uint8Array) => {
      if (part.length) output.push(part);
      this.observeForwarded(part);
    };
    for (let start = 0; start < bytes.length;) {
      const lf = bytes.indexOf(newline, start);
      const end = lf === -1 ? bytes.length : lf + 1;
      let part = bytes.subarray(start, end);
      start = end;
      if (!this.framed && !this.length && this.lineStart) {
        const controls = this.leadingControls(part);
        if (controls) {
          forward(part.subarray(0, controls));
          this.lineStart = true;
          part = part.subarray(controls);
          if (!part.length) continue;
        }
      }
      if (!this.framed && (this.length > 0
        || this.lineStart && this.controlPrefix === 'text' && part[0] === objectStart)
        && this.length + part.length <= candidateLimit) {
        this.candidate.set(part, this.length);
        this.length += part.length;
        if (lf === -1) {
          // A JSON object needs a quoted key. Do not hold ordinary brace
          // progress or a terminal escape until a later line arrives.
          let key = 1;
          while (key < this.length && [9, 13, 32].includes(this.candidate[key])) key++;
          if (part.includes(escape) || key < this.length && this.candidate[key] !== 0x22)
            output.push(this.flush());
          break;
        }
        const match = recognize(this.candidate.subarray(0, this.length));
        if (match) {
          wait = match;
          this.length = 0;
          this.lineStart = true;
        } else {
          const pending = this.flush();
          output.push(pending);
        }
      } else {
        this.controlPrefix = 'text';
        const pending = this.flush();
        if (pending.length) output.push(pending);
        forward(part);
      }
    }
    const size = output.reduce((length, part) => length + part.length, 0);
    if (!retained && size === bytes.length) return { output: bytes, wait };
    if (output.length === 1) return { output: output[0], wait };
    const joined = new Uint8Array(size);
    let offset = 0;
    for (const part of output) {
      joined.set(part, offset);
      offset += part.length;
    }
    return { output: joined, wait };
  }
}

export class RunnerProcessOutput {
  private readonly startupOutput = new RunnerStartupOutput();
  private startupWaitRetired = false;
  private cacheWait?: CacheWait;
  private pendingPtyProvenance?: PtyProvenance;
  private processOutputStart?: IMarker;

  constructor(private readonly presentation: Pick<RunnerTerminalPresentation, 'terminal' | 'admitStream' | 'beginReplacementOutput' | 'write'>,
    private replacementOutputPending: boolean,
    private readonly isDisposed: () => boolean,
    private readonly parsedBatch: () => void,
    private readonly waitChanged: () => void) {}

  get startupCacheWait() { return this.cacheWait; }
  get startLine() { return this.processOutputStart?.line; }

  receive(bytes: Uint8Array, consumed: () => void, provenance?: PtyProvenance) {
    if (this.isDisposed()) { consumed(); return; }
    // Native binds the stream on the first chunk, even if the parser consumes it.
    if (provenance) {
      const admission = this.presentation.admitStream(provenance.streamId);
      if (admission === 'retired') { consumed(); return; }
      if (admission === 'new') this.pendingPtyProvenance = provenance;
    }
    const { output, wait } = this.startupOutput.push(bytes);
    if (output.length) this.writeProcessOutput(output, consumed);
    // Advance only this subscriber when the bootstrap filter consumed the entire batch.
    else consumed();
    if (wait && !this.startupWaitRetired && (!this.cacheWait || this.cacheWait.elapsedMs !== wait.elapsedMs)) {
      this.cacheWait = wait;
      this.waitChanged();
    }
  }

  private writeProcessOutput(bytes: Uint8Array, consumed?: () => void) {
    if (this.replacementOutputPending) {
      this.replacementOutputPending = false;
      this.presentation.beginReplacementOutput(() => {
        if (!this.isDisposed()) this.processOutputStart = this.presentation.terminal.registerMarker(0);
      });
    }
    const provenance = this.pendingPtyProvenance;
    this.pendingPtyProvenance = undefined;
    this.presentation.write(bytes, () => {
      if (!this.isDisposed()) this.parsedBatch();
      consumed?.();
    }, provenance);
  }
  retireWait(flush = false) {
    this.startupWaitRetired = true;
    this.cacheWait = undefined;
    if (flush) {
      const pending = this.startupOutput.flush();
      if (pending.length) this.writeProcessOutput(pending);
    }
  }
  dispose() { this.processOutputStart?.dispose(); }
}
