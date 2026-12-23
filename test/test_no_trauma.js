const assert = require('assert');
const {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
} = require('../src/lib/branching-assessment-engine');

const kneeRules = require('../public/rules/Knee Region.json');

console.log('=== TESTING ENGINE TRAVERSAL (NO TO TRAUMA) ===\n');

// Front-of-knee pain, no trauma, no fever: trauma-gated blocks
// (muscle/ligament/fracture) stay out and the walk enters PFPS.
// Confirming (red) PFPS answers keep progressing inside PFPS.
let state = initializeEngine(kneeRules, { age: 45, sex: 'male' });
const steps = [
  ['knee_region_q1', 'Front of the knee (around the kneecap)'],
  ['knee_region_q2', 'No'], // no trauma
  ['knee_general_fever', 'No'],
  ['knee_region_q205', 'Gradual onset'], // septic screen negative
  ['knee_dvt_q1', 'None of these'], // DVT screen negative
  ['knee_region_q68', 'No'], // dislocation screen negative
  ['knee_region_q23', 'No'], // no hip pain alongside
  ['knee_region_q3', 'Gradually, without a clear cause'],
  ['knee_region_q4', 'Dull, aching'],
  ['knee_region_q5', 'Running, squatting, stairs, prolonged sitting'],
  ['knee_region_q6', 'Yes'], // relieved by rest (red for PFPS)
  ['knee_region_q7', 'No'], // no swelling after activity (red answer is No)
  ['knee_region_q9', 'Yes'], // grinding/crackling
  ['knee_region_q10', 'No'], // no night pain (red answer is No)
];
steps.forEach(([id, answer], i) => {
  const q = getCurrentQuestion(state);
  assert(q, `walk ended before step ${i + 1} (${id})`);
  console.log(`Step ${i + 1} ->`, q.id, ':', q.question);
  assert.strictEqual(q.id, id, `step ${i + 1} expected ${id}, got ${q.id}`);
  assert(q.answers.some((a) => a.value === answer || a.rawValue === answer),
    `${id} does not offer answer "${answer}"`);
  state = processAnswer(state, q.id, answer);
});

const nextQ = getCurrentQuestion(state);
console.log('Next step ->', nextQ?.id, ':', nextQ?.question);
assert.strictEqual(nextQ?.id, 'knee_region_q11',
  'red PFPS answers must keep progressing inside PFPS');
assert.strictEqual(nextQ?.conditionName, 'Patellofemoral Pain Syndrome');
assert(!state.isComplete && !state.temporaryDiagnosis,
  'PFPS must not be diagnosed or completed mid-block');
console.log('\nNo-trauma traversal PASSED: front knee entered PFPS and stayed there on red answers.');
