// Voice Inspection on a deployed SAMPLE site: adds two synthetic records. Recognition is a stand-in that
// "hears" window.__say, so this checks the deployment, not recognition accuracy.
//   ECP_BASE=https://... ECP_ACCOUNTS_FILE=... node server/tests/hosted-voice.mjs
import { launch, signIn, accounts, sleep } from './cdp.mjs';

const FAKE = `window.__say = '';
window.SpeechRecognition = class {
  start() { setTimeout(() => { const r = [{ transcript: window.__say }]; r.isFinal = true; this.onresult?.({ results: [r] }); }, 200); }
  stop() { setTimeout(() => this.onend?.(), 100); }
  abort() {}
};`;

const b = await launch();
const acc = accounts();
const withoutCode = (key) => ({ ...acc[key], totpSecretHex: undefined }); // MFA is switched off for now
const officer = await b.device();
const sup = await b.device();
await officer.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
await signIn(officer, acc['usr-off-3']);
await signIn(sup, withoutCode('usr-sup-1'));
await sup.open('/dashboard');

const results = [];
const check = (name, ok, why = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + why}`);
};
const q = (id) => `document.querySelector('[data-testid=${id}]')`;
const n = Math.floor(Math.random() * 8000) + 1000;

await officer.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await officer.open('/inspect');
await officer.run(`must(await click('Voice Inspection'))`);
check('Voice Inspection tab is live', await officer.until(`return !!${q('voice-inspection')}`, 20000));
await officer.until(`return !!${q('voice-consent')}`, 15000);
await officer.run(`${q('voice-consent')}.click(); await wait(300)`);

for (const [outcome, plate, words] of [
  ['clear', `KA 14 VH ${n}`, 'white car, synthetic demonstration, nothing found'],
  ['problem', `KA 14 VH ${n + 1}`, 'lorry, synthetic demonstration, unexplained cartons in the back'],
]) {
  await officer.until(`return !${q('voice-record')}.disabled`, 15000);
  await officer.run(`window.__say = ${JSON.stringify(`${plate} ${words}`)}; ${q('voice-record')}.click(); await wait(700); ${q('voice-record')}.click(); await wait(600)`);
  check(`${outcome}: plate read and shown`, (await officer.run(`return ${q('voice-plate')}.value`)) === plate);
  await officer.shot(`hosted-voice-${outcome}`);
  const started = Date.now();
  await officer.run(`${q(`voice-${outcome}`)}.click()`);
  const sent = await officer.until(`return !!${q('voice-sent')} && ${q('voice-sent')}.innerText.includes(${JSON.stringify(plate)})`, 30000);
  check(`${outcome}: saved on the hosted server (${Date.now() - started} ms after the choice)`, sent, await officer.run(`return text().slice(0, 300)`));
  const w = await officer.workspace();
  const rec = w.inspections.find((i) => i.vehicleNo === plate);
  check(`${outcome}: stored as VOICE with the transcript`, rec?.inspectionMode === 'voice' && rec.voice?.transcript.includes('synthetic') && rec.result === (outcome === 'clear' ? 'cleared' : 'suspected'), JSON.stringify(rec));
  const incidents = w.incidents.filter((i) => i.inspectionId === rec?.id).length;
  check(`${outcome}: ${outcome === 'clear' ? 'no' : 'one'} incident`, incidents === (outcome === 'clear' ? 0 : 1), String(incidents));
  if (outcome === 'problem') {
    let seen = false;
    for (let i = 0; i < 20 && !seen; i++) { seen = (await sup.workspace()).inspections.some((x) => x.id === rec.id); if (!seen) await sleep(500); }
    check('supervisor receives it', seen);
    console.log('Reference numbers: ' + w.inspections.filter((i) => i.vehicleNo.startsWith('KA 14 VH')).map((i) => i.refNo).join(', '));
  }
}
check('no page errors or policy violations', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
console.log(`\n${results.filter(Boolean).length} passed, ${results.filter((r) => !r).length} failed.`);
b.close();
await sleep(200);
process.exit(results.every(Boolean) ? 0 : 1);
