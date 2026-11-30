import fs from 'node:fs/promises';

const bundledDirectory = new URL('../../src-tauri/src/notification_sounds/', import.meta.url);

export async function bundledSoundNames() {
  const entries = await fs.readdir(bundledDirectory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter(entry => entry.isFile() && entry.name.lastIndexOf('.') > 0 && /\.(wav|mp3)$/i.test(entry.name)
      && !/[\\/:\u0000-\u001f\u007f]/.test(entry.name))
    .map(entry => entry.name).sort();
}

export function readBundledSound(name) {
  return fs.readFile(new URL(encodeURIComponent(name), bundledDirectory));
}

export function fixtureWav(samples = 800) {
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}
