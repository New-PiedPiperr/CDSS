const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
} = require('../src/lib/branching-assessment-engine');
const root = path.join(__dirname, '..');
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', name), 'utf8'));

function walk(file, chooser, biodata = { age: 68, sex: 'female' }) {
  let state = initializeEngine(load(file), biodata, { role: 'patient' });
  const seen = [];
  for (let i = 0; i < 300 && !state.isComplete; i++) {
    const q = getCurrentQuestion(state);
    if (!q) break;
    seen.push(q);
    const answer = chooser(q, state);
    assert(answer != null, `${file} no answer for ${q.id}`);
    state = processAnswer(state, q.id, answer);
  }
  return { state, seen, done: completeAssessment(state) };
}
const red = (q) => q.answers.find((a) => a.effects.optionColor === 'red')?.value;
const nonRed = (q) => q.answers.find((a) => a.effects.optionColor !== 'red')?.value;

// Hip OA: live failing path (clicking Yes, sleep Yes) now names OA, and
// instability is asked in the OA block. No duplicate FAI/labral gates.
{
  const answers = {
    hip_region_q1: 'Groin or front of the hip',
    hip_region_q16: 'Yes', hip_region_q17: 'Yes',
  };
  const { state, seen } = walk('Hip Region.json', (q) => {
    if (answers[q.id]) return answers[q.id];
    if (q.conditionName === 'Initial Assessment') return 'No';
    if (q.conditionName === 'Hip Osteoarthritis') return red(q) || 'Yes';
    return nonRed(q);
  });
  assert.strictEqual(state.temporaryDiagnosis, 'Hip Osteoarthritis',
    `clicking-Yes OA got ${state.temporaryDiagnosis}`);
  assert(seen.some((q) => q.id === 'hip_region_q17'), 'instability not asked in OA block');
  const gateIds = ['hip_region_q48', 'hip_region_q49', 'hip_region_q50',
    'hip_region_q62', 'hip_region_q63', 'hip_region_q64', 'hip_region_q65'];
  assert(!seen.some((q) => gateIds.includes(q.id)),
    'duplicate onset/description/aggravator gates re-asked after OA block');
}
// Hip OA: sleep No and clicking No still name OA (weak reds demoted).
{
  const { state } = walk('Hip Region.json', (q) => {
    if (q.id === 'hip_region_q1') return 'Groin or front of the hip';
    if (q.id === 'hip_region_q10') return 'No';
    if (q.id === 'hip_region_q16') return 'No';
    if (q.id === 'hip_region_q17') return 'Yes';
    if (q.conditionName === 'Initial Assessment') return 'No';
    if (q.conditionName === 'Hip Osteoarthritis') return red(q) || 'Yes';
    return nonRed(q);
  });
  assert.strictEqual(state.temporaryDiagnosis, 'Hip Osteoarthritis');
}
// Labral still names on its own defining path, and after sudden groin
// onset exits OA (duplicate onset carries over, gates not re-asked).
{
  const deep = walk('Hip Region.json', (q) => {
    if (q.id === 'hip_region_q1') return 'Deep in the groin';
    if (q.conditionName === 'Initial Assessment') return 'No';
    if (q.conditionName === 'Hip Labral Tear') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(deep.state.temporaryDiagnosis, 'Hip Labral Tear');

  const sudden = walk('Hip Region.json', (q) => {
    if (q.id === 'hip_region_q1') return 'Groin or front of the hip';
    if (q.conditionName === 'Initial Assessment') return 'No';
    if (q.id === 'hip_region_q3') return 'Sudden';
    if (q.conditionName === 'Hip Labral Tear') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(sudden.state.temporaryDiagnosis, 'Hip Labral Tear',
    `sudden groin labral got ${sudden.state.temporaryDiagnosis}`);
  assert(!sudden.seen.some((q) => q.id === 'hip_region_q62'),
    'labral onset gate re-asked after OA onset');
}
// FAI trauma path unchanged; all-non-red groin names nothing.
{
  const fai = walk('Hip Region.json', (q) => {
    if (q.id === 'hip_region_q1') return 'Groin or front of the hip';
    if (q.id === 'hip_region_q103') return 'Yes';
    if (q.conditionName === 'Initial Assessment') return 'No';
    if (q.conditionName === 'Femoroacetabular Impingement') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 30, sex: 'male' });
  assert.strictEqual(fai.state.temporaryDiagnosis, 'Femoroacetabular Impingement');
  const none = walk('Hip Region.json', (q) =>
    q.id === 'hip_region_q1' ? 'Groin or front of the hip' : nonRed(q));
  assert.strictEqual(none.state.temporaryDiagnosis, null);
}
// Wrist scaphoid: trauma/swelling/movement duplicates carried over from
// sprain block; scaphoid still names, probe still asked after De Quervain.
{
  const scaph = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Hollow at base of thumb';
    if (q.id === 'wrist_region_q15') return 'Sudden';
    if (q.id === 'wrist_region_q16') return 'Straightening the wrist';
    if (q.conditionName === 'Wrist Sprain') return red(q) || 'Yes';
    if (q.conditionName === 'Scaphoid Fracture') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 25, sex: 'male' });
  assert.strictEqual(scaph.state.temporaryDiagnosis, 'Scaphoid Fracture');
  for (const id of ['wrist_region_q62', 'wrist_region_q64', 'wrist_region_q65'])
    assert(!scaph.seen.some((q) => q.id === id), `${id} duplicate re-asked`);
  const deq = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Thumb side of wrist';
    if (q.id === 'wrist_region_q15') return 'Gradual';
    if (q.id === 'wrist_region_q62') return 'No';
    if (q.conditionName === "De Quervain's Tenosynovitis") return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(deq.state.temporaryDiagnosis, "De Quervain's Tenosynovitis");
  assert(deq.seen.some((q) => q.id === 'wrist_region_q62'), 'scaphoid probe missing');
}
// Cervical Back/buttocks + Leg are document non-red spondylosis location
// options: present, and selecting Leg diagnoses neither condition.
{
  const cerv = load('Cervical Region.json');
  const q1 = cerv.conditions.flatMap((c) => c.questions)
    .find((q) => q.id === 'cervical_q1');
  const values = q1.answers.map((a) => a.value);
  assert(values.some((v) => /back/i.test(v)) && values.includes('Leg'),
    'document cervical location options removed');
  const leg = walk('Cervical Region.json', (q) => {
    if (q.id === 'cervical_trauma_q') return 'No';
    if (q.id === 'cervical_q1') return 'Leg';
    return red(q) || nonRed(q);
  }, { age: 45, sex: 'female' });
  assert.strictEqual(leg.state.temporaryDiagnosis, null);
}
// Age exact: biodata age input must not be type=number (focused number
// inputs step on wheel/arrow keys, silently changing typed age), and the
// snapshot stores Number(formData.age) with no arithmetic.
{
  const bio = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/BiodataConfirmation.js'), 'utf8');
  assert(!bio.includes('type="number"'), 'number input can step typed age');
  assert(bio.includes('inputMode="numeric"'), 'age numeric inputMode missing');
  assert(bio.includes('age: Number(formData.age)'), 'age snapshot transform changed');
  const summary = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/AssessmentSummary.js'), 'utf8');
  assert(summary.includes('${biodata.age} yrs'), 'review age display transform changed');
  const store = fs.readFileSync(path.join(root, 'src/store/assessmentStore.js'), 'utf8');
  assert(store.includes('sessionStorage'), 'per-tab biodata storage missing');
}
// Fresh direct ?region= after complete resets to biodata on new mount,
// while same-mount result stays (mountHandled guard).
{
  const page = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/page.js'), 'utf8');
  assert(page.includes('firstRunThisMount'), 'fresh direct-url guard missing');
  assert(page.includes("setStep('biodata')"), 'fresh direct-url biodata missing');
}
console.log('ALL 20261223 HIP OA / AGE / DUPLICATE TESTS PASS');
