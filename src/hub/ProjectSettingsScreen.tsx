import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { draftKey, projectKey, type ProjectIdentity } from './projectManagement';
import { ProjectActivityOverview } from './ProjectActivityOverview';
import type { ContextMenuAnchor } from './HubContextMenu';
import { ProductRunActions } from './ProductRunActions';
import { projectGroups } from './ProjectInventory';
import { DiagnosticDetails, distinctDiagnostics } from './ProjectDiagnostic';
import { RepositorySettings } from './RepositorySettings';
import type { AccountRequest } from './ProjectStructure';
import { operationDiagnostic, operationPresentationDiagnostics, outcomeLabel, ProjectOperationDetails, ProjectResultSummary } from './ProjectOperationDetails';
import { ProjectSettingsView, SettingsDiagnostics, type SettingsInputMemory } from './ProjectSettingsView';
import type { useProjectManagement } from './useProjectManagement';

export function ProjectSettingsScreen({ model, active, openDetails, windowGeneration }: {
  model: ReturnType<typeof useProjectManagement>; active: boolean; openDetails: (id: string, showLog?: boolean) => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t, tr } = useHubTranslation();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<string>());
  function toggle(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const settingsInputs = useRef<SettingsInputMemory>(new Map());
  const accounts = useRef(new Map<string, AccountRequest>());
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const matches = (text: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const groups = projectGroups(model);
  const searching = !!query.trim();
  const visible = groups.flatMap(({ id, repo, members }) => {
    const group = repo?.structure === 'multi' ? repo : undefined;
    const items = members.filter(item => matches(name(item)) || (group && matches(group.display_name)));
    if (!items.length) return [];
    const expanded = !group || searching || !collapsed.has(group.repository_id);
    const rows = expanded ? items.map(item => ({ key: projectKey(item), group, item, expanded })) : [];
    return group ? [{ key: id, group, item: undefined, expanded }, ...rows] : rows;
  });
  const selectedKey = model.selected && projectKey(model.selected);
  const repository = groups.find(group => group.members.some(member => projectKey(member) === selectedKey))?.repo;
  const [menu, setMenu] = useState<{ key: string; anchor: ContextMenuAnchor }>();
  const target = visible.find(row => row.key === menu?.key)?.item;
  useEffect(() => {
    if (!active || !target) setMenu(undefined);
  }, [active, target]);
  const membership = target && groups.find(group => group.members.includes(target));
  const [repositoryTab, setRepositoryTab] = useState<string>();
  const activity = model.activity;
  const canEditRepository = ['open', 'review', 'apply', 'discard'].every(action =>
    model.methods.includes('repositories.' + action));
  const project = model.selected?.owner === 'Project' ? model.selected.project : undefined;
  const draft = model.scm.editor?.draft;
  const sameScope = !!draft && (draft.repository_id
    ? draft.repository_id === repository?.repository_id : draft.project === project);
  const showRepository = !!project && !!sameScope && repositoryTab === selectedKey;
  const shown = [model.diagnostic, model.view?.diagnostic, model.view?.component_currency?.diagnostic,
    ...(model.view?.presentation_diagnostics ?? [])];
  const activityDiagnostics = distinctDiagnostics([model.releaseDiagnostic, activity?.diagnostic], shown);
  const status = (value: string) => outcomeLabel(value, t);
  const operationId = model.view?.operation_id ?? model.view?.recovery?.request_id;
  const attempt = operationId ? model.observer.attempts.get(operationId) : undefined;
  const openLog = (id: string) => openDetails(id, true);
  const reopenSettings = model.selected && <button disabled={model.pending || !connected}
    onClick={() => void model.openSettings(model.selected!)}>{t('project.reopenSettings')}</button>;
  return <div className="management-main" hidden={!active}>
      <aside className="management-projects" aria-label={t('project.list')}>
        <input type="search" aria-label={t('project.search')} placeholder={t('project.searchPlaceholder')} value={query}
          onChange={event => setQuery(event.target.value)} />
        <ul>{visible.map(({ key, item, group, expanded }, index) => {
          const reorder = connected && canOrder && !model.pending;
          const canDrop = () => reorder && dragged.current && dragged.current !== key &&
            !(group && visible.some(row => row.key === dragged.current && row.group === group && (!item || !row.item)));
          return <li key={key} data-project-key={item && key} data-drop-target={dropTarget === key} draggable={reorder}
            onKeyDown={event => {
              if (!reorder || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              const step = event.key === 'ArrowUp' ? -1 : 1;
              let next = index + step;
              while (group && visible[next]?.group === group && (!item || !visible[next].item)) next += step;
              if (visible[next]) { event.preventDefault(); void model.reorder(key, visible[next].key); }
            }}
            onDragStart={event => {
              dragged.current = key;
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', key);
            }}
            onDragOver={event => {
              if (!canDrop()) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setDropTarget(key);
            }}
            onDragLeave={() => setDropTarget(current => current === key ? undefined : current)}
            onDragEnd={() => { dragged.current = undefined; setDropTarget(undefined); }}
            onDrop={event => {
              event.preventDefault();
              if (canDrop() && dragged.current) void model.reorder(dragged.current, key);
              dragged.current = undefined;
              setDropTarget(undefined);
            }}>
            {!item && group && <button type="button" className="repository-heading" title={group.display_name + ' · ' + group.repository_id}
              aria-expanded={expanded} aria-disabled={searching} onClick={() => !searching && toggle(group.repository_id)}>
              <strong>{group.display_name} · {t('project.multiRepository')}</strong>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </button>}
            {item && <button type="button" disabled={!connected || model.pending} title={name(item)}
              data-member={!!group} aria-haspopup={item.owner === 'Project' ? 'menu' : undefined}
              onContextMenu={event => {
                if (item.owner !== 'Project') return;
                event.preventDefault();
                setMenu({ key, anchor: { x: event.clientX, y: event.clientY, invoker: event.currentTarget } });
              }}
              onKeyDown={event => {
                if (item.owner !== 'Project' || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
                event.preventDefault();
                const { left, bottom } = event.currentTarget.getBoundingClientRect();
                setMenu({ key, anchor: { x: left, y: bottom, invoker: event.currentTarget } });
              }}
              aria-current={model.selected && projectKey(model.selected) === key ? 'true' : undefined}
              onClick={() => { setRepositoryTab(undefined); void model.openSettings(item); }}>
              {name(item)}
            </button>}
          </li>;
        })}</ul>
        <ProductRunActions selected={target?.owner === 'Project' ? target : undefined}
          members={membership?.repo?.projects ?? membership?.members ?? []}
          enabled={connected && !model.pending && !model.connectionIssue}
          anchor={active ? menu?.anchor : undefined} dismiss={() => setMenu(undefined)} />
      </aside>
      <div className="management-content" aria-busy={model.pending}>
        {model.pending && <p role="status">{t('project.working')}</p>}
        {model.selected && <header className="project-content-heading">
          <h2>{name(model.selected)}</h2>
          <button className="project-return" onClick={() => {
            setRepositoryTab(undefined);
            model.deselect();
            model.clearFeedback();
          }}>← {t('project.latestActivity')}</button>
        </header>}
        {project && (canEditRepository || sameScope) && <div role="tablist" className="settings-tabs"
          aria-label={project} onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            event.currentTarget.querySelector<HTMLButtonElement>('button:enabled:not(:focus)')?.focus();
          }}>
          <button role="tab" aria-selected={!showRepository} onClick={() => setRepositoryTab(undefined)}>
            {t('project.settings')}
          </button>
          <button role="tab" aria-selected={showRepository} title={repository?.display_name ?? project}
            disabled={!connected || model.pending || (!!draft && !sameScope)}
            onClick={() => {
              setRepositoryTab(selectedKey);
              if (!draft) void model.scm.open(project, repository?.repository_id);
            }}>{t('project.repoSettings')}</button>
        </div>}
        {draft && <div className="settings-pane" hidden={sameScope && !showRepository}>
          {sameScope ? <>
            <div className="repository-scope">{t('project.affectedProjects')} · {draft.projects.join(', ')}</div>
            <RepositorySettings state={model.scm} disabled={!connected || model.pending} />
          </> : <details key={draft.draft_id}>
            <summary>{t('project.repoSettings')} · {draft.projects.join(', ')}</summary>
            <RepositorySettings state={model.scm} disabled={!connected || model.pending} />
          </details>}
        </div>}
        {model.selected ? <div className="settings-pane" hidden={showRepository}>
          {project && canEditRepository && !draft && repository && model.scm.result?.repository_id === repository.repository_id &&
            <p role="status">{t('project.repoSaved')} · {model.scm.result.projects.join(', ')}</p>}
          {model.view?.saved ? <section className="management-settings" aria-label={t('project.settings')}>
            <p role="status">{t('project.settingsSaved', { target: name(model.selected) })}</p>
            {reopenSettings}
            <SettingsDiagnostics view={model.view} />
          </section> : model.reopen ? null
          : model.view ? <ProjectSettingsView key={draftKey(model.view.workerId, model.view.draft_id)}
            view={model.view} projectName={name(model.selected)} active={active && !showRepository} windowGeneration={windowGeneration}
            disabled={model.pending || !connected} edit={model.edit}
            methods={model.methods} accounts={accounts.current} promote={repository?.structure === 'multi'}
            inputMemory={settingsInputs.current} openLog={operationId ? () => openLog(operationId) : undefined} />
            : !model.pending && <p role="status">{t('project.settingsUnavailable')}</p>}
          {(model.reopen || (!model.view && !model.pending && !model.connectionIssue) ||
            (model.view?.closed && model.view.operation_id)) && reopenSettings}
          {attempt && (attempt.operation.terminal || attempt.operation.outcome === 'unverified') &&
            <ProjectResultSummary operation={attempt.operation} />}
          {attempt && operationId && (model.view?.recovery?.request_id === operationId ||
            !attempt.operation.terminal || operationDiagnostic(attempt.operation, attempt.events) ||
            operationPresentationDiagnostics(attempt.operation).length > 0) &&
            <details className="management-operations">
              <summary>{t('project.progress')} · {status(attempt.operation.outcome ?? attempt.operation.state)}</summary>
              <button type="button" onClick={() => openDetails(operationId)}>{t('project.diagnostics')}</button>
              <ul><ProjectOperationDetails operation={attempt.operation} events={attempt.events}
                shown={[...shown, ...activityDiagnostics]}
                disabled={!connected || !model.canInspect(operationId)}
                inspect={() => void model.inspect(operationId)} cancel={() => void model.cancel(operationId)}
                openLog={() => openLog(operationId)} /></ul>
            </details>}
          {model.cancelSettings && <button data-settings-cancel disabled={!connected} onClick={model.cancelSettings}>
            {t('project.cancelAction')}
          </button>}
          {model.settingsJobDetail && <p role="alert">{tr(model.settingsJobDetail)}</p>}
          {activity && <div className="management-activity" role="status">
            {activity.requirement && <p>{activity.requirement.message as string || t('project.actionRequired')}</p>}
            {activity.message || activity.label || (activity.outcome && status(activity.outcome))}
            {activity.next_action && <p>{activity.next_action}</p>}
          </div>}
          {activityDiagnostics.map((diagnostic, index) =>
            <DiagnosticDetails key={activity?.interaction_id + ':' + index} diagnostic={diagnostic}
              openLog={activity?.operation_id ? () => openLog(activity.operation_id!) : undefined} />)}
        </div> : active && <ProjectActivityOverview model={model} openDetails={openDetails} />}
      </div>
    </div>;
}
