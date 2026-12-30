import { record, same, type FeatureSnapshot, type StructuredInteraction } from './runnerConfigContract';
import type { ControlSnapshot } from './runnerControl';

export type LanguageCapability = {
  version: number; domains: string[]; operations: string[]; subjects: string[]; details: string[]; decisions: string[];
};
export type ProductTarget = { project: string; product: string; product_id: string };
export type LanguageView = {
  mode: 'language-run'; target: ProductTarget; checkpoint: string; operation?: string | null;
  concept?: { name: string; revision?: number; id: string; subdomain?: string | null };
  domain: 'system'; discussion_run_id?: string | null; proposal_id?: string | null;
  approval_eligible?: boolean | null; consultation_ready?: boolean | null; recoverable: boolean;
  state: string; next_action?: string; blocker?: string; withdrawal_available?: boolean;
  publication?: { outcome: string; revision?: string; id?: string; sha256?: string };
  publication_revision?: string;
};
export type LanguageRequest = { operation: `language.${string}`; action?: string; [field: string]: unknown };
export type LanguageDocument = { raw: string; value: Record<string, unknown>; digest: string };
export type Concept = { id: string; name: string; revision?: number; subject: unknown; scope: unknown; sha256: string };
export type Decision = 'replace' | 'approve' | 'withdraw';

const includes = (items: unknown, ...names: string[]) =>
  Array.isArray(items) && names.every(name => items.includes(name));

export function supported(features?: FeatureSnapshot) {
  const language = features?.languageRun, work = features?.work, interaction = features?.interaction;
  return language?.version === 1 && includes(language.domains, 'system')
    && includes(language.operations, ...['product','bind','subject','detail','resume','run','leave'].map(k => 'language.' + k))
    && work?.version === 1 && work.product_discussion === true && work.discussion_run_id === true
    && includes(work.run_modes, 'language-run') && includes(work.operations, 'work.submit', 'work.status')
    && interaction?.version === 1 && includes(interaction.operations, 'interaction.observe', 'interaction.respond');
}

export function languageView(snapshot: ControlSnapshot, target?: ProductTarget) {
  const view = snapshot.observation, language = view?.language_run;
  if (!target || !supported(snapshot.features) || snapshot.state !== 'ready' || snapshot.deliveryIncomplete
    || !snapshot.observationCurrent || view?.run_mode !== 'language-run' || view.target.owner !== 'Project'
    || view.target.binding_state !== 'bound' || view.target.project !== target.project
    || language?.mode !== 'language-run' || language.domain !== 'system' || !same(language.target, target)
    || typeof language.checkpoint !== 'string' || !language.checkpoint || typeof language.state !== 'string') return;
  return language;
}

export const registrationPending = (view: LanguageView) =>
  ['publication_pending', 'unresolved_publication', 'readback_pending'].includes(view.state);

export function sameDraft(a: LanguageView, b?: LanguageView) {
  return !!b && a.mode === b.mode && a.checkpoint === b.checkpoint && a.domain === b.domain && same(a.target, b.target)
    && a.discussion_run_id === b.discussion_run_id && a.operation === b.operation
    && a.proposal_id === b.proposal_id && same(a.concept, b.concept);
}

export function decisionMenu(reply: unknown, view: LanguageView, decision: Decision) {
  if (!record(reply) || !record(reply.interaction)) return;
  const menu = reply.interaction, context = menu.language_run;
  if (menu.state !== 'active' || !menu.interaction_id || menu.kind !== 'confirmation'
    || !includes(menu.actions, 'confirm') || !Array.isArray(menu.consequences) || !Array.isArray(menu.choices)
    || !record(context) || context.decision !== decision || !same(context.target, view.target)
    || context.operation !== view.operation || !view.concept?.id || !same(context.concept, view.concept)
    || context.checkpoint !== view.checkpoint || (decision === 'replace' ? context.proposal_id != null
      : !view.proposal_id || context.proposal_id !== view.proposal_id)) return;
  const choices = menu.choices;
  const expected = decision === 'replace' ? ['no', 'resume', 'yes'] : ['no', 'yes'];
  if (choices.length !== expected.length || !expected.every(key => choices.some(choice =>
    choice.decision === key && choice.choice_id && choice.default === (key === 'no')))
    || new Set(choices.map(choice => choice.choice_id)).size !== choices.length) return;
  return menu as StructuredInteraction;
}

export async function readLanguageDocument(view: LanguageView, request: LanguageRequest,
  send: (request: LanguageRequest) => Promise<Record<string, unknown>>, current: () => boolean): Promise<LanguageDocument> {
  let offset = 0, digest = '';
  const parts: string[] = [];
  for (;;) {
    const reply = await send({ ...request, checkpoint: view.checkpoint, offset });
    const page = reply.document;
    if (!current() || !sameDraft(view, reply.language_run as LanguageView)
      || (reply.language_run as LanguageView).state !== view.state || !record(page)
      || page.offset !== offset || typeof page.content !== 'string' || !page.content
      || typeof page.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(page.sha256)
      || digest && digest !== page.sha256) throw Error('LANGUAGE_REFRESH_REQUIRED');
    parts.push(page.content);
    digest = page.sha256;
    if (page.next_offset === null) break;
    if (typeof page.next_offset !== 'number' || !Number.isSafeInteger(page.next_offset)
      || page.next_offset !== offset + Array.from(page.content).length) throw Error('LANGUAGE_REFRESH_REQUIRED');
    offset = page.next_offset;
  }
  const raw = parts.join('');
  const value: unknown = JSON.parse(raw);
  if (!record(value)) throw Error('INVALID_LANGUAGE_DOCUMENT');
  return { raw, value, digest };
}
