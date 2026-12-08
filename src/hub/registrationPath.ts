import type { PathSelection, RegistrationView } from './projectManagement';
import type { RegistrationEdit } from './useProjectRegistration';

export function supportsRegistrationPath(selection?: PathSelection): selection is PathSelection {
  return !!selection && (selection.kind === 'directory' || selection.kind === 'file') &&
    selection.continuation === 'registration.submit' && Array.isArray(selection.invoke_actions) &&
    selection.invoke_actions.every(id => typeof id === 'string' && !!id);
}

export async function submitRegistrationPath(view: RegistrationView, selection: PathSelection, path: string,
  edit: RegistrationEdit, isCurrent: (current: RegistrationView) => boolean) {
  let current = view;
  for (const id of selection.invoke_actions) {
    if (!isCurrent(current) || current.user_action ||
        !current.entries.some(row => row.id === id && row.enabled && row.kind !== 'execute')) return;
    const admission = await edit('registration.invoke', { action_id: id }, current);
    const result = await admission?.settled;
    if (!result?.operation?.terminal || result.outcome !== 'success' || !result.view) return result?.view;
    current = result.view;
  }
  const input = current.user_action;
  if (!isCurrent(current) || input?.kind !== 'input' || input.protected || !input.types.includes('string') ||
      input.continuation !== selection.continuation ||
      (selection.field_id != null && input.setting_id !== selection.field_id)) return;
  const admission = await edit(selection.continuation, { value: path }, current);
  return (await admission?.settled)?.view;
}
