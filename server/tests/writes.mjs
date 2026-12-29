// Drives every operational write through the real screens in BACKEND mode, then reads the database
// back through the API to prove it persisted. Needs a freshly seeded SAMPLE server:
//   node server/tests/writes.mjs
import { createHmac } from 'node:crypto';
import { launch, signIn, accounts } from './cdp.mjs';

const b = await launch();
/** One-time code for the base32 secret the enrolment screen shows. */
function totpBase32(text) {
  const bits = [...(text ?? '').replace(/=+$/, '')].map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', key).update(message).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const acc = accounts();
const results = [];
const tag = String(Date.now() % 100000);

/** One screen action: run it in the page, then wait until the stored data shows the effect. */
async function step(name, d, actions, stored, ms = 8000) {
  const did = await d.run(`${actions}; return true;`);
  let ok = false;
  let seen;
  for (let t = 0; t < ms && did === true && !ok; t += 400) {
    seen = await d.workspace();
    ok = Boolean(stored(seen));
    if (!ok) await new Promise((r) => setTimeout(r, 400));
  }
  let why = '';
  if (!ok) {
    why = did === true ? await d.run(`return [...document.querySelectorAll('[role=alert],[role=status]')].filter(vis).map(e => e.innerText).join(' | ').slice(0, 250)`) : did;
    await d.shot('fail-' + results.length);
  }
  results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`);
  console.log(results.at(-1));
  return ok;
}
const dialogSubmit = `const f = scope().querySelector('form'); const s = scope().querySelector('button[type=submit]'); if (s) s.click(); else f.requestSubmit(); await wait(500)`;

const admin = await b.device();
const sup = await b.device();
const officer = await b.device();
await signIn(admin, acc['usr-adm-1']);
await signIn(sup, acc['usr-sup-1']);
await signIn(officer, acc['usr-off-1']);

// ------------------------------------------------ administration
await admin.open('/admin');
await step('admin creates an account', admin,
  `must(await fill('Full name', 'Synthetic Officer ${tag}')); must(await fill('Username', 'syn${tag}')); must(await pick('Account role', 'Officer')); must(await pick('Assigned post')); must(await click('Create account'))`,
  (w) => w.users.some((u) => u.name === `Synthetic Officer ${tag}`));
const temp = await admin.run(`return document.querySelector('[data-testid=temporary-password]')?.innerText`);
const row = `const row = document.querySelector('tr[data-account="syn${tag}"]'); const rowClick = async (t) => { const x = [...row.querySelectorAll('button')].find(b => b.innerText.trim() === t); if (!x) throw new Error('no ' + t); x.click(); await wait(900); };`;
const fresh = await b.device();
await fresh.go('/login', 1200);
const chosen = 'Synthetic-Pass-' + tag;
const first = await fresh.run(`must(await fill('Official User ID', 'syn${tag}').then(r => r === true ? r : (put(document.querySelector('input[autocomplete=username]'), 'syn${tag}'), true))); put(document.querySelector('input[autocomplete="current-password"]'), ${JSON.stringify(temp)}); document.querySelector('input[autocomplete=username]').closest('form').requestSubmit(); await wait(1500); must(await fill('New password', '${chosen}')); must(await fill('Repeat new password', '${chosen}')); must(await click('Continue')); await wait(1500); return location.pathname`);
results.push(`${first === '/inspect' ? 'PASS' : 'FAIL'} new officer must change the temporary password, then reaches their workspace :: ${first}`);
console.log(results.at(-1));
await step('account holder changes their password', fresh,
  `must(await click('Change password')); must(await fill('Current password', '${chosen}')); must(await fill('New password', '${chosen}x')); must(await fill('Repeat new password', '${chosen}x')); must(await click('Save new password')); await wait(800); if (!/Password changed/.test(text())) throw new Error('no confirmation')`,
  () => true);
await admin.open('/admin');
await step('admin deactivates the account', admin, `${row} await rowClick('Deactivate'); if (!/Deactivated/.test(document.querySelector('tr[data-account="syn${tag}"]').innerText)) throw new Error('row unchanged')`, () => true);
results.push(`${(await fresh.run(`return (await fetch('/api/auth/me')).status`)) === 401 ? 'PASS' : 'FAIL'} deactivation ends the open session`);
console.log(results.at(-1));
await step('admin reactivates the account', admin, `${row} await rowClick('Activate'); if (/Deactivated/.test(document.querySelector('tr[data-account="syn${tag}"]').innerText)) throw new Error('row unchanged')`, () => true);
await step('admin changes a role assignment', admin,
  `must(await fill('Search users', 'Synthetic Officer ${tag}')); must(await click('Edit access')); must(await pick('Assigned Check Post', 'Paper Town')); must(await click('Review & confirm')); const all = [...scope().querySelectorAll('button')].filter(vis); all.at(-1).click(); await wait(800)`,
  (w) => w.users.some((u) => u.name === `Synthetic Officer ${tag}` && u.checkPostId === 'cp-2'));
// A privileged account goes through forced password change and authenticator enrolment on screen.
await admin.open('/admin');
await step('admin creates a supervisor account', admin,
  `must(await fill('Full name', 'Synthetic Supervisor ${tag}')); must(await fill('Username', 'sup${tag}')); must(await pick('Account role', 'Senior Officer')); must(await click('Create account'))`,
  (w) => w.users.some((u) => u.name === `Synthetic Supervisor ${tag}`));
const supTemp = await admin.run(`return document.querySelector('[data-testid=temporary-password]')?.innerText`);
const enrolee = await b.device();
await enrolee.go('/login', 1200);
const secret = await enrolee.run(`put(document.querySelector('input[autocomplete=username]'), 'sup${tag}'); put(document.querySelector('input[autocomplete="current-password"]'), ${JSON.stringify(supTemp)}); await wait(100); document.querySelector('input[autocomplete=username]').closest('form').requestSubmit(); await wait(1500); must(await fill('New password', '${chosen}')); must(await fill('Repeat new password', '${chosen}')); must(await click('Continue')); await wait(1500); return document.querySelector('[data-testid=mfa-secret]')?.innerText.replace(/\s/g, '')`);
const enrolled = /^[A-Z2-7]{16,}/.test(secret ?? '') && await enrolee.run(`must(await fill('Verification code', '${totpBase32(secret)}')); must(await click('Continue')); await wait(1500); must(await click('I have saved them')); await wait(1500); return (await (await fetch('/api/auth/me')).json()).role`);
results.push(`${enrolled === 'supervisor' ? 'PASS' : 'FAIL'} new supervisor enrols an authenticator and saves recovery codes :: ${enrolled}`);
console.log(results.at(-1));
const supRow = `const row = () => document.querySelector('tr[data-account="sup${tag}"]'); const rowClick = async (t) => { const x = [...row().querySelectorAll('button')].find(b => b.innerText.trim() === t); if (!x) throw new Error('no ' + t); x.click(); await wait(1200); };`;
const sessionCheck = async (name) => {
  const status = await enrolee.run(`return (await fetch('/api/auth/me')).status`);
  results.push(`${status === 401 ? 'PASS' : 'FAIL'} ${name} :: ${status}`);
  console.log(results.at(-1));
};
await admin.open('/admin');
await step('admin signs the account out everywhere', admin, `${supRow} await rowClick('Sign out'); if (!/0 session/.test(row().innerText)) throw new Error(row().innerText)`, () => true);
await sessionCheck('the signed-out session no longer works');
await step('admin removes the authenticator', admin, `${supRow} await rowClick('Reset MFA'); if (/MFA on/.test(row().innerText)) throw new Error(row().innerText)`, () => true);
await step('admin resets the password', admin, `${supRow} await rowClick('Reset password'); if (!document.querySelector('[data-testid=temporary-password]') || !/password change due/.test(row().innerText)) throw new Error(row().innerText)`, () => true);

await step('admin sets the duplicate window', admin,
  `must(await pick('Configured window', '60'))`,
  (w) => w.duplicateWindowMinutes === 60);

// ------------------------------------------------ check posts and deployments
await admin.open('/checkposts');
await step('admin adds a check post', admin,
  `must(await click('Add check post')); must(await fill('Check Post Name', 'Synthetic Post ${tag}')); must(await fill('Police Station', 'Synthetic PS')); must(await fill('Road Name', 'SH 57')); must(await fill('Latitude', '13.93')); must(await fill('Longitude', '75.57')); ${dialogSubmit}`,
  (w) => w.checkPosts.some((p) => p.name === `Synthetic Post ${tag}`));
const post = (w) => w.checkPosts.find((p) => p.name.startsWith(`Synthetic Post ${tag}`));
await admin.open('/checkposts');
await step('admin edits the check post', admin,
  `must(await fill('Search', 'Synthetic Post ${tag}')); must(await click('Edit')); must(await fill('Road Name', 'NH 69 (edited)')); ${dialogSubmit}`,
  (w) => /edited/.test(post(w)?.roadName ?? ''));
await step('admin extends operating dates', admin,
  `must(await click('Extend dates')); must(await fill('New Operational End Date', '2027-03-31')); const t = scope().querySelector('textarea,input[placeholder^="e.g. Extended"]'); put(t, 'Synthetic extension reason.'); ${dialogSubmit}`,
  (w) => post(w)?.operationalEndDate === '2027-03-31' || post(w)?.endDate === '2027-03-31');
await step('admin deactivates the check post', admin, `must(await click('Deactivate')); [...scope().querySelectorAll('button')].filter(vis).at(-1).click(); await wait(600)`, (w) => post(w)?.status === 'inactive');
await step('admin reactivates the check post', admin, `must(await fill('Search', 'Synthetic Post ${tag}')); must(await click('Activate')); if (scope() !== document) { [...scope().querySelectorAll('button')].filter(vis).at(-1).click(); await wait(600) }`, (w) => post(w)?.status === 'active');

await admin.open('/checkposts');
await step('supervisor records a weekly deployment', admin,
  `must(await click('Weekly Deployments')); await wait(400); const open = [...document.querySelectorAll('main button')].find(x => vis(x) && /assign|deploy|new/i.test(x.innerText) && !/Weekly Deployments/.test(x.innerText)); if (!open) throw new Error('no create button: ' + [...document.querySelectorAll('main button')].filter(vis).map(x => x.innerText).join('|')); open.click(); await wait(500); must(await pick('Officer')); must(await pick('Check Post')); const day = (n) => new Date(Date.now() + (n + 1) * 86400000).toISOString().slice(0, 10); must(await fill('Operational Start Date', day(-6))); must(await fill('Operational End Date', day(0))); ${dialogSubmit}`,
  (w) => w.officerAssignments.length > 0);
await step('supervisor renews the deployment', admin, `must(await click('Renew'))`, (w) => w.officerAssignments.length > 1 || w.officerAssignments.some((a) => a.renewedFromId || a.status === 'renewed'));

// ------------------------------------------------ rosters
await admin.open('/checkposts');
await step('roster: add personnel', admin,
  `must(await click('Rosters & Shifts')); must(await click('Personnel')); must(await fill('Name', 'Synthetic Constable ${tag}')); const st = control('Police Station', 0); if (st && st.tagName === 'SELECT') must(await pick('Police Station')); ${dialogSubmit}`,
  (w) => w.personnelRecords.some((p) => p.name === `Synthetic Constable ${tag}`));
await admin.open('/checkposts');
await step('roster: save shifts and required roles', admin,
  `must(await click('Rosters & Shifts')); must(await click('Shifts & roles')); must(await fill('Name', 'Morning ${tag}')); [...scope().querySelectorAll('input[type=number]')].slice(-6).forEach((n, i) => put(n, i === 0 ? '1' : '0')); await wait(200); const save = buttons('Save')[0] ?? scope().querySelector('button[type=submit]'); save.click(); await wait(800)`,
  (w) => w.shiftDefinitions.some((s) => s.name === `Morning ${tag}`));
await admin.open('/checkposts');
const rosterPost = (await admin.workspace()).checkPosts.find((p) => p.id === 'cp-1');
await step('roster: create a draft week', admin,
  `must(await click('Rosters & Shifts')); must(await click('New draft roster')); must(await pick('Check Post', ${JSON.stringify(rosterPost.name)})); must(await fill('Week Start Date', '2027-01-04')); ${dialogSubmit}`,
  (w) => w.weeklyRosters.length > 0);
await step('roster: assign a shift', admin,
  `const add = [...document.querySelectorAll('main button')].find(x => vis(x) && /^\\+|assign/i.test(x.innerText.trim())); if (!add) throw new Error('no assign button: ' + [...document.querySelectorAll('main button')].filter(vis).map(x => x.innerText.slice(0,20)).join('|')); add.click(); await wait(500); must(await pick('Select Personnel')); ${dialogSubmit}`,
  (w) => w.rosterAssignments.length > 0);
await step('roster: clear the assignment with a reason', admin,
  `const rm = [...document.querySelectorAll('main button')].find(x => vis(x) && /clear|remove|✕|×/i.test((x.innerText || '') + (x.getAttribute('aria-label') || '') + (x.title || ''))); if (!rm) throw new Error('no clear button'); rm.click(); await wait(500); must(await fill('Mandatory reason', 'Synthetic change.')); must(await click('Confirm clear'))`,
  (w) => w.rosterAssignments.every((a) => a.status !== 'assigned' && a.status !== 'scheduled') || w.rosterAssignments.some((a) => /removed|cleared|cancelled/i.test(a.status)));
// Fill the remaining slots (one position per shift, per day) through the command API, then publish on screen.
const filled = await admin.run(`const ws = async () => (await fetch('/api/workspace')).json();
  const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1];
  const cmd = async (name, args) => { const r = await fetch('/api/commands/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ args }) }); return r.ok ? (await r.json()).result : { error: (await r.json()).message }; };
  let w = await ws();
  const roster = w.weeklyRosters.find((r) => r.checkPostId === 'cp-1');
  const role = Object.entries(w.roleRequirements.counts).find(([, n]) => n > 0)[0];
  const sample = w.personnelRecords.find((p) => p.name === 'Synthetic Constable ${tag}');
  const people = [];
  for (let i = 0; i < 3; i++) people.push(await cmd('upsertPersonnelRecord', [{ ...sample, id: undefined, name: 'Slot ' + i + ' ${tag}', designation: role, policeStation: roster.policeStation }]));
  const errors = [];
  for (let day = 0; day < 7; day++) {
    const date = new Date(Date.parse(roster.weekStartDate) + day * 86400000).toISOString().slice(0, 10);
    for (const [i, shift] of w.shiftDefinitions.entries()) {
      w = await ws();
      if (w.rosterAssignments.some((a) => a.rosterId === roster.id && a.date === date && a.shiftId === shift.id && !/superseded|cancel|removed/i.test(a.status))) continue;
      const out = await cmd('assignRosterShift', [{ rosterId: roster.id, date, shiftId: shift.id, roleCode: role, personnelId: people[i].id }]);
      if (out?.error) errors.push(out.error);
    }
  }
  return errors.slice(0, 2).join(' | ') || true`);
results.push(`${filled === true ? 'PASS' : 'FAIL'} roster: all required slots filled${filled === true ? '' : ' :: ' + filled}`);
console.log(results.at(-1));
await admin.open('/checkposts');
await step('roster: publish', admin,
  `must(await click('Rosters & Shifts')); must(await click('Publish roster')); [...scope().querySelectorAll('button')].filter(vis).at(-1).click(); await wait(900)`,
  (w) => w.weeklyRosters.some((r) => /publish|active/i.test(r.status)));
await step('roster: prepare the next rotation', admin, `must(await click('Prepare next'))`, (w) => w.weeklyRosters.length > 1);
// The screen offers Archive only for completed weeks, which a same-day test cannot produce: the action is checked by API.
await step('roster: archive a roster (command; screen shows it for completed weeks only)', admin,
  `const w = await (await fetch('/api/workspace')).json(); const r = w.weeklyRosters.find((r) => r.status === 'draft'); const csrf = /ecp_csrf=([^;]+)/.exec(document.cookie)[1]; const res = await fetch('/api/commands/archiveWeeklyRoster', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'X-Record-Version': String(w.recordVersions['weekly_rosters/' + r.id]) }, body: JSON.stringify({ args: [r.id, 'Synthetic archive.'] }) }); if (!res.ok) throw new Error(await res.text())`,
  (w) => w.weeklyRosters.some((r) => r.status === 'archived'));

// ------------------------------------------------ inspection -> incident -> evidence, seizure, correction
await officer.open('/inspect');
const plate = `KA-14-WR-${String(tag).padStart(4, '0').slice(-4)}`;
await step('officer submits a suspected inspection with a journey', officer,
  `must(await click('Detailed Inspection')); await wait(600); must(await fill('e.g. KA-14', '${plate}')); must(await fill('Full name', 'Synthetic Driver')); must(await fill('e.g. Commercial', 'Synthetic purpose').catch(() => true).then(() => true)); const d = document.getElementById('step-decision'); [...d.querySelectorAll('button,[role=radio],label')].find(e => e.innerText.trim().startsWith('Problem found'))?.click(); await wait(500); [...d.querySelectorAll('input[type=checkbox]')].find(x => /cash/i.test(x.closest('label').innerText)).click(); d.querySelectorAll('textarea').forEach(t => put(t, 'Synthetic: unexplained cash.')); await wait(300); d.closest('form').querySelector('button[type=submit]').click(); await wait(1500)`,
  (w) => w.inspections.some((i) => i.vehicleNo === plate) && w.incidents.length > 0, 12000);
const inspection = (await officer.workspace()).inspections.find((i) => i.vehicleNo === plate);
const incident = (await sup.workspace()).incidents.find((i) => i.inspectionId === inspection?.id);
const inc = (w) => w.incidents.find((i) => i.id === incident?.id);

await sup.open(`/incidents/${incident?.id}`);
await step('supervisor acknowledges the incident', sup, `must(await click('Acknowledge'))`, (w) => inc(w)?.status === 'acknowledged');
await step('supervisor starts investigation', sup, `must(await click('Start Investigation'))`, (w) => inc(w)?.status === 'investigating');
await step('supervisor assigns an officer', sup, `must(await pick('Assigned Officer'))`, (w) => Boolean(inc(w)?.assignedTo));
await step('supervisor saves a review remark', sup,
  `let box = buttons('Save review remark')[0]; while (box && !box.querySelector('textarea')) box = box.parentElement; put(box.querySelector('textarea'), 'Remark ${tag}'); await wait(200); must(await click('Save review remark'))`,
  (w) => JSON.stringify(inc(w)?.timeline ?? inc(w)).includes(`Remark ${tag}`));
await step('supervisor records a seizure item', sup,
  `must(await click('Record item')); must(await fill('Item Description', 'Synthetic notes ${tag}')); must(await fill('Quantity', '3')); must(await fill('Unit', 'bundles')); ${dialogSubmit}`,
  (w) => w.seizureItems.some((s) => s.description === `Synthetic notes ${tag}`));
await step('supervisor records a custody action', sup,
  `must(await click('Record custody')); const sel = control('Recorded Disposition'); const o = [...sel.options].find(o => o.value && o.value !== sel.value); put(sel, o.value); await wait(200); must(await fill('Action note', 'Synthetic custody move.')); const t = scope().querySelector('textarea'); if (t && !t.value) put(t, 'Synthetic custody move.'); const save = buttons('Authorize action')[0] ?? buttons('Save')[0]; save.click(); await wait(800)`,
  (w) => JSON.stringify(w.seizureItems).includes('Synthetic custody move.'));
await step('supervisor requests a correction', sup,
  `must(await click('Request correction')); must(await pick('Field to correct')); must(await fill('Proposed corrected value', 'Corrected ${tag}')); const t = [...scope().querySelectorAll('textarea')].at(-1); put(t, 'Synthetic correction reason.'); must(await click('Submit correction request'))`,
  (w) => w.inspectionCorrections.some((c) => c.inspectionId === inspection?.id));
await step('supervisor adds an amendment', sup,
  `must(await click('Add amendment')); const t = scope().querySelector('textarea,input'); put(t, 'Amendment ${tag}'); must(await click('Append amendment'))`,
  (w) => JSON.stringify(w.auditLogs).includes(`Amendment ${tag}`));
await step('supervisor approves the correction', sup, `must(await click('Approve'))`, (w) => w.inspectionCorrections.some((c) => c.inspectionId === inspection?.id && c.approvalStatus === 'approved'));
await step('supervisor closes the incident with a reason', sup,
  `must(await click('Close incident with reason')); const t = scope().querySelector('textarea'); put(t, 'Synthetic closure ${tag}'); await wait(200); must(await click('Confirm & close incident'))`,
  (w) => inc(w)?.status === 'closed');
await step('supervisor reopens it', sup, `must(await click('Reopen for Review'))`, (w) => inc(w)?.status === 'investigating');

// ------------------------------------------------ coordination and reinforcements
await sup.open('/dashboard');
await step('supervisor sends a message to a post', sup,
  `must(await click('Send message')); must(await pick('Target Check Post', 'NH-69')); must(await fill('Subject', 'Synthetic subject ${tag}')); const t = scope().querySelector('textarea'); if (t) put(t, 'Synthetic message body.'); must(await click('Send communication'))`,
  (w) => w.coordMessages.some((m) => m.subject === `Synthetic subject ${tag}`));
const msg = (w) => w.coordMessages.find((m) => m.subject === `Synthetic subject ${tag}`);
await officer.open('/inspect');
await step('officer acknowledges the message', officer, `must(await within('Synthetic subject ${tag}', 'Acknowledge'))`, (w) => msg(w)?.acknowledgements.some((a) => a.userId === 'usr-off-1'));
await sup.open('/dashboard');
await step('supervisor resolves the message', sup, `must(await within('Synthetic subject ${tag}', 'Mark resolved'))`, (w) => /resolved/i.test(JSON.stringify(msg(w))));
await sup.open('/dashboard');
await step('supervisor requests reinforcement', sup,
  `must(await click('Reinforcement Requests')); must(await click('Request reinforcement')); must(await pick('Check Post', 'NH-69')); must(await fill('Operational reason', 'Synthetic surge ${tag}')); must(await click('Submit request'))`,
  (w) => w.reinforcementRequests.some((r) => r.reason === `Synthetic surge ${tag}`));
const rf = (w) => w.reinforcementRequests.find((r) => r.reason === `Synthetic surge ${tag}`);
await step('supervisor acknowledges the request', sup, `must(await within('Synthetic surge ${tag}', 'Acknowledge')); put(scope().querySelector('textarea'), 'Synthetic review.'); must(await click('Save'))`, (w) => rf(w)?.status === 'acknowledged');
await step('supervisor rejects the request', sup, `must(await within('Synthetic surge ${tag}', 'Reject')); put(scope().querySelector('textarea'), 'Synthetic rejection.'); must(await click('Save'))`, (w) => rf(w)?.status === 'rejected');

// ------------------------------------------------ analytics rules, journeys, map, language
await admin.open('/dashboard');
await step('admin changes the insight thresholds', admin,
  `must(await click('Rules & thresholds')); const n = document.querySelector('#operational-insights input[type=number]'); put(n, '75'); await wait(200); must(await click('Apply thresholds'))`,
  (w) => w.anomalyConfig?.incidentRateChangePct === 75);
await sup.open('/dashboard');
await step('supervisor runs the overdue check', sup, `must(await click('Check overdue')); await wait(800); if (/rejected|failed/i.test([...document.querySelectorAll('[role=alert]')].map(e=>e.innerText).join())) throw new Error('alert shown')`, () => true);
await officer.open('/inspect');
await step('officer switches language', officer, `must(await click('ಕನ್ನಡ')); await wait(1000); if ((await (await fetch('/api/users/me/preferences')).json()).language !== 'kn') throw new Error('not saved')`, () => true);

await admin.open('/map');
await step('admin repositions a check post on the map', admin,
  `const name = (await (await fetch('/api/workspace')).json()).checkPosts.find((p) => p.id === 'cp-1').name; must(await click('Checkposts')); await wait(300); const row = [...document.querySelectorAll('main li button')].find((e) => vis(e) && e.innerText.includes(name)); if (!row) throw new Error('post not listed'); row.click(); await wait(700); must(await click('Reposition on map')); must(await fill('Lat', '13.935000')); must(await fill('Lng', '75.570000')); await wait(200); const save = [...document.querySelectorAll('main button')].find((e) => vis(e) && /^save/i.test(e.innerText.trim())); if (!save) throw new Error('no save button'); save.click(); await wait(800)`,
  (w) => w.checkPosts.find((p) => p.id === 'cp-1').lat === 13.935);
await step('admin saves a route estimate override', admin,
  `const tab = [...document.querySelectorAll('main button, main [role=tab]')].find((e) => vis(e) && /rout/i.test(e.innerText)); if (!tab) throw new Error('no routing tab'); tab.click(); await wait(600); must(await fill('Distance (km)', '42.5')); must(await fill('Duration (min)', '77')); must(await fill('Reason', 'Synthetic override')); must(await click('Save fallback estimate')); await wait(800)`,
  (w) => w.routeEstimates.some((r) => r.estimatedDurationMinutes === 77));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
console.log('page exceptions:', [...new Set(b.errors)].slice(0, 6).join(' | ') || 'none');
b.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
