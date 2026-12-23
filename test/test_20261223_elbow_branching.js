/**
 * 23 Dec 2026 elbow branching fix.
 * Document: general red path gradual + tingling No + aggravating Yes
 * probes tendinopathies; sudden links to avulsion; tingling prioritises
 * ulnar; all doc-red answers define a condition, any non-red skips it;
 * medial positive rules out ulnar, olecranon positive rules out RA.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
  collectSkippedClinicianTests, plainSkippedTestLabel,
} = require('../src/lib/branching-assessment-engine');

const rules = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', 'Elbow Region.json'), 'utf8'));

function walk(answers, fallback = 'Yes', biodata = { age: 65, sex: 'male' }) {
  let state = initializeEngine(rules, biodata);
  const seen = [];
  for (let i = 0; i < 200; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    let answer = answers[q.id];
    if (!answer) {
      answer =
        q.answers.find((a) => a.value === fallback)?.value ||
        q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
        q.answers[0].value;
    }
    state = processAnswer(state, q.id, answer);
    assert.strictEqual(state.pendingRedFlag, null, 'red flag shown to patient');
  }
  assert(state.isComplete, 'walk did not complete');
  assert(!seen.some((q) => q.clinicianOnly), 'clinician question leaked to patient');
  return { state, seen, ids: seen.map((q) => q.id) };
}

const general = (over = {}) => ({
  elbow_q1: 'On the outer part',
  elbow_q2: 'No',
  elbow_q3: 'Gradual',
  elbow_q4: 'No',
  elbow_q5a: 'Yes', elbow_q5b: 'Yes', elbow_q5c: 'Yes', elbow_q5d: 'Yes',
  ...over,
});
const noAgg = {
  elbow_q5a: 'No', elbow_q5b: 'No', elbow_q5c: 'No', elbow_q5d: 'No',
};

// General routing: gradual + no tingling + aggravating yes -> lateral.
{
  const w = walk(general());
  assert.strictEqual(w.ids[8], 'elbow_lat_q1');
  assert.strictEqual(w.state.temporaryDiagnosis, 'Lateral Elbow Tendinopathy');
}
// Aggravating all No skips tendinopathy probing.
{
  const w = walk(general(noAgg), 'No');
  assert(!w.ids.some((id) => id.startsWith('elbow_lat_')), 'lateral probed despite aggravating No');
  assert.strictEqual(w.ids[8], 'elbow_ra_q1');
  const inner = walk(general({ elbow_q1: 'At the inner part', ...noAgg }), 'No');
  assert(!inner.ids.some((id) => id.startsWith('elbow_med_')), 'medial probed despite aggravating No');
}
// One aggravator Yes is enough to probe (doc Q6 yes).
{
  const w = walk(general({ elbow_q5b: 'No', elbow_q5c: 'No', elbow_q5d: 'No' }));
  assert.strictEqual(w.ids[8], 'elbow_lat_q1');
}
// Sudden routes to avulsion first at any sub-location, even with
// tingling Yes and aggravators No.
for (const loc of ['On the outer part', 'At the inner part', 'In the front', 'At the back']) {
  const w = walk(general({
    elbow_q1: loc, elbow_q2: 'Yes', elbow_q3: 'Sudden', elbow_q4: 'Yes', ...noAgg,
  }));
  assert.strictEqual(w.ids[8], 'elbow_av_q1', `${loc} sudden did not route to avulsion`);
  assert.strictEqual(w.state.temporaryDiagnosis, 'Avulsion of the Distal Biceps Tendon');
}
// Gradual front routes to distal biceps tendinopathy, not avulsion.
{
  const w = walk(general({ elbow_q1: 'In the front' }));
  assert.strictEqual(w.ids[8], 'elbow_dbt_q1');
  assert.strictEqual(w.state.temporaryDiagnosis, 'Distal Biceps Tendinopathy');
  // Sudden front: avulsion first, distal only after avulsion fails.
  const s = walk(general({ elbow_q1: 'In the front', elbow_q3: 'Sudden', elbow_av_q1: 'No' }));
  assert.deepStrictEqual(s.ids.slice(8), ['elbow_av_q1', 'elbow_dbt_q1']);
  assert.strictEqual(s.state.temporaryDiagnosis, 'Distal Biceps Tendinopathy');
}
// Tingling Yes prioritises ulnar before medial; sensory-only still
// diagnoses ulnar after hand weakness is asked.
{
  const w = walk(general({
    elbow_q1: 'At the inner part', elbow_q4: 'Yes', elbow_uln_q2: 'No',
  }));
  assert.deepStrictEqual(w.ids.slice(8), ['elbow_uln_q1', 'elbow_uln_q2']);
  assert.strictEqual(w.state.temporaryDiagnosis, 'Ulnar Nerve Entrapment');
  // Tingling No does not probe ulnar before medial.
  const n = walk(general({ elbow_q1: 'At the inner part', elbow_uln_q1: 'No' }));
  assert.strictEqual(n.ids[8], 'elbow_med_q1');
}
// Medial all-red defers to ulnar rule-out.
{
  const ruledOut = walk(general({ elbow_q1: 'At the inner part', elbow_uln_q1: 'No' }));
  assert.strictEqual(ruledOut.ids.at(-1), 'elbow_uln_q1');
  assert.strictEqual(ruledOut.state.temporaryDiagnosis, 'Medial Epicondylitis');
  const ulnar = walk(general({
    elbow_q1: 'At the inner part', elbow_uln_q2: 'No',
  }));
  assert.deepStrictEqual(ulnar.ids.slice(-2), ['elbow_uln_q1', 'elbow_uln_q2']);
  assert.strictEqual(ulnar.state.temporaryDiagnosis, 'Ulnar Nerve Entrapment');
  // Medial failure still probes ulnar.
  const failed = walk(general({
    elbow_q1: 'At the inner part', elbow_med_q1: 'No', elbow_uln_q2: 'Yes',
  }));
  assert.deepStrictEqual(failed.ids.slice(8), ['elbow_med_q1', 'elbow_uln_q1', 'elbow_uln_q2']);
  assert.strictEqual(failed.state.temporaryDiagnosis, 'Ulnar Nerve Entrapment');
}
// Olecranon Yes/Yes defers to RA rule-out.
{
  const ruledOut = walk(general({ elbow_q1: 'At the back', elbow_ra_q2: 'No' }));
  assert.deepStrictEqual(ruledOut.ids.slice(8),
    ['elbow_ob_q1', 'elbow_ob_q2', 'elbow_ra_q1', 'elbow_ra_q2']);
  assert.strictEqual(ruledOut.state.temporaryDiagnosis, 'Olecranon Bursitis');
  const ra = walk(general({ elbow_q1: 'At the back' }));
  assert.strictEqual(ra.state.temporaryDiagnosis, 'Rheumatoid Arthritis');
}
// Every condition: first non-red and a later mixed non-red skip the rest
// of that condition.
const conditionCases = [
  // [general overrides, condition prefix, first question, later flip]
  [{}, 'elbow_lat_', 'elbow_lat_q1', { elbow_lat_q1_level: 'Low' }],
  [{ elbow_q1: 'At the inner part' }, 'elbow_med_', 'elbow_med_q1', { elbow_med_q3: 'No' }],
  [{ elbow_q1: 'At the inner part', elbow_q4: 'Yes' }, 'elbow_uln_', 'elbow_uln_q1', null],
  [{ elbow_q3: 'Sudden' }, 'elbow_av_', 'elbow_av_q1', { elbow_av_q3: 'No' }],
  [{ elbow_q1: 'In the front' }, 'elbow_dbt_', 'elbow_dbt_q1', null],
  [{ elbow_q1: 'At the back' }, 'elbow_ob_', 'elbow_ob_q1', { elbow_ob_q2: 'No' }],
  [{ ...noAgg }, 'elbow_ra_', 'elbow_ra_q1', { elbow_ra_q3: 'No' }],
  [{ ...noAgg, elbow_ra_q1: 'No' }, 'elbow_oa_', 'elbow_oa_q1', { elbow_oa_q4: 'No' }],
];
for (const [over, prefix, firstId, flip] of conditionCases) {
  const firstNo = walk(general({ ...over, [firstId]: 'No' }), 'No');
  const firstIdx = firstNo.ids.indexOf(firstId);
  assert(firstIdx >= 0, `${firstId} never asked`);
  assert(!firstNo.ids.slice(firstIdx + 1).some((id) => id.startsWith(prefix)),
    `${prefix} continued after first No`);
  if (flip) {
    const flipId = Object.keys(flip)[0];
    const mixed = walk(general({ ...over, ...flip }), 'No');
    // Answer Yes/red inside the target until the flip, No elsewhere:
    // rebuild with a chooser-like answer map is complex, so instead walk
    // all-Yes with only the flip non-red and confirm no later target
    // question follows the flip.
    const allYesFlip = walk(general({ ...over, ...flip }), 'Yes');
    const flipIdx = allYesFlip.ids.indexOf(flipId);
    assert(flipIdx >= 0, `${flipId} never asked`);
    assert(!allYesFlip.ids.slice(flipIdx + 1).some((id) => id.startsWith(prefix)),
      `${prefix} continued after mixed non-red ${flipId}`);
    assert(mixed.state.isComplete);
  }
}
// RA and OA all-red diagnose in document order.
{
  const ra = walk(general(noAgg));
  assert.deepStrictEqual(ra.ids.slice(8),
    ['elbow_ra_q1', 'elbow_ra_q2', 'elbow_ra_q3', 'elbow_ra_q4', 'elbow_ra_q5']);
  assert.strictEqual(ra.state.temporaryDiagnosis, 'Rheumatoid Arthritis');
  const oa = walk(general({ ...noAgg, elbow_ra_q1: 'No' }));
  assert.deepStrictEqual(oa.ids.slice(8), [
    'elbow_ra_q1', 'elbow_oa_q1', 'elbow_oa_q2', 'elbow_oa_q3',
    'elbow_oa_q4', 'elbow_oa_q5', 'elbow_oa_q6', 'elbow_oa_q7',
  ]);
  assert.strictEqual(oa.state.temporaryDiagnosis, 'Osteoarthritis');
}
// Age bands are soft: young patient still probed.
{
  const young = walk(general(), 'Yes', { age: 25, sex: 'female' });
  assert.strictEqual(young.state.temporaryDiagnosis, 'Lateral Elbow Tendinopathy');
  assert(!young.state.entryGatedConditions.includes('Lateral Elbow Tendinopathy'));
}
// Skipped clinician checks: no walk/stand label from "resistance".
{
  assert.notStrictEqual(
    plainSkippedTestLabel({ id: 'elbow_lat_test3', question: "Mill's sign: forced palmar flexion against resistance" }),
    'watching how you walk and stand');
  const w = walk(general());
  const labels = collectSkippedClinicianTests(w.state).map((t) => t.patientLabel);
  assert(!labels.includes('watching how you walk and stand'),
    `walk/stand label leaked into elbow summary: ${labels}`);
}
console.log('ALL 20261223 ELBOW BRANCHING TESTS PASS');
