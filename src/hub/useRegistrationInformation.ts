import { useRef, useState } from 'react';
import type { MessageKey } from './i18n';
import type { Diagnostic, RegistrationView, SettingsEntry } from './projectManagement';
import type { RegistrationEdit } from './useProjectRegistration';

const newInformation = 'new_project_information';
const linkInformation = 'link_existing_project_information';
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
  'project.metadata.company_name': 'project.organizationField',
  [folderId]: 'project.folderStep',
};

const stagedValue = (entry: SettingsEntry) => entry.id === folderAction ? folderId : entry.id;

function field(entry: SettingsEntry) {
  const id = stagedValue(entry);
  return entry.field?.id === id && entry.field.type === 'string' && !entry.field.protected &&
    (entry.kind === 'scalar' || entry.kind === 'disabled' || entry.id === folderAction) && labels[id];
}

function editable(entry: SettingsEntry) {
  return !!field(entry) && entry.enabled && !!entry.field?.editable;
}

function inputFor(view: RegistrationView, id?: string) {
  const input = view.user_action;
  if (input?.kind === 'input' && !input.protected && input.setting_id === id &&
      input.continuation === 'registration.submit' && input.types.includes('string') &&
      (input.accepted_value == null || typeof input.accepted_value === 'string')) return input;
}

type FieldIssue = { id: string; diagnostic?: Diagnostic; guidance?: string; unverified?: boolean };

export function useRegistrationInformation(view: RegistrationView, edit: RegistrationEdit, locked: boolean) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [issue, setIssue] = useState<FieldIssue>();
  const [advanceIssue, setAdvanceIssue] = useState(false);
  const [unavailableInteraction, setUnavailableInteraction] = useState<string>();
  const [snapshot, setSnapshot] = useState<{ phase: string; entries: SettingsEntry[] }>();
  const [heldPage, setHeldPage] = useState<RegistrationView>();
  const running = useRef(false);

  const working = !!heldPage;
  const presentation = heldPage ?? view;
  const phase = presentation.phase ?? presentation.screen;
  const isInformation = phase === newInformation || phase === linkInformation;
  const isLinkedFolder = phase === linkFolder;
  const pendingId = presentation.user_action?.kind === 'input' ? presentation.user_action.setting_id : undefined;
  const pendingInline = snapshot?.phase === phase && !!inputFor(presentation, pendingId) &&
    snapshot.entries.some(entry => stagedValue(entry) === pendingId && field(entry));
  const source = presentation.screen === phase && (isInformation || isLinkedFolder) ? presentation.entries : [];
  const entries = snapshot && pendingInline ? snapshot.entries : source;
  const fields = entries.filter(entry => !!field(entry) &&
    (entry.id !== folderAction || (isLinkedFolder && 'project_folder' in presentation)));
  const folder = fields.find(entry => stagedValue(entry) === folderId);
  const acceptedFolder = isLinkedFolder && folder && editable(folder) && !presentation.user_action
    ? presentation.project_folder || undefined : undefined;
  const next = isInformation ? entries.find(entry => entry.id === 'continue') : undefined;
  const hasEdits = fields.some(entry => editable(entry) && draft[stagedValue(entry)] !== undefined);
  const inline = fields.length > 0;
  const formLocked = locked || working || !!issue?.unverified;

  function change(id: string, value: string) {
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
      id, diagnostic: result?.diagnostic, guidance: result?.view?.guidance,
      unverified: !result?.view || result.outcome === 'unverified' });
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

  async function submitInformation(destination?: string) {
    if (destination && !registrationDestination(view, destination)) return;
    if (!start()) return;
    if (inline) setSnapshot({ phase, entries });
    let current = view;
    const accepted: string[] = [];
    try {
      const staged = fields.filter(entry => draft[stagedValue(entry)] !== undefined);
      if (!destination && !staged.length && folder && acceptedFolder) staged.push(folder);
      // A rejected input still owns the interaction. Correct it before opening another field.
      const order = pendingInline
        ? [...staged.filter(entry => stagedValue(entry) === pendingId),
           ...staged.filter(entry => stagedValue(entry) !== pendingId)]
        : staged;
      for (const entry of order) {
        const id = stagedValue(entry);
        if (!inputFor(current, id)) {
          const action = current.entries.find(row => row.id === entry.id);
          if (!action || !editable(action)) { setIssue({ id }); return; }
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
        }
        const input = inputFor(current, id);
        if (!input || (current.phase ?? current.screen) !== phase) { setIssue({ id }); return; }
        const updated = await run(current, input.continuation, { value: draft[id] ?? acceptedFolder }, id);
        if (!updated) return;
        current = updated;
        if (isLinkedFolder && !current.project_folder) { setIssue({ id, unverified: true }); return; }
        accepted.push(id);
        if (current.closed || (current.phase ?? current.screen) !== phase) break;
        if (current.screen === phase) setSnapshot({ phase, entries: current.entries });
      }
      if (destination) {
        if (registrationDestination(current, destination)) {
          await run(current, 'registration.navigate', { phase_id: destination });
        } else if (current.navigation?.phases.some(stage => stage.id === destination && !stage.current)) {
          setUnavailableInteraction(current.interaction_id);
        }
      } else if (isInformation && !current.closed && (current.phase ?? current.screen) === phase) {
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
    const scalar = inputFor(presentation, id);
    const accepted = scalar?.accepted_value ?? (isLinkedFolder ? presentation.project_folder : entry.field?.value);
    return draft[id] ?? (typeof accepted === 'string' ? accepted : '');
  }

  const visibleEntries = presentation.entries.filter(entry => {
    if (fields.some(row => row.id === entry.id) || (inline && entry.id === 'continue')) return false;
    if (entry.id === folderAction && phase === newInformation) return false;
    if (entry.kind === 'data_sheet') {
      if (!entry.selection && ['browse_files', 'deployment:browse'].includes(entry.id)) return false;
      const primary = entry.id === 'deployment:browse' ? 'deployment:path' : undefined;
      if (primary && presentation.entries.some(row => row.id === primary && row.enabled && row.selection)) return false;
    }
    if (entry.id === 'create_directory' || entry.kind === 'path_choice' ||
        (presentation.directory && !entry.selection)) return false;
    return !isLinkedFolder || !folder;
  });

  return {
    fields: fields.map(entry => ({
      id: stagedValue(entry), label: labels[stagedValue(entry)], value: inputValue(entry),
      editable: editable(entry), issue: issue?.id === stagedValue(entry) ? issue : undefined,
    })),
    presentation,
    projectName: draft.__project_id__ ?? draft.__link_project_id__ ?? presentation.project_id,
    productId, folderId, folderSelection: folder?.selection, formLocked, working, pendingInline, visibleEntries,
    folderIssue: !inline && isLinkedFolder && presentation.screen === linkFolder,
    showContinue: inline && (!!next || isLinkedFolder),
    canContinue: !formLocked && (isLinkedFolder ? hasEdits || !!acceptedFolder
      : !!next?.enabled || hasEdits || pendingInline),
    continueLabel: next?.label, advanceIssue, destinationUnavailable: unavailableInteraction === view.interaction_id,
    change, submitInformation,
  };
}
