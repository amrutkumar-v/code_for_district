/** Account lifecycle. Passwords and one-time secrets are shown once and stored only as hashes or ciphertext. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { User, UserRole } from '../../src/types';
import { encryptSecret, hashPassword } from './auth';
import { HttpError, transaction, type Db } from './db';

const ROLES: UserRole[] = ['officer', 'station_roster_manager', 'supervisor', 'admin', 'revenue_officer', 'excise_officer'];
const NEEDS_POST: ReadonlySet<UserRole> = new Set(['officer', 'revenue_officer', 'excise_officer']);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

export function newPassword(): string {
  return randomBytes(12).toString('base64url');
}

export function checkPasswordStrength(password: unknown, username: string): string {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new HttpError(422, 'WEAK_PASSWORD', 'Use 12 to 128 characters.');
  }
  if (password.toLowerCase().includes(username.toLowerCase()) || new Set(password).size < 5) {
    throw new HttpError(422, 'WEAK_PASSWORD', 'Avoid your username and repeated characters.');
  }
  return password;
}

export async function listAccounts(db: Db) {
  const { rows } = await db.engine.query(
    `select u.id, u.doc, c.username, c.active, c.must_change_password, c.totp_secret_enc is not null as mfa,
            coalesce(c.locked_until > now(), false) as locked,
            (select count(*)::int from ecp.sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as sessions
       from ecp.users u join ecp.credentials c on c.user_id = u.id order by u.ord`
  );
  return rows.map((r) => ({
    id: r.id, name: r.doc.name, role: r.doc.role, checkPostId: r.doc.checkPostId, stationScope: r.doc.stationScope,
    username: r.username, active: r.active, mfaEnrolled: r.mfa, mustChangePassword: r.must_change_password,
    locked: r.locked, sessions: r.sessions,
  }));
}

const audit = (c: pg.PoolClient, actor: string, action: string, target: string, detail?: unknown) =>
  c.query('insert into ecp.security_audit (actor_id, action, target, ok, detail) values ($1,$2,$3,true,$4)', [
    actor, action, target, detail ? JSON.stringify(detail) : null,
  ]);

export async function createAccount(db: Db, admin: User, input: Record<string, unknown>) {
  const name = String(input.name ?? '').trim();
  const username = String(input.username ?? '').trim().toLowerCase();
  const role = input.role as UserRole;
  if (name.length < 2 || name.length > 80) throw new HttpError(422, 'VALIDATION', 'Enter the person’s name.');
  if (!/^[a-z][a-z0-9._-]{2,31}$/.test(username)) throw new HttpError(422, 'VALIDATION', 'Username: 3-32 letters, digits, dot, dash or underscore.');
  if (!ROLES.includes(role)) throw new HttpError(422, 'VALIDATION', 'Choose a role.');
  const checkPostId = NEEDS_POST.has(role) ? String(input.checkPostId ?? '') : '';
  if (NEEDS_POST.has(role) && !checkPostId) throw new HttpError(422, 'VALIDATION', 'This role needs an assigned check post.');
  const stationScope = role === 'station_roster_manager' && Array.isArray(input.stationScope) ? input.stationScope.map(String) : [];
  if (role === 'station_roster_manager' && !stationScope.length) throw new HttpError(422, 'VALIDATION', 'Choose at least one police station.');

  const id = `usr-${randomUUID().slice(0, 8)}`;
  const temporaryPassword = newPassword();
  const doc: User = { id, name, role, ...(checkPostId ? { checkPostId } : {}), ...(stationScope.length ? { stationScope } : {}) };
  await transaction(db.engine, async (c) => {
    await c.query('insert into ecp.users (id, doc) values ($1,$2)', [id, JSON.stringify(doc)]);
    await c.query(
      'insert into ecp.credentials (user_id, username, password_hash, must_change_password) values ($1,$2,$3,true)',
      [id, username, await hashPassword(temporaryPassword)]
    );
    await audit(c, admin.id, 'account.create', id, { role, checkPostId });
  });
  return { id, username, temporaryPassword };
}

export const revokeSessions = (c: pg.PoolClient | pg.Pool, userId: string, keepTokenHash = '') =>
  c.query('update ecp.sessions set revoked_at = now() where user_id = $1 and revoked_at is null and token_hash <> $2', [userId, keepTokenHash]);

export async function accountAction(db: Db, admin: User, id: string, action: string) {
  return transaction(db.engine, async (c) => {
    const { rows } = await c.query('select doc from ecp.users where id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
    const out: { temporaryPassword?: string } = {};
    if (action === 'deactivate') {
      if (id === admin.id) throw new HttpError(422, 'VALIDATION', 'You cannot deactivate your own account.');
      // Lock the administrator set so two administrators cannot deactivate each other at once.
      const admins = await c.query(
        `select c.user_id from ecp.credentials c join ecp.users u on u.id = c.user_id
          where u.doc->>'role' = 'admin' and c.active order by c.user_id for update of c`
      );
      if (!admins.rows.some((a) => a.user_id === admin.id)) throw new HttpError(403, 'FORBIDDEN', 'Your account is no longer active.');
      if (admins.rows.every((a) => a.user_id === id)) throw new HttpError(422, 'VALIDATION', 'At least one administrator must remain.');
      await c.query('update ecp.credentials set active = false where user_id = $1', [id]);
      await revokeSessions(c, id);
    } else if (action === 'activate') {
      await c.query('update ecp.credentials set active = true, failed_count = 0, locked_until = null where user_id = $1', [id]);
    } else if (action === 'reset-password') {
      out.temporaryPassword = newPassword();
      await c.query(
        'update ecp.credentials set password_hash = $2, must_change_password = true, failed_count = 0, locked_until = null where user_id = $1',
        [id, await hashPassword(out.temporaryPassword)]
      );
      await revokeSessions(c, id);
    } else if (action === 'reset-mfa') {
      if (id === admin.id) throw new HttpError(422, 'VALIDATION', 'Ask another administrator to reset your authenticator.');
      await c.query(
        `update ecp.credentials set totp_secret_enc = null, totp_pending_enc = null, totp_last_step = null, recovery_codes = '{}' where user_id = $1`,
        [id]
      );
      await revokeSessions(c, id);
    } else if (action === 'revoke-sessions') {
      await revokeSessions(c, id);
    } else {
      throw new HttpError(404, 'NOT_FOUND', 'No such account action.');
    }
    await c.query('update ecp.mfa_challenges set consumed_at = now() where user_id = $1 and consumed_at is null', [id]);
    await audit(c, admin.id, `account.${action}`, id);
    return out;
  });
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes: Buffer): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((b) => BASE32[parseInt(b.padEnd(5, '0'), 2)]).join('');
}

export async function startEnrolment(db: Db, key: Buffer, userId: string, username: string) {
  const secret = randomBytes(20);
  await db.engine.query('update ecp.credentials set totp_pending_enc = $2 where user_id = $1', [userId, encryptSecret(secret, key)]);
  const encoded = base32(secret);
  return {
    secret: encoded,
    otpauthUri: `otpauth://totp/ECP:${encodeURIComponent(username)}?secret=${encoded}&issuer=ECP`,
  };
}

export function newRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () => `${randomBytes(3).toString('hex').slice(0, 5)}-${randomBytes(3).toString('hex').slice(0, 5)}`);
  return { codes, hashes: codes.map(sha) };
}
export const recoveryHash = sha;
