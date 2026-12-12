import { sessionInvoke as invoke } from './hubAttachment';
import { HubError, msg } from './i18n';
import type { ReferenceAdmission, ReferenceRequest } from './referenceSelection';
import type { RunnerControlConnection } from './runnerControlTransport';

// Matches the native clipboard staging security ceiling, not image discovery capacity.
export const clipboardMaxBytes = 64 * 1024 * 1024;

export class RunnerAttachments {
  private referenceAdmissions = 0;
  private attachmentLease?: symbol;

  constructor(private readonly connection: Pick<RunnerControlConnection,
    'sessionId' | 'snapshot' | 'stopped' | 'tabClosing' | 'assignmentLocked' | 'when'>, private readonly changed: () => void) {}

  get sessionId() { return this.connection.sessionId; }
  get references() { return this.connection.snapshot.references; }
  get disconnected() { return this.connection.snapshot.state === 'disconnected'; }
  get assignmentLocked() { return this.connection.assignmentLocked; }

  when<T>(read: () => T | undefined, timeout?: number) { return this.connection.when(read, timeout); }

  get locked() { return !!this.attachmentLease; }
  owns(lease?: symbol) { return !!lease && lease === this.attachmentLease; }
  reserve() {
    if (this.connection.stopped || this.connection.tabClosing || this.connection.snapshot.state !== 'ready'
      || this.connection.assignmentLocked || this.locked)
      throw new HubError(msg('runtime.control.finishAttachments'));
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
    if (request.operation === 'references.remove' && !this.connection.snapshot.references?.removalCapability)
      return { state: 'failure', detail: msg('runtime.control.manualRemoval') };
    this.referenceAdmissions++; this.changed();
    try { return await invoke<ReferenceAdmission>('runner_reference', { id, request }); }
    finally { this.referenceAdmissions--; this.changed(); }
  }
}
