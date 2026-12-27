import { msg, errorText, HubError, type HubText } from './i18n';
import { selectFiles, selectFolder } from '../../.project-config/managed/web-app-desktop/io/nativeIO';
import { same } from './runnerConfigContract';
import type { AuthenticatedRunnerConnection } from './runnerControlTransport';
import { clipboardMaxBytes, type RunnerAttachments } from './RunnerAttachments';
import { LocalPreviews } from './localPreviews';
import { isVideoAttachment, previewFormat } from './previewCatalog';

export type ReferenceRequest = { operation: 'references.register'; path: string; media_selection?: 'full' }
  | { operation: 'references.list'; offset: number };
export type ReferenceAdmission = { state: 'admitted'; id: number } | { state: 'failure' | 'outcome-unknown'; detail: HubText };
export type Reference = { reference_id: string; display_index: number; display_name: string;
  kind: string; image_detail: string | null; media_kind: string | null };
export type Inventory = { total_count: number; offset: number; next_offset: number | null; references: Reference[] };
export type ReferenceResult = { id: number; operation: string; offset: number;
  state: 'sending' | 'queued' | 'pending-interaction' | 'registered' | 'removed' | 'accepted' | 'rejected' | 'failure' | 'outcome-unknown';
  code?: string | null; registrationStatus?: string | null; reference?: Reference | null; inventory?: Inventory | null;
  detail?: string; diagnostic?: string };
export type ReferenceSnapshot = { capability: { version: number; inventory_page_size: number; image_details: string[] } | null;
  mediaCapability?: { version: number; operations: string[]; media_selections: string[] } | null;
  results: ReferenceResult[] };
type CandidateState = 'capturing' | 'staged' | 'registering' | 'outcome-unknown';
export type Candidate = { key: number; path: string; sessionId?: string; source?: 'clipboard';
  folder?: true; phase: CandidateState; requestId?: number; connection?: AuthenticatedRunnerConnection;
  thumbnail?: string; image?: Blob };

// Selection and previews are process-local. Runner owns committed references.
export class RunnerReferenceSelection {
  candidates: Candidate[] = [];
  staging = false;
  private sequence = 0;
  private picking = 0;
  private disposed = false;
  private registeredCount = 0;
  private submission?: { lease: symbol; pending: boolean };
  readonly previews: LocalPreviews;
  constructor(private owner: RunnerAttachments | undefined, private readonly changed: () => void,
    readonly report: (error: HubText) => void = () => {}) {
    this.previews = new LocalPreviews(changed);
  }
  checkpoint() {
    return this.candidates.map(({ thumbnail, image, ...item }) => ({ ...item, imageData: image && this.images.get(image) }));
  }
  private readonly images = new WeakMap<Blob, string>();
  restore(items: ReturnType<RunnerReferenceSelection['checkpoint']>) {
    for (const { imageData, ...item } of items) {
      const candidate: Candidate = { ...item, key: ++this.sequence };
      if (candidate.sessionId && candidate.sessionId !== this.owner?.sessionId) continue;
      if (candidate.requestId !== undefined || candidate.phase === 'registering') {
        candidate.connection ??= this.owner?.authenticated;
        candidate.phase = 'outcome-unknown';
      }
      if (imageData) {
        const bytes = Uint8Array.from(atob(imageData), ch => ch.charCodeAt(0));
        candidate.image = new Blob([bytes], { type: 'image/png' });
        this.images.set(candidate.image, imageData);
        candidate.thumbnail = URL.createObjectURL(candidate.image);
      }
      if (candidate.path || candidate.image) this.candidates.push(candidate);
    }
    this.observe();
  }

