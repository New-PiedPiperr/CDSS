/**
 * 22 Dec 2026 knee near-duplicate fixes, updated for the condition
 * rebuild: each condition is standalone, a non-red answer skips the rest
 * of that condition, and location/trauma/fever gate which conditions are
 * entered at all. Similar questions in different conditions are therefore
 * asked again only when the earlier condition was skipped, never twice
 * within one condition.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, dependsOnSatisfied,
} = require('../src/lib/branching-assessment-engine');
const data = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', 'Knee Region.json'), 'utf8'));
const FRONT = 'Front of the knee (around the kneecap)';

function walk(loc, trauma, fever, extra = {}) {
  let state = initializeEngine(data, { age: 45, sex: 'male' }, { role: 'patient' });
  const seen = [];
  for (let i = 0; i < 500; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    let a = q.answers[0].value;
    // Emergency screens answered negative so downstream branching is pinned.
    if (q.conditionName === 'Inflammatory / Septic Arthritis')
      a = q.answers.find((x) => x.effects?.optionColor !== 'red').value;
    if (q.id === 'knee_dvt_q1') a = 'None of these';
    if (q.id === 'knee_region_q1') a = loc;
    if (q.id === 'knee_region_q2') a = trauma;
    if (q.id === 'knee_general_fever') a = fever;
    if (extra[q.id] !== undefined) a = extra[q.id];
    state = processAnswer(state, q.id, a);
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  return { state, seen, ids: seen.map((q) => q.id) };
}

// --- Engine: exclude rule with unanswered parent passes, positive fails
{
  const rule = { questionId: 'p', values: ['Yes', 'No'], exclude: true };
  assert(dependsOnSatisfied([], rule), 'exclude + unanswered must pass');
  assert(!dependsOnSatisfied([{ questionId: 'p', answer: 'Yes' }], rule));
  assert(dependsOnSatisfied([{ questionId: 'p', answer: 'Maybe' }], rule));
  assert(!dependsOnSatisfied([], { questionId: 'p', values: ['Yes'] }),
    'positive + unanswered must fail');
  console.log('exclude-unanswered OK');
}

// --- Front trauma+fever (first options, emergency screens negative):
// fracture confirms on its red answers before PFPS/muscle/ligament.
{
  const { state, seen, ids } = walk(FRONT, 'Yes', 'Yes');
  assert(state.isComplete, 'front walk incomplete');
  assert.strictEqual(seen.length, 15, `front walk ${seen.length} != 15`);
  assert.strictEqual(state.temporaryDiagnosis, 'Knee Fractures',
    'front first-option walk must diagnose Knee Fractures');
  for (const id of ['knee_region_q3', 'knee_region_q11', 'knee_region_q29',
    'knee_region_q39', 'knee_region_q45', 'knee_region_q52',
    'knee_region_q68'])
    assert(!ids.includes(id), `${id} asked after fracture confirmed`);
  for (const id of ['knee_region_q205', 'knee_dvt_q1', 'knee_region_q85',
    'knee_region_q100'])
    assert(ids.includes(id), `${id} wrongly suppressed on front path`);
  const all = data.conditions.flatMap((c) => c.questions);
  assert(all.find((q) => q.id === 'knee_region_q47')
    .question.includes('pop, snap or crack'), 'pop/snap/crack not merged');
  assert(all.find((q) => q.id === 'knee_region_q10')
    .question.includes('pain at night'), 'night/sleep not merged');
  console.log('front trauma+fever OK, walk', seen.length);
}

// --- Every location/combo completes and diagnoses, counts and
// diagnoses pinned per combo (trauma Yes/No x fever Yes/No).
// With trauma, fracture confirms on its red first options and stops
// the walk early; without trauma, location conditions are probed.
// Fever alone does not change the first-option path because the
// septic screen is answered negative in this helper.
{
  const after = {
    [FRONT]: [15, 15, 26, 26],
    'Below the kneecap': [15, 15, 19, 19],
    'Inner side of the knee': [15, 15, 33, 33],
    'Outer side of the knee': [15, 15, 29, 29],
    'Back of the knee': [15, 15, 18, 18],
    'Deep inside the knee or all over': [15, 15, 32, 32],
  };
  const diagnoses = {
    [FRONT]: ['Knee Fractures', 'Knee Fractures', null, null],
    'Below the kneecap': ['Knee Fractures', 'Knee Fractures', null, null],
    'Inner side of the knee': ['Knee Fractures', 'Knee Fractures',
      'Pes Anserine Bursitis', 'Pes Anserine Bursitis'],
    'Outer side of the knee': ['Knee Fractures', 'Knee Fractures',
      'Iliotibial Band Syndrome', 'Iliotibial Band Syndrome'],
    'Back of the knee': ['Knee Fractures', 'Knee Fractures',
      'Baker\u2019s Cyst', 'Baker\u2019s Cyst'],
    'Deep inside the knee or all over': ['Knee Fractures', 'Knee Fractures',
      'Osteochondritis Dissecans', 'Osteochondritis Dissecans'],
  };
  for (const [loc, counts] of Object.entries(after)) {
    let i = 0;
    for (const trauma of ['Yes', 'No']) for (const fever of ['Yes', 'No']) {
      const { state, seen } = walk(loc, trauma, fever);
      assert(state.isComplete, `${loc} ${trauma}/${fever} incomplete`);
      assert.strictEqual(seen.length, counts[i],
        `${loc} ${trauma}/${fever} ${seen.length} != ${counts[i]}`);
      assert.strictEqual(state.temporaryDiagnosis, diagnoses[loc][i],
        `${loc} ${trauma}/${fever} diagnosed ${state.temporaryDiagnosis}`);
      i++;
    }
    console.log(loc, 'walks', counts.join('/'));
  }
}

// --- Condition entry/skip behaviour on other paths
{
  // Below/back without trauma go straight to their location conditions.
  assert(walk('Below the kneecap', 'No', 'No').ids
    .includes('knee_region_q52'), 'below-kneecap OA block lost without trauma');
  const back = walk('Back of the knee', 'No', 'No');
  assert(back.ids.includes('knee_region_q185'), 'back Baker block lost without trauma');
  assert.strictEqual(back.state.temporaryDiagnosis, 'Baker\u2019s Cyst');
  // Inner with fever (no trauma) still enters meniscus first, then
  // diagnoses OA; the septic block is gated to back-of-knee/fever
  // paths, not inner.
  const innerFever = walk('Inner side of the knee', 'No', 'Yes');
  assert.strictEqual(innerFever.seen.length, 33,
    `inner no-trauma/fever walk ${innerFever.seen.length} != 33`);
  assert.strictEqual(innerFever.state.temporaryDiagnosis, 'Pes Anserine Bursitis');
  assert(innerFever.ids.includes('knee_region_q29'), 'inner meniscus block lost');
  assert(innerFever.ids.includes('knee_region_q205'),
    'septic screen not entered for inner knee');
  // Fracture pre-empts ligament/muscle on a trauma first-option walk.
  const direct = walk(FRONT, 'Yes', 'No',
    { knee_region_q39: 'Gradual', knee_region_q45: 'Direct blow / contact' });
  assert(!direct.ids.includes('knee_region_q45'),
    'ligament entered after fracture confirmed');
  assert.strictEqual(direct.seen.length, 15,
    `fracture walk ${direct.seen.length} != 15`);
  assert.strictEqual(direct.state.temporaryDiagnosis, 'Knee Fractures');
  const inner = walk('Inner side of the knee', 'Yes', 'Yes').ids;
  for (const id of ['knee_region_q68',
    'knee_region_q102', 'knee_region_q121', 'knee_region_q139',
    'knee_region_q163', 'knee_region_q185'])
    assert(!inner.includes(id), `${id} gated block asked on inner path`);
  assert(inner.includes('knee_region_q205') && inner.includes('knee_region_q85'),
    'emergency/fracture screens missing on inner trauma path');
  console.log('preserved-path OK');
}

// --- Deleted same-block repeats are gone, no exact duplicate text
{
  const all = data.conditions.flatMap((c) => c.questions).map((q) => q.id);
  for (const id of ['knee_region_q94', 'knee_region_q209',
    'knee_region_q210', 'knee_region_q132', 'knee_region_q133'])
    assert(!all.includes(id), `${id} not deleted`);
  // q46/q51 are live Ligament Sprains questions in the rebuilt structure.
  for (const id of ['knee_region_q46', 'knee_region_q51'])
    assert(all.includes(id), `${id} missing from ligament block`);
  for (const loc of data.conditions[0].questions[0].answers.map((a) => a.value)) {
    const { seen } = walk(loc, 'Yes', 'Yes');
    // Repeats across different conditions are expected after a skip;
    // a repeat inside one condition is a true duplicate.
    const texts = seen.map((q) => q.conditionName + '|' +
      q.question.toLowerCase().replace(/[^a-z ]/g, '').trim());
    assert.strictEqual(new Set(texts).size, texts.length,
      `${loc} duplicate question text within a condition`);
  }
  console.log('deleted/no-exact-dup OK');
}
console.log('ALL 20261222 KNEE NEAR-DUPLICATE TESTS PASS');
