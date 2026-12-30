import { invoke } from '@tauri-apps/api/core';
import { orientedSize, type Region } from './imageGeometry';

export type ImageSource = { url: string; path?: string; digest?: string };

function deliver(bytes: Uint8Array, metadata: object) {
  const json = JSON.stringify(metadata).replace(/[^\x00-\x7f]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return invoke<void>('image_output', bytes, { headers: { 'x-image': btoa(json) } });
}

export function copyPixels({ data, width, height }: ImageData) {
  return deliver(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { action: 'copy', width, height });
}

export async function saveEncoded(blob: Blob, path?: string, digest?: string, crop?: boolean) {
  return deliver(new Uint8Array(await blob.arrayBuffer()), { action: 'save', mime: blob.type, path, digest, crop });
}

export async function outputImage(source: ImageSource, turns: number, action: 'copy' | 'save', region?: Region) {
  const blob = await (await fetch(source.url)).blob();
  if (action === 'save' && !turns && !region) return saveEncoded(blob, source.path, source.digest);

  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  try {
    const { x, y, width, height } = region ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
    Object.assign(canvas, orientedSize({ width, height }, turns));
    const context = canvas.getContext('2d')!;
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(turns * Math.PI / 2);
    context.drawImage(bitmap, x, y, width, height, -width / 2, -height / 2, width, height);
    if (action === 'copy') return copyPixels(context.getImageData(0, 0, canvas.width, canvas.height));
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(value => value ? resolve(value) : reject(), 'image/png'));
    return saveEncoded(png, source.path, undefined, region ? true : undefined);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