  thumbnail(candidate: Candidate) {
    const preview = this.previews.get(candidate.key);
    return candidate.thumbnail ?? (preview?.kind === 'image' ? preview.url : undefined);
  }
  get control() { if (!this.owner) throw new HubError(msg('runtime.control.ownerUnavailable')); return this.owner; }
  bind(control: RunnerAttachments) {
    if (this.owner && this.owner !== control) throw new HubError(msg('runtime.references.originChanged'));
    this.owner = control;
    this.candidates.forEach(item => { item.sessionId ??= control.sessionId; });
  }
  takeDraft() {
    if (!this.available) throw new HubError(msg('runtime.references.finishEditing'));
    this.observe();
    const selection = new RunnerReferenceSelection(this.owner, this.changed, this.report);
    selection.takeFrom(this, false);
    return selection;
  }
  detachUnregistered(destination?: RunnerReferenceSelection, originalConnection = true) {
    const held: number[] = [], available: number[] = [], missing: number[] = [];
    const registered = Array.from({ length: this.registeredCount }, (_, i) => i + 1);
    const items: ReturnType<RunnerReferenceSelection['checkpoint']> = [];
    this.checkpoint().forEach(item => {
      // takeDraft numbers this submission in order. A cancelled item leaves a gap.
      const index = item.key;
      if (item.phase === 'outcome-unknown') held.push(index);
      else if (item.imageData || item.path) {
        available.push(index);
        items.push({ ...item, sessionId: undefined, path: item.imageData ? '' : item.path });
      } else missing.push(index);
    });
    if (originalConnection) destination?.retainUncertain(this);
    return { items, available, registered, held, missing };
  }
  retainUncertain(source: RunnerReferenceSelection) {
    this.takeFrom(source, true, true);
  }
  takeFrom(source: RunnerReferenceSelection, preview = true, uncertainOnly = false) {
    if (source.owner && source.owner !== this.owner) throw new HubError(msg('runtime.references.originChanged'));
    const moved = source.candidates.filter(item => !uncertainOnly || item.phase === 'outcome-unknown');
    for (const candidate of moved) {
      source.releasePreview(candidate);
      if (candidate.image) {
        const data = source.images.get(candidate.image);
        if (data) this.images.set(candidate.image, data);
      }
      candidate.key = ++this.sequence;
      candidate.sessionId ??= this.owner?.sessionId;
      this.candidates.push(candidate);
      if (preview && candidate.image) candidate.thumbnail = URL.createObjectURL(candidate.image);
      else if (preview && !candidate.folder && previewFormat(candidate.path)?.category === 'image')
        this.previews.load(candidate.key, candidate.path);
    }
    source.candidates = source.candidates.filter(item => !moved.includes(item));
    this.observe();
  }
  get hasDraft() { return this.candidates.length > 0; }
  get hasUncertainMutation() {
    return this.candidates.some(item => item.phase === 'outcome-unknown');
  }
  get ownsPendingReferences() { return !!this.submission?.pending; }
  get capable() { return !!this.owner?.references?.capability; }
  get locked() { return !!this.submission; }
  get preparationLease() { return this.submission?.lease; }
  get results() { return this.owner?.results ?? []; }
  get available() { return !this.disposed && !this.locked && !this.staging && !this.picking; }

