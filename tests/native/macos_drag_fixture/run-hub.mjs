import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { withBuildOwnership } from '../../../.project-config/managed/web-app-tauri/ownership.mjs';
import { inspectNative, prepareNative, targetTriple } from '../../../.project-config/managed/web-app-tauri/native/environment.mjs';
import { stageBackend, ownedOverride, prepareCargo } from '../../../.project-config/managed/web-app-tauri/native/staging.mjs';
import { npm } from '../../../.project-config/managed/web-app-tauri/project.mjs';
import { command } from '../../../.project-config/managed/web-app-tauri/native/process.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = await fs.realpath(path.resolve(here, '../../..'));
const output = path.join(root, 'temp/native-probe');
const execute = promisify(execFile);
const controller = new AbortController();
const signal = controller.signal;

if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.env.GITHUB_ACTIONS !== 'true'
    || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_JOB !== 'macos-drag') {
  throw new Error('Native input requires the opt-in Apple Silicon Hub drag Actions job.');
}

async function run(file, args, cwd, options = {}, budget) {
  const bounded = budget ? AbortSignal.any([signal, AbortSignal.timeout(budget)]) : signal;
  const result = await command(file, args, cwd, bounded, options);
  if (result.code !== 0 || result.truncated) throw new Error(`${path.basename(file)} ${args[0] ?? ''} failed: ${result.output}`);
  return result;
}

async function replace(file, original, replacement) {
  const content = await fs.readFile(file, 'utf8');
  assert.equal(content.split(original).length, 2, 'Expected one staging anchor: ' + file);
  await fs.writeFile(file, content.replace(original, replacement));
}

