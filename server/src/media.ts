import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MEDIA_DIR = path.resolve(__dirname, '../media');
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB cap per BRD-FCD-001

const SAFE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function detectImageType(buf: Buffer): { ext: 'jpg' | 'png' | 'webp'; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export async function saveValidatedImage(dataUrlOrBase64: string): Promise<string> {
  const m = dataUrlOrBase64.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  const raw = m ? m[1] : dataUrlOrBase64;
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
    throw new Error('INVALID_IMAGE_SIZE');
  }
  const detected = detectImageType(buf);
  if (!detected) {
    throw new Error('UNSUPPORTED_IMAGE_MAGIC');
  }
  await mkdir(MEDIA_DIR, { recursive: true });
  const key = `${randomUUID()}.${detected.ext}`;
  await writeFile(path.join(MEDIA_DIR, key), buf);
  return key;
}

export async function readMediaFile(key: string): Promise<{ buf: Buffer; mime: string } | null> {
  if (!SAFE_KEY_RE.test(key)) return null;
  const full = path.join(MEDIA_DIR, key);
  if (!existsSync(full)) return null;
  const buf = await readFile(full);
  const ext = key.split('.').pop();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return { buf, mime };
}
