// Photo and video capture, report files and signed-in Kannada against a running SAMPLE deployment.
// Adds one synthetic inspection; deletes nothing. Needs ffmpeg for the test clip.
//   ECP_BASE=https://host ECP_ACCOUNTS_FILE=server/.data/hosted/accounts.json node server/tests/hosted-files.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, signIn, accounts, sleep, outDir } from './cdp.mjs';

const b = await launch();
let failed = 0;
const check = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(why).slice(0, 300)}`); };
const q = (id) => `document.querySelector('[data-testid=${id}]')`;
const language = (d, label) => d.run(`[...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '${label}')?.click(); await wait(1500)`);
const off = await b.device(), sup = await b.device();
check(await signIn(off, accounts()['usr-off-3']), 'officer signs in');
check(await signIn(sup, accounts()['usr-sup-1']), 'supervisor signs in');
for (const d of [off, sup]) { await d.open('/history'); await language(d, 'EN'); }

fs.mkdirSync(outDir, { recursive: true });
await off.open('/inspect');
const png = path.join(outDir, 'synthetic.png'), webm = path.join(outDir, 'synthetic.webm');
const data = await off.run(`const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#14243d'; g.fillRect(0,0,320,240); g.fillStyle = '#fff'; g.font = '24px sans-serif'; g.fillText('SYNTHETIC', 90, 125); return c.toDataURL('image/png')`);
fs.writeFileSync(png, Buffer.from(data.split(',')[1], 'base64'));
execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '2', '-c:v', 'libvpx', '-y', webm]);
const plate = 'KA14ZV' + String(Date.now()).slice(-4);
await off.run(`must(await fill('e.g. KA-14', '${plate}')); await wait(500); ${q('optional-evidence')}.open = true`);
await off.upload('[data-testid=ev-upload-photo]', [png]);
check(await off.until(`return !!${q('ev-photo')}`, 20000), 'photo uploads and previews');
await off.upload('[data-testid=ev-upload-video]', [webm]);
check(await off.until(`return !!${q('ev-video')}`, 20000), 'video uploads and previews');
await off.run(`const f = ${q('optional-evidence')}.closest('form'); [...f.querySelectorAll('button')].find((x) => vis(x) && x.innerText.trim().startsWith('All clear')).click(); await wait(600); const box = [...f.querySelectorAll('input[type=checkbox]')].find((x) => vis(x) && /confirm/i.test(x.closest('label')?.innerText ?? '')); if (box && !box.checked) box.click(); await wait(400); f.querySelector('button[type=submit]').click(); await wait(3000)`);
let made;
for (let i = 0; i < 30 && !made?.videoId; i++) { made = (await sup.workspace()).inspections.find((x) => x.vehicleNo.replace(/\W/g, '') === plate); await sleep(1000); }
check(made?.photoIds?.length === 1 && Boolean(made.videoId), 'quick inspection is stored with both');
if (made?.videoId) {
  const same = await sup.run(`const out = []; for (const id of ${JSON.stringify([...made.photoIds, made.videoId])}) { const m = await (await fetch('/api/media/' + id + '/url')).json(); const bytes = await (await fetch(m.downloadUrl)).arrayBuffer(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join(''); out.push(h === m.sha256); } return out.join()`);
  check(same === 'true,true', 'supervisor downloads both with matching SHA-256', same);
}

// Reports: keep the Blob the page hands to the browser.
await sup.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__files = []; const blobs = new Map(); const make = URL.createObjectURL; URL.createObjectURL = (x) => { const u = make(x); blobs.set(u, x); return u; }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download && blobs.has(this.href)) window.__files.push({ name: this.download, blob: blobs.get(this.href) }); else click.call(this); };` });
await sup.open('/reports');
await sleep(3000);
await sup.run(`must(await click('Consolidated CSV')); await wait(1500)`);
await sup.run(`${q('export-xlsx')}.click(); await wait(6000); ${q('export-pdf')}.click(); await wait(15000)`);
const files = await sup.run(`return await Promise.all(window.__files.map(async (f) => ({ name: f.name, size: f.blob.size, head: await f.blob.slice(0, 4).text() })))`);
const file = (ext) => Array.isArray(files) && files.find((f) => f.name.endsWith(ext));
check(file('.csv')?.size > 100, 'CSV export', JSON.stringify(files));
check(file('.xlsx')?.head.startsWith('PK'), 'Excel export', JSON.stringify(files));
check(file('.pdf')?.head === '%PDF', 'PDF export', JSON.stringify(files));

await sup.open('/dashboard');
await language(sup, 'ಕನ್ನಡ');
for (const p of ['/dashboard', '/map', '/incidents', '/briefing', '/reports', '/checkposts']) {
  await sup.open(p);
  await sleep(1500);
  const r = await sup.run(`return { lang: document.documentElement.lang, kn: (text().match(/[\\u0C80-\\u0CFF]/g) ?? []).length, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }`);
  check(r.lang === 'kn' && r.kn > 100 && r.over <= 1, `Kannada ${p}`, JSON.stringify(r));
}
// The choice is remembered per account: leave it in English.
await language(sup, 'EN');
check((await sup.run(`return document.documentElement.lang`)) === 'en', 'account left in English');

check(b.errors.length === 0, 'no page errors or blocked content', b.errors.slice(0, 3).join(' | '));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll file and language checks passed');
b.close();
process.exit(failed ? 1 : 0);
