const assert = require('assert');
const {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
} = require('../src/lib/branching-assessment-engine');

const kneeRules = require('../public/rules/Knee Region.json');

console.log('=== TESTING PFPS Q17 NON-RED SKIP TO NEXT CONDITION ===\n');

// Condition rebuild: PFPS is a standalone condition. Confirming (red)
// answers keep the walk inside PFPS; the non-red answer at
// knee_region_q17 ("hard to pinpoint", red = Yes) skips the rest of
// PFPS and moves to the next entered condition. With no trauma/fever,
// muscle/ligament/meniscus blocks are gated out, so that is Knee
// Osteoarthritis (knee_region_q52).
const redValue = {};
for (const cond of kneeRules.conditions) {
  for (const q of cond.questions) {
    const red = q.answers.find((a) => a.effects?.optionColor === 'red');
    if (red) redValue[q.id] = red.value;
  }
}

let state = initializeEngine(kneeRules, { age: 45, sex: 'male' });
const seen = [];
for (let i = 0; i < 60; i++) {
  const q = getCurrentQuestion(state);
  assert(q && !state.isComplete, 'walk ended before knee_region_q17');
  seen.push(q.id);
  const answer =
    q.id === 'knee_region_q1' ? 'Front of the knee (around the kneecap)'
    : q.id === 'knee_region_q2' || q.id === 'knee_general_fever' ? 'No'
    : q.conditionName === 'Inflammatory / Septic Arthritis' ||
      q.conditionName === 'Patellar Dislocation / Subluxation'
      ? q.answers.find((a) => a.effects?.optionColor !== 'red').value
    : q.id === 'knee_dvt_q1' ? 'None of these'
    : q.id === 'knee_region_q17' ? 'No'
    : redValue[q.id] ?? q.answers[0].value;
  if (q.id === 'knee_region_q17') {
    console.log('Q17 Text (Patient View):', `"${q.question}"`);
    console.log('Answering "No" (non-red)...');
  }
  state = processAnswer(state, q.id, answer);
  if (q.id === 'knee_region_q17') break;
}

assert(seen.includes('knee_region_q17'), 'PFPS q17 was not reached');
const nextQ = getCurrentQuestion(state);
console.log('Next Question ID:', nextQ?.id);
console.log('Next Question Text:', `"${nextQ?.question}"`);
console.log('Next Question Condition Context:', nextQ?.conditionName);

assert.strictEqual(nextQ?.id, 'knee_region_q52',
  'non-red q17 answer must skip PFPS to Knee Osteoarthritis q52');
assert.strictEqual(nextQ?.conditionName, 'Knee Osteoarthritis');
assert(!state.temporaryDiagnosis, 'skipping PFPS must not diagnose it');
console.log('\nBranching test PASSED: non-red Q17 answer skipped PFPS to knee_region_q52.');
