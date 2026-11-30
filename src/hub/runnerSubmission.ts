import { HubError, msg } from './i18n';
import type { EntryDefaults } from './singleEntry';
import type { RunnerConfigService } from './RunnerConfigService';
import type { RunnerWork } from './runnerWork';
import { entryDefaultsToDesired } from './runnerConfigDefaults';
import { same } from './runnerConfigContract';
import { isInputDelivery, type WorkAttempt } from './runnerWork';
import type { RunnerControl, CommandAttempt } from './runnerControl';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { ConfigCatalog } from './runnerConfigContract';
import type { RunnerReferenceSelection } from './referenceSelection';

/** Inspect only Runner's leading block; keep explicit metadata for Runner admission. */
export function prepareTaskRunInstruction(instruction: string, target: EntryDefaults['target'], catalog?: Pick<ConfigCatalog, 'options'>): string {
  // Python str.strip whitespace, excluding BOM (accepted only on the heading).
  const strip = (text: string) => text.replace(/^(?:[^\S\uFEFF]|[\x1c-\x1f\x85])+|(?:[^\S\uFEFF]|[\x1c-\x1f\x85])+$/g, '');
  const lines = instruction.match(/[^\r\n\v\f\x1c-\x1e\x85\u2028\u2029]*(?:\r\n|[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]|$)/g) ?? [];
  const header = lines.findIndex(line => strip(line));
  const leading = header >= 0 && strip(lines[header]).replace(/^\uFEFF/, '') === 'Target';
  const fields = new Set<string>();
  if (leading) for (const line of lines.slice(header + 1)) {
    const content = strip(strip(line).replace(/^[-*] /, ''));
    if (!content) continue;
    const colon = content.indexOf(':');
    if (colon < 0) break;
    const key = strip(content.slice(0, colon)).toLowerCase().replace(/\u017f/g, 's'), value = strip(content.slice(colon + 1));
    if (!key || !value) return instruction;
    if (!['owner', 'project', 'reasoning'].includes(key)) continue;
    if (fields.has(key)) return instruction;
    fields.add(key);
    if (key === 'reasoning' && !['minimum', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value)) return instruction;
    if (key === 'owner' && !['Workspace', 'Project'].includes(value)) return instruction;
  }

  const missing = ['owner', 'project'].filter(key => !fields.has(key));
  if (!missing.length) return instruction;
  const matches = (catalog?.options.targets ?? []).filter(option => target?.binding_state === 'bound'
    && option.owner === target.owner && option.project === target.project);
  if (matches.length !== 1) throw new HubError(msg('config.defaultsUnresolved', { fields: 'target' }));
  const selected = matches[0];
  const values = { owner: selected.owner, project: selected.owner === 'Workspace' ? 'agent-workspace' : selected.project };
  const eol = instruction.match(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)?.[0] ?? '\n';
  const additions = missing.map(key => `${key === 'owner' ? 'Owner' : 'Project'}: ${values[key as keyof typeof values]}${eol}`).join('');
  if (!leading) {
    // Blank lines do not end Runner metadata; a field-first body needs a heading.
    const boundary = header >= 0 && lines[header].includes(':') ? `Goal${eol}` : '';
    return `Target${eol}${additions}${eol}${boundary}${instruction}`;
  }
  const offset = lines.slice(0, header + 1).join('').length;
  const separator = /[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]$/.test(lines[header]) ? '' : eol;
  return instruction.slice(0, offset) + separator + additions + instruction.slice(offset);
}

