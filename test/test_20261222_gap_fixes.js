/**
 * 22 Dec 2026 gap fixes: hip/knee/wrist location early-exit branching,
 * knee examiner questions clinician-only, layman wording, cervical
 * stiffness/trauma/night-pain + no lumbar crossover, shoulder neck
 * crossover + posture clinician, elbow repeated outer-location gating.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, getAssessmentSummary,
} = require('../src/lib/branching-assessment-engine');

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const allQs = (f) => load(f).conditions.flatMap((c) => c.questions);

function walk(file, chooser, role = 'patient') {
  let state = initializeEngine(load(file), { age: 45, sex: 'male' }, { role });
  const seen = [];
  for (let i = 0; i < 500; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    const answer = chooser(q);
    if (answer === undefined) break;
    state = processAnswer(state, q.id, answer);
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  return { state, seen };
}
const noFirst = (q1, opt) => (q) =>
  q.id === q1 ? opt
    : q.answers.find((a) => a.value === 'No')?.value
      || q.answers.find((a) => /none of these|neither/i.test(a.value))?.value
      || q.answers[0].value;

// --- Location walks: complete, bounded, one location question, no clinician Qs
// Condition rebuild: a non-red (No-first) answer skips the rest of that
// condition, so these walks are short and end with no diagnosis. Exact
// counts pin the skip behaviour per location.
const bounds = {
  'Hip Region.json': ['hip_region_q1', 40, {
    // 23 Dec: 9-question red-flag screen for every hip location.
    'Groin or front of the hip': 13, 'Side of the hip': 15, 'Buttock': 14,
    'Front of the hip with snapping or clicking': 11, 'Deep in the groin': 17,
  }],
  'Knee Region.json': ['knee_region_q1', 40, {
    'Front of the knee (around the kneecap)': 16, 'Below the kneecap': 10,
    'Inner side of the knee': 13, 'Outer side of the knee': 12,
    'Back of the knee': 8, 'Deep inside the knee or all over': 13,
  }],
  'Wrist Region.json': ['wrist_region_q1', 40, {
    'Palm side of wrist/hand': 21, 'Back of hand/wrist': 31,
    'Thumb, index, middle, and thumb-side half of ring finger': 18,
    'Whole hand': 28, 'Thumb side of wrist': 18,
    'Little-finger side of wrist': 23, 'Hollow at base of thumb': 23,
    'Middle of back of wrist': 27,
    'Back of forearm on thumb side, above wrist': 15,
  }],
};
for (const [file, [q1, max, counts]] of Object.entries(bounds)) {
  const opts = allQs(file).find((q) => q.id === q1).answers.map((a) => a.value);
  assert.deepStrictEqual(Object.keys(counts).sort(), [...opts].sort(),
    `${file} location options changed`);
  for (const opt of opts) {
    const { state, seen } = walk(file, noFirst(q1, opt));
    assert(state.isComplete, `${file} ${opt} walk incomplete`);
    assert(!state.temporaryDiagnosis, `${file} ${opt} No-first walk must not diagnose`);
    assert(seen.length <= max, `${file} ${opt} walk ${seen.length} > ${max}`);
    assert.strictEqual(seen.length, counts[opt],
      `${file} ${opt} walk ${seen.length} != ${counts[opt]}`);
    assert(!seen.some((q) => q.clinicianOnly), `${file} ${opt} patient saw clinician Q`);
    const loc = seen.filter((q) => /where (exactly|is the pain|region)/i.test(q.question));
    // Site-refinement questions (tendinopathy/ligament) are allowed;
    // the region location question itself must appear exactly once.
    assert(loc.filter((q) => q.id === q1).length === 1 &&
      loc.every((q) => [q1, 'knee_region_q122', 'knee_region_q48'].includes(q.id)),
      `${file} ${opt} repeated location: ${loc.map((q) => q.id)}`);
    console.log(file, '|', opt, '=>', seen.length);
  }
}
// Knee emergency screens run before location blocks; fracture needs trauma.
{
  const calm = walk('Knee Region.json', noFirst('knee_region_q1', 'Back of the knee'));
  assert(!calm.seen.some((q) => /^knee_region_q(8[5-9]|9\d|10[01])$/.test(q.id)),
    'fracture block shown without trauma');
  assert(calm.seen.some((q) => q.id === 'knee_region_q205'),
    'septic screen not shown without fever');
  assert(calm.seen.some((q) => q.id === 'knee_dvt_q1'),
    'DVT screen not shown');
  const hot = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Back of the knee'
      : q.id === 'knee_general_fever' ? 'Yes'
      : q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value);
  // Septic block is entered on fever (q205 onset, then q206).
  assert(hot.seen.some((q) => q.id === 'knee_region_q205'), 'septic onset missing on fever');
  assert(hot.seen.some((q) => q.id === 'knee_region_q206'), 'septic block missing on fever');
  assert(hot.state.redFlags.length >= 1, 'fever red flag not recorded');
  console.log('knee trauma/fever gating OK');
}
// --- Knee examiner questions clinician-only, surfaced in skipped summary
{
  const clinIds = ['knee_region_q26', 'knee_region_q80', 'knee_region_q81',
    'knee_region_q82', 'knee_region_q83', 'knee_region_q84', 'knee_region_q64',
    'knee_region_q67', 'knee_region_q152', 'knee_region_q153', 'knee_region_q199',
    'knee_region_q223'];
  const m = Object.fromEntries(allQs('Knee Region.json').map((q) => [q.id, q]));
  for (const id of clinIds)
    assert(m[id].clinicianOnly && m[id].patientVisible === false, id + ' not clinician-only');
  // Emergency-first branching: septic/DVT screens, fracture and
  // dislocation are answered negative, then first options confirm
  // Ligament Sprains. Clinician role is asked the ligament examiner
  // questions before the final red; patient role never sees them and
  // they surface in the skipped-clinician summary instead.
  const frontFirst = (q) => {
    if (q.id === 'knee_region_q1') return 'Front of the knee (around the kneecap)';
    if (q.conditionName === 'Inflammatory / Septic Arthritis' ||
        q.conditionName === 'Knee Fractures' ||
        q.conditionName === 'Patellar Dislocation / Subluxation')
      return q.answers.find((a) => a.effects?.optionColor !== 'red')?.value;
    if (q.id === 'knee_dvt_q1') return 'None of these';
    return q.answers[0].value;
  };
  const clin = walk('Knee Region.json', frontFirst, 'clinician');
  assert.strictEqual(clin.seen.length, 17, `clinician front walk ${clin.seen.length} != 17`);
  assert.strictEqual(clin.state.temporaryDiagnosis, 'Ligament Sprains');
  assert(clin.seen.some((q) => q.id === 'knee_region_q51_tenderness'),
    'clinician examiner question not asked in-flow');
  const pat = walk('Knee Region.json', frontFirst);
  assert.strictEqual(pat.seen.length, 15, `patient front walk ${pat.seen.length} != 15`);
  assert.strictEqual(pat.state.temporaryDiagnosis, 'Ligament Sprains');
  assert(!pat.seen.some((q) => q.clinicianOnly), 'patient saw clinician question');
  const skipped = getAssessmentSummary(pat.state).skippedClinicianTests.map((t) => t.id);
  assert(skipped.includes('knee_region_q51_tenderness'),
    'skipped clinician tests missing ligament examiner question');
  assert(skipped.includes('knee_region_q64') && skipped.includes('knee_region_q67'),
    'skipped clinician tests missing OA examiner questions');
  assert(!skipped.includes('knee_region_q26'),
    'PFPS examiner listed after PFPS was skipped');
  assert(!skipped.includes('knee_region_q199'), 'back-of-knee test listed for front pain');
  // Without trauma and with emergency screens negative, first options
  // exit PFPS (hip pain), OA (night pain) and tendinopathy (sitting
  // pain): no diagnosis, muscle block gated out.
  const noTrauma = walk('Knee Region.json', (q) => {
    if (q.id === 'knee_region_q1') return 'Front of the knee (around the kneecap)';
    if (['knee_region_q2', 'knee_general_fever'].includes(q.id)) return 'No';
    if (q.conditionName === 'Inflammatory / Septic Arthritis')
      return q.answers.find((a) => a.effects?.optionColor !== 'red')?.value;
    if (q.id === 'knee_dvt_q1') return 'None of these';
    return q.answers[0].value;
  });
  assert.strictEqual(noTrauma.seen.length, 26,
    `front no-trauma walk ${noTrauma.seen.length} != 26`);
  assert.strictEqual(noTrauma.state.temporaryDiagnosis, null);
  assert(!noTrauma.seen.some((q) => q.id === 'knee_region_q39'),
    'muscle block entered without trauma');
  console.log('knee clinician-only + skipped summary OK');
}
// --- Layman wording, no junk/duplicate options anywhere
{
  const bad = /malleolus|clavicular|insidious|crepitus|crepitation|aggravates the pan|anterior|medial\/lateral|patella alta|genu recurvatum|osteophyte|pes anserinus|popliteal|systemically ill/i;
  for (const f of ['Ankle Region.json', 'Cervical Region.json', 'Elbow Region.json',
    'Hip Region.json', 'Knee Region.json', 'Lumbar Region.json',
    'Shoulder Region.json', 'Wrist Region.json']) {
    for (const q of allQs(f)) {
      assert(q.answers.length >= 2, `${f} ${q.id} <2 answers`);
      const vals = q.answers.map((a) => a.value);
      assert(new Set(vals).size === vals.length, `${f} ${q.id} duplicate options`);
      assert(!vals.some((v) => /^(objective|observation)$/i.test(v)), `${f} ${q.id} junk option`);
      if (!q.clinicianOnly && q.patientVisible !== false) {
        assert(!bad.test(q.question), `${f} ${q.id} clinical wording: ${q.question}`);
        assert(!vals.some((v) => bad.test(v)), `${f} ${q.id} clinical option`);
      }
    }
  }
  console.log('layman wording + options OK');
}
// --- Cervical: trauma/stiffness/night early, no lumbar crossover
{
  const qs = allQs('Cervical Region.json');
  const ids = qs.map((q) => q.id);
  assert(ids.includes('cervical_trauma_q') && !ids.includes('cervical_stiffness_q'));
  assert(ids.indexOf('cervical_trauma_q') === 0, 'trauma not first');
  // Document lower-limb discriminator and back/leg locations are present
  // so back/leg pain diagnoses neither cervical condition.
  assert(ids.includes('cervical_q11') && ids.includes('cervical_q26'));
  console.log('cervical OK');
}
// --- Shoulder: neck / neck-and-shoulder locations route narrowly
// (23 Dec document fidelity; neck-only notes cervical referral, no SIS),
// posture clinician-only.
{
  const qs = allQs('Shoulder Region.json');
  const q1 = qs.find((q) => q.id === 'shoulder_q1');
  assert.deepStrictEqual(q1.answers.map((a) => a.value),
    ['Neck', 'Neck and shoulder region', 'Shoulder', 'Collarbone area']);
  const q13 = qs.find((q) => q.id === 'shoulder_q13');
  assert(q13.clinicianOnly && q13.patientVisible === false, 'posture not clinician-only');
  console.log('shoulder OK');
}
// --- Elbow: outer-location repeats only for outer pain
{
  const inner = walk('Elbow Region.json', noFirst('elbow_q1', 'At the inner part'));
  assert(!inner.seen.some((q) => ['elbow_ra_q4', 'elbow_ra_q5', 'elbow_oa_q5'].includes(q.id)),
    'outer-location question shown for inner pain');
  console.log('elbow repeated location OK');
}
console.log('ALL 20261222 GAP FIX TESTS PASS');
