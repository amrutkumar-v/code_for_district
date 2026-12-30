// Signed-in screen checks for a running SAMPLE deployment that phase24.mjs does not cover: detailed
// inspection with a PDF, live dashboard, check post creation, map, rosters, reinforcement, insights and
// every main screen at phone, tablet and desktop widths. Adds synthetic records; deletes nothing.
//   ECP_BASE=https://host ECP_ACCOUNTS_FILE=server/.data/hosted/accounts.json node server/tests/hosted-screens.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, signIn, accounts, sleep, outDir } from './cdp.mjs';

const b = await launch();
const acc = accounts();
let failed = 0;
const check = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(why).slice(0, 300)}`); };
const act = async (d, name, js) => { const r = await d.run(`${js}; return true;`); check(r === true, name, r); return r === true; };
const stored = async (d, test, ms = 30000) => { for (let t = 0; t < ms; t += 1000) { if (test(await d.workspace())) return true; await sleep(1000); } return false; };
const device = async (id) => { const d = await b.device(); check(await signIn(d, acc[id]), `${acc[id].username} signs in`); return d; };
const tag = String(Date.now()).slice(-4);

const off = await device('usr-off-3');
const sup = await device('usr-sup-1');
const adm = await device('usr-adm-1');

// The language is remembered per account, so set it rather than assume it.
const english = (d) => d.run(`[...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'EN')?.click(); await wait(800)`);
for (const d of [off, sup, adm]) { await d.open('/history'); await english(d); }

// Live dashboard: the supervisor's page is left open while an officer submits on another device.
await sup.open('/dashboard');
const total = async () => (await sup.workspace()).inspections.length;
const before = await total();
await sup.run(`window.__loads = 0; const real = window.fetch; window.fetch = (...a) => { if (String(a[0]).includes('/api/workspace')) window.__loads++; return real(...a); }`);

fs.mkdirSync(outDir, { recursive: true });
const pdf = path.join(outDir, 'synthetic-document.pdf');
fs.writeFileSync(pdf, '%PDF-1.4\n% synthetic deployment check document\n%%EOF\n');
const plate = `KA14ZX${tag}`;
await off.open('/inspect');
await act(off, 'detailed inspection form opens', `must(await click('Detailed Inspection')); await wait(800); must(await fill('e.g. KA-14', '${plate}')); await fill('Full name', 'Synthetic Driver'); await fill('Destination', 'Sagar')`);
const input = await off.run(`return !!document.querySelector('input[type=file][accept*=pdf]')`);
check(input === true, 'detailed mode offers a document upload', input);
if (input === true) {
  await off.upload('input[type=file][accept*=pdf]', [pdf]);
  check(await off.until(`return text().includes('synthetic-document.pdf')`, 30000), 'PDF document uploads and is listed');
}
await act(off, 'detailed inspection is submitted', `const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find((e) => e.innerText.trim().startsWith('All clear'))?.click(); await wait(600);
  const box = [...d.closest('form').querySelectorAll('input[type=checkbox]')].find((x) => vis(x) && /confirm/i.test(x.closest('label')?.innerText ?? '')); if (box && !box.checked) box.click(); await wait(300); d.closest('form').querySelector('button[type=submit]').click(); await wait(2000)`);
check(await stored(off, (w) => w.inspections.some((i) => i.vehicleNo.replace(/\W/g, '') === plate && i.inspectionMode === 'detailed' && i.evidenceIds?.length === 1)), 'it is stored as detailed with its document', await off.run(`return [...document.querySelectorAll('[role=alert]')].map((e) => e.innerText).join(' | ')`));
const id = (await off.workspace()).inspections.find((i) => i.vehicleNo.replace(/\W/g, '') === plate)?.evidenceIds?.[0];
if (id) check((await sup.run(`const m = await (await fetch('/api/media/${id}/url')).json(); return (await (await fetch(m.downloadUrl)).text()).startsWith('%PDF')`)) === true, 'supervisor retrieves the document');
check(await sup.until(`return window.__loads > 0`, 20000) && (await total()) > before, 'the open dashboard refreshes by itself for the new record');

await adm.open('/checkposts');
// One synthetic post is enough: a rerun reuses it instead of adding another.
const made = (await adm.workspace()).checkPosts.find((p) => p.name.startsWith('Synthetic Check Post'));
const name = made?.name ?? `Synthetic Check Post ${tag}`;
if (!made) await act(adm, 'administrator fills a new check post', `must(await click('Add check post')); await wait(500); must(await fill('Check Post Name', '${name}')); must(await fill('Police Station', 'Synthetic PS')); must(await fill('Road Name', 'SH 57')); must(await fill('Latitude', '13.93')); must(await fill('Longitude', '75.57')); const f = scope().querySelector('form'); (f.querySelector('button[type=submit]') ?? [...scope().querySelectorAll('button[type=submit]')].at(-1)).click(); await wait(1500)`);
check(await stored(adm, (w) => w.checkPosts.some((p) => p.name === name)), 'the check post is stored');

await sup.open('/map');
check(await sup.until(`return !!document.querySelector('.leaflet-container') && document.querySelectorAll('.leaflet-marker-icon, path.leaflet-interactive').length >= 7`, 30000), 'GIS map shows the posts');
await sup.shot('hosted-map');
// Replay needs a journey seen more than once.
const journey = (await sup.workspace()).journeys.find((j) => j.status !== 'ACTIVE');
if (journey) {
  await sup.open('/map?journey=' + encodeURIComponent(journey.id));
  await act(sup, 'journey replay opens', `must(await click('Journeys')); await wait(800); must(await click('Journey replay')); await wait(1500); if (!/not GPS tracking/i.test(document.querySelector('[data-testid=journey-replay]')?.innerText ?? '')) throw new Error('no replay')`);
  await sup.shot('hosted-replay');
} else check(false, 'a journey exists for replay');

await adm.open('/checkposts');
await act(adm, 'weekly rosters screen opens', `must(await click('Rosters & Shifts')); await wait(1500); if (!/shift positions filled/i.test(text())) throw new Error('no roster: ' + text().slice(-300))`);
await adm.shot('hosted-rosters');

await off.open('/inspect');
await act(off, 'officer requests reinforcement', `must(await click('Reinforcement Requests')); must(await click('Request reinforcement')); await wait(500); await pick('Check Post'); must(await fill('Operational reason', 'Synthetic check ${tag}')); must(await click('Submit request')); await wait(1500)`);
check(await stored(sup, (w) => w.reinforcementRequests.some((r) => r.reason === `Synthetic check ${tag}`)), 'the supervisor sees the request');

await sup.open('/dashboard');
check(await sup.until(`return /insight/i.test(text()) && !!document.querySelector('[data-testid=workload-panel]')`, 20000), 'operational insights and workload heatmap render');
await sup.shot('hosted-dashboard');
await sup.open('/briefing');
check(await sup.until(`return !!document.querySelector('[data-testid=briefing]') && !!document.querySelector('[data-testid=export-xlsx]') && !!document.querySelector('[data-testid=export-pdf]')`, 20000), 'district briefing renders with exports');

// Every main screen at three widths, with no sideways scrolling of the page.
const screens = [[sup, ['/dashboard', '/map', '/incidents', '/briefing', '/reports', '/history', '/checkposts']], [off, ['/inspect', '/history', '/checkposts', '/map']], [adm, ['/admin']]];
for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  const wide = [];
  for (const [d, paths] of screens) {
    await d.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
    for (const p of paths) {
      await d.open(p);
      await sleep(800);
      const over = await d.run(`return document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      if (!(over <= 1)) wide.push(`${p} ${over}`);
      if (width === 390) await d.shot('hosted-390' + p.replace(/\//g, '-'));
    }
  }
  check(wide.length === 0, `signed-in screens fit ${width}px`, wide.join(', '));
}

check(b.errors.length === 0, 'no page errors or blocked content', b.errors.slice(0, 3).join(' | '));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll signed-in screen checks passed');
b.close();
process.exit(failed ? 1 : 0);
