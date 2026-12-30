// 모든 Runner 탭이 공유하는 인코딩 데이터 한도입니다.
// 높이면 재조회가 줄고 메모리 사용량이 늘며, 낮추면 더 자주 비웁니다.
const budget = 256 * 1024 * 1024;
const resident = new Set<Preview>();
let encoded = 0;

export type PreviewUse = 'inactive' | 'offscreen' | 'required';

// One pass per priority in least-recently-used order. A retired placement
// has no authenticated read path. Keep those last copies within the budget,
// allowing only actual presentation to temporarily exceed it.
export function trimPreviews() {
  if (encoded <= budget) return;
  for (const priority of ['inactive', 'offscreen'] as const) {
    for (const entry of resident) {
      if (entry.use === priority) entry.evict();
      if (encoded <= budget) return;
    }
  }
  let retained = 0;
  for (const entry of resident) if (!entry.live) retained += entry.size;
  if (retained <= budget) return;
  for (const entry of resident) {
    if (entry.live || entry.use === 'required') continue;
    retained -= entry.size;
    entry.evict();
    if (retained <= budget) return;
  }
}

// Identity belongs to the verified inventory resource, never to a hash
// or image ID shared between connections.
export class Preview {
  private blob?: Blob;
  private pins = 0;
  url?: string;

  constructor(public live: (() => PreviewUse) | undefined, private readonly evicted: () => void) {}

  get data() { return this.blob; }
  get size() { return this.blob?.size ?? 0; }
  get pinned() { return this.pins > 0; }
  get use() { return this.pinned ? 'required' : this.live?.(); }

  touch() {
    if (!this.blob) return false;
    const created = !this.url;
    this.url ??= URL.createObjectURL(this.blob);
    resident.delete(this);
    resident.add(this);
    return created;
  }

  pin() {
    this.pins++;
    this.touch();
    return () => {
      this.pins--;
      trimPreviews();
    };
  }

  publish(blob: Blob) {
    const url = URL.createObjectURL(blob);
    this.release();
    this.blob = blob;
    this.url = url;
    encoded += blob.size;
    resident.add(this);
    trimPreviews();
  }

  revoke() {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = undefined;
  }

  release() {
    this.revoke();
    if (resident.delete(this)) encoded -= this.size;
    this.blob = undefined;
  }

  evict() {
    this.release();
    this.evicted();
  }
}
