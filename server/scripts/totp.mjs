// Prints the current 6-digit code for a SAMPLE privileged account: node server/scripts/totp.mjs sup1
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
const account = Object.values(JSON.parse(readFileSync(process.env.ECP_ACCOUNTS_FILE || 'server/.accounts.json', 'utf8'))).find((a) => a.username === process.argv[2]);
if (!account?.totpSecretHex) throw new Error('No authenticator secret for that username.');
const msg = Buffer.alloc(8);
msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
const h = createHmac('sha1', Buffer.from(account.totpSecretHex, 'hex')).update(msg).digest();
console.log(String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0'));