export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export function submissionOutcome(control: RunnerControl, receipt: SubmissionReceipt, name: string) {
  if ('brief' in receipt) {
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: control.brief.detail };
  }
  if ('notSent' in receipt) {
    const state = control.work.delivery(receipt, control.observationFresh ? control.snapshot.observation : undefined);
    if (isInputDelivery(receipt.work) && (state === 'delivered' || state === 'rejected')) {
      const result = receipt.work?.result;
      const reason = result && typeof result === 'object' && 'reason' in result && typeof result.reason === 'string' ? result.reason : '';
      return { state, detail: state === 'delivered' ? msg('work.inputDelivered') : msg('work.inputRejected', { code: reason }) };
    }
    return { state, detail: state === 'rejected'
      ? msg('work.rejected', { code: receipt.work?.code || receipt.submission?.code || '' })
      : state === 'delivered' ? receipt.work?.started_event_id
        ? msg('work.started', { name, event: receipt.work.started_event_id })
        : receipt.work?.state === 'delivered' ? '' : msg('work.liveStarted', { name })
        : msg('work.retained', { state: receipt.work?.state || 'unknown' }) };
  }
  if ('state' in receipt) {
    const rejected = receipt.state === 'completed' && receipt.result?.state !== 'accepted';
    return { state: receipt.state === 'not-sent' || rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('work.rejected', { code: receipt.result?.code || '' })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: receipt.result?.code || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const
    : result.state === 'not-sent' ? 'rejected' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

/** One FIFO per composer owner. Items can settle later in their feature owners. */
export class SubmissionQueue {
  private tail?: Promise<void>;
  get pending() { return !!this.tail; }

  enqueue(deliver: () => Promise<void>) {
    const previous = this.tail ?? Promise.resolve();
    const next = previous.then(deliver, deliver).finally(() => {
      if (this.tail === next) this.tail = undefined;
    });
    this.tail = next;
    return next;
  }
}

export class FailedSubmissionDrafts {
  private readonly drafts: { text: string; selection?: RunnerReferenceSelection }[] = [];
  get pending() { return this.drafts.length > 0; }

  retain(text: string, selection?: RunnerReferenceSelection, origin?: RunnerReferenceSelection) {
    if (selection && !selection.unbind()) {
      origin?.retainFailed(selection);
      selection.unbind();
    }
    this.drafts.push({ text, selection });
  }

  restore(into: RunnerReferenceSelection) {
    if (into.hasDraft || !into.available) return;
    const draft = this.drafts[0];
    if (draft?.selection) {
      into.takeFrom(draft.selection);
      draft.selection.dispose();
    }
    this.drafts.shift();
    return draft?.text;
  }

  transferTo(destination: FailedSubmissionDrafts) {
    destination.drafts.push(...this.drafts.splice(0));
  }

  dispose() { for (const draft of this.drafts.splice(0)) draft.selection?.dispose(); }
}

/** Single Entry applies the captured settings on its reserved destination. */
export async function submitConfiguredWork<T = WorkAttempt>(config: RunnerConfigService, work: RunnerWork,
  defaults: EntryDefaults, instruction: string, admit: () => Promise<symbol | void>,
  deliver?: (lease?: symbol) => Promise<T>): Promise<T> {
  if (config.busy || config.uncertain) throw new HubError(msg('config.partial'));
  const requestedAccount = defaults.accountIdentity;
  if (!requestedAccount) throw new HubError(msg('config.defaultsUnresolved', { fields: 'accountIdentity' }));
  const providerRevision = config.providerRevision;
  config.resetDraft();
  const retained = config.optionsFor(requestedAccount);
  await config.inspect(requestedAccount, true);
  const resolve = () => {
    if (!config.catalog || !config.actual) throw new HubError(config.error || msg('config.incomplete'));
    const runMode = defaults.runMode ?? config.actual.current.run_mode;
    const taskRun = runMode === 'task-run';
    // TaskRun owns identity and tier resolution in its instruction, including session-pair fallback.
    const requested = taskRun ? { ...defaults, target: undefined, model: undefined } : defaults;
    const mapped = entryDefaultsToDesired(requested, config.catalog, runMode);
    if (mapped.unresolved.length) throw new HubError(msg('config.defaultsUnresolved', { fields: mapped.unresolved.join(', ') }));
    return { runMode, mapped,
      prepared: taskRun ? prepareTaskRunInstruction(instruction, defaults.target, config.catalog) : instruction };
  };
  let intent;
  try { intent = resolve(); }
  catch (reason) {
    if (!retained || config.catalog?.options !== retained.options) throw reason;
    await config.inspect(requestedAccount);
    intent = resolve();
  }
  const { runMode, mapped, prepared } = intent, account = requestedAccount;
  config.setDraft(mapped.desired);
  await config.createPlan();
  const plan = config.plan;
  if (!config.canApply || plan?.plan_status !== 'ready' || plan.errors.length || plan.required_confirmations.length)
    throw new HubError(config.error || msg('config.confirmation'));
  if (Object.keys(plan.changes).length) {
    await config.apply();
    const application = config.latestApplication;
    if (config.uncertain || config.error || application?.result?.apply_status !== 'applied'
      || application.verification !== 'verified' || !application.inspection)
      throw new HubError(config.error || msg('config.partial'));
  } else await config.verifyPlanSettings();
  const inspection = config.actual;
  if (!inspection || inspection.setup_required || inspection.current.run_mode !== runMode
    || inspection.effective.agent_id !== account.agent_id || !same(inspection.current.account, account)
    || !Object.entries(mapped.desired).every(([key, value]) =>
    same(inspection.current[key as keyof typeof inspection.current], value))) throw new HubError(msg('config.stalePlan'));
  const attachmentLease = await admit();
  if (providerRevision !== config.providerRevision || config.observedAgentId !== account.agent_id)
    throw new HubError(msg('config.stalePlan'));
  if (deliver && inspection.current.run_mode !== 'issue-run')
    throw new HubError(msg('brief.unavailable'));
  return deliver ? deliver(attachmentLease || undefined)
    : work.submit(prepared, attachmentLease || undefined) as Promise<T>;
}
