// SYNTHETIC sample accounts, check posts and personnel for development and demonstration only.
// No inspections or incidents are seeded: the demonstration creates them live.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { SAMPLE_CHECK_POSTS, SAMPLE_USERS } from '../../src/data/sample';
import { SAMPLE_PERSONNEL_RECORDS, SAMPLE_ROSTER_MANAGER_USER } from '../../src/data/sampleRosters';
import { encryptSecret, hashPassword } from '../src/auth';
import { createDb, transaction } from '../src/db';

if (process.env.ECP_ENVIRONMENT !== 'sample') {
  throw new Error('Refusing to seed: ECP_ENVIRONMENT is not "sample".');
}
const db = createDb(process.env);
const key = Buffer.from(process.env.ECP_MFA_KEY!, 'base64');
const accounts: Record<string, { username: string; password: string; role: string; totpSecretHex?: string }> = {};

await transaction(db.engine, async (c) => {
  if ((await c.query('select 1 from ecp.users limit 1')).rowCount) {
    throw new Error('Database already has accounts; seeding skipped so nothing is overwritten.');
  }
  const insert = (table: string, id: string, doc: unknown) =>
    c.query(`insert into ecp.${table} (id, doc) values ($1, $2)`, [id, JSON.stringify(doc)]);
  for (const post of SAMPLE_CHECK_POSTS) await insert('check_posts', post.id, post);
  for (const person of SAMPLE_PERSONNEL_RECORDS) await insert('personnel_records', person.id, person);
  const users = [
    ...SAMPLE_USERS,
    ...(SAMPLE_USERS.some((u) => u.id === SAMPLE_ROSTER_MANAGER_USER.id) ? [] : [SAMPLE_ROSTER_MANAGER_USER]),
    { id: 'usr-rev-1', name: 'Sample Revenue Officer', role: 'revenue_officer' as const, checkPostId: 'cp-1' },
    { id: 'usr-exc-1', name: 'Sample Excise Officer', role: 'excise_officer' as const, checkPostId: 'cp-1' },
  ];
  for (const user of users) {
    await insert('users', user.id, user);
    const username = user.id.replace('usr-', '').replace('-', '');
    const password = randomBytes(9).toString('base64url');
    const secret = user.role === 'officer' ? null : randomBytes(20);
    await c.query('insert into ecp.credentials (user_id, username, password_hash, totp_secret_enc) values ($1,$2,$3,$4)',
      [user.id, username, await hashPassword(password), secret ? encryptSecret(secret, key) : null]);
    accounts[user.id] = { username, password, role: user.role, totpSecretHex: secret?.toString('hex') };
  }
});
const accountsFile = process.env.ECP_ACCOUNTS_FILE || 'server/.accounts.json'; // a hosted seed must not overwrite the local one
writeFileSync(accountsFile, JSON.stringify(accounts, null, 2));
console.log(`Seeded ${Object.keys(accounts).length} sample accounts. Credentials: ${accountsFile} (never commit).`);
await db.engine.end();
await db.reader.end();
