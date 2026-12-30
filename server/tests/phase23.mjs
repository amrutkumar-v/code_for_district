// Phase 23 screens: workload, briefing, voice entry and journey replay, against a seeded SAMPLE server.
// Speech recognition is replaced by a stand-in: this checks the screens, NOT recognition accuracy.
import { launch, signIn, accounts, sleep } from './cdp.mjs';

const b = await launch();
const acc = accounts();
let failed = 0;
const check = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`); };
const FAKE = `
  class FakeRecognition {
    start() { setTimeout(() => {
      if (window.__speechError) { this.onerror({ error: window.__speechError }); return this.onend(); }
      this.onresult({ results: [[{ transcript: 'synthetic dictated words' }]] });
    }, 150); }
    stop() { this.onend(); }
    abort() {}
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeRecognition;`;
const device = async (id) => {
  const d = await b.device();
  await d.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
  check(await signIn(d, acc[id]), `${acc[id].username} signs in`);
  return d;
};
const act = async (d, name, js) => { const r = await d.run(`${js}; return true;`); check(r === true, name, r); return r === true; };
const stored = async (d, test, ms = 10000) => { for (let t = 0; t < ms; t += 400) { if (test(await d.workspace())) return true; await sleep(400); } return false; };
const mobile = async (d, path, name) => {
  await d.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await d.open(path);
  await sleep(800);
  const over = await d.run(`return document.documentElement.scrollWidth - window.innerWidth`);
  check(over <= 1, `${name} fits a 375px screen`, `${over}px too wide`);
  await d.shot('p23-mobile-' + name.replace(/\W+/g, '-'));
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
};

const sup = await device('usr-sup-1');
const off = await device('usr-off-1');
const off2 = await device('usr-off-2');

// The sample seed has no journeys: two officers record one through the ordinary commands.
const command = (d, name, input, version) => d.run(`const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const r = await fetch('/api/commands/${name}', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID()${version === undefined ? '' : `, 'X-Record-Version': '${version}'`} }, body: JSON.stringify({ args: [${JSON.stringify(input)}] }) });
  return r.ok ? true : r.status + ' ' + (await r.text()).slice(0, 200)`);
check((await command(off, 'startJourney', { vehicleNumber: 'KA 14 ZZ 2301', origin: 'Synthetic origin', declaredDestination: 'Synthetic destination', purposeOfTravel: 'Synthetic run', expectedNextCheckpostId: 'cp-2', expectedArrivalAt: new Date(Date.now() + 3600000).toISOString(), estimatedDurationMinutes: 60 })) === true, 'officer 1 records a journey start');
const started = await off2.workspace();
const journeyId = started.journeys.find((j) => j.vehicleNumber.includes('2301'))?.id;
const arrived = await command(off2, 'recordJourneyArrival', { journeyId, expectedNextCheckpostId: null, explanation: 'Synthetic explanation' }, started.recordVersions[journeyId] ?? started.recordVersions[`journeys:${journeyId}`] ?? 1);
check(arrived === true, 'officer 2 records the arrival', arrived);

// 1. Workload
await sup.open('/dashboard');
check(await sup.until(`return !!document.querySelector('[data-testid=workload-panel] tbody tr')`), 'dashboard shows the hourly workload grid');
const post1 = (await sup.workspace()).checkPosts.find((p) => p.id === 'cp-1').name;

await off.open('/inspect');
await act(off, 'officer reports heavy congestion at their post',
  `must(await click('Send message')); must(await fill('Report congestion', 'Heavy')); scope().querySelector('textarea[id^=coord-body]').closest('form').requestSubmit(); await wait(600)`);
check(await stored(off, (w) => w.coordMessages.some((m) => m.congestionLevel === 'heavy' && m.targetCheckPostId === 'cp-1')), 'report is stored against the officer’s post');
check(await sup.until(`return document.querySelector('[data-testid=workload-panel]').innerText.includes('Officer-reported congestion: Heavy')`, 12000), 'supervisor sees it without reloading');

await act(sup, 'supervisor opens check-post details and requests staff',
  `const panel = document.querySelector('[data-testid=workload-panel]'); [...panel.querySelectorAll('tbody button')].find((x) => x.innerText.trim() === ${JSON.stringify(post1)}).click(); await wait(400);
   const form = document.querySelector('[data-testid=workload-details] form');
   const reason = [...form.querySelectorAll('label')].find((l) => l.innerText.startsWith('Operational reason')).control; put(reason, 'Synthetic heavy queue'); await wait(150); form.requestSubmit(); await wait(600)`);
check(await stored(sup, (w) => w.reinforcementRequests.some((r) => r.reason === 'Synthetic heavy queue' && r.checkPostId === 'cp-1')), 'request is persisted by the existing reinforcement workflow');
await sup.shot('p23-workload');

await sup.open('/map');
await act(sup, 'map workload tab draws intensity circles', `must(await click('Workload')); await wait(600); if (document.querySelectorAll('path.leaflet-interactive').length < 2) throw new Error('no circles')`);
await sup.shot('p23-map-workload');

// 2. Briefing
await sup.open('/briefing');
check(await sup.until(`return text().includes('Suggested supervisory follow-up')`), 'briefing renders');
await act(sup, 'weekly briefing counts match the stored records', `
  must(await click('Weekly'));
  const w = await (await fetch('/api/workspace')).json();
  const day = (iso) => new Date(Date.parse(iso) + 19800000).toISOString().slice(0, 10);
  const today = day(new Date().toISOString()), from = new Date(Date.parse(today) - 6 * 86400000).toISOString().slice(0, 10);
  const n = w.inspections.filter((i) => day(i.createdAt) >= from && day(i.createdAt) <= today).length;
  if (!text().includes(n + ' vehicle inspections were recorded')) throw new Error('expected ' + n + ' in ' + text().slice(0, 600))`);
await act(sup, 'follow-up list links to records', `const d = document.querySelector('[data-testid=briefing] ol details'); d.open = true; if (!d.querySelector('a[href]')) throw new Error('no link')`);
await act(sup, 'CSV export downloads', `let name = ''; const real = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { name = this.download; }; must(await click('Export CSV')); HTMLAnchorElement.prototype.click = real; if (!name.endsWith('.csv')) throw new Error('no file')`);
await sup.shot('p23-briefing');
const pdf = (await sup.send('Page.printToPDF', { printBackground: true })).result?.data;
check(Boolean(pdf) && pdf.length > 5000, 'briefing prints to PDF');
await act(sup, 'briefing reads in Kannada', `must(await click('ಕನ್ನಡ')); if (!text().includes('ಜಿಲ್ಲಾ ಸಂಕ್ಷಿಪ್ತ ವರದಿ')) throw new Error('not translated')`);
await sup.shot('p23-briefing-kn');
await act(sup, 'back to English', `must(await click('EN'))`);
await off.go('/briefing');
check(await off.run(`return !document.querySelector('[data-testid=briefing]') && text().length > 100`), 'officer cannot open the briefing');

// 3. Voice entry
await off.open('/inspect');
await act(off, 'dictation needs the synthetic-data confirmation when the browser uses an outside service', `
  must(await click('Send message')); must(await click('Dictate'));
  const panel = document.querySelector('[data-testid=voice-panel]');
  const rec = [...panel.querySelectorAll('button')].find((x) => x.innerText.includes('Start recording'));
  await wait(900); if (!rec.disabled) throw new Error('recording allowed before consent');
  if (!panel.innerText.includes('external provider')) throw new Error('no disclosure');
  panel.querySelector('input[type=checkbox]').click(); await wait(200)`);
const before = (await off.workspace()).coordMessages.length;
await act(off, 'record, preview, edit, add to the field', `
  must(await fill('Speech language', 'kn-IN'.slice(0, 0) || 'ಕನ್ನಡ')); await wait(600);
  must(await click('Start recording')); await wait(500);
  const panel = document.querySelector('[data-testid=voice-panel]');
  if (!panel.innerText.includes('Recording. Speak now.')) throw new Error('no recording indicator');
  must(await click('Stop recording'));
  const preview = panel.querySelector('textarea'); if (preview.value !== 'synthetic dictated words') throw new Error('preview: ' + preview.value);
  put(preview, 'edited dictated words'); await wait(150); must(await click('Add to field'));
  if (document.querySelector('textarea[id^=coord-body]').value !== 'edited dictated words') throw new Error('field not filled')`);
await sleep(1500);
check((await off.workspace()).coordMessages.length === before, 'dictated text is not submitted by itself');
await act(off, 'a refused microphone shows a clear message', `
  window.__speechError = 'not-allowed'; must(await click('Dictate')); await wait(900);
  const panel = document.querySelector('[data-testid=voice-panel]');
  panel.querySelector('input[type=checkbox]').click(); await wait(200); must(await click('Start recording')); await wait(500);
  if (!panel.innerText.includes('Microphone permission was refused')) throw new Error(panel.innerText); window.__speechError = ''`);
await act(off, 'an unsupported browser is told to type', `
  delete window.SpeechRecognition; delete window.webkitSpeechRecognition; window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;
  [...document.querySelectorAll('[data-testid=voice-panel] button')].find((x) => x.innerText.includes('Discard')).click(); await wait(300); must(await click('Dictate')); await wait(600);
  if (!document.querySelector('[data-testid=voice-panel]').innerText.includes('does not support voice entry')) throw new Error('no fallback')`);
const policy = await off.run(`return (await fetch('/inspect')).headers.get('permissions-policy')`);
check(/microphone=\(self\)/.test(policy ?? ''), 'server allows the microphone for its own pages only', policy);

// 4. Journey replay
await sup.open('/map?journey=' + encodeURIComponent(journeyId));
await act(sup, 'replay opens from the map', `must(await click('Journeys')); await wait(600); must(await click('Journey replay')); await wait(800); if (!document.querySelector('[data-testid=journey-replay] .leaflet-container')) throw new Error('no map')`);
await act(sup, 'search by registration, step and play', `
  must(await fill('Vehicle registration', 'KA14ZZ2301')); await wait(600);
  const box = () => document.querySelector('[data-testid=journey-replay]').innerText;
  if (!box().includes('not GPS tracking')) throw new Error('no GPS notice');
  if (!box().includes('Visit 1 of')) throw new Error(box().slice(0, 300));
  const total = Number(/Visit 1 of (\\d+)/.exec(box())[1]); if (total < 2) throw new Error('needs two visits, has ' + total);
  scope().querySelector('button[aria-label="Next visit"]').click(); await wait(300); if (!box().includes('Visit 2 of')) throw new Error('step');
  scope().querySelector('button[aria-label="Previous visit"]').click(); await wait(300);
  must(await fill('Speed', '4')); must(await click('Play')); await wait(700 * total + 500);
  if (!box().includes('Visit ' + total + ' of ' + total)) throw new Error('playback stopped early')`);
await sup.shot('p23-replay');
await off.open('/history');
await act(off, 'replay opens from inspection history for an officer', `must(await click('Journey replay')); await wait(600); if (!document.querySelector('[data-testid=journey-replay]')) throw new Error('no replay')`);

await mobile(sup, '/dashboard', 'dashboard');
await mobile(sup, '/briefing', 'briefing');
await mobile(sup, '/map', 'map');
await mobile(off, '/history', 'history');

check(b.errors.length === 0, 'no page errors or CSP violations', b.errors.slice(0, 3).join(' | '));
console.log(failed ? `${failed} failed` : 'All Phase 23 checks passed');
b.close();
process.exit(failed ? 1 : 0);
