const newline = 0x0a;
const objectStart = 0x7b;
const candidateLimit = 8192;
const provenancePrefix = new TextEncoder().encode('\x1b]6975;');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type CacheWait = { elapsedMs?: number };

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
  private provenanceOffset = 0;
  private framed = false;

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

  observeMarked(bytes: Uint8Array) {
    const pending = this.flush();
    this.observeForwarded(bytes);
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
      const part = bytes.subarray(start, end);
      start = end;
      if (!this.framed && (this.length > 0 || this.lineStart && part[0] === objectStart)
        && this.length + part.length <= candidateLimit) {
        this.candidate.set(part, this.length);
        this.length += part.length;
        if (lf === -1) break;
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
