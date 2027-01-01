import { rejectedBeforeWork } from './runnerWork';
import { inventory } from './hubAttachment';
import type { RunnerControl } from './runnerControl';

type Selection = import('./referenceSelection').RunnerReferenceSelection;
type CapturedDraft = { key: string; text: string; references: ReturnType<Selection['checkpoint']> };
export type Input = {
  draft?: CapturedDraft;
  brief?: boolean;
  ticket: string;
  connection?: RunnerControl['authenticatedConnection'];
  tab?: string;
  designBinding?: string;
};

function outcome(input: Input, control: RunnerControl) {
  const current = control.authenticatedConnection;
  const source = input.connection;
  if (input.designBinding && source && current && source.id === current.id
    && source.runnerSessionId !== current.runnerSessionId) return 'retired';
  if (!source || !current || source.id !== current.id || source.runnerSessionId !== current.runnerSessionId
    || source.connectionGeneration !== current.connectionGeneration || source.generation !== current.generation) return;
  // A Brief can have both staging and invocation receipts. Staging never proves a Run.
  const admissions = inventory().find(member => member.id === source.id)?.receipts;
  const receipt = admissions?.filter(item => item.ticket === input.ticket).at(-1);
  if (receipt && (receipt.connection !== current.connectionGeneration || receipt.generation !== current.generation)) return;
  // Replay can precede the final result or outlive it after pruning. Neither
  // staging nor invocation acceptance alone proves initiation.
  if (receipt && (receipt.operation === 'brief.stage' || receipt.operation === 'run.invoke')) {
    const state = receipt.outcome ?? control.snapshot.features?.results.find(result =>
      result.id === receipt.id && result.operation === receipt.operation)?.state;
    if (state === 'rejected' || state === 'failure' || state === 'not-sent') {
      if (input.designBinding && control.typedRun.holdsDesign(input.ticket)) control.typedRun.retireDesign();
      return receipt.operation === 'run.invoke' ? 'invocation-failed' : 'rejected';
    }
  }
  if (input.designBinding && (!receipt || receipt.operation === 'run.invoke')) {
    const run = control.typedRun;
    if (run.currentDesignBinding !== input.designBinding) return;
    if (!control.commands.resumeResult?.publicationRevision && !control.commands.resumeResult?.art?.outcome)
      run.restoreDesign(input.designBinding, input.ticket, receipt?.id);
    if (!run.holdsDesign(input.ticket)) return 'retired';
  }
  if (!receipt) return;
  const { id, operation } = receipt;
  if (operation === 'command') {
    const result = control.snapshot.results.find(item => item.id === id);
    const state = receipt.outcome ?? (result?.phase === 'completed' ? result.state : undefined);
    if (state === 'accepted') return 'delivered';
    if (state === 'rejected' || state === 'failure' || state === 'not-sent') return 'rejected';
  }
  if (operation === 'work.submit') {
    const attempt = control.work.attempts.find(item => item.submissionId === id
      && item.identity.generation === current.generation && item.identity.session === current.id);
    const result = control.snapshot.features?.results.find(r => r.id === id && r.operation === operation);
    if (!attempt?.work && (rejectedBeforeWork(result) || !result && receipt.outcome === 'rejected'))
      return 'rejected';
    if (attempt) return control.work.delivery(attempt, control.observationFresh ? control.snapshot.observation : undefined);
  }
  if (operation === 'run.invoke') {
    const run = control.typedRun.observation(id);
    if (run && !run.outcome_unknown) {
      if (run.initiation_status === 'started') return 'delivered';
      if (run.initiation_status === 'not_started') return 'invocation-failed';
    }
  }
  if (receipt.outcome === 'not-sent') return 'rejected';
}

// This is a handoff of composer ownership. Only the originating document dispatches.
export class PendingInputs {
  private readonly active = new Set<Input>();
  private restored: Input[] = [];
  private readonly captures = new WeakMap<Input, () => CapturedDraft>();
  capture(input: Input, key: string, text: string, selection: Selection) {
    this.captures.set(input, () => ({ key, text, references: selection.checkpoint() }));
  }
  get uncertain() { return this.restored.length > 0; }
  get blocksInstruction() { return this.restored.some(input => !input.designBinding); }
  begin(brief = false) {
    const input: Input = { ticket: crypto.randomUUID(), brief: brief || undefined };
    this.active.add(input);
    return input;
  }
  finish(input: Input) { this.active.delete(input); }
  checkpoint() {
    return [...this.restored, ...Array.from(this.active, input => ({ ...input, draft: this.captures.get(input)?.() }))];
  }
  hydrate(inputs: Input[]) {
    this.restored = inputs.map(({ ticket, connection, tab, designBinding, brief, draft }) =>
      ({ ticket, connection, tab, designBinding, brief, draft }));
  }
  reconcile(lookup: (tab?: string) => RunnerControl | undefined,
    recover?: (draft: CapturedDraft, tab?: string) => void) {
    const rejected: Input[] = [];
    const invocationFailures: Input[] = [];
    this.restored = this.restored.filter(input => {
      const control = lookup(input.tab);
      const state = !input.connection ? 'rejected' : control && outcome(input, control);
      if (state === 'invocation-failed') invocationFailures.push(input);
      if (state === 'rejected' && input.draft) rejected.push(input);
      return state !== 'delivered' && state !== 'rejected' && state !== 'invocation-failed' && state !== 'retired';
    });
    for (const input of rejected) recover?.(input.draft!, input.tab);
    return invocationFailures;
  }
  holds(tab: string) { return this.restored.some(input => input.tab === tab); }
}
