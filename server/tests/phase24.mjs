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

// ---- Exports over a populated database --------------------------------------------------------
const command = (d, name, input) => d.run(`const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1];
  const w = await (await fetch('/api/workspace')).json(); const input = ${JSON.stringify(input)};
  const version = w.recordVersions?.[input.seizureId] ?? w.recordVersions?.['seizureItems:' + input.seizureId];
  const r = await fetch('/api/commands/${name}', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID(), ...(version ? { 'X-Record-Version': String(version) } : {}) }, body: JSON.stringify({ args: [input] }) });
  return r.ok ? true : r.status + ' ' + (await r.text()).slice(0, 200)`);
const record = (vehicleNo, extra = {}) => ({ vehicleNo, vehicleType: 'Car', make: 'Synthetic', driver: { name: 'Synthetic Driver' }, passengers: [], purpose: 'Business travel', destination: 'Sagar', documents: [], cashAmount: null, cashCheckStatus: 'not_checked', goods: '', photos: [], remarks: '', result: 'cleared', inspectionMode: 'detailed', ...extra });
const problem = (category, vehicleNo, extra) => ({ inspection: record(vehicleNo, { result: 'suspected', issues: [category], issueDescription: 'Synthetic observation.', ...extra }), incident: { category, description: `Synthetic ${category} observation, "=HYPERLINK(1)" typed by an officer.`, evidence: [], status: 'reported' } });
const added = [
  await command(off, 'submitInspection', { inspection: record('KA 14 EX 2001', { vehicleType: 'Truck', goods: '=SUM(A1:A9) synthetic rice bags', cashCheckStatus: 'checked_none', cashAmount: 0 }) }),
  await command(other, 'submitInspection', problem('cash', 'KA 14 EX 2002', { vehicleType: 'SUV', cashCheckStatus: 'cash_found', cashAmount: 250000 })),
  await command(other, 'submitInspection', problem('liquor', 'KA 14 EX 2003', { vehicleType: 'Bus', goods: 'Synthetic cartons' })),
  await command(off, 'submitReinforcementRequest', { checkPostId: 'cp-1', additionalOfficersNeeded: 2, urgency: 'high', reason: 'Synthetic heavy traffic', expectedDuration: 'Current shift' }),
];
check(added.every((r) => r === true), 'synthetic records are stored', JSON.stringify(added));
let now = await sup.workspace();
const cashIncident = now.incidents.find((i) => i.category === 'cash' && i.checkPostId === 'cp-2');
const liquorIncident = now.incidents.find((i) => i.category === 'liquor');
check((await command(sup, 'addSeizureItem', { incidentId: cashIncident.id, itemCategory: 'cash', description: 'Synthetic currency bundle', quantity: 1, unit: 'bundle', reportedAmountOrValue: 250000, disposition: 'reported', evidenceIds: [] })) === true, 'a custody item is recorded for the cash');
check((await command(sup, 'addSeizureItem', { incidentId: liquorIncident.id, itemCategory: 'liquor', description: 'Synthetic bottles', quantity: 24, unit: 'bottles', disposition: 'referred_for_examination', evidenceIds: [] })) === true, 'a custody item is recorded for the bottles');

const capture = `window.__files = []; const real = URL.createObjectURL.bind(URL); if (!window.__hooked) { window.__hooked = true; URL.createObjectURL = (b) => { if (b instanceof Blob) window.__last = b; return real(b); }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__name = this.download; else click.call(this); }; }`;
const download = async (d, testId, file) => {
  await d.run(`${capture}; window.__name = ''; document.querySelector('[data-testid=${testId}]').click()`);
  if (!(await d.until(`return !!window.__name`, 60000))) return null;
  const data = await d.run(`return await new Promise((r) => { const f = new FileReader(); f.onload = () => r([window.__name, f.result]); f.readAsDataURL(window.__last); })`);
  const out = path.join(outDir, file);
  fs.writeFileSync(out, Buffer.from(data[1].split(',')[1], 'base64'));
  return { name: data[0], path: out, bytes: fs.readFileSync(out) };
};
/** The workbook is a ZIP with stored (uncompressed) entries. */
const unzip = (bytes) => {
  const files = {};
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50; ) {
    const size = bytes.readUInt32LE(at + 18), nameLen = bytes.readUInt16LE(at + 26), extra = bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + 30, at + 30 + nameLen);
    files[name] = bytes.toString('utf8', at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
    at += 30 + nameLen + extra + size;
  }
  return files;
};
const pagesOf = (pdf, tag) => {
  let n = 0;
  for (let at = 0; (at = pdf.indexOf('/DCTDecode', at)) !== -1; at += 10) {
    const start = pdf.indexOf('stream\n', at) + 7;
    fs.writeFileSync(path.join(outDir, `${tag}-page${++n}.jpg`), pdf.subarray(start, pdf.indexOf('\nendstream', start)));
  }
  return n;
};

