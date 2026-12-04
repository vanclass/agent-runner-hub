import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const app = '.project-config/tools/buildweave';
const update = 'Review and apply the BuildWeave package update in Project Settings.';
const sha256 = value => createHash('sha256').update(value).digest('hex');

async function plain(root, relative) {
  if (typeof relative !== 'string' || relative.split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
    throw new Error('Invalid BuildWeave path.');
  }
  const file = path.join(root, relative);
  if (await fs.realpath(file) !== file) throw new Error('BuildWeave paths must be contained plain paths.');
  return file;
}

async function installedWeb(root) {
  let composition;
  try {
    composition = JSON.parse(await fs.readFile(path.join(root, '.project-config/components.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (composition.schema_version !== 1 || composition.kind !== 'project_management'
      || !Array.isArray(composition.applied?.components)) throw new Error('Invalid applied Project Composition.');
  const node = composition.applied.components.find(item => item.component_id === 'BuildWeave')
    ?.children.find(item => item.group_id === 'Distribution' && item.option_id === 'Package');
  if (!node?.configuration.some(item => item.path.join('/') === 'modules/web_app' && item.value === true)) return;
  const selected = node.configuration.filter(item => item.path.slice(0, 2).join('/') === 'build_targets/web-app');
  if (selected.length && !selected.some(item => item.path[2] === 'web' && item.value === true)) return;

  async function verified(name) {
    const relative = app + '/' + name;
    const file = await plain(root, relative);
    const raw = await fs.readFile(file);
    const key = sha256('project:' + relative);
    const proof = node.evidence.find(item => item.path[0] === 'buildweave.files' && item.path[1] === key);
    if (proof?.value !== sha256(raw) || !node.receipts.some(item => item.scope === 'file'
        && item.target?.root === 'project' && item.target?.path === relative)) {
      throw new Error('BuildWeave package differs from its applied receipt. ' + update);
    }
    return { file, raw, proof: proof.value };
  }

  const manifest = JSON.parse((await verified('manifest.json')).raw);
  const targets = manifest.distribution?.build_targets;
  if (!selected.length && targets && !targets.includes('web-app:web')) return;
  const module = manifest.modules.find(item => item.id === 'web-app' && item.kind === 'builder');
  if (!module || manifest.schema_version !== 'buildweave-install-v1'
      || typeof manifest.project_id !== 'string' || !manifest.project_id || targets && !targets.includes('web-app:web')) {
    throw new Error('BuildWeave distribution differs from the applied Web target. ' + update);
  }
  const host = { win32: 'windows', linux: 'linux', darwin: 'macos' }[process.platform];
  if (!module.hosts.includes(host)) throw new Error('This host is unavailable for the installed Web target.');
  const name = manifest.launcher ? 'BuildWeave.exe' : 'run.pyz';
  if (manifest.launcher && (process.platform !== 'win32' || process.arch !== 'x64')) {
    throw new Error('The applied BuildWeave executable requires Windows x64.');
  }
  const { file, proof } = await verified(name);
  if (manifest.files[app + '/' + name] !== proof || (manifest.launcher && manifest.launcher.sha256 !== proof)) {
    throw new Error('BuildWeave launcher differs from the applied manifest. ' + update);
  }
  const command = manifest.launcher ? [file] : [process.platform === 'win32' ? 'python' : 'python3', '-I', '-B', file];
  return { command, projectId: manifest.project_id };
}

function runWeb(root, [entry, ...prefix], args, signal, marker) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(entry, [...prefix, ...args], {
      cwd: root, windowsHide: true,
      stdio: marker ? ['ignore', 'inherit', 'inherit'] : ['pipe', 'pipe', 'inherit'],
      env: marker ? { ...process.env, BUILDWEAVE_CANCEL_FILE: marker } : process.env,
    });
    const chunks = [];
    // BuildWeave owns the native build. EOF requests cancellation and close
    // confirms the launcher and its stdout have settled.
    let spawnError;
    let request;
    const cancel = () => {
      if (marker) request = fs.writeFile(marker, '').catch(error => { spawnError = error; });
      else child.stdin.end();
    };
    signal.addEventListener('abort', cancel, { once: true });
    child.stdin?.on('error', error => { if (error.code !== 'EPIPE') spawnError = error; });
    child.stdout?.on('data', chunk => chunks.push(chunk));
    child.once('error', error => { spawnError = error; });
    child.once('close', async (code, interrupted) => {
      signal.removeEventListener('abort', cancel);
      await request;
      if (spawnError) reject(spawnError);
      else if (signal.aborted) reject(signal.reason);
      else if (code === 2 && !marker) reject(new Error('This installation lacks the common Web build command. ' + update));
      else if (code !== 0) reject(new Error('BuildWeave ' + (marker ? 'preparation' : 'Web build')
        + ' exited ' + (interrupted || code) + '.'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

export async function commonPreview(root, signal, stage) {
  const installation = await installedWeb(root);
  if (!installation) return;
  stage('Preparing Web App with BuildWeave', 'Check the installed dependency settings and preparation diagnostics.');
  const control = await fs.mkdtemp(path.join(os.tmpdir(), 'buildweave-preview-'));
  const marker = path.join(control, 'cancel');
  try {
    await runWeb(root, installation.command, ['--native', 'web-app', '--prepare', 'web'], signal, marker);
  } finally {
    await fs.rm(marker, { force: true });
    await fs.rmdir(control);
  }
  stage('Building Web App with BuildWeave', 'Check the installed Web target and the build diagnostics.');
  const raw = await runWeb(root, installation.command, ['--build', 'web-app', '--target', 'web', '--json'], signal);
  const result = JSON.parse(raw);
  if (result.schema_version !== 'buildweave-build-result-v1') throw new Error('Common build result unavailable. ' + update);
  if (result.status !== 'verified' || !/^[a-f0-9]{32}$/.test(result.execution_id)) {
    throw new Error('BuildWeave did not return a verified build.');
  }
  const reference = app + '/output/' + result.execution_id + '/result.json';
  const recordPath = await plain(root, reference);
  if (result.publication_reference !== reference || result.result !== recordPath
      || result.artifact !== path.join(path.dirname(recordPath), 'artifact')) {
    throw new Error('Unexpected BuildWeave publication reference.');
  }
  const record = JSON.parse(await fs.readFile(recordPath, 'utf8'));
  const preview = record.preview;
  if (!preview) throw new Error('The publication lacks captured preview metadata. ' + update);
  const [product] = record.products;
  if (record.schema_version !== 'buildweave-output-v2' || record.status !== 'verified'
      || record.execution_id !== result.execution_id || record.project_id !== installation.projectId
      || record.module !== 'web-app' || record.target !== 'web'
      || record.source_sha256 !== result.source_sha256 || record.input_snapshot.sourceSha256 !== result.source_sha256
      || record.input_snapshot.id !== preview.snapshot_id || !/^[a-f0-9]{64}$/.test(preview.product_integrity)
      || typeof preview.base !== 'string' || !preview.base.startsWith('/')
      || !['AstroTS', 'ViteVanillaTS'].includes(preview.foundation) || record.products.length !== 1
      || preview.product.target !== 'web' || preview.product.target !== product.target
      || preview.product.format !== product.format || preview.product.path !== product.path) {
    throw new Error('BuildWeave publication and retained preview evidence differ.');
  }
  const productRoot = await plain(path.dirname(recordPath), preview.product.path);
  if (!isDeepStrictEqual(result.products, [{ ...product, path: productRoot }])
      || !(await fs.stat(await plain(productRoot, 'index.html'))).isFile()) {
    throw new Error('BuildWeave product inventory or entry point is unavailable.');
  }
  console.log('[Web App] Using BuildWeave publication ' + reference);
  return { productRoot, base: preview.base, foundation: preview.foundation };
}
