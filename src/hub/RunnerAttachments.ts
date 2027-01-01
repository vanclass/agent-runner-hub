import { sessionInvoke as invoke } from './hubAttachment';
import { errorText, HubError, msg } from './i18n';
import type { Reference, ReferenceAdmission, ReferenceRequest, ReferenceResult } from './referenceSelection';
import { same } from './runnerConfigContract';
import { controlTiming, type AuthenticatedRunnerConnection, type RunnerControlConnection } from './runnerControlTransport';

// Matches the native clipboard staging security ceiling, not image discovery capacity.
export const clipboardMaxBytes = 64 * 1024 * 1024;

export class PublishedReferenceError extends HubError {}

export function referenceFailure(result: ReferenceResult, path?: string) {
  const lines = [result.operation, result.state, path, result.code, result.detail, result.diagnostic, ...result.diagnostics ?? []];
  const ErrorType = ['runner_published', 'silent'].includes(result.presentation_disposition ?? '')
    ? PublishedReferenceError : HubError;
  return new ErrorType([...new Set(lines.filter(Boolean))].join(' · '));
}

export class RunnerAttachments {
  readonly claimed = new Set<string>();
  readonly unconfirmed = new Set<object>();
  private referenceAdmissions = 0;
  private attachmentLease?: symbol;

  constructor(private readonly connection: Pick<RunnerControlConnection,
    'sessionId' | 'authenticated' | 'snapshot' | 'stopped' | 'tabClosing' | 'assignmentLocked' | 'when'>, private readonly changed: () => void) {}

  get sessionId() { return this.connection.sessionId; }
  get scope() { return this.connection.snapshot.observation?.scoped_direct; }
  get draftKey() {
    const d = this.scope?.scoped_destination;
    return !this.scope ? '' : d ? JSON.stringify([d.session_id, d.generation_id, d.exec_run_id]) : 'unavailable';
  }
  private leaseDestination?: string;
  verifyScope(key: string) {
    if (key !== this.draftKey || key === 'unavailable') throw new HubError(msg('work.scopeUnavailable'));
  }
  get references() { return this.connection.snapshot.references; }
  get authenticated() { return this.connection.authenticated; }
  get results() { return this.references?.results ?? []; }
  get unresolved() {
    const lastList = [...this.results].reverse().find(item => item.operation === 'references.list' && item.inventory);
    return this.results.some(item => item.operation !== 'references.list'
      && item.state === 'outcome-unknown' && item.id > (lastList?.id ?? 0));
  }
  get disconnected() { return this.connection.snapshot.state === 'disconnected'; }
  async settled(id: number, origin: AuthenticatedRunnerConnection | undefined) {
    const read = (interactive: boolean) => () => {
      if (this.disconnected || !origin || !same(origin, this.authenticated)) return false as const;
      const result = this.results.find(item => item.id === id);
      if (result && !['sending', 'queued'].includes(result.state)
        && (interactive || result.state !== 'pending-interaction')) return result;
    };
    let result = await this.connection.when(read(true), controlTiming.completionMs);
    if (result && result.state === 'pending-interaction') result = await this.connection.when(read(false));
    if (!result) throw new HubError(msg('runtime.references.receiptUnknown'));
    return result;
  }

  async inventory(lease?: symbol, offset = 0) {
    const origin = this.authenticated;
    const admission = await this.reference({ operation: 'references.list', offset }, this.sessionId, lease);
    if (admission.state !== 'admitted') throw new HubError(admission.detail);
    const result = await this.settled(admission.id, origin);
    if (result.state !== 'accepted')
      throw referenceFailure(result);
    if (!result.inventory) throw new HubError(msg('runtime.references.inventoryUnverified'));
    return result.inventory;
  }
  async pendingCount(lease?: symbol) {
    return (await this.inventory(lease)).total_count;
  }
  async pendingReferences(lease?: symbol) {
    const key = this.draftKey;
    const pending: Reference[] = [];
    let offset = 0;
    for (;;) {
      const page = await this.inventory(lease, offset);
      this.verifyScope(key);
      pending.push(...page.references);
      if (page.next_offset === null) return pending;
      if (page.next_offset <= offset) throw new HubError(msg('runtime.references.inventoryUnverified'));
      offset = page.next_offset;
    }
  }

  get locked() { return !!this.attachmentLease; }
  owns(lease?: symbol) { return !!lease && lease === this.attachmentLease; }
  reserve() {
    if (this.connection.stopped || this.connection.tabClosing || this.connection.snapshot.state !== 'ready'
      || this.connection.assignmentLocked || this.locked)
      throw new HubError(msg('runtime.control.finishAttachments'));
    this.leaseDestination = this.draftKey;
    this.attachmentLease = Symbol('attachment submission');
    this.changed();
    return this.attachmentLease;
  }
  release(lease: symbol) {
    if (this.attachmentLease === lease) { this.attachmentLease = undefined; this.changed(); }
  }
  get busy() {
    return this.referenceAdmissions > 0
      || (this.connection.snapshot.references?.results.some(result =>
        ['sending', 'queued', 'pending-interaction'].includes(result.state)) ?? false);
  }
  get lease() { return this.attachmentLease; }

  async stageImage(blob: Blob, lease?: symbol) {
    const id = this.connection.sessionId;
    const blocked = () => this.connection.tabClosing || this.connection.assignmentLocked;
    if (this.connection.stopped || !id || blocked()
      || this.attachmentLease !== lease || !this.connection.snapshot.clipboardStaging || !this.connection.snapshot.references?.capability)
      throw new HubError(msg('runtime.control.clipboardRequires'));
    if (blob.type !== 'image/png' || !blob.size || blob.size > clipboardMaxBytes)
      throw new HubError(msg('runtime.control.clipboardUnsupported'));
    const png = new Uint8Array(await blob.arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => png[index] === byte))
      throw new HubError(msg('runtime.control.clipboardInvalid'));
    if (this.connection.stopped || id !== this.connection.sessionId || blocked()
      || this.attachmentLease !== lease || this.connection.snapshot.state !== 'ready')
      throw new HubError(msg('runtime.control.ownerUnavailable'));
    const path = await invoke<string>('runner_stage_clipboard', { id, png: Array.from(png) });
    return { path, sessionId: id };
  }
  async reference(request: ReferenceRequest, owningSession?: string, lease?: symbol): Promise<ReferenceAdmission> {
    const id = this.connection.sessionId;
    if (this.connection.tabClosing && request.operation !== 'references.list')
      throw new HubError(msg('tabs.closing'));
    if (owningSession && owningSession !== id)
      return { state: 'failure', detail: msg('runtime.control.ownerChanged') };
    if (this.connection.stopped || !id || this.connection.snapshot.state !== 'ready' || !this.connection.snapshot.references?.capability)
      throw new HubError(msg('runtime.control.referenceUnavailable'));
    if (this.connection.assignmentLocked && request.operation !== 'references.list')
      throw new HubError(msg('runtime.control.entryHolds'));
    if (this.attachmentLease && this.attachmentLease !== lease)
      throw new HubError(msg('runtime.control.attachmentsLocked'));
    this.verifyScope(lease ? this.leaseDestination! : this.draftKey);
    const scoped_destination = this.scope?.scoped_destination;
    if (scoped_destination) request = { ...request, scoped_destination };
    this.referenceAdmissions++; this.changed();
    try { return await invoke<ReferenceAdmission>('runner_reference', { id, request }); }
    catch (reason) { return { state: 'outcome-unknown', detail: errorText(reason) }; }
    finally { this.referenceAdmissions--; this.changed(); }
  }
}
