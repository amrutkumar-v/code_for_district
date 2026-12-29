// Features most likely to be broken by the Content-Security-Policy: local OCR (WASM worker) and map tiles.
//   node server/tests/csp.mjs        (server running, sample data seeded)
import fs from 'node:fs';
import path from 'node:path';
import { launch, signIn, outDir, accounts, sleep } from './cdp.mjs';

const b = await launch();
const acc = accounts();
const officer = await b.device();
await signIn(officer, acc['usr-off-1']);
await officer.open('/inspect');
fs.mkdirSync(outDir, { recursive: true });
const png = path.join(outDir, 'plate.png');
const data = await officer.run(`const c = document.createElement('canvas'); c.width = 640; c.height = 160; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 160); g.fillStyle = '#000'; g.font = 'bold 72px Arial'; g.fillText('KA14AB1234', 90, 105); return c.toDataURL('image/png').split(',')[1]`);
fs.writeFileSync(png, Buffer.from(data, 'base64'));
const selector = await officer.run(`const i = [...document.querySelectorAll('input[type=file]')].find((x) => /image/.test(x.accept) && !x.capture); if (!i) return ''; i.id ||= 'csp-plate'; return '#' + i.id`);
let read = false;
if (selector) {
  await officer.upload(selector, [png]);
  read = await officer.until(`return /KA\\s?-?14\\s?-?AB\\s?-?1234/.test(text()) || [...document.querySelectorAll('input')].some((i) => /KA.?14.?AB.?1234/.test(i.value))`, 45000);
}
console.log(`${read ? 'PASS' : 'FAIL'} plate is read locally under the policy`);
const admin = await b.device();
await signIn(admin, acc['usr-adm-1']);
await admin.open('/map');
await sleep(2500);
const tiles = await admin.run(`return [...document.querySelectorAll('img.leaflet-tile')].filter((i) => i.complete && i.naturalWidth > 0).length`);
console.log(`map tiles loaded: ${tiles} (needs internet)`);
console.log('page errors / policy violations:', [...new Set(b.errors)].slice(0, 6).join(' | ') || 'none');
b.close();
process.exit(read && !b.errors.length ? 0 : 1);
