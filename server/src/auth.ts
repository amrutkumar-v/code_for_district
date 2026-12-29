import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { IncomingMessage } from 'node:http';
import type { User } from '../../src/types';
import { HttpError, transaction, type Db } from './db';

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const SESSION_HOURS = 8;
const PRIVILEGED = new Set(['admin', 'supervisor', 'station_roster_manager']);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 64)).toString('hex')}`;
}
async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

export function encryptSecret(plain: Buffer, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
function decryptSecret(enc: string, key: Buffer): Buffer {
  const [iv, tag, data] = enc.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

/** RFC 6238, 30 s step, 6 digits. */
export function totp(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const attempts = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number): void {
  const now = Date.now();
  const hit = attempts.get(key);
  if (!hit || hit.reset < now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
    return;
  }
  if (++hit.count > max) {
    throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.', {
      'Retry-After': String(Math.ceil((hit.reset - now) / 1000)),
    });
  }
}

export interface Session {
  user: User;
  tokenHash: string;
  csrf: string;
}

export function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries(
    (req.headers.cookie ?? '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2)
  );
}

export async function readSession(db: Db, req: IncomingMessage): Promise<Session | null> {
  const token = cookies(req).ecp_session;
  if (!token) return null;
  const { rows } = await db.engine.query(
    `select u.doc, s.token_hash, s.csrf from ecp.sessions s
       join ecp.users u on u.id = s.user_id
       join ecp.credentials c on c.user_id = u.id and c.active
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()`,
    [sha(token)]
  );
  return rows[0] ? { user: rows[0].doc, tokenHash: rows[0].token_hash, csrf: rows[0].csrf } : null;
}

export function sessionCookies(token: string, csrf: string, secure: boolean, maxAge = SESSION_HOURS * 3600): string[] {
  const tail = `; Path=/; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  return [`ecp_session=${token}; HttpOnly${tail}`, `ecp_csrf=${csrf}${tail}`];
}

async function openSession(db: Db, userId: string): Promise<{ token: string; csrf: string }> {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');
  await db.engine.query(
    `insert into ecp.sessions (token_hash, user_id, csrf, expires_at) values ($1,$2,$3, now() + interval '${SESSION_HOURS} hours')`,
    [sha(token), userId, csrf]
  );
  return { token, csrf };
}

export function securityLog(db: Db, actor: string | null, action: string, ok: boolean, ip: string, target?: string) {
  return db.engine.query(
    'insert into ecp.security_audit (actor_id, action, target, ok, ip) values ($1,$2,$3,$4,$5)',
    [actor, action, target ?? null, ok, ip]
  );
}

export async function login(db: Db, identifier: unknown, password: unknown, ip: string) {
  if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier || password.length > 200) {
    throw new HttpError(422, 'VALIDATION', 'Enter your username and password.');
  }
  rateLimit(`login:${ip}`, 30, 60_000);
  const { rows } = await db.engine.query(
    `select c.*, u.doc from ecp.credentials c join ecp.users u on u.id = c.user_id where c.username = $1 and c.active`,
    [identifier.toLowerCase()]
  );
  const account = rows[0];
  // Same work and same message whether or not the account exists.
  const ok = await passwordMatches(password, account?.password_hash ?? `00:${'0'.repeat(128)}`);
  const locked = account?.locked_until && account.locked_until > new Date();
  if (!account || !ok || locked) {
    if (account && !locked) {
      await db.engine.query(
        `update ecp.credentials set failed_count = failed_count + 1,
           locked_until = case when failed_count + 1 >= 5 then now() + interval '15 minutes' end where user_id = $1`,
        [account.user_id]
      );
    }
    await securityLog(db, account?.user_id ?? null, 'auth.login', false, ip);
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Sign-in failed. Check your details, or wait 15 minutes if the account is locked.');
  }
  await db.engine.query('update ecp.credentials set failed_count = 0, locked_until = null where user_id = $1', [account.user_id]);
  if (PRIVILEGED.has(account.doc.role)) {
    if (!account.totp_secret_enc) throw new HttpError(403, 'MFA_NOT_ENROLLED', 'This privileged account has no authenticator enrolled.');
    const challengeId = randomBytes(24).toString('base64url');
    await db.engine.query(
      `insert into ecp.mfa_challenges (id, user_id, expires_at) values ($1,$2, now() + interval '5 minutes')`,
      [challengeId, account.user_id]
    );
    return { challenge: { mfaRequired: true as const, challengeId, method: 'totp' as const, message: 'Enter the 6-digit code from your authenticator.' } };
  }
  const session = await openSession(db, account.user_id);
  await securityLog(db, account.user_id, 'auth.login', true, ip);
  return { user: account.doc as User, session };
}

export async function verifyMfa(db: Db, key: Buffer, challengeId: unknown, code: unknown, ip: string) {
  rateLimit(`mfa:${ip}`, 30, 60_000);
  const invalid = new HttpError(401, 'INVALID_CODE', 'That code is not valid. Sign in again if it keeps failing.');
  if (typeof challengeId !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid;
  // Attempt counting must survive a rejected code, so failures are returned (not thrown) inside the transaction.
  const user = await transaction(db.engine, async (client) => {
    const { rows } = await client.query(
      `select m.*, c.totp_secret_enc, c.totp_last_step, u.doc from ecp.mfa_challenges m
         join ecp.credentials c on c.user_id = m.user_id join ecp.users u on u.id = m.user_id
        where m.id = $1 and m.consumed_at is null and m.expires_at > now() and m.attempts < 5 for update of m, c`,
      [challengeId]
    );
    const row = rows[0];
    if (!row) return null;
    const now = Math.floor(Date.now() / 30_000);
    const secret = decryptSecret(row.totp_secret_enc, key);
    const step = [now, now - 1, now + 1].find((s) => totp(secret, s) === code);
    if (step === undefined || (row.totp_last_step && step <= Number(row.totp_last_step))) {
      await client.query('update ecp.mfa_challenges set attempts = attempts + 1 where id = $1', [challengeId]);
      return null;
    }
    await client.query('update ecp.mfa_challenges set consumed_at = now() where id = $1', [challengeId]);
    await client.query('update ecp.credentials set totp_last_step = $2 where user_id = $1', [row.user_id, step]);
    return row.doc as User;
  });
  if (!user) {
    await securityLog(db, null, 'auth.mfa', false, ip);
    throw invalid;
  }
  const session = await openSession(db, user.id);
  await securityLog(db, user.id, 'auth.mfa', true, ip);
  return { user, session };
}

export function logout(db: Db, tokenHash: string) {
  return db.engine.query('update ecp.sessions set revoked_at = now() where token_hash = $1', [tokenHash]);
}
