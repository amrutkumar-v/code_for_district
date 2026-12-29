// Creates the first administrator on an empty (non-sample) deployment. It refuses once any active
// administrator exists, so it cannot be used to add another or to take over a running system.
//   node --env-file=server/.env server/dist/bootstrap-admin.js <username> "<full name>"
import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../src/auth';
import { createDb, transaction } from '../src/db';

const [username = '', name = ''] = process.argv.slice(2);
if (!/^[a-z][a-z0-9._-]{2,31}$/.test(username) || name.trim().length < 2) {
  console.error('Usage: bootstrap-admin <username> "<full name>"');
  process.exit(2);
}
const db = createDb(process.env);
const password = randomBytes(12).toString('base64url') + '7a';
const id = `usr-${randomUUID().slice(0, 8)}`;
try {
  await transaction(db.engine, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('ecp-bootstrap'))`);
    const existing = await c.query(
      `select 1 from ecp.users u join ecp.credentials k on k.user_id = u.id where u.doc->>'role' = 'admin' and k.active limit 1`
    );
    if (existing.rowCount) throw new Error('An administrator already exists. Use the Accounts screen.');
    await c.query('insert into ecp.users (id, doc) values ($1,$2)', [id, JSON.stringify({ id, name: name.trim(), role: 'admin' })]);
    await c.query('insert into ecp.credentials (user_id, username, password_hash, must_change_password) values ($1,$2,$3,true)',
      [id, username, await hashPassword(password)]);
    await c.query('insert into ecp.security_audit (actor_id, action, ok) values ($1,$2,true)', [id, 'account.bootstrap']);
  });
  console.log(`Administrator "${username}" created.\nTemporary password (shown once): ${password}\nAt first sign-in you must change it and enrol an authenticator app.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await db.engine.end();
  await db.reader.end();
}
