import { confirmedCommand } from './RunnerCommands';
import { record, same } from './runnerConfigContract';
import type { RunnerControl } from './runnerControl';
import { isDesignMode } from './runnerRunContract';

export const productRunEvent = 'project-product-run';
export type ProductRun = {
  mode: 'design-run' | 'art-run' | 'language-run';
  product: string;
  registration: string | null;
  members: string[];
  discussion?: string;
};

function validKey(value: unknown): value is string {
  return typeof value === 'string' && !!value && value === value.trim() && !/[\x00-\x1f\x7f\x85\u2028\u2029]/.test(value);
}

export function productRun(value: unknown): ProductRun | undefined {
  if (!record(value)) return;
  const { mode, product, registration, members, discussion } = value;
  if (typeof mode !== 'string' || mode !== 'language-run' && !isDesignMode(mode) || !validKey(product)
    || registration !== null && !validKey(registration)
    || !Array.isArray(members) || !members.every(validKey) || !members.includes(product)) return;
  return { mode, product, registration, members,
    ...(mode === 'language-run' && validKey(discussion) ? { discussion } : {}) };
}

export function releaseNeeded(control: RunnerControl) {
  const plan = control.config.plan, view = control.snapshot.observation;
  return plan?.plan_status === 'confirmation_required' && !plan.continuation
    && plan.required_confirmations.length > 0 && plan.required_confirmations.every(key =>
      ['release_context_in_runner_terminal','release_direct_context_in_runner_terminal'].includes(key))
    && !view?.language_run?.target && !view?.design_run?.target && !view?.art_run?.target;
}

export async function releaseForLanguage(control: RunnerControl) {
  const origin = control.authenticatedConnection;
  const plan = control.config.plan;
  const current = () => !!origin && same(origin, control.authenticatedConnection);
  const available = () => current() && control.config.plan === plan && releaseNeeded(control)
    && control.tabCommand('/clear').state === 'available';
  return available() && await confirmedCommand(control, '/clear', available, current, () => false);
}

export type ProductControl = Pick<RunnerControl, 'config' | 'language' | 'snapshot' | 'observationFresh'
  | 'fresh' | 'tabCommand' | 'commands' | 'when'>;

export async function bindProduct(control: ProductControl, request: ProductRun, current: () => boolean, assignment?: symbol) {
  const { mode, product, registration, members } = request;
  const { config } = control;
  const language = mode === 'language-run';
  if (language && !control.language.available) return false;
  const targets = config.currentCatalog?.options.targets ?? (await config.inspect(undefined, true))?.catalog?.options.targets;
  if (!current() || !targets) return false;
  // Management lists registration keys. Target selection folds repository members into their Project.
  const owners = targets.filter(item => item.owner === 'Project' && members.includes(item.project));
  if (owners.length !== 1) return false;
  const { id, project } = owners[0];
  const active = control.snapshot.observation;
  if (language && (active?.design_run?.target || active?.art_run?.target
    || active?.language_run && (active.language_run.target?.project !== project
      || active.language_run.target?.product !== product
      || registration && active.language_run.target.product_id !== registration))) return false;
  const configured = () => {
    const view = control.snapshot.observation;
    return current() && !config.uncertain && control.observationFresh && !control.snapshot.deliveryIncomplete
      && !!view && (language || view.run_mode === mode) && view.target.binding_state === 'bound' && view.target.owner === 'Project'
      && view.target.project === project && config.settings?.target === id
      && config.pendingSettings.run_mode == null && config.pendingSettings.target == null;
  };
  if (!configured()) {
    if (config.uncertain || config.reservationPending) return false;
    config.resetDraft();
    config.setDraft(language ? { target: id } : { run_mode: mode, target: id });
    const outcome = await config.createPlan();
    const continuation = language && config.plan?.plan_status === 'confirmation_required' && config.plan.continuation;
    if ((!continuation && (outcome !== 'accepted' || config.plan?.plan_status !== 'ready'))
      || !current() || !config.canApply || Object.keys(config.plan?.reservations ?? {}).length) return false;
    const application = await config.apply(undefined, current);
    if (!current() || application?.result?.apply_status !== 'applied') return false;
    config.resetDraft();
    if (!configured()) await control.fresh();
    if (!configured()) return false;
  }
  if (language) return control.language.bind(project, request, configured);
  const binding = () => {
    const view = control.snapshot.observation;
    return (mode === 'art-run' ? view?.art_run : view?.design_run)?.target;
  };
  const verified = () => {
    const target = binding();
    return configured() && target?.project === project && target.product === product
      && validKey(target.product_id) && (!registration || registration === target.product_id);
  };
  if (binding()) return verified();
  if (assignment && registration && control.language.available) {
    const resolved = await control.language.lookupProduct(project, product);
    if (resolved?.product_id !== registration) return false;
  }
  const available = () => configured() && !binding() && control.tabCommand('/subject', assignment).state === 'available';
  return available() && await confirmedCommand(control, '/subject product ' + product, available, current, verified,
    assignment ? 'configuration-only' : undefined) && verified();
}
