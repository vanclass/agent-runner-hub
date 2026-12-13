import { projectKey, type ProjectIdentity } from './projectManagement';

export type Repository = {
  repository_id: string; display_name: string; structure: 'single' | 'multi';
  settings_generation: string; projects: ProjectIdentity[];
};
export type ProjectList = { projects: ProjectIdentity[]; repositories?: Repository[] };

function memberships(repositories: Repository[]) {
  const byKey = new Map<string, Repository>();
  for (const repo of repositories) {
    for (const member of repo.projects) byKey.set(projectKey(member), repo);
  }
  return byKey;
}

// The first member positions a Multi Repository. Member order always comes from the flat snapshot.
export function projectGroups({ projects, repositories = [] }: ProjectList) {
  const byKey = memberships(repositories);
  const groups = new Map<string, { repo?: Repository; members: ProjectIdentity[] }>();
  for (const project of projects) {
    const key = projectKey(project);
    const repo = byKey.get(key);
    const id = repo?.structure === 'multi' ? 'repository:' + repo.repository_id : key;
    if (!groups.has(id)) groups.set(id, { repo, members: [] });
    groups.get(id)!.members.push(project);
  }
  return Array.from(groups, ([id, group]) => ({ id, ...group }));
}

export function moveProject(snapshot: ProjectList, source: string, destination: string) {
  const groups = projectGroups(snapshot);
  const index = (key: string) => groups.findIndex(group =>
    group.id === key || group.members.some(item => projectKey(item) === key));
  const from = index(source);
  const to = index(destination);
  if (from < 0 || to < 0) return;
  if (from !== to) {
    const moved = new Set(groups[from].members);
    const order = snapshot.projects.filter(project => !moved.has(project));
    const anchor = order.indexOf(groups[to].members[0]);
    order.splice(anchor + (from < to ? 1 : 0), 0, ...moved);
    return order;
  }
  if (groups[from].id === source || groups[to].id === destination) return;
  const members = groups[from].members;
  const slots = new Set(members);
  const target = members.findIndex(item => projectKey(item) === destination);
  const [item] = members.splice(members.findIndex(item => projectKey(item) === source), 1);
  members.splice(target, 0, item);
  let next = 0;
  return snapshot.projects.map(project => slots.has(project) ? members[next++] : project);
}
