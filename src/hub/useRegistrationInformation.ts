import { useRef, useState } from 'react';
import type { MessageKey } from './i18n';
import type { Json, RegistrationView, SettingsEntry } from './projectManagement';
import type { RegistrationEdit } from './useProjectRegistration';
import { scalarType } from './ProjectEntryPresentation';

const newInformation = 'new_project_information';
const linkFolder = 'link_existing_project_folder';
const folderId = '__project_folder__';
const folderAction = '__folder_path__';
const productId = 'project.metadata.product_name';

export function registrationDestination(view: RegistrationView, phaseId: string) {
  return view.navigation?.method === 'registration.navigate' &&
    view.navigation.phases.some(phase => phase.id === phaseId && !phase.current && phase.visited && phase.available);
}

const labels: Record<string, MessageKey> = {
  __project_id__: 'project.nameField',
  __link_project_id__: 'project.nameField',
  [productId]: 'project.productField',
  'project.metadata.organization_name': 'project.organizationField',
  [folderId]: 'project.folderStep',
};

const stagedValue = (entry: SettingsEntry) => entry.id === folderAction ? folderId : entry.id;

export function registrationScalarType(entry: SettingsEntry) {
  if (entry.field?.id !== stagedValue(entry)) return;
  return scalarType(entry, 'registration.set', ['scalar', 'disabled', 'path_action']);
}

function editable(entry: SettingsEntry) {
  return !!registrationScalarType(entry) && entry.enabled && entry.field?.editable === true;
}

function inputFor(view: RegistrationView, id?: string, type?: string) {
  const input = view.user_action;
  if (input?.kind === 'input' && !input.protected && input.setting_id === id && type &&
      input.continuation === 'registration.submit' && input.types[0] === type && input.types.length === 1) return input;
}

type FieldIssue = { id: string; invalid?: boolean; unverified?: boolean };

