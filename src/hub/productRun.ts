import { selectSubject } from './RunnerCommands';
import { record } from './runnerConfigContract';
import type { RunnerControl } from './runnerControl';
import { isDesignMode } from './runnerRunContract';

export const productRunEvent = 'project-product-run';
export type ProductRun = {
  mode: 'design-run' | 'art-run';
  product: string;
  registration: string | null;
  members: string[];
};

function validKey(value: unknown): value is string {
  return typeof value === 'string' && !!value && value === value.trim() && !/[\x00-\x1f\x7f\x85\u2028\u2029]/.test(value);
}

export function productRun(value: unknown): ProductRun | undefined {
  if (!record(value)) return;
  const { mode, product, registration, members } = value;
  if (typeof mode !== 'string' || !isDesignMode(mode) || !validKey(product)
    || registration !== null && !validKey(registration)
    || !Array.isArray(members) || !members.every(validKey) || !members.includes(product)) return;
  return { mode, product, registration, members };
}

export async function bindProduct(control: RunnerControl, request: ProductRun, current: () => boolean) {
  const { mode, product, registration, members } = request;
  const { config } = control;
  const targets = config.currentCatalog?.options.targets ?? (await config.inspect(undefined, true))?.catalog?.options.targets;
  if (!current() || !targets) return false;
  // Management lists registration keys. Target selection folds repository members into their Project.
  const owners = targets.filter(item => item.owner === 'Project' && members.includes(item.project));
  if (owners.length !== 1) return false;
  const { id, project } = owners[0];
  const configured = () => {
    const view = control.snapshot.observation;
    return current() && !config.uncertain && control.observationFresh && !control.snapshot.deliveryIncomplete
      && view?.run_mode === mode && view.target.binding_state === 'bound' && view.target.owner === 'Project'
      && view.target.project === project && config.settings?.target === id
      && config.pendingSettings.run_mode == null && config.pendingSettings.target == null;
  };
  if (!configured()) {
    if (config.uncertain || config.reservationPending) return false;
    config.resetDraft();
    config.setDraft({ run_mode: mode, target: id });
    if (await config.createPlan() !== 'accepted' || !current() || !config.canApply
      || config.plan?.plan_status !== 'ready' || Object.keys(config.plan.reservations ?? {}).length) return false;
    const application = await config.apply(undefined, current);
    if (!current() || application?.result?.apply_status !== 'applied') return false;
    config.resetDraft();
    if (!configured()) await control.fresh();
    if (!configured()) return false;
  }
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
  const available = () => configured() && !binding() && control.tabCommand('/subject').state === 'available';
  return available() && await selectSubject(control, '/subject product ' + product, available, current, verified) && verified();
}
