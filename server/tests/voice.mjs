// Voice Inspection through the real screens on a freshly seeded SAMPLE server. Headless Chrome has no
// speech service, so recognition is a stand-in that "hears" window.__say: this checks the application,
// not recognition accuracy.
//   node server/tests/voice.mjs
import { launch, signIn, accounts, sleep } from './cdp.mjs';

const FAKE = `
window.__say = ''; window.__fail = '';
window.SpeechRecognition = class {
  start() { setTimeout(() => { if (window.__fail) { this.onerror?.({ error: window.__fail }); this.onend?.(); return; }
    if (window.__say) { const r = [{ transcript: window.__say }]; r.isFinal = true; this.onresult?.({ results: [r] }); } }, 150); }
  stop() { setTimeout(() => this.onend?.(), 100); }
  abort() {}
};`;

const b = await launch();
const acc = accounts();
const results = [];
const check = (name, ok, why = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`);
};
const officer = await b.device();
const sup = await b.device();
await officer.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
await signIn(officer, acc['usr-off-1']);
await signIn(sup, acc['usr-sup-1']);
await sup.open('/dashboard');

const voiceRecords = async () => (await officer.workspace()).inspections.filter((i) => i.inspectionMode === 'voice');
const plate = (n) => `KA 14 VT ${String(n).padStart(4, '0')}`;
const base = Math.floor(Math.random() * 8000) + 1000;
const q = (id) => `document.querySelector('[data-testid=${id}]')`;

async function openVoice() {
  await officer.open('/inspect');
  await officer.run(`must(await click('Voice Inspection'))`);
  await officer.until(`return !!${q('voice-inspection')}`);
  await officer.run(`const c = ${q('voice-consent')}; if (c) { c.click(); await wait(200); }`);
}
/** Record, say, stop. */
async function speak(words) {
  await officer.until(`return !${q('voice-record')}.disabled`);
  await officer.run(`window.__say = ${JSON.stringify(words)}; ${q('voice-record')}.click(); await wait(500); ${q('voice-record')}.click(); await wait(500)`);
}
const state = () =>
  officer.run(`return { plate: ${q('voice-plate')}.value, text: ${q('voice-transcript')}.value, clear: !${q('voice-clear')}.disabled, problem: !${q('voice-problem')}.disabled, alerts: [...document.querySelectorAll('[role=alert]')].map((e) => e.innerText).join(' | ') }`);
const sent = () => officer.until(`return !!${q('voice-sent')}`, 10000);

await openVoice();
check('voice tab opens beside Quick and Detailed', (await officer.run(`return ['Quick Inspection','Detailed Inspection','Voice Inspection'].every((t) => buttons(t).length)`)) === true);

// ALL CLEAR in three actions
const started = Date.now();
await speak(`${plate(base)} white car, two passengers, nothing found`);
let s = await state();
check('plate is read from the transcript', s.plate === plate(base), JSON.stringify(s));
await officer.run(`${q('voice-clear')}.click()`);
check('ALL CLEAR submits with no further button', await sent());
const machineMs = Date.now() - started;
let rec = (await voiceRecords()).find((i) => i.vehicleNo === plate(base));
check('stored as VOICE, cleared, with transcript, officer and post', rec?.result === 'cleared' && rec.voice.transcript.includes('nothing found') && rec.officerId === 'usr-off-1' && Boolean(rec.checkPostId) && Boolean(rec.refNo), JSON.stringify(rec));
check('nothing unspoken is recorded as checked', rec?.cashAmount === null && rec.cashCheckStatus === 'not_checked' && rec.documents.length === 0 && rec.driver.name === '' && rec.vehicleType === 'Car', JSON.stringify(rec));
check('screen is ready for the next vehicle', (await state()).text === '' && (await officer.run(`return !${q('voice-record')}.disabled`)) === true);

// PROBLEM FOUND, Kannada
await officer.run(`const el = document.querySelector('[data-testid=voice-inspection] select'); put(el, 'kn-IN'); await wait(300)`);
await speak(`ಕೆಎ ೧೪ ವಿಟಿ ${base + 1} ಲಾರಿ, ಮದ್ಯದ ಪೆಟ್ಟಿಗೆಗಳು ಕಂಡಿವೆ`.replace('ವಿಟಿ', 'VT'));
s = await state();
check('Kannada transcript with plate', s.plate === plate(base + 1) && /ಲಾರಿ/.test(s.text), JSON.stringify(s));
await officer.run(`const p = ${q('voice-problem')}; p.click(); p.click()`);
check('PROBLEM FOUND submits', await sent());
rec = (await voiceRecords()).find((i) => i.vehicleNo === plate(base + 1));
const incident = (await officer.workspace()).incidents.find((x) => x.inspectionId === rec?.id);
check('problem creates one incident for review', rec?.result === 'suspected' && incident?.status === 'reported' && incident.category === 'other', JSON.stringify([rec, incident]));
check('double press saves once', (await voiceRecords()).filter((i) => i.vehicleNo === plate(base + 1)).length === 1);
check('supervisor dashboard updates without a reload', await sup.until(`return text().includes(${JSON.stringify(rec?.refNo ?? '-')}) || text().includes(${JSON.stringify(plate(base + 1))})`, 10000));

// Missing plate, empty recording, refused microphone
await speak('a white car, nothing found');
s = await state();
check('no plate heard: left empty, outcomes disabled', s.plate === '' && !s.clear && !s.problem, JSON.stringify(s));
await officer.run(`put(${q('voice-plate')}, '${plate(base + 2)}'); await wait(200)`);
check('typing only the plate enables the outcomes', (await state()).clear);
await officer.run(`must(await click('Discard'))`);
await speak('');
s = await state();
check('empty recording is reported and cannot be sent', !s.clear && /No speech/.test(s.alerts), JSON.stringify(s));
await officer.run(`window.__fail = 'not-allowed'`);
await speak('');
await officer.run(`window.__fail = ''`);
check('refused microphone is explained', /permission was refused/i.test((await state()).alerts));

// Network failure, reload, retry
await speak(`${plate(base + 3)} bus nothing found`);
await officer.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await officer.run(`${q('voice-clear')}.click()`);
check('offline: says it is not saved', await officer.until(`return /Not confirmed as saved/.test(text())`, 30000));
await officer.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await officer.open('/inspect');
await officer.until(`return !!${q('voice-inspection')}`);
s = await state();
check('unsent words survive a reload', s.plate === plate(base + 3) && s.text.includes('bus'), JSON.stringify(s));
// The server saves it, but the reply never arrives.
await officer.run(`const real = window.fetch; window.__real = real; window.fetch = async (u, o) => { const r = await real(u, o); if (String(u).includes('submitInspection')) throw new TypeError('reply lost'); return r; }; ${q('voice-clear')}.click()`);
await officer.until(`return /Not confirmed as saved/.test(text())`, 30000);
await officer.run(`window.fetch = window.__real; ${q('voice-clear')}.click()`);
check('retry after a lost reply is accepted', await sent());
check('retry after a lost reply saves exactly once', (await voiceRecords()).filter((i) => i.vehicleNo === plate(base + 3)).length === 1);

// Server enforcement
const post = (device, body, csrf = true) =>
  device.run(`const t = /(?:^|; )ecp_csrf=([^;]+)/.exec(document.cookie)?.[1]; const r = await fetch('/api/commands/submitInspection', { method: 'POST', headers: { 'Content-Type': 'application/json', ${csrf ? "'X-CSRF-Token': t," : ''} }, body: ${JSON.stringify(JSON.stringify(body))} }); return r.status`);
const good = { args: [{ inspection: { vehicleNo: plate(base + 4), vehicleType: 'Car', result: 'cleared', inspectionMode: 'voice', voice: { clientRef: 'test-ref-00000001', transcript: 'synthetic', language: 'en-IN', recognition: 'typed' } } }] };
const bad = (patch) => ({ args: [{ inspection: { ...good.args[0].inspection, ...patch } }] });
check('supervisor cannot submit', (await post(sup, good)) === 403);
check('missing CSRF token is refused', (await post(officer, good, false)) === 403);
check('empty transcript is refused', (await post(officer, bad({ voice: { ...good.args[0].inspection.voice, transcript: '  ' } }))) === 422);
check('missing plate is refused', (await post(officer, bad({ vehicleNo: '' }))) === 422);
check('problem without an incident is refused', (await post(officer, bad({ result: 'suspected' }))) === 422);

// Conversion, history, phone width
await openVoice();
await speak(`${plate(base + 5)} car needs a closer look`);
await officer.run(`must(await click('Continue in Detailed Inspection'))`);
check('conversion carries the words into Detailed Inspection', await officer.until(`return [...document.querySelectorAll('textarea')].some((t) => t.value.includes('closer look'))`));
await officer.open('/history');
await officer.run(`const i = [...document.querySelectorAll('input')].find((e) => vis(e) && /search|plate|vehicle/i.test(e.placeholder || '')); if (i) { put(i, '${plate(base)}'); await wait(500); } const row = [...document.querySelectorAll('tr,li,article,button')].find((e) => vis(e) && e.innerText.includes('${plate(base)}')); (row.querySelector('button,a') ?? row).click(); await wait(800)`);
check('history shows the transcript', await officer.until(`return !!${q('history-transcript')}`));
await officer.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
await openVoice();
check('360px phone: no sideways scrolling', (await officer.run(`return document.documentElement.scrollWidth <= 360`)) === true);
await officer.shot('voice-phone');
await officer.run(`put(${q('voice-transcript')}, '${plate(base + 6)} white car nothing found'); await wait(300); ${q('voice-clear')}.scrollIntoView({ block: 'end' })`);
await officer.shot('voice-phone-outcome');

check('no page errors or policy violations', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
console.log(`\n${results.filter(Boolean).length} passed, ${results.filter((r) => !r).length} failed. Script time record-to-saved: ${machineMs} ms.`);
b.close();
await sleep(200);
process.exit(results.every(Boolean) ? 0 : 1);
