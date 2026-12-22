/**
 * 22 Dec 2026 mild overlaps hip/knee/wrist/cervical/shoulder/ankle,
 * cervical myelopathy/stenosis/Spurling clinician, shoulder
 * collarbone/tingling, general-features clinician exam.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
  collectSkippedClinicianTests,
} = require('../src/lib/branching-assessment-engine');
const load = (f) => JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const allQs = (f) => load(f).conditions.flatMap((c) => c.questions);
const byId = (f) => Object.fromEntries(allQs(f).map((q) => [q.id, q]));

function walk(file, chooser, role = 'patient') {
  let state = initializeEngine(load(file), { age: 45, sex: 'male' }, { role });
  const seen = [];
  for (let i = 0; i < 600; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    state = processAnswer(state, q.id, chooser(q));
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  return { state, seen };
}
const first = (q) => q.answers[0].value;
const noFirst = (q) => q.answers.find((a) => a.value === 'No')?.value || first(q);
const at = (q1, opt, extra = {}) => (q) =>
  q.id === q1 ? opt : extra[q.id] !== undefined ? extra[q.id] : first(q);
const dupTexts = (seen) => {
  const m = new Map(); const d = [];
  for (const q of seen) {
    const k = q.question.toLowerCase().trim();
    if (m.has(k)) d.push(`${m.get(k)}+${q.id}`);
    else m.set(k, q.id);
  }
  return d;
};

// Hip: groin 25 -> 23, side/buttock/deep block repeats suppressed
{
  const groin = walk('Hip Region.json', at('hip_region_q1', 'Groin or front of the hip'));
  assert.strictEqual(groin.seen.length, 23, `hip groin ${groin.seen.length}`);
  assert(!groin.seen.some((q) => ['hip_region_q14', 'hip_region_q15'].includes(q.id)));
  assert(byId('Hip Region.json').hip_region_q5.answers
    .some((a) => a.value === 'Standing for long periods'));
  for (const [opt, n] of [['Side of the hip', 14], ['Buttock', 26],
    ['Deep in the groin', 17], ['Front of the hip with snapping or clicking', 9]]) {
    const w = walk('Hip Region.json', at('hip_region_q1', opt));
    assert(w.state.isComplete && w.seen.length === n, `hip ${opt} ${w.seen.length}!=${n}`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `hip ${opt} duplicates`);
  }
  console.log('hip OK');
}

// Knee: front 47 -> 45, clarified timing, warmth/restriction suppressed
{
  const w = walk('Knee Region.json',
    at('knee_region_q1', 'Front of the knee (around the kneecap)'));
  assert.strictEqual(w.seen.length, 45, `knee front ${w.seen.length}`);
  const ids = w.seen.map((q) => q.id);
  assert(!ids.includes('knee_region_q218'), 'warmth re-asked after hot knee');
  assert(!ids.includes('knee_region_q100'), 'restriction re-asked after straightening');
  assert(ids.includes('knee_region_q219'), 'redness lost');
  assert.strictEqual(byId('Knee Region.json').knee_region_q12.question,
    'Have you injured this knee before?');
  console.log('knee OK');
}

// Wrist: palm 20 -> 18, radiate/night merged, later blocks suppressed
{
  const palm = walk('Wrist Region.json', at('wrist_region_q1', 'Palm side of wrist/hand'));
  assert.strictEqual(palm.seen.length, 18, `wrist palm ${palm.seen.length}`);
  assert(!palm.seen.some((q) =>
    ['wrist_radiate_arm_q', 'wrist_region_q5'].includes(q.id)));
  for (const [opt, n] of [['Back of hand/wrist', 20], ['Whole hand', 18],
    ['Thumb side of wrist', 8], ['Little-finger side of wrist', 11]]) {
    const w = walk('Wrist Region.json', at('wrist_region_q1', opt));
    assert(w.state.isComplete && w.seen.length === n, `wrist ${opt} ${w.seen.length}!=${n}`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `wrist ${opt} duplicates`);
  }
  console.log('wrist OK');
}

// Cervical: numbness merged, neither option, clinician tests + triggers
{
  const p = walk('Cervical Region.json', first);
  assert.strictEqual(p.seen.length, 12, `cervical patient ${p.seen.length}`);
  assert(!p.seen.some((q) => q.clinicianOnly), 'patient saw clinician cervical test');
  for (const id of ['cervical_q5', 'cervical_q6'])
    assert(byId('Cervical Region.json')[id].answers
      .some((a) => a.value === 'Neither movement'), `${id} neither missing`);
  const c = walk('Cervical Region.json', first, 'clinician');
  const ids = c.seen.map((q) => q.id);
  for (const id of ['cervical_clin_spurling', 'cervical_clin_distraction',
    'cervical_clin_rotation', 'cervical_clin_myelopathy', 'cervical_clin_stenosis'])
    assert(ids.includes(id), `clinician missing ${id}`);
  // Trigger prompts hidden when cough/restriction not Yes.
  const m = byId('Cervical Region.json');
  assert.deepStrictEqual(m.cervical_clin_myelopathy.dependsOn,
    { questionId: 'cervical_q9', values: ['Yes'] });
  assert.deepStrictEqual(m.cervical_clin_stenosis.dependsOn,
    { questionId: 'cervical_q10', values: ['Yes'] });
  console.log('cervical OK');
}

// Shoulder: collarbone path shorter, tingling -> Spurling clinician
{
  const sh = walk('Shoulder Region.json', at('shoulder_q1', 'Shoulder'));
  const cb = walk('Shoulder Region.json', at('shoulder_q1', 'Collarbone area'));
  assert.strictEqual(sh.seen.length, 13, `shoulder ${sh.seen.length}`);
  assert.strictEqual(cb.seen.length, 11, `collarbone ${cb.seen.length}`);
  assert(!cb.seen.some((q) => ['shoulder_q17', 'shoulder_q21',
    'shoulder_q22', 'shoulder_q23', 'shoulder_q19'].includes(q.id)),
    'impingement block on collarbone path');
  assert(cb.seen.some((q) => q.id === 'shoulder_q14'), 'deformity lost on collarbone');
  assert(!sh.seen.some((q) => q.id === 'shoulder_q14'), 'deformity on shoulder path');
  const clin = walk('Shoulder Region.json',
    at('shoulder_q1', 'Collarbone area', { shoulder_q4: 'Yes' }), 'clinician');
  assert(clin.seen.some((q) => q.id === 'shoulder_clin_spurling'),
    'tingling Spurling missing');
  assert(clin.seen.some((q) => q.id === 'shoulder_clin_collarbone'),
    'collarbone clinician check missing');
  console.log('shoulder OK');
}

// Ankle: stiffness duplicate gone, plain history
{
  const w = walk('Ankle Region.json', first);
  assert.strictEqual(w.seen.length, 8, `ankle ${w.seen.length}`);
  assert(!/malunited|avascular/i.test(
    byId('Ankle Region.json').ankle_q70.question), 'clinical ankle history remains');
  console.log('ankle OK');
}

// General features: clinician gate per region, patient never sees it,
// general exam not in patient skipped-tests list.
for (const f of ['Ankle Region.json', 'Cervical Region.json', 'Elbow Region.json',
  'Hip Region.json', 'Knee Region.json', 'Lumbar Region.json',
  'Shoulder Region.json', 'Wrist Region.json']) {
  const gate = allQs(f).find((q) => q.id.endsWith('_general_exam_gate'));
  assert(gate && gate.clinicianOnly && gate.patientVisible === false,
    `${f} general gate missing/not clinician-only`);
  const general = allQs(f).filter((q) => /_general_(exam|qvas|muscle|rom|myotome|dermatome)/.test(q.id));
  assert(general.length >= 4, `${f} general exam too small`);
  assert(general.every((q) => q.clinicianOnly), `${f} general not clinician-only`);
  assert(general.some((q) => q.id.endsWith('_general_qvas')), `${f} QVAS missing`);
  assert(general.some((q) => q.id.endsWith('_general_myotome')), `${f} myotome missing`);
  assert(general.some((q) => q.id.endsWith('_general_dermatome')), `${f} dermatome missing`);
  const p = walk(f, first);
  assert(p.state.isComplete, `${f} patient incomplete`);
  assert(!p.seen.some((q) => /_general_(exam|qvas|muscle|rom|myotome|dermatome)/.test(q.id)), `${f} patient saw general exam`);
  assert(!collectSkippedClinicianTests(p.state)
    .some((q) => /_general_(exam|qvas|muscle|rom|myotome|dermatome)/.test(q.id)), `${f} general exam in skipped list`);
  const c = walk(f, (q) => q.id === gate.id ? 'Yes' : noFirst(q), 'clinician');
  assert(c.state.isComplete, `${f} clinician incomplete`);
  assert(c.seen.some((q) => q.id.endsWith('_general_qvas')),
    `${f} clinician QVAS not reached`);
  assert.deepStrictEqual(dupTexts(p.seen), [], `${f} patient duplicates`);
  console.log(f, 'patient', p.seen.length, 'general clinician OK');
}
console.log('ALL 20261222 MILD-OVERLAP TESTS PASS');
