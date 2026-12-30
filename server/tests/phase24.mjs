// Phase 24 screens and files against a seeded SAMPLE server: evidence capture, then report exports.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, signIn, accounts, sleep, outDir, BASE } from './cdp.mjs';

const b = await launch();
const acc = accounts();
let failed = 0;
const check = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`); };
const device = async (id) => {
  const d = await b.device();
  check(await signIn(d, acc[id]), `${acc[id].username} signs in`);
  return d;
};
const act = async (d, name, js) => { const r = await d.run(`${js}; return true;`); check(r === true, name, r); return r === true; };
const stored = async (d, test, ms = 12000) => { for (let t = 0; t < ms; t += 400) { if (test(await d.workspace())) return true; await sleep(400); } return false; };
const q = (id) => `document.querySelector('[data-testid=${id}]')`;

const off = await device('usr-off-1');
const sup = await device('usr-sup-1');

// Synthetic media made by the browser itself, so the server's content check sees real files.
fs.mkdirSync(outDir, { recursive: true });
const make = async (name, js) => {
  const data = await off.run(js);
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(String(data).split(',')[1] ?? '', 'base64'));
  return file;
};
const still = (label, name) => make(name, `const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#14243d'; g.fillRect(0,0,320,240); g.fillStyle = '#fff'; g.font = '24px sans-serif'; g.fillText('${label}', 20, 120); return c.toDataURL('image/png')`);
const photo = await still('SYNTHETIC A', 'p24-photo-a.png');
const photo2 = await still('SYNTHETIC B', 'p24-photo-b.png');
// A real two-second clip (headless Chrome records no frames), encoded by ffmpeg.
const video = path.join(outDir, 'p24-clip.webm');
execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '2', '-c:v', 'libvpx', '-y', video]);

const inspectForm = async (plate) => {
  await off.open('/inspect');
  await act(off, `form opens for ${plate}`, `await wait(500); const reset = buttons('Discard')[0]; must(await fill('e.g. KA-14', '${plate}'))`);
};
const submit = `const box = [...document.querySelectorAll('input[type=checkbox]')].find((x) => vis(x) && /confirm/i.test(x.closest('label')?.innerText ?? '')); if (box && !box.checked) box.click(); await wait(400);
  const form = document.querySelector('[data-testid$=evidence]').closest('form'); form.querySelector('button[type=submit]').click(); await wait(1500)`;
const finding = (label) => `const f = document.querySelector('[data-testid$=evidence]').closest('form'); [...f.querySelectorAll('button')].find((x) => vis(x) && x.innerText.trim().startsWith('${label}')).click(); await wait(500)`;
const inspection = (w, plate) => w.inspections.find((i) => i.vehicleNo.includes(plate));

// 1. A clear inspection with no media.
await inspectForm('KA 14 EV 1001');
check(await off.until(`return !!${q('optional-evidence')} && !${q('optional-evidence')}.open`), 'clear inspection shows a collapsed optional evidence section');
await act(off, 'clear inspection without evidence is submitted', `${finding('All clear')}; ${submit}`);
check(await stored(off, (w) => { const i = inspection(w, '1001'); return i && !i.photoIds?.length && !i.videoId; }), 'it is stored without media', await off.run(`return [...document.querySelectorAll('[role=alert]')].map((e) => e.innerText).join(' | ')`));

// 2. A clear inspection with an optional photo and video.
await inspectForm('KA 14 EV 1002');
await off.run(`${q('optional-evidence')}.open = true`);
await off.upload('[data-testid=ev-upload-photo]', [photo]);
check(await off.until(`return !!${q('ev-photo')}`), 'optional photo uploads and previews');
await off.upload('[data-testid=ev-upload-video]', [video]);
check(await off.until(`return !!${q('ev-video')}`), 'optional video uploads and previews', await off.run(`return ${q('optional-evidence')}.innerText.slice(0, 600)`));
await off.shot('p24-optional-evidence');
await act(off, 'clear inspection with photo and video is submitted', `${finding('All clear')}; ${submit}`);
check(await stored(off, (w) => { const i = inspection(w, '1002'); return i?.photoIds?.length === 1 && Boolean(i.videoId) && i.result === 'cleared'; }), 'photo and video are stored on the cleared inspection');

