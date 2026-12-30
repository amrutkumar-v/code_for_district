// Minimal headless-Chrome driver shared by the browser checks. Each device() is an isolated browser context.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BASE = process.env.ECP_BASE ?? 'http://127.0.0.1:8797';
const SLOW = BASE.startsWith('https:') ? 4 : 1; // a hosted server is a long way further than loopback
export const outDir = path.join(os.tmpdir(), 'ecp-browser-check');
const PORT = 9334;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HELPERS = `
const vis = (e) => e && (e.offsetParent || e.getClientRects().length);
const scope = () => document.querySelector('[role=dialog]') ?? document;
const buttons = (t) => [...scope().querySelectorAll('button,a,[role=tab],[role=button]')].filter((b) => vis(b) && b.innerText.trim().toLowerCase().startsWith(t.toLowerCase()));
const click = async (t, i = 0) => { for (let n = 0; n < 20; n++) { const b = buttons(t)[i]; if (b && !b.disabled) { b.click(); await wait(350); return true; } await wait(200); } return 'no button: ' + t; };
const control = (label, i = 0) => {
  const found = [...scope().querySelectorAll('label')].filter((l) => vis(l) && l.innerText.trim().toLowerCase().startsWith(label.toLowerCase()))
    .map((l) => l.control ?? l.querySelector('input,select,textarea') ?? l.parentElement.querySelector('input,select,textarea')).filter(Boolean);
  if (found[i]) return found[i];
  return [...scope().querySelectorAll('input,textarea,select')].filter((e) => vis(e) && ((e.placeholder || '') + (e.getAttribute('aria-label') || '')).toLowerCase().includes(label.toLowerCase()))[i];
};
const put = (el, v) => {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};
const must = (r) => { if (r !== true) throw new Error(r); };
const fill = async (label, v, i = 0) => { const el = control(label, i); if (!el) return 'no field: ' + label; if (el.tagName === 'SELECT') return pick(label, v, i); put(el, v); await wait(120); return true; };
/** Picks the first option whose text contains v; with no v, the first real option. */
const pick = async (label, v = '', i = 0) => {
  const el = control(label, i); if (!el) return 'no field: ' + label;
  const o = [...el.options].find((o) => o.value && !o.disabled && o.text.toLowerCase().includes(v.toLowerCase()));
  if (!o) return 'no option ' + v + ' in ' + label + ': ' + [...el.options].map((o) => o.text).join('|');
  put(el, o.value); await wait(120); return true;
};
/** Clicks a button inside the smallest block that mentions the marker. */
const within = async (marker, t) => {
  for (let n = 0; n < 20; n++) {
    const hits = [...scope().querySelectorAll('div,li,tr,article')].filter((e) => vis(e) && e.innerText.includes(marker) && [...e.querySelectorAll('button')].some((b) => b.innerText.trim().toLowerCase().startsWith(t.toLowerCase())));
    const box = hits.sort((a, b) => a.innerText.length - b.innerText.length)[0];
    if (box) { [...box.querySelectorAll('button')].find((b) => b.innerText.trim().toLowerCase().startsWith(t.toLowerCase())).click(); await wait(500); return true; }
    await wait(200);
  }
  return 'no button ' + t + ' near ' + marker;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => document.body.innerText;
window.confirm = () => true; window.prompt = () => 'Synthetic reason for the browser check.';
`;

export async function launch() {
  fs.mkdirSync(outDir, { recursive: true });
  const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(outDir, 'profile-' + Date.now())}`,
    '--no-first-run', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });
  let version;
  for (let i = 0; i < 60 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(200); }
  }
  const socket = async (url, onEvent) => {
    const ws = new WebSocket(url);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else onEvent?.(m);
    };
    return { send: (method, params = {}) => new Promise((res) => { pending.set(++id, res); ws.send(JSON.stringify({ id, method, params })); }), ws };
  };
  const browser = await socket(version.webSocketDebuggerUrl);
  const errors = [];

  async function device() {
    const { browserContextId } = (await browser.send('Target.createBrowserContext')).result;
    const { targetId } = (await browser.send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true })).result;
    const info = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.id === targetId);
    const page = await socket(info.webSocketDebuggerUrl, (m) => {
      // Anything the page's Content-Security-Policy blocks counts as a page error.
      if (m.method === 'Log.entryAdded' && /Content Security Policy/i.test(m.params.entry.text)) errors.push(m.params.entry.text.slice(0, 200));
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
    });
    for (const d of ['Runtime', 'Page', 'DOM', 'Network', 'Log']) await page.send(`${d}.enable`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const d = {
      send: page.send,
      async run(js) {
        const r = (await page.send('Runtime.evaluate', { expression: `(async () => { ${HELPERS} ${js} })()`, returnByValue: true, awaitPromise: true })).result;
        if (r?.exceptionDetails) return 'script error: ' + r.exceptionDetails.exception?.description?.slice(0, 200);
        return r?.result?.value;
      },
      async go(p, ms = 2200) { await page.send('Page.navigate', { url: BASE + p }); await sleep(ms * (SLOW > 1 ? 2 : 1)); },
      async until(js, ms = 8000) { for (let t = 0; t < ms * SLOW; t += 250) { if ((await d.run(js)) === true) return true; await sleep(250); } return false; },
      async upload(selector, files) {
        const r = await page.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
        await page.send('DOM.setFileInputFiles', { objectId: r.result.result.objectId, files });
      },
      async shot(n) { const r = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }); fs.writeFileSync(path.join(outDir, n + '.jpg'), Buffer.from(r.result.data, 'base64')); },
      /** Workspace as this signed-in device is allowed to see it. */
      workspace: () => d.run(`return await (await fetch('/api/workspace')).json()`),
      /** Reloads a page and waits for its records. */
      async open(p) { await d.go(p); await d.until(`return location.pathname !== '/login' && text().length > 300`); },
    };
    return d;
  }

  return { device, errors, close: () => { browser.ws.close(); chrome.kill(); } };
}

const totp = (hex) => {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(m).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
};
export const accounts = () => JSON.parse(fs.readFileSync(process.env.ECP_ACCOUNTS_FILE || 'server/.accounts.json', 'utf8'));

export async function signIn(d, account) {
  await d.go('/login', 1200);
  await d.until(`return !!document.querySelector('input[autocomplete="username"]')`, 30000);
  await d.run(`const i = (ac) => document.querySelector('input[autocomplete="' + ac + '"]'); put(i('username'), ${JSON.stringify(account.username)}); put(i('current-password'), ${JSON.stringify(account.password)}); await wait(100); i('username').closest('form').requestSubmit();`);
  if (account.totpSecretHex) {
    await d.until(`return !!document.querySelector('input[autocomplete="one-time-code"]')`);
    await sleep(30000 - (Date.now() % 30000) + 500); // a code already used cannot be replayed
    await d.run(`const el = document.querySelector('input[autocomplete="one-time-code"]'); put(el, '${totp(account.totpSecretHex)}'); await wait(150); el.closest('form').requestSubmit();`);
  }
  return d.until(`return location.pathname !== '/login'`, 10000);
}
