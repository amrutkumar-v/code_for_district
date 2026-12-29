// The ten-step demonstration (docs/phase22/DEMO_SCRIPT.md) entirely through the screens, plus the
// department and offline checks. Needs a freshly seeded SAMPLE server:  node server/tests/scenario.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, signIn, accounts, outDir, sleep } from './cdp.mjs';

const b = await launch();
const acc = accounts();
const results = [];
const note = (ok, name, why = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`); console.log(results.at(-1)); return ok; };
async function step(name, d, actions, stored, ms = 10000) {
  const did = await d.run(`${actions}; return true;`);
  let ok = false;
  for (let t = 0; t < ms && did === true && !ok; t += 400) {
    ok = Boolean(await stored(await d.workspace()));
    if (!ok) await sleep(400);
  }
  if (!ok) await d.shot('scenario-fail-' + results.length);
  return note(ok, name, did === true ? await d.run(`return [...document.querySelectorAll('[role=alert]')].filter(vis).map(e => e.innerText).join(' | ').slice(0, 250)`) : did);
}
const device = async (id) => { const d = await b.device(); note(await signIn(d, acc[id]), `${acc[id].username} signs in`); return d; };
const dialogSubmit = `const s = scope().querySelector('button[type=submit]'); if (s) s.click(); else scope().querySelector('form').requestSubmit(); await wait(450)`;

const admin = await device('usr-adm-1');
const rm = await device(Object.keys(acc).find((id) => acc[id].username === 'rm1'));
const off1 = await device('usr-off-1');
const off2 = await device('usr-off-2');
const sup = await device('usr-sup-1');

// 1
await admin.open('/checkposts');
await step('1. administrator registers a check post', admin,
  `must(await click('Add check post')); must(await fill('Check Post Name', 'Scenario Post')); must(await fill('Police Station', 'Synthetic PS')); must(await fill('Road Name', 'SH 57')); must(await fill('Latitude', '13.93')); must(await fill('Longitude', '75.57')); ${dialogSubmit}`,
  (w) => w.checkPosts.some((p) => p.name === 'Scenario Post'));

// 2: 18 people (one per role and shift), a draft week, 126 slots, publish - all clicks.
await admin.open('/checkposts');
const station = (await rm.workspace()).checkPosts.find((p) => p.id === 'cp-1').policeStation;
const started = Date.now();
await step('2a. administrator adds 18 personnel to the directory', admin,
  `must(await click('Rosters & Shifts')); must(await click('Personnel'));
   const roles = [...control('Designation').options].map((o) => o.value);
   for (const role of roles) for (let n = 0; n < 3; n++) {
     if (!scope().querySelector('select')) must(await click('Personnel'));
     put(control('Designation'), role); await wait(60);
     must(await fill('Name', role + ' shift ' + n)); must(await fill('Police Station', ${JSON.stringify(station)}));
     ${dialogSubmit};
   }`,
  (w) => w.personnelRecords.filter((p) => / shift \d$/.test(p.name)).length === 18, 30000);
await rm.open('/checkposts');
await step('2b. roster manager creates next week’s roster', rm,
  `must(await click('Rosters & Shifts')); must(await click('New draft roster')); must(await pick('Check Post', ${JSON.stringify((await rm.workspace()).checkPosts.find((p) => p.id === 'cp-1').name)})); must(await fill('Week Start Date', '2027-01-04')); ${dialogSubmit}`,
  (w) => w.weeklyRosters.length === 1);
const assigned = await rm.run(`
  const dates = [...document.querySelectorAll('main button')].filter((x) => /^\\d{4}-\\d\\d-\\d\\d/.test(x.innerText.trim())).map((x) => x.innerText.trim().slice(0, 10));
  const open = () => [...document.querySelectorAll('main button')].filter((x) => vis(x) && x.innerText.trim() === '+ Assign');
  let done = 0;
  for (const date of dates) {
    buttons(date)[0].click(); await wait(300);
    for (let n = 0; n < 18 && open().length; n++) {
      const before = open().length;
      open()[0].click(); await wait(250);
      // One dedicated person per role and shift: read both from the dialog the screen opened.
      const dialog = scope().innerText;
      const shift = ['Shift A', 'Shift B', 'Shift C'].findIndex((n) => dialog.includes(n));
      const short = dialog.split(String.fromCharCode(10)).find((l) => l.startsWith('Assign ')).slice(7).trim();
      const select = control('Select Personnel');
      const choice = [...select.options].find((o) => o.text.includes(' shift ' + shift + ' [' + short));
      if (!choice) return 'no candidate for ' + short + ' shift ' + shift + ': ' + dialog.slice(0, 400);
      put(select, choice.value); await wait(120);
      ${dialogSubmit};
      for (let t = 0; t < 40 && (scope() !== document || open().length >= before); t++) await wait(150);
      if (scope() !== document) return 'assignment refused: ' + scope().innerText.slice(0, 200);
      done++;
    }
  }
  return done;`);
note(assigned === 126, '2c. roster manager assigns all 126 slots', String(assigned));
await step('2d. roster manager publishes the roster', rm,
  `must(await click('Publish roster')); [...scope().querySelectorAll('button')].filter(vis).at(-1).click(); await wait(800)`,
  (w) => w.weeklyRosters.some((r) => r.status === 'published' || r.status === 'active'));
console.log(`(roster entry took ${Math.round((Date.now() - started) / 1000)} s)`);

// 3-6
const offA = off2, offB = off1;
const plate = 'KA-14-DM-2026';
await offA.open('/inspect');
await step('3-5. officer 2 quick-inspects and records destination and next post', offA,
  `buttons('Detailed Inspection')[0].click(); await wait(700); must(await fill('e.g. KA-14', '${plate}')); must(await fill('Full name', 'Synthetic Driver')); must(await fill('Destination', 'Sagar')); must(await pick('Expected Next Checkpost', 'Jog Road')); await wait(300);
   const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find((e) => e.innerText.trim().startsWith('All clear'))?.click(); await wait(400); d.closest('form').querySelector('button[type=submit]').click(); await wait(1500)`,
  (w) => w.journeys.some((j) => j.declaredDestination === 'Sagar'), 12000);

await offB.open('/inspect');
fs.mkdirSync(outDir, { recursive: true });
const pdf = path.join(outDir, 'scenario-evidence.pdf');
fs.writeFileSync(pdf, '%PDF-1.4\n% synthetic evidence\n%%EOF\n');
await offB.run(`buttons('Detailed Inspection')[0].click(); await wait(700); await fill('e.g. KA-14', '${plate}'); await wait(1500)`);
note(await offB.until(`return /discrepancy/i.test(text())`, 8000), '6a. officer 1 is shown the route discrepancy');
await offB.upload('#evidence-pdf', [pdf]);
await sleep(2500);
await step('6-7. officer 1 records the discrepancy, attaches a PDF and opens an incident', offB,
  `must(await fill('Full name', 'Synthetic Driver'));
   const ack = [...document.querySelectorAll('input[type=checkbox]')].find((x) => /discrepancy/i.test(x.closest('label')?.innerText ?? '') && !/flag|review/i.test(x.closest('label').innerText)); if (ack && !ack.checked) ack.click(); await wait(300);
   const why = document.getElementById('discrepancy-explanation'); if (why) put(why, 'Synthetic: detour for delivery.');
   const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find((e) => e.innerText.trim().startsWith('Problem found'))?.click(); await wait(500); [...d.querySelectorAll('input[type=checkbox]')].find((x) => /cash/i.test(x.closest('label').innerText)).click(); d.querySelectorAll('textarea').forEach((t) => put(t, 'Synthetic: unexplained cash.')); await wait(400);
   d.closest('form').querySelector('button[type=submit]').click(); await wait(2000)`,
  (w) => w.incidents.length === 1, 15000);
const incidents = (await sup.workspace()).incidents;
note((await sup.workspace()).journeyAlerts.some((a) => a.alertType === 'ROUTE_DISCREPANCY'), '6b. route discrepancy alert is stored');

// 8-9
await sup.open('/incidents');
note(await sup.until(`return text().includes('${plate}')`, 8000), '8. supervisor sees the records');
await sup.open(`/incidents/${incidents[0]?.id}`);
note(await sup.until(`return text().includes('scenario-evidence.pdf')`, 8000), '8b. the attached PDF is listed on the incident');
await step('8c. supervisor verifies the evidence hash', sup, `must(await click('Verify integrity')); await wait(1500)`,
  (w) => w.evidenceRecords.some((e) => Boolean(e.lastVerifiedAt)));
await step('9a. supervisor acknowledges the incident', sup, `must(await click('Acknowledge'))`, (w) => w.incidents[0]?.status === 'acknowledged');
await sup.open('/dashboard');
await step('9b. supervisor resolves the route alert', sup,
  `must(await click('Review timeline')); await wait(800); const t = [...scope().querySelectorAll('input,textarea')].find((e) => /resolution|note/i.test(e.placeholder)); put(t, 'Synthetic: explanation accepted.'); await wait(200); must(await click('Resolve'))`,
  (w) => w.journeyAlerts.some((a) => a.status === 'RESOLVED'));
await sup.open('/dashboard');
await step('supervisor changes the journey grace period', sup,
  `const s = [...document.querySelectorAll('main select, main input[type=number]')].find((e) => /grace/i.test(e.closest('div').innerText + (e.getAttribute('aria-label') ?? ''))); if (!s) throw new Error('no grace control'); if (s.tagName === 'SELECT') { put(s, [...s.options].find((o) => o.value !== s.value).value) } else { put(s, String(Number(s.value) + 5)); s.blur(); s.parentElement.querySelector('button')?.click() } await wait(600)`,
  (w) => w.journeyGraceMinutes !== 30);

// 10
await sup.open('/reports');
const report = await sup.run(`return await (await fetch('/api/reports/consolidated')).json()`);
note(report?.inspections === 2 && report.suspected === 1 && await sup.run(`return text().includes('${plate}') || /Daily Consolidated/.test(text())`), '10. reports show the consolidated figures', JSON.stringify(report).slice(0, 250));

// Departments see only their own work, at their own post.
const revenue = await device(Object.keys(acc).find((id) => acc[id].username === 'rev1'));
const excise = await device(Object.keys(acc).find((id) => acc[id].username === 'exc1'));
await revenue.open('/incidents');
note(await revenue.until(`return location.pathname === '/incidents' && text().includes('${plate}')`, 8000), 'revenue account sees the cash incident on screen');
await excise.open('/incidents');
await sleep(1500);
note(await excise.run(`return location.pathname === '/incidents' && !text().includes('${plate}')`), 'excise account does not see the cash incident');
await revenue.open(`/incidents/${incidents[0]?.id}`);
await step('revenue officer records a seizure item on screen', revenue,
  `must(await click('Record item')); must(await fill('Item Description', 'Synthetic cash bundle')); must(await fill('Quantity', '1')); must(await fill('Unit', 'bundle')); ${dialogSubmit}`,
  (w) => w.seizureItems.some((s) => s.description === 'Synthetic cash bundle'));

// Offline: the queue only exists in builds that opt in, against a sample server.
if (await off1.run(`return true`) && (await off1.open('/inspect'), await off1.until(`return !!document.querySelector('[data-testid=sync-status]')`, 6000))) {
  await off1.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const offlineRun = await off1.run(`buttons('Detailed Inspection')[0].click(); await wait(700); await fill('e.g. KA-14', 'KA-14-OF-0001'); await fill('Full name', 'Offline Driver'); const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find((e) => e.innerText.trim().startsWith('All clear'))?.click(); await wait(400); d.closest('form').querySelector('button[type=submit]').click(); await wait(6000); return [...document.querySelectorAll('[role=alert]')].filter(vis).map((e) => e.innerText).join(' | ').slice(0, 300)`);
  console.log('offline submit:', offlineRun);
  note(await off1.until(`return /waiting to send/.test(document.querySelector('[data-testid=sync-status]').innerText)`, 15000), 'offline inspection is queued and shown as waiting', await off1.run(`return document.querySelector('[data-testid=sync-status]').innerText`));
  await off1.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  let sent = false;
  for (let t = 0; t < 30 && !sent; t++) { await sleep(1000); sent = (await sup.workspace()).inspections.filter((i) => i.vehicleNo === 'KA-14-OF-0001').length === 1; }
  note(sent, 'queued inspection is sent exactly once after reconnecting');
} else {
  console.log('SKIP offline queue: build with VITE_ALLOW_OFFLINE_BACKEND_QUEUE=true to include it');
}

console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
console.log('page exceptions:', [...new Set(b.errors)].slice(0, 6).join(' | ') || 'none');
b.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
