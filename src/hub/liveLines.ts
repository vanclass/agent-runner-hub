// Absolute chunk boundaries keep each row under the same React parent as the
// screen advances. A fork shares complete groups, copying only the edges
// where scrollback can retire cells or the parser can append output.
export const chunkSize = 32;
export const groupSize = chunkSize * chunkSize;
export type LineGroup = { start: number; chunks: string[][] };

export class LiveLines {
  constructor(readonly groups: LineGroup[] = [{ start: 0, chunks: [['']] }],
    public first = 0, public length = 1) {}

  fork() {
    const groups = this.groups.slice();
    const { start, chunks } = groups.at(-1)!;
    const copy = chunks.slice();
    copy[copy.length - 1] = chunks.at(-1)!.slice();
    groups[groups.length - 1] = { start, chunks: copy };
    return new LiveLines(groups, this.first, this.length);
  }

  at(index: number) {
    const absolute = this.first + index;
    const group = this.groups[Math.floor(absolute / groupSize) - Math.floor(this.first / groupSize)];
    const chunk = group.chunks[Math.floor((absolute - group.start) / chunkSize)];
    return chunk[absolute % chunkSize];
  }

  append(text: string, hard: boolean) {
    const index = this.first + this.length;
    let group = this.groups.at(-1)!;
    if (hard) {
      if (index % groupSize === 0) {
        group = { start: index, chunks: [] };
        this.groups.push(group);
      }
      if (index % chunkSize === 0) group.chunks.push([]);
      group.chunks.at(-1)!.push(text);
      this.length++;
    } else if (text) {
      const chunk = group.chunks.at(-1)!;
      chunk[chunk.length - 1] += text;
    }
  }

  trim(hard: boolean, length: number) {
    if (hard) {
      this.length--;
      this.first++;
      if (this.first % groupSize === 0) this.groups.shift();
    }
    const { start, chunks } = this.groups[0];
    const next = this.first - this.first % chunkSize;
    const copy = chunks.slice(next === start ? 0 : 1);
    const offset = this.first % chunkSize;
    copy[0] = copy[0].slice();
    if (hard && offset) copy[0][offset - 1] = '';
    copy[0][offset] = copy[0][offset].slice(length);
    this.groups[0] = { start: next, chunks: copy };
  }
}
