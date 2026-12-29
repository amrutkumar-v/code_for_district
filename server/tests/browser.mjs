// Two-device browser check of BACKEND mode. Needs the server running with a seeded SAMPLE database
// and `npm run build:backend`. Run from the repository root: node server/tests/browser.mjs
// Set CHROME_PATH if Chrome is installed elsewhere.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outDir = (await import('node:os')).tmpdir() + '/ecp-browser-check';
const routeFilter = process.argv[3] ? process.argv[3].split(',') : null;
const vpFilter = process.argv[4] ? process.argv[4].split(',') : null;
const BASE = 'http://127.0.0.1:8797';
const PORT = 9333;
const here = outDir;
fs.mkdirSync(outDir, { recursive: true });

const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(here, 'chrome-flows-' + Date.now())}`,
  '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); let errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200) || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning'))
    errors.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text.slice(0, 150) + ' ' + (m.params.entry.url || '').slice(0, 80));
};
const send = (method, params = {}) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');


const go = async (p, w = 1500) => { await send('Page.navigate', { url: BASE + p }); await sleep(w); };
const as = async (u, p, w) => { await go('/login', 700); await evaluate(`(() => { const d = JSON.parse(localStorage.getItem('ecpms_shared_data_v1')); sessionStorage.setItem('ecpms_session_user_v1', JSON.stringify(d.users.find(x => x.id === '${u}'))); })()`); await go(p, w); };
const H = `const btn = (t) => [...document.querySelectorAll('button,a')].find(b => b.offsetParent && b.innerText.trim().startsWith(t));
const sel = (el, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); };
const area = (el, v) => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
const set = (ph, v) => { const el = [...document.querySelectorAll('input')].find(i => i.placeholder.startsWith(ph)); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
const data = () => JSON.parse(localStorage.getItem('ecpms_shared_data_v1'));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const text = () => document.body.innerText;`;
const run = (js) => evaluate(`(async () => { ${H} ${js} })()`);
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(outDir, n + '.jpg'), Buffer.from(r.result.data, 'base64')); };


const abs = (f) => path.join(here, 'verify', f);
const upload = async (selector, files, index = 0) => {
  const r = await send('Runtime.evaluate', { expression: `document.querySelectorAll(${JSON.stringify(selector)})[${index}]` });
  await send('DOM.setFileInputFiles', { objectId: r.result.result.objectId, files: files.map(abs) });
};
const save = (f, b64) => fs.writeFileSync(abs(f), Buffer.from(b64, 'base64'));
const desktop = () => send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('DOM.enable'); await send('Network.enable');
await desktop();
const report = () => { console.log(results.join('\n')); console.log('console errors:', [...new Set(errors)].slice(0, 8).join(' | ') || 'none'); ws.close(); chrome.kill(); process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0); };

import { createHmac } from 'node:crypto';
const acc = JSON.parse(fs.readFileSync('server/.accounts.json', 'utf8'));
const totp = (hex) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(m).digest(); return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0'); };

// Two isolated browser contexts = two independent devices (separate cookies and storage).
const bws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await new Promise((r) => (bws.onopen = r));
let bid = 0; const bp = new Map();
bws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (bp.has(m.id)) { bp.get(m.id)(m); bp.delete(m.id); } };
const bsend = (method, params = {}) => new Promise((res) => { const n = ++bid; bp.set(n, res); bws.send(JSON.stringify({ id: n, method, params })); });
const device = async () => {
  const ctx = (await bsend('Target.createBrowserContext')).result.browserContextId;
  const targetId = (await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx, newWindow: true })).result.targetId;
  const info = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.id === targetId);
  const sock = new WebSocket(info.webSocketDebuggerUrl); await new Promise((r) => (sock.onopen = r));
  let id = 0; const p = new Map();
  sock.onmessage = (ev) => { const m = JSON.parse(ev.data); if (p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/401|favicon/.test(m.params.entry.text + m.params.entry.url)) errors.push(m.params.entry.text.slice(0, 120) + ' ' + m.params.entry.url); };
  const s = (method, params = {}) => new Promise((res) => { const n = ++id; p.set(n, res); sock.send(JSON.stringify({ id: n, method, params })); });
  await s('Runtime.enable'); await s('Page.enable'); await s('Log.enable'); await s('DOM.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const d = {
    send: s,
    run: async (js) => (await s('Runtime.evaluate', { expression: `(async () => { ${H} ${js} })()`, returnByValue: true, awaitPromise: true })).result?.result?.value,
    go: async (path, w = 2000) => { await s('Page.navigate', { url: BASE + path }); await sleep(w); },
    until: async (js, ms = 8000) => { for (let t = 0; t < ms; t += 250) { if (await d.run(js)) return true; await sleep(250); } return false; },
    upload: async (selector, files) => { const r = await s('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` }); await s('DOM.setFileInputFiles', { objectId: r.result.result.objectId, files }); },
    shot: async (n) => { const r = await s('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(outDir, n + '.jpg'), Buffer.from(r.result.data, 'base64')); },
  };
  return d;
};
const signIn = async (d, id) => {
  const a = acc[id];
  await d.go('/login');
  await d.run(`const i = (ac) => document.querySelector('input[autocomplete="' + ac + '"]'); const v = (el, x) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, x); el.dispatchEvent(new Event('input', { bubbles: true })); }; v(i('username'), ${JSON.stringify(a.username)}); v(i('current-password'), ${JSON.stringify(a.password)}); i('username').closest('form').requestSubmit();`);
  if (a.totpSecretHex) {
    await d.until(`return !!document.querySelector('input[autocomplete="one-time-code"]')`);
    await sleep(30000 - (Date.now() % 30000) + 500); // a code already used cannot be replayed
    await d.run(`const el = document.querySelector('input[autocomplete="one-time-code"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${totp(a.totpSecretHex)}'); el.dispatchEvent(new Event('input', { bubbles: true })); await wait(200); el.closest('form').requestSubmit();`);
  }
  return d.until(`return location.pathname !== '/login'`);
};

