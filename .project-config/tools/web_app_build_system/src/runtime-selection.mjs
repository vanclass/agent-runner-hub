import fs from 'node:fs/promises';
import path from 'node:path';
export async function runtimeEnabled(root, runtime, buildSystem = false) {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(root, '.project-config/components.json'), 'utf8'));
    if (manifest.schema_version !== 1 || manifest.kind !== 'project_management') return false;
    const child = (state, group, option) => state?.components?.some(c => c.component_id === 'WebApp'
      && c.children?.some(item => state === manifest.desired
        ? item.group_id === group && item.options?.some(o => o.option_id === option)
        : item.group_id === group && item.option_id === option));
    return child(manifest.desired, 'Runtimes', runtime) && child(manifest.applied, 'Runtimes', runtime)
      && (!buildSystem || (child(manifest.desired, 'Tools', 'WebAppBuildSystem')
        && child(manifest.applied, 'Tools', 'WebAppBuildSystem')));
  } catch { return false; }
}
