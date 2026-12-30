import { invoke } from '@tauri-apps/api/core';

export type ImageSource = { url: string; path?: string; digest?: string };

function deliver(bytes: Uint8Array, metadata: object) {
  const json = JSON.stringify(metadata).replace(/[^\x00-\x7f]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return invoke<void>('image_output', bytes, { headers: { 'x-image': btoa(json) } });
}

export function copyPixels({ data, width, height }: ImageData) {
  return deliver(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { action: 'copy', width, height });
}

export async function saveEncoded(blob: Blob, path?: string, digest?: string) {
  return deliver(new Uint8Array(await blob.arrayBuffer()), { action: 'save', mime: blob.type, path, digest });
}

export async function outputImage(source: ImageSource, turns: number, action: 'copy' | 'save') {
  const blob = await (await fetch(source.url)).blob();
  if (action === 'save' && !turns) return saveEncoded(blob, source.path, source.digest);

  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = turns % 2 ? bitmap.height : bitmap.width;
    canvas.height = turns % 2 ? bitmap.width : bitmap.height;
    const context = canvas.getContext('2d')!;
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(turns * Math.PI / 2);
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    if (action === 'copy') return copyPixels(context.getImageData(0, 0, canvas.width, canvas.height));
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(value => value ? resolve(value) : reject(), 'image/png'));
    return saveEncoded(png, source.path);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