async function graph(cargo, backend, env, triple, features, locked) {
  const { stdout } = await execute(cargo, ['metadata', '--format-version', '1', '--filter-platform', triple,
    '--features', features.join(','),
    ...(locked ? ['--locked'] : ['--offline'])],
    { cwd: backend, env: { ...process.env, ...env }, signal, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  const resolved = JSON.parse(stdout);
  const wry = resolved.packages.filter(pkg => pkg.name === 'wry');
  assert.equal(wry.length, 1);
  assert.equal(wry[0].version, '0.57.4', 'Candidate requires the Wry version demonstrated in report 534');
  console.log(triple, Object.fromEntries(resolved.packages.filter(pkg => ['tauri', 'tauri-runtime-wry', 'wry'].includes(pkg.name))
    .map(pkg => [pkg.name, { version: pkg.version, source: pkg.source ?? pkg.manifest_path }])));
  return wry[0];
}

async function build(attempt) {
  let environment = await inspectNative(root, signal);
  environment = await prepareNative(root, environment, signal, console.log, true);
  const frontend = path.join(attempt, 'frontend');
  const viteConfig = path.join(here, 'hub-vite.config.mjs');
  if (await npm(environment.web.cli, ['run', 'build', '--', '--outDir', frontend, '--emptyOutDir',
    '--base', './', '--config', viteConfig], root, signal)) throw new Error('Hub frontend build failed');
  const backend = path.join(attempt, 'src-tauri');
  const config = await stageBackend(root, backend);
  const target = path.join(attempt, 'target');
  const env = await prepareCargo(environment, backend, target, signal, command);
  // Resolve the ordinary graph before the override. The Windows checkout has no candidate wiring.
  const windows = await graph(environment.cargo, backend, env, 'x86_64-pc-windows-msvc', config.build.features, true);
  assert.match(windows.source, /^registry\+/);
  const ordinary = await graph(environment.cargo, backend, env, targetTriple, config.build.features, true);
  assert.match(ordinary.source, /^registry\+/);
  const candidate = path.join(attempt, 'wry');
  await fs.cp(path.dirname(ordinary.manifest_path), candidate, { recursive: true });
  await run('git', ['apply', '--directory', path.relative(root, candidate), path.join(here, 'wry-file-only.patch')], root);
  // Trace the existing native destination forwarding in the disposable crate.
  const dragDrop = path.join(candidate, 'src/wkwebview/drag_drop.rs');
  for (const callback of ['draggingEntered', 'draggingUpdated', 'performDragOperation', 'draggingExited']) {
    const forward = `    return unsafe { objc2::msg_send![super(this), ${callback}: drag_info] };`;
    await replace(dragDrop, forward, `    eprintln!("hub-drag-wry: ${callback}");\n${forward}`);
  }
  const manifest = path.join(backend, 'Cargo.toml');
  await replace(manifest, '[patch.crates-io]\n', '[patch.crates-io]\nwry = { path = "../wry" }\n');
  const patched = await graph(environment.cargo, backend, env, targetTriple, config.build.features, false);
  assert.equal(patched.source, null);
  assert.equal(await fs.realpath(patched.manifest_path), path.join(candidate, 'Cargo.toml'));

  const swift = path.join(attempt, 'HubDrag.swift');
  await fs.writeFile(swift, (await fs.readFile(path.join(here, 'DragFixture.swift'), 'utf8'))
    + '\n' + (await fs.readFile(path.join(here, 'HubDrag.swift'), 'utf8')));
  const library = path.join(attempt, 'libHubDragFixture.dylib');
  await run('xcrun', ['swiftc', '-swift-version', '5', '-emit-library', swift, '-Xlinker', '-install_name',
    '-Xlinker', library, '-o', library], attempt, {}, 60_000);
  await replace(path.join(backend, 'build.rs'), 'fn main() {', 'fn main() {\n'
    + '    let fixture = std::env::var("HUB_DRAG_FIXTURE_NATIVE").expect("staged Hub drag library");\n'
    + '    println!("cargo:rustc-link-search=native={fixture}");');
  await replace(path.join(backend, 'src/lib.rs'), '                let window = instance.webview(window).build()?;',
    `                let window = instance.webview(window).build()?;
                if window.label() == "main" {
                    #[link(name = "HubDragFixture")]
                    extern "C" { fn run_actual_hub_drag_fixture(webview: *mut std::ffi::c_void); }
                    window.with_webview(|webview| unsafe { run_actual_hub_drag_fixture(webview.inner()) })?;
                }`);
  const override = ownedOverride('../frontend', undefined, process.platform);
  override.bundle = { active: false };
  override.app = { appDirectoriesOverride: path.join(attempt, 'app-data'),
    windows: [{ ...config.app.windows[0], visible: false, focus: false, incognito: true }] };
  assert.ok(config.build.features.includes('desktop-terminal'));
  assert.ok(!config.build.features.includes('native-webdriver'));
  await run(process.execPath, [environment.cli, 'build', '--debug', '--no-bundle', '--target', targetTriple,
    '--config', JSON.stringify(override), '--', '--locked'], backend,
    { env: { ...env, HUB_DRAG_FIXTURE_NATIVE: attempt }, quiet: false });
  return path.join(target, targetTriple, 'debug/web-app-native');
}

for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => controller.abort(new Error(event)));
await fs.mkdir(output, { recursive: true });
const attempt = await fs.mkdtemp(path.join(root, 'temp/actual-hub-drag-'));
try {
  const binary = await withBuildOwnership(root, path.join(root, '.project-config/managed/web-app-launch/cache'),
    signal, console.log, () => build(attempt));
  await run(binary, [], attempt, { quiet: false }, 100_000);
  const core = JSON.parse(await fs.readFile(path.join(attempt, 'core-result.json'), 'utf8'));
  assert.equal(core.stage, 'core-text');
  assert.equal(core.passed, true, 'Neither Runner source passed native text drag acceptance');
} finally {
  for (const name of await fs.readdir(attempt)) {
    if (name === 'core-result.json' || name.endsWith('-hover.png')) {
      await fs.copyFile(path.join(attempt, name), path.join(output, name));
    }
  }
  await fs.rm(attempt, { force: true, recursive: true });
}