await sup.open('/reports');
now = await sup.workspace();
const xlsx = await download(sup, 'export-xlsx', 'p24-report.xlsx');
check(xlsx && /^ecp-report-.*\.xlsx$/.test(xlsx.name), 'Excel downloads with a meaningful name', xlsx?.name);
const parts = unzip(xlsx.bytes);
const charts = Object.keys(parts).filter((n) => /^xl\/charts\/chart\d+\.xml$/.test(n)).length;
check(charts >= 8, 'workbook contains native chart parts', String(charts));
const rowsOf = (sheet) => (parts[`xl/worksheets/sheet${sheet}.xml`].match(/<row /g) ?? []).length - 1;
check(rowsOf(2) === now.inspections.length && rowsOf(3) === now.incidents.length, 'detail rows match stored inspections and incidents', `${rowsOf(2)}/${now.inspections.length}, ${rowsOf(3)}/${now.incidents.length}`);
check(!Object.values(parts).some((x) => x.includes('<f>=') || /<f>(SUM|HYPERLINK)/.test(x)), 'typed text never becomes a formula');
check(!Object.values(parts).some((x) => /\/api\/media|ecp_csrf|sig=/.test(x)), 'no evidence links or tokens in the workbook');

const pdf = await download(sup, 'export-pdf', 'p24-report.pdf');
check(pdf && pdf.bytes.subarray(0, 8).toString() === '%PDF-1.4', 'PDF downloads');
const pages = pagesOf(pdf.bytes, 'p24-en');
check(pages >= 2, 'PDF is paginated', String(pages));

const csv = await sup.run(`${capture}; window.__name = ''; must(await click('Consolidated CSV')); return [window.__name, await window.__last.text()]`);
check(csv[0]?.endsWith('.csv') && csv[1].includes(`Total Inspections","${now.inspections.length}"`) || csv[1].includes(`Total Inspections,${now.inspections.length},`), 'consolidated CSV still downloads with the stored total', csv[1]?.slice(0, 700));

// Filters apply to the files: one check post only.
const post2 = now.checkPosts.find((p) => p.id === 'cp-2').name;
await act(sup, 'supervisor filters to one check post', `must(await fill('Check Post', ${JSON.stringify('__POST__')}))`.replace('__POST__', post2));
const filtered = await download(sup, 'export-xlsx', 'p24-report-cp2.xlsx');
const cp2 = now.inspections.filter((i) => i.checkPostId === 'cp-2').length;
const filteredRows = (unzip(filtered.bytes)['xl/worksheets/sheet2.xml'].match(/<row /g) ?? []).length - 1;
check(filteredRows === cp2 && cp2 > 0 && cp2 < now.inspections.length, 'filtered export matches filtered records', `${filteredRows}/${cp2}`);

await sup.open('/briefing');
const brief = await download(sup, 'export-xlsx', 'p24-briefing.xlsx');
const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
const todays = now.inspections.filter((i) => new Date(Date.parse(i.createdAt) + 19_800_000).toISOString().slice(0, 10) === today).length;
check((unzip(brief.bytes)['xl/worksheets/sheet2.xml'].match(/<row /g) ?? []).length - 1 === todays, 'briefing workbook matches today’s records');
check(await sup.until(`return document.querySelector('[data-testid=briefing]').innerText.includes('${now.inspections.length}')`), 'briefing screen counts the stored inspections');
const briefPdf = await download(sup, 'export-pdf', 'p24-briefing.pdf');
check(briefPdf && pagesOf(briefPdf.bytes, 'p24-brief') >= 2, 'briefing PDF downloads');

