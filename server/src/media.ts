import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { User } from '../../src/types';
import { HttpError, transaction, type Db } from './db';
import { readSnapshot } from './state';

type Kind = 'document' | 'vehicle_photo' | 'video';
const LIMITS: Record<Kind, number> = { document: 10 << 20, vehicle_photo: 10 << 20, video: 20 << 20 };
export const MAX_UPLOAD = 20 << 20;

/** Content type from the bytes themselves; the declared type is ignored. SVG and HTML never match. */
export function sniff(b: Buffer): string | null {
  const ascii = (from: number, to: number) => b.subarray(from, to).toString('latin1');
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (b.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))) return 'video/webm';
  if (ascii(4, 8) === 'ftyp') return ascii(8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4';
  return null;
}
const ALLOWED: Record<Kind, RegExp> = {
  document: /^(application\/pdf|image\/)/,
  vehicle_photo: /^image\//,
  video: /^video\//,
};

/** Hosts without a persistent disk keep the bytes in PostgreSQL, so one database dump backs up everything. */
const inDatabase = () => process.env.ECP_EVIDENCE_STORE === 'database';

export async function storeMedia(
  db: Db, dir: string, user: User, id: string, kind: string, name: string, bytes: Buffer
) {
  if (!['officer', 'supervisor', 'admin'].includes(user.role)) throw new HttpError(403, 'FORBIDDEN', 'Your role cannot upload evidence.');
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) throw new HttpError(422, 'VALIDATION', 'Invalid evidence identifier.');
  if (!Object.hasOwn(LIMITS, kind)) throw new HttpError(422, 'VALIDATION', 'Unknown evidence kind.');
  if (bytes.length === 0 || bytes.length > LIMITS[kind as Kind]) throw new HttpError(413, 'TOO_LARGE', 'File is empty or larger than the limit.');
  const mime = sniff(bytes);
  if (!mime || !ALLOWED[kind as Kind].test(mime)) throw new HttpError(415, 'UNSUPPORTED_TYPE', 'File content does not match an allowed evidence type.');

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const storageName = randomBytes(24).toString('hex');
  if (!inDatabase()) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, storageName), bytes, { flag: 'wx' });
  }
  const cleanName = name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 160) || 'evidence';
  try {
    await transaction(db.engine, async (c) => {
      await c.query(
        `insert into ecp.media (id, kind, name, mime_type, size_bytes, sha256, storage_name, uploaded_by, check_post_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, kind, cleanName, mime, bytes.length, sha256, storageName, user.id, user.checkPostId ?? null]
      );
      if (inDatabase()) await c.query('insert into ecp.media_blobs (storage_name, bytes) values ($1,$2)', [storageName, bytes]);
    });
  } catch (err) {
    await rm(path.join(dir, storageName), { force: true }); // nothing refers to this copy
    if ((err as { code?: string }).code !== '23505') throw err;
    // A retry of an upload whose reply was lost: the same person, file, name and kind is already stored.
    const { rows } = await db.engine.query('select * from ecp.media where id = $1', [id]);
    const same = rows[0]?.uploaded_by === user.id && rows[0].sha256 === sha256 && rows[0].kind === kind && rows[0].name === cleanName;
    if (!same) throw new HttpError(409, 'CONFLICT', 'Evidence identifier already exists.');
  }
  const duplicate = await db.engine.query('select id from ecp.media where sha256 = $1 and id <> $2 limit 1', [sha256, id]);
  return { id, kind, name: cleanName, mimeType: mime, size: bytes.length, sha256, duplicateOfMediaId: duplicate.rows[0]?.id ?? null };
}

/** Visible to the uploader, to command roles, and to officers of the post it belongs to. */
export async function authorizeMedia(db: Db, user: User, id: string) {
  const { rows } = await db.engine.query('select * from ecp.media where id = $1', [id]);
  const media = rows[0];
  let allowed = Boolean(media) && (media.uploaded_by === user.id || user.role === 'admin' || user.role === 'supervisor');
  // Department accounts reach only evidence linked to records their row-level security shows them.
  const scoped = ['officer', 'revenue_officer', 'excise_officer'].includes(user.role);
  if (media && !allowed && scoped && user.checkPostId) {
    if (user.role === 'officer' && media.check_post_id === user.checkPostId) allowed = true;
    else {
      const snapshot = await transaction(db.reader, (c) => readSnapshot(c, user));
      allowed = JSON.stringify([snapshot.inspections, snapshot.incidents]).includes(id);
    }
  }
  // Same answer for "missing" and "not yours".
  if (!allowed) throw new HttpError(404, 'NOT_FOUND', 'Evidence not found.');
  return media;
}

export function signUrl(secret: string, id: string, userId: string, ttlSeconds = 120): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac('sha256', secret).update(`${id}.${userId}.${exp}`).digest('base64url');
  return `/api/media/${id}/content?exp=${exp}&sig=${sig}`;
}
export function checkSignature(secret: string, id: string, userId: string, exp: string, sig: string): void {
  const expected = createHmac('sha256', secret).update(`${id}.${userId}.${exp}`).digest('base64url');
  const ok = sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) && Number(exp) >= Date.now() / 1000;
  if (!ok) throw new HttpError(403, 'LINK_EXPIRED', 'This evidence link has expired.');
}

export async function readContent(db: Db, dir: string, media: { storage_name: string; sha256: string }): Promise<Buffer> {
  const bytes: Buffer | undefined = inDatabase()
    ? (await db.engine.query('select bytes from ecp.media_blobs where storage_name = $1', [media.storage_name])).rows[0]?.bytes
    : await readFile(path.join(dir, media.storage_name));
  if (!bytes) throw new HttpError(500, 'INTEGRITY', 'Stored evidence is missing.');
  if (createHash('sha256').update(bytes).digest('hex') !== media.sha256) {
    throw new HttpError(500, 'INTEGRITY', 'Stored evidence failed its integrity check.');
  }
  return bytes;
}
