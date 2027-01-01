import { msg, errorText, HubError, type HubText } from './i18n';
import { selectFiles, selectFolder } from '../../.project-config/managed/web-app-desktop/io/nativeIO';
import { same } from './runnerConfigContract';
import type { AuthenticatedRunnerConnection } from './runnerControlTransport';
import { clipboardMaxBytes, PublishedReferenceError, referenceFailure, type RunnerAttachments } from './RunnerAttachments';
import { LocalPreviews } from './localPreviews';
import { isVideoAttachment, previewFormat } from './previewCatalog';

export type ReferenceRequest = ({ operation: 'references.register'; path: string; media_selection?: 'full' }
  | { operation: 'references.list'; offset: number }
  | { operation: 'references.remove'; reference_id: string }) & { scoped_destination?: import('./runnerControl').ScopedDestination };
export type ReferenceAdmission = { state: 'admitted'; id: number } | { state: 'failure' | 'outcome-unknown'; detail: HubText };
export type Reference = { reference_id: string; display_index: number; display_name: string;
  kind: string; image_detail: string | null; media_kind: string | null };
export type Inventory = { total_count: number; offset: number; next_offset: number | null; references: Reference[] };
export type ReferenceResult = { id: number; operation: string; offset: number;
  state: 'sending' | 'queued' | 'pending-interaction' | 'registered' | 'removed' | 'accepted' | 'rejected' | 'failure' | 'outcome-unknown';
  code?: string | null; registrationStatus?: string | null; reference?: Reference | null; inventory?: Inventory | null;
  detail?: string; diagnostic?: string; diagnostics?: string[]; presentation_disposition?: string };
export type ReferenceSnapshot = { capability: { version: number; inventory_page_size: number; image_details: string[] } | null;
  mediaCapability?: { version: number; operations: string[]; media_selections: string[] } | null;
  results: ReferenceResult[] };
type CandidateState = 'capturing' | 'staged' | 'registering' | 'outcome-unknown';
export type Candidate = { key: number; path: string; sessionId?: string; source?: 'clipboard';
  folder?: true; referenceId?: string; phase: CandidateState; requestId?: number; connection?: AuthenticatedRunnerConnection;
  thumbnail?: string; image?: Blob };

