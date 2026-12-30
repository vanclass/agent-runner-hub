import { createContext, useRef, useState } from 'react';
import { managementRequest, type SettingsView, type RegistrationView } from './projectManagement';
import { diagnosticText } from './ProjectDiagnostic';
import { errorText, tr, t } from './i18n';

export type Origin = SettingsView | RegistrationView;
type Choice = { key: string; tag: string; edition: string };
type TemplateAction = { operation: 'install_templates' | 'delete_templates'; key: string };
type Templates = {
  status: 'missing' | 'installed' | 'changed' | 'shared' | 'independent' | 'conflict' | 'unverified';
  version?: string; path?: string; action?: TemplateAction | null;
};
export type Inventory = {
  root: string; default?: string; editions: Record<string, string>;
  engines: (Choice & { executable: string; external: boolean; version: string;
    removal: 'remove' | 'unregister'; actions: string[]; templates: Templates })[];
};
type Catalog = Pick<Inventory, 'editions'> & { tags: string[]; stale: boolean; workerId: number };
export type Product = { tag?: string; edition?: string; status: string; choices: Choice[] };
export type Action = { operation: 'view' | 'catalog' | 'install' | 'register' | 'select' | 'required' |
  'default' | 'move' | 'keep' | 'remove' | 'unregister' | 'reinstall' | 'open' | 'cancel' | TemplateAction['operation'];
  path?: string; key?: string; tag?: string; edition?: string; refresh?: boolean };
type Review = Pick<Action, 'operation' | 'path' | 'tag' | 'edition'> & { clears_default?: boolean };
type Confirmation = Review | { engine: Review; origin: unknown };
type Result = Partial<Inventory & Catalog> & {
  operation: string; status: string; selected?: boolean; key?: string; engine?: Product; view?: Origin;
  confirmation?: Confirmation; error?: string; refresh_error?: string; selection_error?: string; code?: string;
};

export function useGodot(accept: (previous: Origin, next: Origin) => void) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [inventory, setInventory] = useState<Inventory>();
  const [busy, setBusy] = useState<Action['operation']>();
  const [log, setLog] = useState<string[]>([]);
  const pending = useRef(false);
  const lost = useRef(new Set<number>());

  function record(line: string) {
    setLog(items => [...items, line]);
  }
  function progress(worker: number, event: { operation?: unknown; status?: unknown }) {
    if (typeof event.operation === 'string' && typeof event.status === 'string') {
      record(`#${worker} · ${event.operation} · ${event.status}`);
    }
  }
  function disconnect(worker: number) {
    lost.current.add(worker);
    setCatalog(old => old?.workerId === worker ? undefined : old);
  }

  async function request(action: Action, origin?: Origin, confirmation?: Confirmation) {
    if (pending.current) return;
    pending.current = true;
    setBusy(action.operation);
    const product = action.operation === 'catalog' ? undefined : origin;
    const worker = product?.workerId ?? (action.operation === 'install' ? catalog?.workerId : undefined);
    try {
      const params = product ? { ...action, confirmation, draft_id: product.draft_id,
        interaction_id: product.interaction_id ?? null } : { ...action, confirmation };
      const reply = await managementRequest<Result>(product ? 'godot.product' : 'godot.manage', params, worker);
      const result = reply.result;
      if (!result || reply.settled || (worker != null && worker !== reply.workerId)) {
        throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
      }
      if (result.engines && result.root && result.editions) {
        setInventory({ engines: result.engines, root: result.root, default: result.default, editions: result.editions });
      }
      if (action.operation === 'catalog' && result.tags?.length && result.editions && !lost.current.has(reply.workerId)) {
        setCatalog({ tags: result.tags, editions: result.editions, stale: !!result.stale, workerId: reply.workerId });
      }
      if (result.status === 'failed' || result.selection_error || reply.outcome !== 'success') {
        throw new Error([result.code, result.error, result.refresh_error, result.selection_error,
          diagnosticText(reply.diagnostic)].filter(Boolean).join(' · ') || reply.outcome);
      }
      if (product) {
        const next = result.view;
        if (!next || next.draft_id !== product.draft_id || lost.current.has(product.workerId) ||
            ('intent' in product ? !('intent' in next) || next.intent !== product.intent : 'intent' in next)) {
          throw new Error(t('godot.changed'));
        }
        if (result.selected) accept(product, { ...next, workerId: product.workerId });
      }
      record(`${action.operation} · ${result.status}`);
      return result;
    } catch (error) {
      record(`${action.operation} · ${tr(errorText(error))}`);
      throw error;
    } finally {
      if (product && ['register', 'required', 'install'].includes(action.operation)) setInventory(undefined);
      setBusy(undefined);
      pending.current = false;
    }
  }
  return { request, busy, catalog, inventory, progress, disconnect, log };
}

export type Godot = ReturnType<typeof useGodot>;
export const GodotContext = createContext<Godot | undefined>(undefined);

export function useEngineAction(godot: Godot, origin?: Origin) {
  const [review, setReview] = useState<{ action: Action; confirmation: Confirmation }>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  async function run(action: Action, confirmation?: Confirmation) {
    if (godot.busy) return;
    setReview(undefined);
    setStatus(undefined);
    setError(undefined);
    try {
      const result = await godot.request(action, origin, confirmation);
      if (!result) return;
      if (result.status === 'confirmation_required' && result.confirmation) {
        setReview({ action, confirmation: result.confirmation });
      } else {
        setStatus(result.status);
      }
      return result;
    } catch (e) {
      setError(tr(errorText(e)));
    }
  }
  return { run, review, error, status, godot };
}
