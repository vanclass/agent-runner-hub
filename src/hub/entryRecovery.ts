import type { Input } from './pendingInputs';
import type { RunnerReferenceSelection } from './referenceSelection';
import { rejectedInstruction, type SubmissionReceipt } from './runnerSubmission';
import { isRunnerCommand } from './RunnerCommands';
import type { WorkCompletionUrl } from './workCompletionUrl';

export const stageLabels = {
  allocation: 'recovery.allocation', startup: 'recovery.startup', configuration: 'recovery.configuration',
  routing: 'recovery.routing', attachments: 'recovery.attachments', delivery: 'recovery.delivery',
  admission: 'recovery.admission', staging: 'recovery.staging', interrupted: 'recovery.interrupted',
} as const;
export type FailureStage = keyof typeof stageLabels;
type Parts = ReturnType<RunnerReferenceSelection['detachUnregistered']>;
type Draft = Pick<Input, 'ticket' | 'text' | 'completionUrl' | 'brief'> & Parts & {
  number: number;
  stage?: FailureStage;
  destination?: string;
};

function failedStage(receipt: SubmissionReceipt): FailureStage | undefined {
  if ('brief' in receipt) return receipt.staged ? undefined : 'staging';
  if ('notSent' in receipt) {
    if (receipt.notSent) return 'delivery';
    if (rejectedInstruction(receipt)) return 'admission';
  }
}

// Drafts live only in the Hub's composer checkpoint. No active request or Runner lease lives here.
export class EntryRecovery {
  private sequence = 0;
  private drafts: Draft[] = [];
  get entries(): readonly Draft[] { return this.drafts; }
  dispose() { this.drafts = []; }
  checkpoint() { return { sequence: this.sequence, drafts: this.drafts }; }
  hydrate(saved?: ReturnType<EntryRecovery['checkpoint']>) {
    if (!saved) return;
    this.sequence = saved.sequence;
    this.drafts = saved.drafts;
  }
  capture(input: Input, brief: boolean, completionUrl?: WorkCompletionUrl) {
    input.number = ++this.sequence;
    input.brief = brief;
    input.completionUrl = completionUrl;
  }
  failed(input: Input, selection: RunnerReferenceSelection, destination: RunnerReferenceSelection | undefined,
    name: string | undefined, failure: FailureStage | SubmissionReceipt, originalConnection: boolean) {
    const stage = typeof failure === 'string' ? failure : failedStage(failure);
    if (!stage) {
      destination?.retainPendingReferences(selection);
      return;
    }
    const parts = selection.detachUnregistered(destination, originalConnection);
    this.save(input, parts, stage, name);
  }
  private save(input: Input, parts: Parts, stage: FailureStage, destination?: string) {
    const { text, ticket, completionUrl, brief } = input;
    this.drafts.push({ text, ticket, completionUrl, brief, number: input.number ?? ++this.sequence,
      stage, destination, ...parts });
  }
  restored(input: Input, destination?: RunnerReferenceSelection, name?: string, staged = false) {
    if (!input.brief && isRunnerCommand(input.text)) return;
    const parts: Parts = { available: [], held: [], missing: [], registered: [], items: [] };
    // An instruction receipt follows reference preflight. Older checkpoints may
    // still contain the initial unbound selection, never a license to register it again.
    input.items?.forEach((item, i) => {
      if (input.connection || item.sessionId || item.requestId !== undefined) {
        parts.held.push(i + 1);
        if (destination && item.requestId !== undefined && item.sessionId === destination.control.sessionId
          && !destination.candidates.some(candidate => candidate.requestId === item.requestId))
          destination.restore([{ ...item, retryRequired: true }]);
      } else if (item.path || item.imageData) {
        parts.items.push(item);
        parts.available.push(i + 1);
      } else parts.missing.push(i + 1);
    });
    if (staged) return;
    this.save(input, parts, input.connection ? input.brief ? 'staging' : 'admission' : 'interrupted', name);
  }
  discard(ticket: string) {
    this.drafts = this.drafts.filter(draft => draft.ticket !== ticket);
  }
  open(ticket: string, text: string, attachments: RunnerReferenceSelection,
    url: WorkCompletionUrl | undefined, enabled: boolean) {
    const draft = this.drafts.find(item => item.ticket === ticket);
    if (!draft || !attachments.available) return;
    const current = attachments.takeDraft();
    const empty: WorkCompletionUrl = { url: '', trigger: 'none' };
    // An uncaptured instruction needs a neutral editor only while integration is enabled.
    const incoming = draft.completionUrl ?? (enabled ? empty : undefined);
    const completionUrl = incoming ? url ?? empty : undefined;
    this.discard(ticket);
    const urlChanged = completionUrl && (completionUrl.url || completionUrl.trigger !== incoming?.trigger);
    if (text && text !== draft.text || current.hasDraft || urlChanged)
      this.drafts.push({ text, ticket: crypto.randomUUID(), number: ++this.sequence, completionUrl,
        ...current.detachUnregistered() });
    current.dispose();
    attachments.restore(draft.items);
    return { ...draft, completionUrl: incoming };
  }
}
