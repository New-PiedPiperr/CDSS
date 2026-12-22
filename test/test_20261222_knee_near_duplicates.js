/**
 * 22 Dec 2026 knee near-duplicate fixes: front trauma+fever walk
 * 55 -> 47, other locations cut harder, later equivalents suppressed
 * only where the earlier question was actually asked.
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

// --- Front trauma+fever: 55 -> 47, near-duplicates gone, retained kept
{
  const { state, seen, ids } = walk(FRONT, 'Yes', 'Yes');
  assert(state.isComplete, 'front walk incomplete');
  assert.strictEqual(seen.length, 45, `front walk ${seen.length} != 45`); // 47, then mild-overlap batch
  for (const id of ['knee_region_q24', 'knee_region_q25', 'knee_region_q56',
    'knee_region_q69', 'knee_region_q72', 'knee_region_q76',
    'knee_region_q92', 'knee_region_q94'])
    assert(!ids.includes(id), `${id} still asked on front path`);
  for (const id of ['knee_region_q15', 'knee_region_q6', 'knee_region_q10',
    'knee_region_q21', 'knee_region_q20', 'knee_region_q19',
    'knee_region_q47', 'knee_region_q70', 'knee_region_q86',
    'knee_region_q87', 'knee_region_q207'])
    assert(ids.includes(id), `${id} wrongly suppressed on front path`);
  assert(seen.find((q) => q.id === 'knee_region_q47')
    .question.includes('pop, snap or crack'), 'pop/snap/crack not merged');
  assert(seen.find((q) => q.id === 'knee_region_q10')
    .question.includes('pain at night'), 'night/sleep not merged');
  console.log('front trauma+fever OK, walk', seen.length);
}

// --- Every location/combo completes, counts down from pre-fix table
{
  const before = {
    [FRONT]: [55, 46, 36, 27],
    'Below the kneecap': [71, 55, 39, 23],
    'Inner side of the knee': [82, 66, 50, 34],
    'Outer side of the knee': [80, 64, 48, 32],
    'Back of the knee': [63, 47, 31, 15],
    'Deep inside the knee or all over': [80, 64, 48, 32],
  };
  const after = {
    [FRONT]: [45, 37, 32, 24], // mild-overlap batch
    'Below the kneecap': [52, 42, 31, 20],
    'Inner side of the knee': [56, 46, 38, 27],
    'Outer side of the knee': [56, 46, 38, 27],
    'Back of the knee': [51, 40, 27, 15],
    'Deep inside the knee or all over': [49, 39, 31, 20],
  };
  for (const [loc, counts] of Object.entries(after)) {
    let i = 0;
    for (const trauma of ['Yes', 'No']) for (const fever of ['Yes', 'No']) {
      const { state, seen } = walk(loc, trauma, fever);
      assert(state.isComplete, `${loc} ${trauma}/${fever} incomplete`);
      assert.strictEqual(seen.length, counts[i],
        `${loc} ${trauma}/${fever} ${seen.length} != ${counts[i]}`);
      assert(seen.length <= before[loc][i], `${loc} count went up`);
      i++;
    }
    console.log(loc, 'walks', counts.join('/'));
  }
}

// --- Suppressed questions still appear where earlier equivalent absent
{
  assert(walk('Below the kneecap', 'No', 'No').ids
    .includes('knee_region_q123'), 'below onset lost without trauma');
  assert(walk('Back of the knee', 'No', 'No').ids
    .includes('knee_region_q187'), 'back onset lost without trauma');
  assert(walk('Inner side of the knee', 'No', 'Yes').ids
    .includes('knee_region_q217'), 'septic swelling lost for inner');
  assert(!walk(FRONT, 'Yes', 'No', { knee_region_q21: 'No' }).ids
    .includes('knee_region_q70'), 'went-back-in asked after kneecap No');
  assert(!walk(FRONT, 'Yes', 'No',
    { knee_region_q45: 'Direct blow / contact' }).ids
    .includes('knee_region_q86'), 'direct blow re-asked');
  assert(walk(FRONT, 'Yes', 'No', { knee_region_q87: 'No' }).ids
    .includes('knee_region_q92'), 'stops-walking lost when weight-bearing');
  const inner = walk('Inner side of the knee', 'Yes', 'Yes').ids;
  for (const id of ['knee_region_q139', 'knee_region_q144',
    'knee_region_q61', 'knee_region_q68', 'knee_region_q50',
    'knee_region_q58', 'knee_region_q76'])
    assert(!inner.includes(id), `${id} still asked on inner path`);
  console.log('preserved-path OK');
}

// --- Deleted same-block repeats are gone, no exact duplicate text
{
  const all = data.conditions.flatMap((c) => c.questions).map((q) => q.id);
  for (const id of ['knee_region_q46', 'knee_region_q51', 'knee_region_q94',
    'knee_region_q209', 'knee_region_q210', 'knee_region_q132',
    'knee_region_q133'])
    assert(!all.includes(id), `${id} not deleted`);
  for (const loc of data.conditions[0].questions[0].answers.map((a) => a.value)) {
    const { seen } = walk(loc, 'Yes', 'Yes');
    const texts = seen.map((q) =>
      q.question.toLowerCase().replace(/[^a-z ]/g, '').trim());
    assert.strictEqual(new Set(texts).size, texts.length,
      `${loc} exact duplicate question text`);
  }
  console.log('deleted/no-exact-dup OK');
}
console.log('ALL 20261222 KNEE NEAR-DUPLICATE TESTS PASS');
