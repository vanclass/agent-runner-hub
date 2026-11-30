import fs from 'node:fs/promises';
import { runtimeEnabled } from './runtime-selection.mjs';

const adapters = new Map();
function tauriDesktop(host) {
  let load;
  if (host === 'Windows x64') load = async () => (await import('./native/windows-tauri.mjs')).tauriAdapter;
  return {
    async inspect(root, signal) {
      if (load) return (await load()).inspect(root, signal);
      if (!await runtimeEnabled(root, 'Tauri2', true)) return { enabled: false, ready: false, preparable: false,
        requirements: [{ id: 'runner-runtime-tool', action: 'selection', values: { runtime: 'Tauri 2' } }],
        hints: ['Select Web App > Runtimes > Tauri 2 and Tools > Web App Build System, then Review/Apply in Project Settings.'] };
      return { enabled: true, ready: false, preparable: false, verificationStatus: 'unavailable',
        requirements: [{ id: 'build-host', action: 'unavailable', values: { host } }],
        hints: [host + ' host required for this target.'] };
    },
    async prepare(...args) { return (await load()).prepare(...args); },
    async build(options) { return (await load()).build(options); },
  };
}
adapters.set('windows-tauri', tauriDesktop('Windows x64'));

export async function targetDefinitions(root) {
  const definitions = JSON.parse(await fs.readFile(new URL('../targets.json', import.meta.url), 'utf8'));
  return definitions;
}

export async function targetCatalog(root, signal, { selected, allowInstall } = {}) {
  const definitions = await targetDefinitions(root);
  if (selected && !definitions.some(target => target.id === selected)) {
    throw new Error('Unknown build target: ' + selected);
  }
  const targets = [];
  let shortcut = 0;
  for (const definition of definitions) {
    const adapter = adapters.get(definition.adapter);
    const implemented = definition.implementationStatus === 'implemented' && Boolean(adapter);
    if (selected && definition.id !== selected && implemented) {
      targets.push({ ...definition, hostReadiness: 'check-required', hints: [], preparable: false });
      continue;
    }
    const readiness = implemented ? await adapter.inspect(root, signal)
      : { ready: false, preparable: false, hints: definition.requirements };
    const enabled = implemented && readiness.enabled !== false;
    targets.push({ ...definition, implementationStatus: !implemented ? 'not-implemented' : enabled ? 'implemented' : 'selection-required',
      hostReadiness: !implemented ? 'unavailable' : !enabled ? 'selection-required'
        : readiness.verificationStatus === 'unavailable' ? 'verification-unavailable'
        : readiness.ready ? 'ready' : 'preparation-required',
      selectionShortcut: enabled ? String(++shortcut) : null,
      verificationStatus: readiness.verificationStatus || (implemented ? 'not-yet-verified' : 'unavailable'),
      hints: readiness.hints, preparable: readiness.preparable,
      ...(selected && implemented && !readiness.ready
        ? { unresolvedRequirements: unresolvedRequirements(readiness, allowInstall) } : {}),
      ...(selected && enabled && !readiness.ready && readiness.verificationStatus !== 'unavailable'
        ? { preparationBlock: preparationBlock(definition, readiness, allowInstall) } : {}) });
  }
  return targets;
}

function unresolvedRequirements(environment, allowed) {
  const requirements = [...(environment.web?.requirements || []),
    ...(environment.requirements || []).filter(item => item.id !== 'frontend' || !environment.web?.requirements)];
  const result = requirements.map(({ id, guidanceId, action, message, values, diagnostic }) => ({
    id, guidanceId, message, values, diagnostic,
    action: action === 'sdk-license-pending' || guidanceId === 'sdk-tools-pending' ? 'pending'
      : ['external', 'selection', 'unavailable'].includes(action) ? action
      : allowed && action === 'electron-prepare' ? 'prepare' : 'automatic',
  }));
  if (allowed === false) {
    for (const [index, item] of requirements.entries()) {
      if (result[index].action !== 'automatic') continue;
      if (item.manual || item.values?.command || item.action === 'sdk-tools' && item.values?.url
          || ['rustup-toolchain', 'rustup-target'].includes(item.action)) {
        result[index].action = 'manual';
      } else if (item.action === 'sdk-package') {
        result[index].action = 'pending';
      } else {
        result[index].action = 'policy';
      }
    }
    if (result.some(item => item.action === 'policy')) {
      result.unshift({ id: 'dependency-install-disabled', action: 'policy', instruction: true });
    }
  }
  const order = { selection: 0, unavailable: 0, external: 0, policy: 1 };
  result.sort((a, b) => (order[a.action] ?? 2) - (order[b.action] ?? 2));
  return result;
}

export function preparationBlock(target, environment, allowed) {
  const external = environment.requirements?.filter(item => item.action === 'external') || [];
  if (external.length) return { reason: external.map(item => item.message || item.diagnostic).join('\n'),
    policySensitive: environment.preparable };
  if (environment.web && !environment.web.ready && !environment.web.preparable) {
    return { reason: environment.web.hints.join('\n') };
  }
  if (!environment.preparable) return { reason: environment.hints.join('\n') };
  if (!allowed) return { reason: 'Enable dependency installation in Settings, or prepare the dependencies yourself.', policySensitive: true };
  return null;
}

export function adapterFor(target) {
  if (target.implementationStatus === 'selection-required') {
    throw new Error(target.label + ' is unavailable until runtime selection is applied. ' + target.hints.join('; '));
  }
  if (target.implementationStatus !== 'implemented' || !adapters.has(target.adapter)) {
    throw new Error(target.label + ' is Not Implemented. Required: ' + target.runtimeDependency + '; ' + target.requirements.join('; '));
  }
  return adapters.get(target.adapter);
}