  private discard(candidate: Candidate) {
    this.candidates = this.candidates.filter(item => item !== candidate);
    this.releasePreview(candidate);
    candidate.image = undefined;
  }
  cancel(key: number) {
    const item = this.candidates.find(candidate => candidate.key === key);
    if (!item || !this.available || item.phase !== 'staged') return;
    this.discard(item);
    this.changed();
  }
  private releasePreview(candidate: Candidate) {
    this.previews.release(candidate.key);
    if (candidate.thumbnail) URL.revokeObjectURL(candidate.thumbnail);
    candidate.thumbnail = undefined;
  }
  select(paths: string[], folders?: ReadonlySet<string>) {
    if (this.locked || this.disposed) {
      this.report(msg('runtime.references.locked')); return;
    }
    const room = Math.max(0, 128 - this.candidates.length);
    for (const path of paths.slice(0, room)) {
      const candidate: Candidate = { key: ++this.sequence, path, sessionId: this.owner?.sessionId, phase: 'staged' };
      if (folders?.has(path) || /[\\/]$/.test(path)) candidate.folder = true;
      this.candidates.push(candidate);
      if (!candidate.folder && previewFormat(path)?.category === 'image') this.previews.load(candidate.key, path);
    }
    if (paths.length > room) this.report(msg('runtime.references.selectionLimit', { skipped: paths.length - room }));
    this.changed();
  }
  async choose(folder: boolean) {
    if (!this.available) throw new HubError(msg('runtime.references.finishChoosing'));
    this.picking++; this.changed();
    try {
      const result = await (folder ? selectFolder() : selectFiles(true));
      if (result && !this.disposed) {
        const paths = Array.isArray(result) ? result : [result];
        this.select(paths, folder ? new Set(paths) : undefined);
      }
    } catch (reason) {
      this.report(errorText(reason));
    } finally {
      this.picking--; this.changed();
    }
  }
  async captureImage(image: Blob) {
    if (!this.available || this.candidates.length >= 16) {
      this.report(msg(this.available ? 'runtime.references.pasteLimit' : 'runtime.references.locked'));
      this.changed();
      return;
    }
    const candidate: Candidate = { key: ++this.sequence, path: '', sessionId: this.owner?.sessionId,
      source: 'clipboard', phase: 'capturing' };
    this.candidates.push(candidate);
    this.staging = true; this.changed();
    try {
      if (image.type !== 'image/png' || !image.size || image.size > clipboardMaxBytes)
        throw new HubError(msg('runtime.control.clipboardUnsupported'));
      candidate.image = image.slice(0, image.size, image.type);
      candidate.thumbnail = URL.createObjectURL(candidate.image);
      const reader = new FileReader();
      const captured = candidate.image;
      const data = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(captured);
      });
      this.images.set(captured, data);
      candidate.phase = 'staged';
    } catch (reason) {
      this.discard(candidate);
      this.report(msg('runtime.withDiagnostic', { message: msg('runtime.references.clipboardFailed'), diagnostic: errorText(reason) }));
    } finally { this.staging = false; this.changed(); }
  }
  private outcome(item: Candidate) {
    if (item.sessionId !== this.owner?.sessionId || !same(item.connection, this.owner?.authenticated)) return;
    const result = this.results.find(row => row.id === item.requestId && row.operation === 'references.register');
    if (result?.state === 'registered' && result.reference?.reference_id) return 'registered';
    if (result?.state === 'rejected' && result.code === 'REFERENCE_SELECTION_CANCELLED') return 'cancelled';
    if ((result?.state === 'failure' || result?.state === 'rejected') && !result.reference
      && (result.registrationStatus === 'not_registered'
      || result.state === 'rejected' && result.registrationStatus == null)) return 'failed';
  }
  observe() {
    for (const item of this.candidates) {
      if (item.phase !== 'outcome-unknown' && item.requestId === undefined) continue;
      const outcome = this.outcome(item);
      if (outcome === 'registered' || outcome === 'cancelled') this.discard(item);
      else if (outcome === 'failed') this.reset(item);
    }
  }
  private reset(item: Candidate) {
    item.phase = 'staged';
    item.requestId = undefined;
    item.connection = undefined;
  }
  private async register(item: Candidate, lease: symbol) {
    const media = !item.folder && isVideoAttachment(item.path) ? { media_selection: 'full' as const } : {};
    item.requestId = undefined;
    item.phase = 'registering';
    item.connection = this.control.authenticated;
    let diagnostic: HubText = '';
    try {
      const admission = await this.control.reference(
        { operation: 'references.register', path: item.path, ...media }, item.sessionId, lease);
      if (admission.state === 'admitted') {
        item.requestId = admission.id;
        try {
          const result = await this.control.settled(admission.id, item.connection);
          diagnostic = [result.code, result.detail, result.diagnostic].filter(Boolean).join(' · ');
        } catch (reason) { diagnostic = errorText(reason); }
      } else {
        diagnostic = admission.detail;
        if (admission.state === 'failure') this.reset(item);
      }
    } catch (reason) {
      this.reset(item);
      throw reason;
    }
    const outcome = this.outcome(item);
    if (outcome === 'registered') {
      this.registeredCount++;
      this.discard(item);
      this.changed();
      return;
    }
    if (outcome === 'cancelled') this.discard(item);
    else if (outcome === 'failed') this.reset(item);
    else if (item.phase === 'registering') item.phase = 'outcome-unknown';
    const message = msg('runtime.references.registrationIncomplete');
    throw new HubError(diagnostic ? msg('runtime.withDiagnostic', { message, diagnostic }) : message);
  }

  async preflight(preparation: 'assignment' | 'draft' | 'art', verify: () => void) {
    this.bind(this.control);
    if (!this.available) throw new HubError(msg('runtime.references.finishEditing'));
    if (!this.capable) {
      if (this.hasDraft) throw new HubError(msg('runtime.control.referenceUnavailable'));
      return;
    }
    const lease = this.control.reserve();
    this.submission = { lease, pending: this.hasDraft };
    this.changed();
    this.observe();
    if (this.control.busy) throw new HubError(msg('runtime.references.unresolved'));
    if (preparation === 'assignment') {
      if (await this.control.pendingCount(lease)) throw new HubError(msg('runtime.references.assignmentPending'));
    } else if (this.hasUncertainMutation || this.control.unresolved) {
      for (const item of this.candidates) {
        if (item.phase === 'outcome-unknown' && !same(item.connection, this.control.authenticated)) {
          this.discard(item);
          throw new HubError(msg('runtime.references.originChanged'));
        }
      }
      const count = await this.control.pendingCount(lease);
      verify();
      this.observe();
      for (const item of this.candidates) {
        if (item.phase !== 'outcome-unknown') continue;
        // An empty queue permits correction, not a repeat of the ambiguous write.
        // Keep its request ID so a late receipt still retires this exact tile.
        if (!count) {
          item.phase = 'staged';
          throw new HubError(msg('runtime.references.notPending'));
        }
        // A nonempty queue could contain only earlier references. Do not
        // claim this file registered, repeat its write or dispatch on that guess.
        this.discard(item);
        throw new HubError(msg('runtime.references.unconfirmedFile'));
      }
      this.submission.pending = !!count || this.hasDraft;
    } else if (preparation === 'art' && !this.hasDraft) {
      this.submission.pending = !!await this.control.pendingCount(lease);
    }
    for (const candidate of this.candidates) {
      if (candidate.image && !candidate.path) {
        verify();
        const source = await this.control.stageImage(candidate.image, lease);
        if (source.sessionId !== candidate.sessionId) throw new HubError(msg('runtime.references.originChanged'));
        candidate.path = source.path;
      }
    }
    for (const candidate of this.candidates) {
      verify();
      await this.register(candidate, lease);
    }
    if (!this.control.owns(lease)) throw new HubError(msg('runtime.references.originChanged'));
  }
  finishSubmission() {
    if (!this.submission) return;
    const { lease } = this.submission;
    this.submission = undefined;
    this.control.release(lease);
    this.changed();
  }
  get prepared() {
    if (!this.available || this.hasDraft || this.owner?.busy || this.owner?.unresolved) return true;
    const sampled = [...this.results].reverse().find(item => item.inventory);
    return !!sampled?.inventory?.total_count
      || this.results.some(item => item.state === 'registered' && item.id > (sampled?.id ?? 0));
  }
  async verifyAssignment() {
    if (this.prepared) throw new HubError(msg('runtime.references.prepared'));
    if (!this.capable) return;
    if (await this.control.pendingCount() || this.prepared)
      throw new HubError(msg('runtime.references.assignmentPending'));
  }
  dispose() {
    this.disposed = true;
    this.previews.dispose();
    for (const item of this.candidates) this.discard(item);
  }
}