const P = String(Date.now() % 9000 + 1000);
const sup = await device(), off = await device(), off2 = await device();
await sup.go('/login');
check('BACKEND login has no demo accounts', await sup.run(`return !/Check Post Officer\b.*demo|Demo account/i.test(text()) && !!document.querySelector('input[autocomplete="current-password"]') && !document.querySelector('select')`));
check('supervisor signs in with MFA', await signIn(sup, 'usr-sup-1'));
check('officer signs in', await signIn(off, 'usr-off-1'));
await sleep(1500);
check('no fictional records after sign-in', await sup.run(`return !/KA-14-MC-4821|SHV-2026-00(4|1)/.test(text())`));
await sup.go('/history');
const rows = () => sup.run(`return document.querySelectorAll('table tbody tr').length`);
const before = await sup.run(`return text().includes('KA-14-BR-${P}')`);

await off.go('/inspect', 3000);
fs.writeFileSync(path.join(here, 'evidence.pdf'), '%PDF-1.4\n% browser evidence\n%%EOF\n');
await off.run(`btn('Detailed Inspection').click(); await wait(800); set('e.g. KA-14', 'KA-14-BR-${P}'); set('Full name', 'Browser Driver')`); await sleep(1000);
await off.shot('be-officer-form');
await off.upload('#evidence-pdf', [path.join(here, 'evidence.pdf')]); await sleep(2500);
check('officer attaches PDF to server', await off.run(`return text().includes('evidence.pdf')`));
await sleep(800);
check('unsubmitted form is not stored in the browser', await off.run(`return !JSON.stringify({ ...localStorage, ...sessionStorage }).includes('Browser Driver')`));
await off.run(`const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find(e => e.innerText.trim().startsWith('Problem found'))?.click(); await wait(500); const c = [...d.querySelectorAll('input[type=checkbox]')].find(x => /cash/i.test(x.closest('label').innerText)); c.click(); d.querySelectorAll('textarea').forEach(t => area(t, 'Browser sample: unexplained cash.'));`); await sleep(400);
await off.run(`set('Amount', '75000')`).catch(() => {}); await sleep(200);
await off.run(`document.querySelector('#step-decision').closest('form').querySelectorAll('button[type=submit]')[0].click()`);
const ok = await off.until(`return /Inspection Submitted|Inspection submitted/i.test(text())`, 10000);
check('officer submits through the UI', ok, ok ? '' : await off.run(`return [...document.querySelectorAll('[role=alert]')].map(e => e.innerText).join(' | ').slice(0, 300)`));
await off.shot('be-officer-result');
check('no operational data in officer browser storage', await off.run(`return !Object.keys(localStorage).some(k => /shared_data|draft/.test(k) && localStorage.getItem(k).includes('Browser Driver')) && !(await indexedDB.databases()).some(d => d.name === 'ecpms_media_db_v1')`));

