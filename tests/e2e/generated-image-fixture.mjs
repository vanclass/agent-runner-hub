import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';

export function generatedFixture() {
  // Synthetic PNG and delivery boundary; never genuine Codex generation evidence.
  const png = PNG.sync.write({ width: 2, height: 1, data: Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]) });
  const image = { sourceSequence: 1, outputIndex: 0, source: 'codex.imageGeneration', mimeType: 'image/png',
    byteLength: png.length, sha256: createHash('sha256').update(png).digest('hex'), width: 2, height: 1 };
  return { generatedImages: [image, { ...image, sourceSequence: 2 }], generatedPng: [...png] };
}
