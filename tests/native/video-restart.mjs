// Windows x64, Python with psutil and a prepared VIDEO_RUNNER_ROOT.
// Run from the checkout with node tests/native/video-restart.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildProbe } from '../../tools/native-probe/build.mjs';
import { inspect } from './video-process.mjs';
import { verify } from './video-display.mjs';

assert.equal(process.platform, 'win32');
assert.ok(path.isAbsolute(process.env.VIDEO_RUNNER_ROOT ?? ''));
const runner = await fs.realpath(process.env.VIDEO_RUNNER_ROOT);
const runtime = path.join(runner, 'local/runtime/media');
const { runtime_id: id } = JSON.parse(await fs.readFile(path.join(runtime, 'active.json'), 'utf8'));
assert.match(id, /^[a-zA-Z0-9_-]+$/);
const ffmpeg = path.join(runtime, 'versions', id, 'ffmpeg.exe');
const root = await fs.realpath('.');
const parent = path.join(root, 'temp/native-probe');
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const attempt = await fs.mkdtemp(path.join(parent, 'video-'));
const capture = path.join(parent, path.basename(attempt) + '-views');
const clip = path.join(attempt, 'numbered clip.mp4');
const digest = async () => createHash('sha256').update(await fs.readFile(clip)).digest('hex');
try {
  const app = path.join(attempt, 'app-data');
  await fs.mkdir(app);
  const location = path.join(app, 'runner-installation-root');
  await fs.writeFile(location, runner, 'utf8');
  assert.equal(await fs.readFile(location, 'utf8'), runner);
  inspect('seed', attempt);
  execFileSync(ffmpeg, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'testsrc2=size=640x360:rate=30:duration=16', '-vf',
    "drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='%{n}':fontsize=80:fontcolor=white:box=1:boxcolor=black:x=240:y=120",
    '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', clip],
  { windowsHide: true });
  const original = await digest();
  const target = path.join(root, 'local/native-probe/video-target');
  const { executable } = await buildProbe(root, attempt, target, new AbortController().signal,
    { isolateVideo: true, focusRequired: true, visibleAtCreation: true });
  const image = path.join(attempt, 'editor.exe');
  await fs.copyFile(executable, image);
  await verify(attempt, image, clip);
  assert.equal(await digest(), original);
  await fs.mkdir(capture);
  for (const name of ['normal', 'timeline', 'hidden', 'seek', 'edge']) {
    await fs.rename(path.join(attempt, name + '.png'), path.join(capture, name + '.png'));
  }
  console.log('Source preserved', original, 'Views', capture);
} finally {
  assert.equal(path.dirname(await fs.realpath(attempt)), parent);
  await fs.rm(attempt, { recursive: true, maxRetries: 10, retryDelay: 200 });
}
