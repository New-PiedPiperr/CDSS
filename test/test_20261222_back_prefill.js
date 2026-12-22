const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
  previousQuestion,
  getBackPrefill,
} = require(path.join(root, 'src/lib/branching-assessment-engine.js'));
const load = (f) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', f), 'utf8'));

// Real flow: answer, go back, earlier choice must be prefilled for highlight.
let state = initializeEngine(load('Elbow Region.json'), { age: 45, sex: 'male' });
state = processAnswer(state, 'elbow_q1', 'In the front');
const q2 = getCurrentQuestion(state);
state = processAnswer(state, q2.id, 'Yes');
const backState = previousQuestion(state);
const backQuestion = getCurrentQuestion(backState);
assert.strictEqual(backQuestion.id, q2.id, 'back must return to last answered question');
assert.strictEqual(
  getBackPrefill(backQuestion, state.answeredQuestions),
  'Yes',
  'single-select back-prefill must return the previous answer'
);
// Re-answering differently after back still works.
const reanswered = processAnswer(backState, backQuestion.id, 'No');
assert.strictEqual(reanswered.answeredQuestions.at(-1).answer, 'No');

// Red-flag answer prefills the same neutral way (no special styling state).
// Condition rebuild: a non-red answer skips the rest of a condition, so
// reaching the tearing question (elbow_av_q3) means confirming the earlier
// avulsion questions; weakness (elbow_av_q2) is itself a red flag.
let red = initializeEngine(load('Elbow Region.json'), { age: 45, sex: 'male' });
red = processAnswer(red, 'elbow_q1', 'In the front');
for (let i = 0; i < 30 && getCurrentQuestion(red)?.id !== 'elbow_av_q3'; i++) {
  const q = getCurrentQuestion(red);
  assert(q, 'walk ended before elbow_av_q3');
  red = processAnswer(red, q.id,
    q.id.startsWith('elbow_av') ? 'Yes'
      : q.answers.find((a) => a.value === 'No')?.value ?? q.answers[0].value);
}
assert.strictEqual(getCurrentQuestion(red).id, 'elbow_av_q3');
red = processAnswer(red, 'elbow_av_q3', 'Yes');
assert.strictEqual(red.redFlags.length, 2, 'weakness + tearing red flags stay clinician-logged');
assert(/tearing/i.test(red.redFlags.at(-1).redFlagText), 'tearing red flag logged');
const redBack = getCurrentQuestion(previousQuestion(red));
assert.strictEqual(getBackPrefill(redBack, red.answeredQuestions), 'Yes');

// Multiselect: rawValue array prefills, unknown values dropped.
const multiQ = {
  id: 'm1',
  inputType: 'multiselect',
  answers: [{ value: 'Dull pain' }, { value: 'Sharp pain' }, { value: 'Burning' }],
};
assert.deepStrictEqual(
  getBackPrefill(multiQ, [
    { questionId: 'm1', answer: 'Dull pain, Burning', rawValue: ['Dull pain', 'Burning'] },
  ]),
  ['Dull pain', 'Burning']
);
assert.deepStrictEqual(
  getBackPrefill(multiQ, [{ questionId: 'm1', answer: 'Gone', rawValue: ['Gone'] }]),
  []
);

// Open-ended: typed text prefills.
const openQ = { id: 'o1', inputType: 'text', answers: [] };
assert.strictEqual(
  getBackPrefill(openQ, [{ questionId: 'o1', answer: 'hurts at night' }]),
  'hurts at night'
);

// Skipped and unanswered prefill nothing (no fake option).
const singleQ = { id: 's1', inputType: 'select', answers: [{ value: 'Yes' }, { value: 'No' }] };
assert.strictEqual(getBackPrefill(singleQ, [{ questionId: 's1', answer: 'Skipped' }]), null);
assert.deepStrictEqual(getBackPrefill(multiQ, [{ questionId: 'm1', answer: 'Skipped' }]), []);
assert.strictEqual(getBackPrefill(singleQ, []), null);
assert.strictEqual(getBackPrefill(singleQ, [{ questionId: 'other', answer: 'Yes' }]), null);
assert.strictEqual(getBackPrefill(singleQ, [{ questionId: 's1', answer: 'Maybe' }]), null);

// UI wiring: both back paths prefill, highlight is neutral primary, never red.
const qe = fs.readFileSync(
  path.join(
    root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/QuestionEngine.js'
  ),
  'utf8'
);
assert(
  (qe.match(/getBackPrefill\(/g) || []).length >= 2,
  'handleBack and summary-return must both prefill'
);
assert(qe.includes('border-primary bg-primary/10'), 'selected option must use primary highlight');
assert(!/optionColor/.test(qe), 'optionColor must not style patient options');
assert(!/bg-red|border-red|text-red/.test(qe), 'patient question UI must have no red classes');

console.log('back prefill OK: single, multiselect, open-ended, skipped, red-flag neutral highlight');
