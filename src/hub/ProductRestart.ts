import { bindProduct, productRun, type ProductControl, type ProductRun } from './productRun';
import { confirmedCommand } from './RunnerCommands';
import { conceptId, isDesignMode, selectedArt, validConcepts } from './runnerRunContract';
import type { RunnerControl } from './runnerControl';
import { same } from './runnerConfigContract';

type Subject = {
  request: ProductRun;
  project: string;
  design?: RunnerControl['commands']['previousDesign'];
  art?: { domain: string; concepts?: string[]; operation: string };
  language?: RunnerControl['language']['previousConcept'];
};

export function captureProduct(control: Pick<RunnerControl, 'snapshot' | 'authenticatedConnection'
  | 'observationFresh' | 'language' | 'commands'>): Subject | undefined {
  const view = control.snapshot.observation;
  if (!view || !control.authenticatedConnection || !control.observationFresh || control.snapshot.deliveryIncomplete
    || view.target.binding_state !== 'bound' || view.target.owner !== 'Project') return;
  const mode = view.run_mode;
  const language = control.language.view;
  if (language && control.language.restoreProduct) {
    const { target, domain, concept } = language;
    return { request: control.language.restoreProduct, project: target.project,
      language: concept?.id && !language.recoverable && !control.language.confirming
        ? { target: { ...target }, domain, id: concept.id, revision: concept.revision } : undefined };
  }
  if (!isDesignMode(mode)) return;
  const art = selectedArt(view);
  const subject = mode === 'art-run' ? art : view.design_run;
  const target = subject?.target;
  if (!target?.product_id || target.project !== view.target.project) return;
  const request = productRun({ mode, product: target.product, registration: target.product_id,
    members: [target.project, target.product] });
  if (!request || !subject) return;
  const result: Subject = { request, project: target.project };
  const { domain, operation } = subject;
  if (!conceptId(domain) || !operation || subject.discussion_run_id || control.commands.designBusy) return result;
  if (art) {
    if (art.workload_id || art.pending || art.stage !== 'operation'
      || !['inspect', 'inspect-with-correction'].includes(operation)) return result;
    if (art.concepts === undefined || validConcepts(art.concepts))
      result.art = { domain, concepts: art.concepts?.slice(), operation };
  } else if (mode === 'design-run' && (subject.registered ? ['modify', 'fresh'].includes(operation) : operation === 'new')) {
    const concept = subject.concept_id ?? (!subject.registered ? 'main' : undefined);
    if (conceptId(concept)) result.design = { productId: target.product_id, domain, concept,
      operation, source: subject.inheritance_source };
  }
  return result;
}

export async function restoreProduct(control: ProductControl & Pick<RunnerControl, 'recovery'>,
  prior: Subject, token: symbol, owns: () => boolean) {
  const { request, project, design, art } = prior;
  const { commands } = control;
  const current = () => owns() && !control.config.uncertain && !control.recovery.saved?.reference;
  if (!current() || !await bindProduct(control, request, current, token)) return false;
  const view = () => control.snapshot.observation;
  const subject = () => request.mode === 'design-run' ? view()?.design_run : selectedArt(view());
  const bound = () => {
    const next = subject();
    return current() && control.observationFresh && !control.snapshot.deliveryIncomplete
      && view()?.run_mode === request.mode && view()?.target.project === project
      && next?.target?.project === project && next.target.product === request.product
      && next.target.product_id === request.registration && !next.discussion_run_id && !selectedArt(view())?.workload_id;
  };
  if (!bound() || subject()?.domain) return false;
  const send = async (args: string, ready: () => boolean, observed: () => boolean) =>
    await confirmedCommand(control, '/subject ' + args,
      () => bound() && ready() && control.tabCommand('/subject', token).state === 'available',
      current, observed, 'configuration-only')
    && bound() && observed();
  const empty = () => !subject()?.domain;
  if (design) {
    // Registered choices need a new operation decision. Creation and inheritance are never replayed.
    if (design.operation !== 'new' || design.concept !== 'main' || design.source) {
      commands.previousDesign = design;
      return true;
    }
    const discovered = () => commands.subjects?.some(row => row.id === design.domain && !row.registered) === true
      && !Object.keys(commands.subjectList?.concepts?.[design.domain] ?? {}).length;
    if (commands.subjectList ? !discovered() : !await send('--list', empty, discovered)) return false;
    return send(design.domain, () => empty() && discovered(), () => {
      const next = subject();
      return next?.domain === design.domain && next.operation === 'new' && next.registered === false
        && !next.inheritance_source && (next.concept_id ?? 'main') === 'main';
    });
  }
  if (!art) return true;
  // Explicit keys prevent a changed domain from expanding the selection to new concepts.
  const selection = [art.domain, ...art.concepts ?? []].join(' ');
  const selected = () => {
    const next = selectedArt(view());
    return next?.domain === art.domain && next.stage === 'operation' && same(next.concepts, art.concepts);
  };
  if (!await send(selection, empty, selected)) return false;
  const operation = () => selected() && subject()?.operation === art.operation;
  return operation() || send(art.operation, () => selected() && !subject()?.operation, operation);
}
