import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

// Only the disposable native-probe copy may be rebound. Keep the production
// per-value writes, reads and source selection in the binary under test.
export async function bindVideoFixture(backend) {
  const staging = await fs.realpath(backend);
  const attempt = path.dirname(staging);
  assert.equal(path.dirname(attempt), await fs.realpath('temp/native-probe'));
  assert.match(path.basename(attempt), /^video-[a-zA-Z0-9]{6}$/);
  const file = path.join(staging, 'src/video_editor/mod.rs');
  assert.equal(await fs.realpath(file), file);
  assert.equal((await fs.stat(file)).nlink, 1);
  const original = await fs.readFile(file, 'utf8');
  const hive = path.join(attempt, 'display.hiv');
  const receipt = path.join(attempt, 'reveal.json');
  const binding = 'use winreg::{HKCU, enums::KEY_READ};';
  const spawn = 'std::process::Command::new("explorer.exe").arg("/select,").arg(path).spawn()';
  for (const pattern of [binding, spawn]) assert.equal(original.split(pattern).length, 2);
  assert.equal(original.match(/HKCU\./g)?.length, 2);
  const staged = original.replace(binding, `use winreg::enums::KEY_READ;
                let fixture = winreg::RegKey::load_app_key(r#"${hive}"#, false).expect("private display hive");`)
    .replaceAll('HKCU.', 'fixture.')
    .replace(spawn, `std::fs::write(r#"${receipt}"#, serde_json::to_vec(
                    &${spawn.slice(0, -8)}.get_args().map(|a| a.to_string_lossy()).collect::<Vec<_>>()).unwrap())`);
  assert.ok(!staged.includes('HKCU') && !staged.includes(spawn));
  await fs.writeFile(file, staged, 'utf8');
  assert.equal(await fs.readFile(file, 'utf8'), staged);
}