export function useRegistrationInformation(view: RegistrationView, edit: RegistrationEdit, locked: boolean,
  fieldEdit: boolean) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [issue, setIssue] = useState<FieldIssue>();
  const [advanceIssue, setAdvanceIssue] = useState(false);
  const [unavailableInteraction, setUnavailableInteraction] = useState<string>();
  const [snapshot, setSnapshot] = useState<{ phase: string; entries: SettingsEntry[] }>();
  const [heldPage, setHeldPage] = useState<RegistrationView>();
  const running = useRef(false);
  const automaticProduct = useRef<string>();
  const editedProduct = useRef(false);

  const working = !!heldPage;
  const presentation = heldPage ?? view;
  const phase = presentation.phase ?? presentation.screen;
  const isLinkedFolder = phase === linkFolder;
  const pendingId = presentation.user_action?.kind === 'input' ? presentation.user_action.setting_id : undefined;
  const pendingInline = snapshot?.phase === phase && snapshot.entries.some(entry =>
    stagedValue(entry) === pendingId && !!inputFor(presentation, pendingId, registrationScalarType(entry)));
  const source = !presentation.user_action && (presentation.screen === phase || presentation.screen === 'new_project_data_sheet')
    ? presentation.entries : [];
  const entries = snapshot && pendingInline ? snapshot.entries : source;
  const fields = entries.filter(entry => !!registrationScalarType(entry) &&
    (entry.id !== folderAction || (isLinkedFolder && 'project_folder' in presentation)));
  const folder = fields.find(entry => stagedValue(entry) === folderId);
  const acceptedFolder = isLinkedFolder && folder && editable(folder) && !presentation.user_action
    ? presentation.project_folder || undefined : undefined;
  const next = entries.find(entry => entry.id === 'continue');
  const product = fields.find(entry => entry.id === productId);
  const rawProduct = product?.field?.value;
  const mirrorsName = phase === newInformation && fields.some(entry => entry.id === '__project_id__') &&
    !view.restoredEntry && !editedProduct.current &&
    (!rawProduct || rawProduct === automaticProduct.current);
  const productDefault = draft.__project_id__ ?? presentation.project_id ?? '';
  const staged = mirrorsName && productDefault !== (rawProduct ?? '')
    ? { ...draft, [productId]: productDefault } : draft;
  const hasEdits = fields.some(entry => editable(entry) && staged[stagedValue(entry)] !== undefined);
  const inline = fields.length > 0;
  const formLocked = locked || working || !!issue?.unverified;

  function change(id: string, value: string) {
    if (id === productId) editedProduct.current = true;
    setDraft(current => ({ ...current, [id]: value }));
    setIssue(current => current?.id === id ? undefined : current);
    setAdvanceIssue(false);
    setUnavailableInteraction(undefined);
  }

  async function run(current: RegistrationView, method: string, params?: Record<string, unknown>, id?: string) {
    const admission = await edit(method, params, current);
    const result = await admission?.settled;
    if (result?.operation?.terminal && result.outcome === 'success' && result.view) return result.view;
    if (id && result?.outcome !== 'unsent' && result?.outcome !== 'cancelled') setIssue({
      id, unverified: !!result && (!result.view || result.outcome === 'unverified') });
  }

  function start() {
    if (formLocked || running.current) return false;
    running.current = true;
    setHeldPage(view);
    setIssue(undefined);
    setAdvanceIssue(false);
    setUnavailableInteraction(undefined);
    return true;
  }

  async function submitInformation(destination?: string, only?: string, after?: { method: string; params?: Record<string, unknown> }) {
    if (destination && !registrationDestination(view, destination)) return;
    if (!start()) return;
    if (inline) setSnapshot({ phase, entries });
    let current = view;
    const accepted: string[] = [];
    try {
      const edited = fields.filter(entry => editable(entry) &&
        (!only || only === stagedValue(entry)) && staged[stagedValue(entry)] !== undefined);
      if (!destination && !only && !after && !edited.length && folder && acceptedFolder) edited.push(folder);
      // A rejected input still owns the interaction. Correct it before opening another field.
      const order = pendingInline
        ? [...edited.filter(entry => stagedValue(entry) === pendingId),
           ...edited.filter(entry => stagedValue(entry) !== pendingId)]
        : edited;
      for (const entry of order) {
        const id = stagedValue(entry);
        const type = registrationScalarType(entry);
        let input = inputFor(current, id, type);
        const text = staged[id] ?? acceptedFolder ?? '';
        const value: Json = type === 'string' ? text : text === '' ? null : Number(text);
        if (typeof value === 'number' && (!Number.isFinite(value) || (type === 'integer' && !Number.isSafeInteger(value)))) {
          setIssue({ id, invalid: true });
          return;
        }
        if (!input) {
          const action = current.entries.find(row => row.id === entry.id);
          if (!action || !editable(action)) { setIssue({ id }); return; }
          if (action.field?.continuation === 'registration.set') {
            if (!fieldEdit) { setIssue({ id }); return; }
            const updated = await run(current, 'registration.set', { action_id: action.id, value }, id);
            if (!updated) return;
            current = updated;
            accepted.push(id);
            if (current.closed || (current.phase ?? current.screen) !== phase) break;
            continue;
          }
          const actions = action.selection?.invoke_actions ?? [action.id];
          for (const actionId of actions) {
            if (!current.entries.some(row => row.id === actionId && row.enabled && row.kind !== 'execute')) {
              setIssue({ id });
              return;
            }
            const opened = await run(current, 'registration.invoke', { action_id: actionId }, id);
            if (!opened) return;
            current = opened;
          }
          input = inputFor(current, id, type);
        }
        if (!input || (current.phase ?? current.screen) !== phase) { setIssue({ id }); return; }
        const updated = await run(current, input.continuation, { value }, id);
        if (!updated) return;
        current = updated;
        if (id === productId && mirrorsName) automaticProduct.current = text;
        accepted.push(id);
        if (current.closed || (current.phase ?? current.screen) !== phase) break;
        if (current.screen === phase) setSnapshot({ phase, entries: current.entries });
      }
      if (only) return current;
      if (destination) {
        if (registrationDestination(current, destination)) {
          await run(current, 'registration.navigate', { phase_id: destination });
        } else if (current.navigation?.phases.some(stage => stage.id === destination && !stage.current)) {
          setUnavailableInteraction(current.interaction_id);
        }
      } else if (after && !current.closed && (current.phase ?? current.screen) === phase && !current.user_action) {
        const id = after.params?.action_id;
        const entry = current.entries.find(row => row.id === id && row.enabled);
        if (after.method === 'registration.back' && current.back_available) {
          await run(current, after.method);
        } else if (entry && (after.method !== 'registration.set' ||
            (entry.field?.editable === true && entry.field.continuation === after.method))) {
          await run(current, after.method, after.params);
        }
      } else if (!only && next && !current.closed && (current.phase ?? current.screen) === phase) {
        if (!current.user_action && current.entries.some(row => row.id === 'continue' && row.enabled)) {
          await run(current, 'registration.invoke', { action_id: 'continue' });
        } else {
          setAdvanceIssue(true);
        }
      }
    } finally {
      if (accepted.length) setDraft(previous => {
        const remaining = { ...previous };
        for (const id of accepted) delete remaining[id];
        return remaining;
      });
      running.current = false;
      setHeldPage(undefined);
    }
  }

  function inputValue(entry: SettingsEntry) {
    const id = stagedValue(entry);
    const scalar = inputFor(presentation, id, registrationScalarType(entry));
    const accepted = scalar?.accepted_value ?? (isLinkedFolder ? presentation.project_folder : entry.field?.value);
    return staged[id] ?? (typeof accepted === 'string' || typeof accepted === 'number' ? String(accepted) : '');
  }

  const visibleEntries = (pendingInline ? entries : presentation.entries).filter(entry => {
    if (inline && next && entry.id === next.id) return false;
    if (entry.id === folderAction && phase === newInformation) return false;
    if (entry.kind === 'data_sheet') {
      if (!entry.selection && ['browse_files', 'deployment:browse'].includes(entry.id)) return false;
      const primary = entry.id === 'deployment:browse' ? 'deployment:path' : undefined;
      if (primary && presentation.entries.some(row => row.id === primary && row.enabled && row.selection)) return false;
    }
    if (entry.id === 'create_directory' || entry.kind === 'path_choice' ||
        (presentation.directory && !entry.selection)) return false;
    return !isLinkedFolder || !folder || fields.includes(entry);
  });

  return {
    fields: fields.map(entry => ({
      id: stagedValue(entry), entry, label: labels[stagedValue(entry)], value: inputValue(entry),
      type: registrationScalarType(entry)!, changed: staged[stagedValue(entry)] !== undefined,
      editable: editable(entry) && (entry.field?.continuation !== 'registration.set' || fieldEdit),
      issue: issue?.id === stagedValue(entry) ? issue : undefined,
    })),
    presentation,
    folderId, formLocked, working, pendingInline, visibleEntries,
    folderIssue: !inline && isLinkedFolder && presentation.screen === linkFolder,
    showContinue: inline && (!!next || isLinkedFolder),
    canContinue: !formLocked && (isLinkedFolder ? hasEdits || !!acceptedFolder
      : !!next?.enabled || hasEdits || pendingInline),
    continueLabel: next?.label, advanceIssue, destinationUnavailable: unavailableInteraction === view.interaction_id,
    hasEdits, pendingId, change, submitInformation,
    clearEdits(ids: string[]) {
      setDraft(previous => {
        const remaining = { ...previous };
        for (const id of ids) delete remaining[id];
        return remaining;
      });
      setIssue(current => current && ids.includes(current.id) ? undefined : current);
    },
  };
}
