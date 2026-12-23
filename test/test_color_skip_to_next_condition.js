const assert = require('assert');
const {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
} = require('../src/lib/branching-assessment-engine');

const kneeRules = require('../public/rules/Knee Region.json');

console.log('=== TESTING COLOR SKIP BEHAVIOR (NON-RED SKIPS TO NEXT CONDITION) ===\n');

// Condition rebuild: each condition is standalone. A non-red answer on
// a coloured PFPS question skips the rest of PFPS and moves to the next
// entered condition. Front-of-knee with no trauma/fever gates out
// meniscus/muscle/ligament, so the next condition is Knee
// Osteoarthritis (knee_region_q52). Red answers stay inside PFPS.
function toPfps() {
  let state = initializeEngine(kneeRules, { age: 45, sex: 'male' });
  const steps = [
    ['knee_region_q1', 'Front of the knee (around the kneecap)'],
    ['knee_region_q2', 'No'], // no trauma
    ['knee_general_fever', 'No'],
    ['knee_region_q205', 'Gradual onset'],
    ['knee_dvt_q1', 'None of these'],
    ['knee_region_q68', 'No'],
    ['knee_region_q23', 'No'], // no hip pain
  ];
  for (const [id, answer] of steps) {
    assert.strictEqual(getCurrentQuestion(state)?.id, id, `expected ${id}`);
    state = processAnswer(state, id, answer);
  }
  assert.strictEqual(getCurrentQuestion(state)?.id, 'knee_region_q3');
  assert.strictEqual(getCurrentQuestion(state)?.conditionName,
    'Patellofemoral Pain Syndrome');
  return state;
}

// Test 1: non-red "Sharp" on PFPS pain-description question
{
  let state = toPfps();
  state = processAnswer(state, 'knee_region_q3', 'Gradually, without a clear cause');
  assert.strictEqual(getCurrentQuestion(state)?.id, 'knee_region_q4');
  state = processAnswer(state, 'knee_region_q4', 'Sharp');
  const nextQ = getCurrentQuestion(state);
  assert.strictEqual(nextQ?.id, 'knee_region_q52',
    `Sharp must skip PFPS to OA q52, got ${nextQ?.id}`);
  assert.strictEqual(nextQ?.conditionName, 'Knee Osteoarthritis');
  assert(!state.temporaryDiagnosis, 'skipping PFPS must not diagnose it');
  console.log('PASS: Selecting "Sharp" skipped PFPS to Knee Osteoarthritis (knee_region_q52).');
}

// Test 2: non-red "Sudden" on PFPS onset question
{
  let state = toPfps();
  state = processAnswer(state, 'knee_region_q3', 'Sudden');
  const nextQ = getCurrentQuestion(state);
  assert.strictEqual(nextQ?.id, 'knee_region_q52',
    `Sudden must skip PFPS to OA q52, got ${nextQ?.id}`);
  assert.strictEqual(nextQ?.conditionName, 'Knee Osteoarthritis');
  console.log('PASS: Selecting "Sudden" skipped PFPS to Knee Osteoarthritis (knee_region_q52).');
}

// Test 3: red answers stay in PFPS
{
  let state = toPfps();
  state = processAnswer(state, 'knee_region_q3', 'Gradually, without a clear cause');
  state = processAnswer(state, 'knee_region_q4', 'Dull, aching');
  const q = getCurrentQuestion(state);
  assert.strictEqual(q?.id, 'knee_region_q5',
    `red answers must progress within PFPS to q5, got ${q?.id}`);
  assert.strictEqual(q?.conditionName, 'Patellofemoral Pain Syndrome');
  console.log('PASS: Answering red options progressed within PFPS to knee_region_q5.');
}

// Test 4: non-red answer also skips Meniscus Tears (inner knee) to OA
{
  let state = initializeEngine(kneeRules, { age: 45, sex: 'male' });
  state = processAnswer(state, 'knee_region_q1', 'Inner side of the knee');
  state = processAnswer(state, 'knee_region_q2', 'No');
  state = processAnswer(state, 'knee_general_fever', 'No');
  state = processAnswer(state, 'knee_region_q205', 'Gradual onset');
  state = processAnswer(state, 'knee_dvt_q1', 'None of these');
  assert.strictEqual(getCurrentQuestion(state)?.id, 'knee_region_q29');
  assert.strictEqual(getCurrentQuestion(state)?.conditionName, 'Meniscus Tears');
  // Twisting is plain context now (degenerative meniscus must not be
  // discarded); a non-red defining answer still skips the condition.
  state = processAnswer(state, 'knee_region_q29', 'No');
  assert.strictEqual(getCurrentQuestion(state)?.id, 'knee_region_q31');
  state = processAnswer(state, 'knee_region_q31', 'Gradual');
  state = processAnswer(state, 'knee_region_q32', 'No');
  const nextQ = getCurrentQuestion(state);
  assert.strictEqual(nextQ?.id, 'knee_region_q52',
    `non-red meniscus answer must skip to OA q52, got ${nextQ?.id}`);
  console.log('PASS: Non-red meniscus answer skipped to Knee Osteoarthritis (knee_region_q52).');
}

console.log('\nAll color skip tests passed successfully!\n');
