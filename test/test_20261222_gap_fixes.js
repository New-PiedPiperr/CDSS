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
  q.id === q1 ? opt : q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value;

// --- Location walks: complete, bounded, one location question, no clinician Qs
const bounds = {
  'Hip Region.json': ['hip_region_q1', 40],
  'Knee Region.json': ['knee_region_q1', 40],
  'Wrist Region.json': ['wrist_region_q1', 30],
};
for (const [file, [q1, max]] of Object.entries(bounds)) {
  const opts = allQs(file).find((q) => q.id === q1).answers.map((a) => a.value);
  for (const opt of opts) {
    const { state, seen } = walk(file, noFirst(q1, opt));
    assert(state.isComplete, `${file} ${opt} walk incomplete`);
    assert(seen.length <= max, `${file} ${opt} walk ${seen.length} > ${max}`);
    assert(seen.length >= 5, `${file} ${opt} walk too short: ${seen.length}`);
    assert(!seen.some((q) => q.clinicianOnly), `${file} ${opt} patient saw clinician Q`);
    const loc = seen.filter((q) => /where (exactly|is the pain|region)/i.test(q.question));
    assert(loc.length === 1 && loc[0].id === q1,
      `${file} ${opt} repeated location: ${loc.map((q) => q.id)}`);
    console.log(file, '|', opt, '=>', seen.length);
  }
}
// Knee mechanism blocks only on trauma/fever Yes.
{
  const calm = walk('Knee Region.json', noFirst('knee_region_q1', 'Back of the knee'));
  assert(!calm.seen.some((q) => /^knee_region_q(8[5-9]|9\d|10[01])$/.test(q.id)),
    'fracture block shown without trauma');
  assert(!calm.seen.some((q) => /^knee_region_q2(0[5-9]|1\d|2[0-6])$/.test(q.id)),
    'septic block shown without fever');
  const hot = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Back of the knee'
      : q.id === 'knee_general_fever' ? 'Yes'
      : q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value);
  // q205 onset is suppressed when back-block onset q187 was asked
  // (near-duplicate fix); septic block itself starts at q206.
  assert(hot.seen.some((q) => q.id === 'knee_region_q206'), 'septic block missing on fever');
  assert(hot.state.redFlags.length >= 1, 'fever red flag not recorded');
  console.log('knee trauma/fever gating OK');
}
// --- Knee examiner questions clinician-only; clinician still sees them
{
  const clinIds = ['knee_region_q26', 'knee_region_q80', 'knee_region_q81',
    'knee_region_q82', 'knee_region_q83', 'knee_region_q84', 'knee_region_q64',
    'knee_region_q67', 'knee_region_q152', 'knee_region_q153', 'knee_region_q199',
    'knee_region_q223'];
  const m = Object.fromEntries(allQs('Knee Region.json').map((q) => [q.id, q]));
  for (const id of clinIds)
    assert(m[id].clinicianOnly && m[id].patientVisible === false, id + ' not clinician-only');
  const clin = walk('Knee Region.json',
    noFirst('knee_region_q1', 'Front of the knee (around the kneecap)'), 'clinician');
  assert(clin.seen.some((q) => q.clinicianOnly), 'clinician sees no examiner questions');
  const pat = walk('Knee Region.json',
    noFirst('knee_region_q1', 'Front of the knee (around the kneecap)'));
  const skipped = getAssessmentSummary(pat.state).skippedClinicianTests.map((t) => t.id);
  assert(skipped.includes('knee_region_q26'), 'skipped clinician tests missing PFPS alignment');
  assert(!skipped.includes('knee_region_q199'), 'back-of-knee test listed for front pain');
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
  assert(ids.includes('cervical_trauma_q') && ids.includes('cervical_stiffness_q'));
  assert(ids.indexOf('cervical_q8') < 6 && ids.indexOf('cervical_q12') < 6,
    'stiffness/night pain not early');
  assert(!qs.some((q) => /lower back|buttocks/i.test(q.question)), 'lumbar crossover remains');
  assert(!qs.some((q) => q.answers.some((a) => /back-buttocks|^leg$/i.test(a.value))),
    'lumbar crossover option remains');
  console.log('cervical OK');
}
// --- Shoulder: no neck crossover, posture clinician-only
{
  const qs = allQs('Shoulder Region.json');
  assert(!qs.some((q) => q.answers.some((a) => /^neck/i.test(a.value))), 'neck option remains');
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
