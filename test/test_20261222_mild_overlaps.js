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
// Condition rebuild: similar questions recur across standalone
// conditions after an earlier condition is skipped; only a repeat
// within the same condition is a duplicate.
const dupTexts = (seen) => {
  const m = new Map(); const d = [];
  for (const q of seen) {
    const k = q.conditionName + '|' + q.question.toLowerCase().trim();
    if (m.has(k)) d.push(`${m.get(k)}+${q.id}`);
    else m.set(k, q.id);
  }
  return d;
};

// Hip first-option walks: OA skipped at its fall/injury question
// (red answer is No), then FAI entered; no hip condition diagnoses on
// first options alone. Counts pin the condition-skip behaviour.
{
  const groin = walk('Hip Region.json', at('hip_region_q1', 'Groin or front of the hip'));
  assert.strictEqual(groin.seen.length, 17, `hip groin ${groin.seen.length}`);
  assert(!groin.state.temporaryDiagnosis, 'hip groin first-option walk must not diagnose');
  assert(!groin.seen.some((q) => ['hip_region_q14', 'hip_region_q15'].includes(q.id)),
    'OA tail asked after OA was skipped');
  assert(groin.seen.some((q) => q.id === 'hip_region_q48'),
    'FAI block not entered after OA skip');
  assert.deepStrictEqual(
    byId('Hip Region.json').hip_region_q5.answers.map((a) => a.value),
    ['Walking, weight-bearing, stairs', 'Rest']);
  for (const [opt, n] of [['Side of the hip', 12], ['Buttock', 20],
    ['Deep in the groin', 22], ['Front of the hip with snapping or clicking', 9]]) {
    const w = walk('Hip Region.json', at('hip_region_q1', opt));
    assert(w.state.isComplete && w.seen.length === n, `hip ${opt} ${w.seen.length}!=${n}`);
    assert(!w.state.temporaryDiagnosis, `hip ${opt} first-option walk must not diagnose`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `hip ${opt} duplicates`);
  }
  console.log('hip OK');
}

// Knee front first-option (trauma+fever Yes): PFPS skipped at night
// pain, Muscle Strains confirms on its red answers (soft-age red
// branching) and stops the walk at 16; ligament/OA/septic/fracture
// blocks are never entered.
{
  const w = walk('Knee Region.json',
    at('knee_region_q1', 'Front of the knee (around the kneecap)'));
  assert.strictEqual(w.seen.length, 16, `knee front ${w.seen.length}`);
  assert.strictEqual(w.state.temporaryDiagnosis, 'Muscle Strains');
  const ids = w.seen.map((q) => q.id);
  assert(ids.includes('knee_region_q39') && ids.includes('knee_region_q44'),
    'muscle block not entered/confirmed on front path');
  assert(!ids.includes('knee_region_q45'), 'ligament block entered after muscle diagnosis');
  assert(!ids.includes('knee_region_q52'), 'OA block entered after muscle diagnosis');
  assert(!ids.includes('knee_region_q218'), 'septic warmth asked on front path');
  assert(!ids.includes('knee_region_q100'), 'fracture restriction asked on front path');
  assert(!ids.includes('knee_region_q219'), 'septic redness asked on front path');
  assert.strictEqual(byId('Knee Region.json').knee_region_q12.question,
    'Have you injured this knee before?');
  console.log('knee OK');
}

// Wrist first-option walks diagnose the location-matched condition
// and stop; later condition blocks are not entered.
{
  const palm = walk('Wrist Region.json', at('wrist_region_q1', 'Palm side of wrist/hand'));
  assert.strictEqual(palm.seen.length, 11, `wrist palm ${palm.seen.length}`);
  assert.strictEqual(palm.state.temporaryDiagnosis, 'Carpal Tunnel Syndrome');
  assert(!palm.seen.some((q) =>
    ['wrist_radiate_arm_q', 'wrist_region_q5'].includes(q.id)));
  for (const [opt, n, diag] of [
    ['Back of hand/wrist', 9, 'Wrist Sprain'],
    ['Whole hand', 11, 'Carpal Tunnel Syndrome'],
    ['Thumb side of wrist', 7, "De Quervain's Tenosynovitis"],
    ['Little-finger side of wrist', 9, 'Wrist Sprain']]) {
    const w = walk('Wrist Region.json', at('wrist_region_q1', opt));
    assert(w.state.isComplete && w.seen.length === n, `wrist ${opt} ${w.seen.length}!=${n}`);
    assert.strictEqual(w.state.temporaryDiagnosis, diag, `wrist ${opt} diagnosis`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `wrist ${opt} duplicates`);
  }
  console.log('wrist OK');
}

// Cervical: numbness merged, neither option, clinician tests + triggers
{
  const cervicalDoc = (q) => ({
    cervical_trauma_q: 'No', cervical_q1: 'Neck', cervical_q2: 'Sudden',
    cervical_q4: 'Yes', cervical_q5: 'Bending your neck forward',
    cervical_q6: 'Tilting your head back', cervical_q7: 'Yes',
    cervical_q8: 'Yes', cervical_q9: 'Yes', cervical_q10: 'No',
    cervical_q11: 'No', cervical_q12: 'No', cervical_q13: 'Yes',
    cervical_q14: 'Yes',
  }[q.id] || q.answers[0].value);
  const p = walk('Cervical Region.json', cervicalDoc);
  assert.strictEqual(p.seen.length, 14, `cervical patient ${p.seen.length}`);
  assert.strictEqual(p.state.temporaryDiagnosis, 'Cervical Disc Herniation');
  assert(!p.seen.some((q) => q.clinicianOnly), 'patient saw clinician cervical test');
  for (const id of ['cervical_q5', 'cervical_q6'])
    assert(byId('Cervical Region.json')[id].answers
      .some((a) => a.value === 'Neither movement'), `${id} neither missing`);
  const c = walk('Cervical Region.json', (q) => q.clinicianOnly ? q.answers.at(-1).value : cervicalDoc(q), 'clinician');
  const ids = c.seen.map((q) => q.id);
  for (const id of ['cervical_clin_spurling', 'cervical_clin_distraction',
    'cervical_clin_rotation', 'cervical_clin_myelopathy'])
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
  assert.strictEqual(sh.state.temporaryDiagnosis, 'Shoulder Impingement Syndrome');
  assert.strictEqual(cb.seen.length, 12, `collarbone ${cb.seen.length}`);
  assert.strictEqual(cb.state.temporaryDiagnosis, 'Clavicle Fracture');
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
  assert.strictEqual(w.seen.length, 12, `ankle ${w.seen.length}`);
  assert.strictEqual(w.state.temporaryDiagnosis, 'Achilles Tendon Rupture');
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
