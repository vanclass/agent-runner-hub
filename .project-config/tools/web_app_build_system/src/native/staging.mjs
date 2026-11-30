import fs from 'node:fs/promises';
import path from 'node:path';
import { stageDesktop } from './desktop.mjs';

function mergeConfiguration(base, patch) {
  const result = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = typeof value === 'object' && !Array.isArray(value)
      ? mergeConfiguration(result[key] || {}, value) : value;
  }
  return result;
}

export async function stageBackend(root, destination, { platform }) {
  const source = path.join(root, 'src-tauri');
  const manifests = [];
  // External workspaces/path dependencies need an explicit staging integration.
  if (await fs.access(path.join(root, 'Cargo.toml')).then(() => true, () => false)) {
    throw new Error('Custom Cargo workspace at the Web App root requires a staging integration; original workspace/lockfiles are preserved.');
  }
  async function copy(folder, output) {
    await fs.mkdir(output);
    for (const name of await fs.readdir(folder)) {
      if (folder === source && ['target', 'gen'].includes(name)) continue;
      const input = path.join(folder, name), target = path.join(output, name);
      const stat = await fs.lstat(input);
      if (stat.isSymbolicLink()) throw new Error('Custom native filesystem indirection requires a staging integration: ' + input);
      if (stat.isDirectory()) await copy(input, target);
      else if (stat.isFile()) {
        await fs.copyFile(input, target, fs.constants.COPYFILE_EXCL);
        if (name === 'Cargo.toml') manifests.push(target);
      }
      else throw new Error('Unsupported native input: ' + input);
    }
  }
  await copy(source, destination);
  let config = JSON.parse(await fs.readFile(path.join(destination, 'tauri.conf.json'), 'utf8'));
  let overlayName;
  if (platform === 'windows') overlayName = 'tauri.windows.conf.json';
  if (overlayName) {
    const overlay = path.join(destination, overlayName);
    try {
      config = mergeConfiguration(config, JSON.parse(await fs.readFile(overlay, 'utf8')));
      // Fold the effective platform configuration once before owned development/feature overrides.
      await fs.unlink(overlay);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const hook of ['beforeDevCommand', 'beforeBuildCommand', 'beforeBundleCommand']) {
    if (config.build?.[hook]) throw new Error('Custom Tauri ' + hook + ' requires an explicit staging integration. Its source is preserved.');
  }
  if (config.bundle?.externalBin?.length || config.bundle?.resources
      || platform === 'windows' && config.bundle?.windows?.signCommand
  ) {
    throw new Error('Custom Tauri sidecars/resources/sign commands require a complete staging integration; native source is preserved.');
  }
  for (const file of manifests) {
    const manifest = await fs.readFile(file, 'utf8');
    for (const match of manifest.matchAll(/\b(?:path|build)\s*=\s*["']([^"']+)["']/g)) {
      const relative = path.relative(destination, path.resolve(path.dirname(file), match[1]));
      if (match[1].includes('\\') || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('External or escaped Cargo source paths require a staging integration; original dependencies/locks are preserved.');
      }
    }
  }
  if (overlayName) {
    await stageDesktop(root, destination, config);
    await fs.writeFile(path.join(destination, 'tauri.conf.json'), JSON.stringify(config, null, 2) + '\n');
  }
  return config;
}


export async function prepareCargo(environment, folder, target, signal, run) {
  const childEnvironment = { ...environment.developerEnvironment, CARGO_TARGET_DIR: target, ...(environment.rustToolchain
    ? { RUSTUP_TOOLCHAIN: environment.rustToolchain } : {}) };
  // Tauri launches Cargo by name even when our own probes use its absolute path.
  const pathKeys = Object.keys(childEnvironment).filter(key => key.toLowerCase() === 'path');
  const inheritedPath = childEnvironment[pathKeys[0]] ?? process.env.PATH ?? '';
  const toolDirectories = [environment.cargo, environment.rustc, environment.rustup]
    .filter(file => file && path.isAbsolute(file)).map(file => path.dirname(file));
  for (const key of pathKeys) delete childEnvironment[key];
  childEnvironment.PATH = [...new Set(toolDirectories), inheritedPath].filter(Boolean).join(path.delimiter);
  if (environment.allowDependencyInstall === false) childEnvironment.CARGO_NET_OFFLINE = 'true';
  const locked = await fs.access(path.join(folder, 'Cargo.lock')).then(() => true, () => false);
  if (!locked) {
    const result = await run(environment.cargo, ['generate-lockfile', '--manifest-path', path.join(folder, 'Cargo.toml')],
      folder, signal, { env: childEnvironment, quiet: false });
    if (result.code !== 0) throw new Error('Native lock resolution failed. Resolve Cargo access/dependencies; original project lockfiles are preserved.');
  }
  return childEnvironment;
}
