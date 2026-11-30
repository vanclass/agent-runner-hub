import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { npmEntry, npm, lockMatches } from './project.mjs';
import { foundation, ASTRO } from './foundation.mjs';

const viteNode = '^20.19.0 || >=22.12.0';
const dependencyFlags = ['--include=dev', '--include=optional', '--no-audit', '--no-fund'];

function blocked(id, message, values = {}, diagnostic) {
  return { ready: false, preparable: false, hints: [message],
    requirements: [{ id, action: id === 'web-foundation' ? 'selection' : 'external', message, values, diagnostic }] };
}

export async function inspectEnvironment(root, signal) {
  const hints = [];
  let cli, packageJson, semver, choice;
  try {
    cli = await npmEntry();
    semver = createRequire(cli)('semver');
    const version = await npm(cli, ['--version'], root, signal, true);
    if (version !== 0) throw new Error('npm could not start. Repair the Node/npm installation.');
  } catch (error) {
    signal.throwIfAborted();
    return blocked('node-npm', error.message, {}, error.message);
  }
  try { packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')); }
  catch (error) { return blocked('package-json', 'Restore a valid project package.json: ' + error.message, { root }, error.message); }
  try { choice = await foundation(root, { requireApplied: true }); }
  catch (error) { return blocked('web-foundation', error.message, {}, error.message); }
  let framework = 'vite';
  if (!semver.satisfies(process.version, viteNode)
      || (packageJson.engines?.node && !semver.satisfies(process.version, packageJson.engines.node))) {
    const node = [viteNode, packageJson.engines?.node].filter(Boolean).join(' AND ');
    return blocked('node-version', 'Install compatible Node.js with npm; required: ' + node + '; current: ' + process.version,
      { node, current: process.version });
  }
  if (framework === 'vite' && !/\bvite\s+build\b/.test(packageJson.scripts?.build || '')) {
    return blocked('vite-build-script',
      'Define npm run build with a browser Vite build that accepts --outDir. Preserve your package declarations.',
      { root, script: 'vite build' });
  }
  if (packageJson.engines?.npm) {
    const { spawnSync } = await import('node:child_process');
    const version = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8', windowsHide: true });
    if (version.status !== 0 || !semver.satisfies(version.stdout.trim(), packageJson.engines.npm)) {
      return blocked('npm-version', 'Install npm satisfying ' + packageJson.engines.npm + '.',
        { npm: packageJson.engines.npm });
    }
  }
  let exact = false;
  try {
    exact = await npm(cli, ['ls', '--all', '--include=dev', '--include=optional'], root, signal, true) === 0
      && await lockMatches(root, packageJson);
    const require = createRequire(path.join(root, 'package.json'));
    for (const name of [framework, 'typescript']) {
      const resolved = require.resolve(name + '/package.json');
      const local = await fs.realpath(path.join(root, 'node_modules', name));
      if (!resolved.startsWith(local + path.sep)) exact = false;
      const installed = JSON.parse(await fs.readFile(resolved, 'utf8'));
      if (installed.engines?.node && !semver.satisfies(process.version, installed.engines.node)) {
        return blocked('node-version', name + ' requires Node ' + installed.engines.node + '; install a compatible Node version.',
          { node: installed.engines.node, current: process.version });
      }
    }
  } catch { signal.throwIfAborted(); }
  if (!exact) hints.push('Missing or incompatible project dependencies. Prepare Environment installs the declared npm dependencies, including development/optional packages.');
  const requirements = exact ? [] : [{ id: 'project-dependencies', action: 'npm-frontend', message: hints[0],
    values: { root, command: 'npm ' + (await hasLock(root) ? 'ci' : 'install') + ' ' + dependencyFlags.join(' ') } }];
  return { ready: exact, preparable: !exact, hints, requirements, cli, packageJson };
}

const hasLock = root => fs.access(path.join(root, 'package-lock.json')).then(() => true, () => false);

export async function prepareEnvironment(root, environment, signal, stage, allowed) {
  if (environment.ready) return environment;
  if (!environment.preparable) throw new Error(environment.hints.join('\n'));
  if (!allowed) throw new Error('Dependency installation is disabled. Enable allowDependencyInstall in local/settings.json, or prepare npm dependencies yourself.');
  stage('Preparing environment', 'Installing declared npm dependencies; Ctrl+C cancels. Registry access and local write permission are required.');
  const locked = await hasLock(root);
  const manifest = await fs.readFile(path.join(root, 'package.json'));
  const lock = locked ? await fs.readFile(path.join(root, 'package-lock.json')) : null;
  if (await npm(environment.cli, [locked ? 'ci' : 'install', ...dependencyFlags], root, signal) !== 0) {
    throw new Error('Preparation failed. Check npm output, registry access, filesystem permissions and package/lock consistency; retry Prepare Environment.');
  }
  if (!manifest.equals(await fs.readFile(path.join(root, 'package.json')))
      || (lock && !lock.equals(await fs.readFile(path.join(root, 'package-lock.json'))))) {
    throw new Error('Preparation changed user dependency declarations or the existing lockfile. Review npm configuration before retrying.');
  }
  const current = await inspectEnvironment(root, signal);
  if (!current.ready) throw new Error('Preparation did not establish readiness: ' + current.hints.join('\n'));
  stage('Environment ready', 'Continuing the selected Web build.');
  return current;
}
