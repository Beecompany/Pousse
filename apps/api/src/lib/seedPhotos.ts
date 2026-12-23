import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import golinucci from '../data/golinucci-2026.json';

/**
 * Photos des micropousses, prises sur le site du fournisseur au premier affichage
 * puis gardées réduites sur le serveur. Elles appartiennent au fournisseur : elles
 * ne sont pas dans le dépôt. Seules les adresses du fichier de données sont lues.
 */
const PHOTOS = new Map<string, string>();
for (const e of golinucci.entries) if (e.photoUrl) PHOTOS.set(`${golinucci.supplier}|${e.supplierName}`, e.photoUrl);

/** Côté de la vignette : affichée à 72 px, nette sur un écran de téléphone. */
const SIZE = 216;
const MAX_BYTES = 10_000_000;
const PARALLEL = 3;
const cacheDir = () => process.env.PHOTO_CACHE_DIR || join(tmpdir(), 'pousse-photos');

export const seedPhotoUrl = (e: { supplier: string; supplierName: string }) => PHOTOS.get(`${e.supplier}|${e.supplierName}`) ?? null;
/** Change avec la photo ou la taille : sert de nom de fichier et de version pour le navigateur. */
export const seedPhotoVersion = (url: string) => createHash('sha256').update(`${SIZE}|${url}`).digest('hex').slice(0, 16);

/** Photo détourée de ses marges blanches, centrée dans un carré blanc. */
export async function toThumbnail(original: Buffer): Promise<Buffer> {
  const flat = await sharp(original, { limitInputPixels: 50_000_000 }).flatten({ background: '#fff' }).toBuffer();
  const cropped = await sharp(flat).trim({ background: '#fff', threshold: 40 }).toBuffer();
  const pad = Math.round(SIZE * 0.04);
  return sharp(cropped)
    .resize(SIZE - 2 * pad, SIZE - 2 * pad, { fit: 'contain', background: '#fff' })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: '#fff' })
    .webp({ quality: 80 })
    .toBuffer();
}

let running = 0;
const queue: Array<() => void> = [];
/** Peu de téléchargements à la fois : les originaux pèsent jusqu'à 2 Mo. */
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((next) => queue.push(next));
  else running++;
  try {
    return await job();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

async function download(url: string, file: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`photo ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('photo trop lourde');
  const thumbnail = await toThumbnail(Buffer.from(await res.arrayBuffer()));
  try {
    await mkdir(cacheDir(), { recursive: true });
    const partial = `${file}.${randomUUID()}`;
    await writeFile(partial, thumbnail);
    await rename(partial, file);
  } catch (err) {
    // Sans disque, la photo est servie quand même ; elle sera reprise la fois suivante.
    console.warn('Photo de semence non gardée', err);
  }
  return thumbnail;
}

const pending = new Map<string, Promise<Buffer>>();
export async function seedPhoto(url: string): Promise<Buffer> {
  const file = join(cacheDir(), `${seedPhotoVersion(url)}.webp`);
  const kept = await readFile(file).catch(() => null);
  if (kept) return kept;
  let job = pending.get(file);
  if (!job) {
    job = limited(() => download(url, file)).finally(() => pending.delete(file));
    pending.set(file, job);
  }
  return job;
}