const live = await sup.until(`return text().includes('KA-14-BR-${P}')`, 8000);
check('supervisor screen updates live without reload', !before && live, String(await rows()));
await sup.go('/incidents', 3000);
await sup.run(`[...document.querySelectorAll('table tbody tr')][0]?.querySelector('a,button')?.click()`); await sleep(1500);
if (!(await sup.run(`return /\\/incidents\\/.+/.test(location.pathname)`))) await sup.run(`document.querySelector('a[href^="/incidents/"]')?.click()`), await sleep(1500);
check('supervisor opens the incident with server evidence', await sup.until(`return text().includes('evidence.pdf')`, 8000), await sup.run(`return location.pathname`));
// Conflict: block this screen's live updates, change the incident from another device, then act on the stale copy.
const incidentPath = await sup.run(`return location.pathname`);
await sup.send('Network.enable');
await sup.send('Network.setBlockedURLs', { urls: ['*api/events/stream*'] });
await sup.go(incidentPath, 3000);
const adm = await device();
await signIn(adm, 'usr-adm-1');
await adm.run(`const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1]; const snap = await (await fetch('/api/workspace')).json(); await fetch('/api/commands/updateIncident', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'X-Record-Version': String(snap.recordVersions['incidents/${incidentPath.split('/').pop()}']) }, body: JSON.stringify({ args: ['${incidentPath.split('/').pop()}', {}, { action: 'Note from another device', note: 'Changed elsewhere.' }] }) });`);
await sup.run(`btn('Acknowledge')?.click()`);
check('stale screen is refused and shows the newer record', await sup.until(`return /changed|conflict|someone else/i.test(text()) && text().includes('Note from another device')`, 6000));
check('conflict dialog offers explicit choices', await sup.run(`return !!btn('Keep the current record') && !!btn('Apply my change anyway')`));
await sup.run(`btn('Keep the current record').click(); await wait(400)`);
await sup.send('Network.setBlockedURLs', { urls: [] });
await sup.run(`btn('Acknowledge')?.click()`);
check('acknowledge persists', await sup.until(`return /Acknowledged/.test(text())`, 6000));
await sup.go(await sup.run(`return location.pathname`), 3500);
check('session and record survive reload', await sup.until(`return /Acknowledged/.test(text()) && text().includes('evidence.pdf')`, 8000));
await sup.shot('be-incident');
for (const p of ['/dashboard', '/reports', '/map', '/checkposts', '/history']) {
  await sup.go(p, 3000);
  check(`supervisor ${p} renders backend data`, await sup.run(`return location.pathname === '${p}' && !/Something went wrong/.test(text()) && text().length > 300`));
}
await sup.shot('be-history');
check('second officer sees no other-post history', await signIn(off2, 'usr-off-2') && (await off2.go('/history', 3000), await off2.run(`return !text().includes('KA-14-BR-${P}')`)));
await off.run(`btn('Sign out').click()`); await sleep(1500);
await off.go('/inspect', 2500);
check('sign-out ends the server session', await off.run(`return location.pathname === '/login'`));
bws.close();
report();