// 3, 6. Suspected violation; attachments survive the change of finding; a failed upload is retried.
await inspectForm('KA 14 EV 1003');
await off.run(`${q('optional-evidence')}.open = true`);
await off.upload('[data-testid=ev-upload-photo]', [photo]);
check(await off.until(`return !!${q('ev-photo')}`), 'photo attached before the finding is chosen');
await act(off, 'officer records a problem', finding('Problem found'));
check(await off.until(`return !!${q('violation-evidence')} && !!${q('ev-photo')} && !${q('optional-evidence')}`), 'violation evidence section appears and keeps the photo');
await off.send('Network.setBlockedURLs', { urls: ['*/api/media/*'] });
await off.upload('[data-testid=ev-upload-photo]', [photo2]);
check(await off.until(`return /Upload failed/.test(${q('ev-pending')}?.innerText ?? '')`), 'a failed upload is shown as failed and not synchronised');
await act(off, 'officer tries to submit with a failed upload', `must(await (async () => { const f = ${q('violation-evidence')}.closest('form'); const c = [...f.querySelectorAll('input[type=checkbox]')].find((x) => /cash/i.test(x.closest('label')?.innerText ?? '')); c.click(); await wait(200); f.querySelectorAll('textarea').forEach((t) => { if (/describe/i.test(t.placeholder)) put(t, 'Synthetic: unexplained cash.'); }); await wait(200); return true; })()); ${submit}`);
check(await off.until(`return /Retry or discard/i.test(text())`) && !inspection(await off.workspace(), '1003'), 'submission waits for the officer to retry or discard');
await off.shot('p24-failed-upload');
await off.send('Network.setBlockedURLs', { urls: [] });
await act(off, 'officer retries the upload', `must(await click('Retry'))`);
check(await off.until(`return document.querySelectorAll('[data-testid=ev-photo]').length === 2 && !${q('ev-pending')}`), 'retry succeeds with no duplicate');
await off.upload('[data-testid=ev-upload-photo]', [photo2]);
check(await off.until(`return /already attached/.test(${q('violation-evidence')}.innerText)`), 'the same file is not attached twice');
await off.upload('[data-testid=ev-upload-video]', [video]);
check(await off.until(`return !!${q('ev-video')}`), 'video attached to the suspected violation');
await act(off, 'officer describes the evidence', `const s = ${q('violation-evidence')}; put(s.querySelector('[data-testid=ev-photo] input[type=text]'), 'Synthetic photo description'); put(s.querySelector('textarea'), 'Synthetic evidence remarks'); await wait(500)`);
await off.run(`${q('violation-evidence')}.scrollIntoView()`); await off.shot('p24-violation-evidence');
await act(off, 'suspected inspection is submitted', submit);
check(await stored(off, (w) => { const i = inspection(w, '1003'); return i?.result === 'suspected' && i.photoIds?.length === 2 && i.videoId && i.evidenceRemarks === 'Synthetic evidence remarks' && Object.values(i.evidenceNotes ?? {}).includes('Synthetic photo description') && w.incidents.some((n) => n.inspectionId === i.id && n.status === 'reported'); }), 'evidence, descriptions and a reported (not confirmed) incident are stored');
check(await stored(off, (w) => { const i = inspection(w, '1003'); return w.evidenceRecords.filter((e) => e.inspectionId === i?.id && e.hashSource === 'server_authoritative' && e.incidentId && e.sha256.length === 64).length === 3; }), 'three records carry server SHA-256, inspection and incident');

// 4, 5. Persisted, readable by the right people and nobody else.
const w = await sup.workspace();
const third = inspection(w, '1003');
const ids = [...(third?.photoIds ?? []), third?.videoId].filter(Boolean);
const status = (d, url) => d.run(`return (await fetch('${url}')).status`);
const read = await sup.run(`const out = []; for (const id of ${JSON.stringify(ids)}) { const m = await (await fetch('/api/media/' + id + '/url')).json(); const r = await fetch(m.downloadUrl); const bytes = await r.arrayBuffer(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join(''); out.push(r.status === 200 && h === m.sha256); } return out`);
check(Array.isArray(read) && read.length === 3 && read.every(Boolean), 'supervisor downloads each file and its hash matches', JSON.stringify(read));
const other = await device('usr-off-2');
check((await status(other, `/api/media/${ids[0]}/url`)) === 404, 'an officer of another post gets 404');
check((await fetch(`${BASE}/api/media/${ids[0]}/url`)).status === 401, 'a signed-out request gets 401');
const reupload = await off.run(`const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1]; const png = (x) => new Uint8Array([137,80,78,71,13,10,26,10,x]); const put1 = async (x) => (await fetch('/api/media/media-pho-retry0001?kind=vehicle_photo&name=r.png', { method: 'PUT', headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/octet-stream' }, body: png(x) })).status; return [await put1(1), await put1(1), await put1(2)]`);
check(JSON.stringify(reupload) === '[201,201,409]', 'the same upload repeated is accepted once; different bytes under that ID are refused', JSON.stringify(reupload));

await sup.open(`/incidents/${w.incidents.find((n) => n.inspectionId === third?.id)?.id}`);
check(await sup.until(`return text().includes('Synthetic photo description')`), 'incident page lists the evidence with its description');

// Small screen.
await off.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
await inspectForm('KA 14 EV 1004');
await act(off, 'problem chosen on a small screen', finding('Problem found'));
const over = await off.run(`return document.documentElement.scrollWidth - window.innerWidth`);
check(over <= 1, 'evidence section fits a 375px screen', `${over}px too wide`);
await off.run(`${q('violation-evidence')}.scrollIntoView()`); await off.shot('p24-mobile-evidence');

check(b.errors.length === 0, 'no page errors or blocked content', b.errors.join(' | '));
console.log(failed ? `${failed} Phase 24 checks FAILED` : 'All Phase 24 checks passed');
b.close();
process.exit(failed ? 1 : 0);