// Kannada.
await sup.open('/reports');
await act(sup, 'language switches to Kannada', `[...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'ಕನ್ನಡ').click(); await wait(800)`);
const kn = await download(sup, 'export-pdf', 'p24-report-kn.pdf');
check(kn && pagesOf(kn.bytes, 'p24-kn') >= 2, 'Kannada PDF downloads');
await sup.shot('p24-reports-kn');
const knx = await download(sup, 'export-xlsx', 'p24-report-kn.xlsx');
check(knx && /ಕಾರ್ಯನಿರ್ವಾಹಕ ಸಾರಾಂಶ/.test(unzip(knx.bytes)['xl/workbook.xml']), 'Kannada workbook has Kannada sheet names');
await act(sup, 'language switches back', `[...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'EN').click(); await wait(500)`);
await sup.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
await sup.open('/reports');
const wide = await sup.run(`return document.documentElement.scrollWidth - window.innerWidth`);
check(wide <= 1, 'reports with export buttons fit a 375px screen', `${wide}px too wide`);
await sup.shot('p24-mobile-reports');

// ---- Phase 23 features over the same populated database ----------------------------------------
const journey = (d, name, input, id) => d.run(`const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1]; const w = await (await fetch('/api/workspace')).json();
  const version = w.recordVersions?.['${id ?? ''}'] ?? w.recordVersions?.['journeys:${id ?? ''}'] ?? ('${id ?? ''}' ? 1 : undefined);
  const r = await fetch('/api/commands/${name}', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID(), ...(version ? { 'X-Record-Version': String(version) } : {}) }, body: JSON.stringify({ args: [${JSON.stringify(input)}] }) });
  return r.ok ? true : r.status + ' ' + (await r.text()).slice(0, 200)`);
check((await journey(off, 'startJourney', { vehicleNumber: 'KA 14 ZZ 2401', origin: 'Synthetic origin', declaredDestination: 'Synthetic destination', purposeOfTravel: 'Synthetic run', expectedNextCheckpostId: 'cp-3', expectedArrivalAt: new Date(Date.now() + 3600000).toISOString(), estimatedDurationMinutes: 60 })) === true, 'a journey starts at post 1');
const journeyId = (await other.workspace()).journeys.find((j) => j.vehicleNumber.includes('2401'))?.id;
const arrival = await journey(other, 'recordJourneyArrival', { journeyId, expectedNextCheckpostId: null, explanation: 'Synthetic detour' }, journeyId);
check(arrival === true, 'the vehicle is recorded at post 2 instead of post 3', arrival);

await sup.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await sup.open('/dashboard');
now = await sup.workspace();
await sup.until(`return !!document.querySelector('[data-testid=workload-panel] tbody tr')`);
const grid = await sup.run(`return [...document.querySelectorAll('[data-testid=workload-panel] tbody tr')].map((tr) => [tr.innerText, Number(tr.lastElementChild.innerText)])`);
const wrong = now.checkPosts.filter((p) => {
  const expected = now.inspections.filter((i) => i.checkPostId === p.id).length;
  const row = grid.find((g) => g[0].includes(p.name.split(' (')[0]));
  return row ? row[1] !== expected : expected !== 0;
});
check(grid.length > 0 && wrong.length === 0, 'workload totals equal the stored inspections of each post', wrong.map((p) => p.name).join(', '));

await sup.open('/briefing');
const money = now.inspections.reduce((sum, i) => sum + (i.cashAmount ?? 0), 0).toLocaleString('en-IN');
const briefing = await sup.run(`return document.querySelector('[data-testid=briefing]').innerText`);
check(briefing.includes(money), 'briefing cash total equals the stored amounts', `${money} missing`);
await sup.shot('p24-briefing');

await sup.open('/map?journey=' + encodeURIComponent(journeyId));
await act(sup, 'journey replay opens', `must(await click('Journeys')); await wait(600); must(await click('Journey replay')); await wait(1200)`);
const replay = await sup.run(`return document.querySelector('[data-testid=journey-replay]')?.innerText ?? ''`);
check(/of 2/.test(replay), 'replay includes the off-route sighting');
check(/not GPS tracking/i.test(replay) && /Recorded checkpoint visits/i.test(replay), 'replay separates recorded visits from estimates and states it is not GPS', replay.slice(0, 300));
await sup.shot('p24-replay');

check(b.errors.length === 0, 'no page errors or blocked content', b.errors.join(' | '));
console.log(failed ? `${failed} Phase 24 checks FAILED` : 'All Phase 24 checks passed');
b.close();
process.exit(failed ? 1 : 0);