// Selection and previews are process-local. Runner owns committed references.
export class RunnerReferenceSelection {
  candidates: Candidate[] = [];
  staging = false;
  private sequence = 0;
  private picking = 0;
  private disposed = false;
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
      if (!candidate.referenceId && (candidate.requestId !== undefined || candidate.phase === 'registering')) {
        candidate.connection ??= this.owner?.authenticated;
        candidate.phase = 'outcome-unknown';
        this.owner?.unconfirmed.add(candidate);
      }
      if (imageData) {
        const bytes = Uint8Array.from(atob(imageData), ch => ch.charCodeAt(0));
        candidate.image = new Blob([bytes], { type: 'image/png' });
        this.images.set(candidate.image, imageData);
        candidate.thumbnail = URL.createObjectURL(candidate.image);
      }
      if (candidate.referenceId) this.owner?.claimed.add(candidate.referenceId);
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
    for (const item of this.candidates) {
      item.sessionId ??= control.sessionId;
      if (item.referenceId) control.claimed.add(item.referenceId);
    }
  }
  fork() { return new RunnerReferenceSelection(this.owner, this.changed, this.report); }
  takeDraft() {
    if (!this.available) throw new HubError(msg('runtime.references.finishEditing'));
    this.observe();
    const selection = this.fork();
    selection.takeFrom(this, false);
    return selection;
  }
  takeFrom(source: RunnerReferenceSelection, preview = true) {
    if (source.owner && source.owner !== this.owner) throw new HubError(msg('runtime.references.originChanged'));
    const moved = source.candidates;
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
      else if (preview && !candidate.referenceId && !candidate.folder && previewFormat(candidate.path)?.category === 'image')
        this.previews.load(candidate.key, candidate.path);
    }
    source.candidates = [];
    this.observe();
  }
  get bound() { return !!this.owner; }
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
  private readonly failed: { text: string; selection: RunnerReferenceSelection }[] = [];

  recover(text: string, selection: RunnerReferenceSelection) {
    if (this.disposed) selection.dispose();
    else this.failed.push({ text, selection });
  }
  restoreFailed() {
    if (this.hasDraft || !this.available) return;
    const draft = this.failed.shift();
    if (!draft) return;
    this.takeFrom(draft.selection);
    draft.selection.dispose();
    return draft.text;
  }

  async cancel(key: number) {
    const item = this.candidates.find(candidate => candidate.key === key);
    if (!item || !this.available || item.phase !== 'staged') return;
    if (item.referenceId) {
      this.picking++;
      this.changed();
      try {
        if (!same(item.connection, this.control.authenticated)) throw new HubError(msg('runtime.references.originChanged'));
        const key = this.control.draftKey;
        if (!(await this.control.pendingReferences()).some(
          reference => reference.reference_id === item.referenceId)) {
          this.discard(item);
          return;
        }
        this.control.verifyScope(key);
        const response = await this.control.reference({ operation: 'references.remove', reference_id: item.referenceId }, item.sessionId);
        if (response.state !== 'admitted') throw new HubError(response.detail);
        const result = await this.control.settled(response.id, item.connection);
        if (result.state !== 'removed') throw referenceFailure(result);
      } catch (reason) {
        if (!(reason instanceof PublishedReferenceError)) this.report(errorText(reason));
        return;
      } finally { this.picking--; this.changed(); }
    }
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
    for (const path of paths) {
      const candidate: Candidate = { key: ++this.sequence, path, sessionId: this.owner?.sessionId, phase: 'staged' };
      if (folders?.has(path) || /[\\/]$/.test(path)) candidate.folder = true;
      this.candidates.push(candidate);
      if (!candidate.folder && previewFormat(path)?.category === 'image') this.previews.load(candidate.key, path);
    }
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
    if (!this.available) {
      this.report(msg('runtime.references.locked'));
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
    if (result?.state === 'registered' && result.reference?.reference_id) {
      item.referenceId = result.reference.reference_id;
      this.control.claimed.add(item.referenceId);
      item.requestId = undefined;
      item.phase = 'staged';
      return 'registered';
    }
    if (result?.state === 'rejected' && result.code === 'REFERENCE_SELECTION_CANCELLED') return 'cancelled';
    if ((result?.state === 'failure' || result?.state === 'rejected') && !result.reference
      && (result.registrationStatus === 'not_registered'
      || result.state === 'rejected' && result.registrationStatus == null)) return 'failed';
  }
  observe() {
    for (const item of this.candidates) {
      // An in-flight registration owns its receipt until its waiter returns.
      if (item.phase !== 'outcome-unknown') continue;
      const outcome = this.outcome(item);
      if (outcome) this.owner?.unconfirmed.delete(item);
      if (outcome === 'cancelled') this.discard(item);
      else if (outcome === 'failed') this.reset(item);
    }
  }
  private reset(item: Candidate) {
    item.phase = 'staged';
    item.requestId = undefined;
    item.connection = undefined;
  }
  private async register(item: Candidate, lease: symbol) {
    if (item.referenceId) {
      if (!same(item.connection, this.control.authenticated)) throw new HubError(msg('runtime.references.originChanged'));
      return;
    }
    const media = !item.folder && isVideoAttachment(item.path) ? { media_selection: 'full' as const } : {};
    item.requestId = undefined;
    item.phase = 'registering';
    item.connection = this.control.authenticated;
    const before = new Set(this.results.map(row => row.id));
    let diagnostic: HubText = '';
    let receipt: ReferenceResult | undefined;
    try {
      const admission = await this.control.reference(
        { operation: 'references.register', path: item.path, ...media }, item.sessionId, lease);
      if (admission.state === 'admitted') {
        item.requestId = admission.id;
        try {
          receipt = await this.control.settled(admission.id, item.connection);
        } catch (reason) { diagnostic = errorText(reason); }
      } else {
        diagnostic = admission.detail;
        if (admission.state === 'failure') this.reset(item);
        else if (same(item.connection, this.control.authenticated)) {
          // The exclusive lease can outlive a lost Tauri acknowledgement.
          const receipts = this.results.filter(row => row.operation === 'references.register' && !before.has(row.id));
          if (receipts.length === 1) item.requestId = receipts[0].id;
        }
      }
    } catch (reason) {
      this.reset(item);
      throw reason;
    }
    const outcome = this.outcome(item);
    if (outcome === 'registered') {
      this.changed();
      return;
    }
    if (outcome === 'cancelled') this.discard(item);
    else if (outcome === 'failed') this.reset(item);
    else if (item.phase === 'registering') {
      item.phase = 'outcome-unknown';
      this.control.unconfirmed.add(item);
    }
    if (receipt) {
      const failure = referenceFailure(receipt, item.path);
      if (failure instanceof PublishedReferenceError) throw failure;
      diagnostic = failure.text;
    }
    const message = msg('runtime.references.registrationIncomplete');
    throw new HubError(diagnostic ? msg('runtime.withDiagnostic', { message, diagnostic }) : message);
  }

  get ids() {
    return this.candidates.map(item => {
      if (!item.referenceId) throw new HubError(msg('runtime.references.registrationIncomplete'));
      return item.referenceId;
    });
  }

  async preflight(preparation: 'assignment' | 'draft' | 'art' | 'fresh', verify: () => void) {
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
    if (this.candidates.some(item => item.connection && !same(item.connection, this.control.authenticated)))
      throw new HubError(msg('runtime.references.originChanged'));
    if (preparation === 'assignment') {
      if (await this.control.pendingCount(lease)) throw new HubError(msg('runtime.references.assignmentPending'));
    } else if (this.hasUncertainMutation || this.control.unresolved && preparation !== 'fresh') {
      const count = await this.control.pendingCount(lease);
      verify();
      this.observe();
      if (this.hasUncertainMutation)
        throw new HubError(msg(count ? 'runtime.references.unconfirmedFile' : 'runtime.references.notPending'));
      this.submission.pending = !!count || this.hasDraft;
    } else if (preparation === 'art' && !this.hasDraft) {
      this.submission.pending = !!await this.control.pendingCount(lease);
    }
    if (preparation === 'fresh') {
      const pending = await this.control.pendingReferences(lease);
      verify();
      const prior: Candidate[] = [];
      // An unconfirmed registration in another draft may account for an otherwise unclaimed ID.
      for (const reference of this.control.unconfirmed.size ? [] : pending) {
        if (this.control.claimed.has(reference.reference_id)) continue;
        this.control.claimed.add(reference.reference_id);
        prior.push({ key: ++this.sequence, referenceId: reference.reference_id, phase: 'staged',
          sessionId: this.control.sessionId, connection: this.control.authenticated, path: reference.display_name });
      }
      this.candidates.unshift(...prior);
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
  async registerDraft() {
    if (!this.available || !this.hasDraft) return;
    const key = this.control.draftKey;
    const connection = this.control.authenticated;
    const verify = () => {
      this.control.verifyScope(key);
      if (!connection || !same(connection, this.control.authenticated))
        throw new HubError(msg('runtime.references.originChanged'));
    };
    try {
      verify();
      await this.preflight('draft', verify);
      verify();
    } catch (reason) {
      if (!(reason instanceof PublishedReferenceError)) this.report(errorText(reason));
    } finally { this.finishSubmission(); }
  }
  finishSubmission() {
    if (!this.submission) return;
    const { lease } = this.submission;
    this.submission = undefined;
    this.control.release(lease);
    this.changed();
  }
  get prepared() {
    if (!this.available || this.hasDraft || this.failed.length || this.owner?.busy || this.owner?.unresolved) return true;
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
    for (const draft of this.failed.splice(0)) draft.selection.dispose();
    for (const item of this.candidates) this.discard(item);
  }
}
