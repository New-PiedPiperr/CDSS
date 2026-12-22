const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const { initializeEngine, processAnswer } = require(path.join(root, 'src/lib/branching-assessment-engine.js'));
const load = (f) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', f), 'utf8'));

// Red flag: logged for clinician, no pending patient banner state.
let state = initializeEngine(load('Elbow Region.json'), { age: 45, sex: 'male' });
state = processAnswer(state, 'elbow_q1', 'In the front');
state = processAnswer(state, 'elbow_av_q3', 'Yes');
assert.strictEqual(state.redFlags.length, 1, 'red flag must stay in clinician log');
assert(!state.pendingRedFlag, 'red flag must not create patient banner state');

const patientDir = path.join(root, 'src/app/(dashboard)/(patient)/patient/assessment');
const files = ['components/QuestionEngine.js','components/QuestionCard.js','components/AssessmentSummary.js','page.js'];
const ui = files.map((f) => fs.readFileSync(path.join(patientDir, f), 'utf8')).join('\n');
for (const banned of ['Urgent: get medical care now','Urgent: Seek Medical Care Now','Clinical Concern','Clinical Alert','Assessment Notes Recorded','Observations recorded for review','redFlagState','emergencyState']) {
  assert(!ui.includes(banned), `patient UI still contains: ${banned}`);
}
// No red styling tied to answer options in patient question UI.
const qe = fs.readFileSync(path.join(patientDir, 'components/QuestionEngine.js'), 'utf8');
assert(!/optionColor/.test(qe), 'optionColor must not style patient options');
assert(!/bg-red|border-red|text-red/.test(qe), 'patient question UI must have no red overlay classes');
// Existing wrist diagram is shown on wrist location question.
assert(qe.includes('/images/wrist.png') && qe.includes("currentQuestion.id === 'wrist_region_q1'"), 'wrist diagram missing');
assert(fs.existsSync(path.join(root, 'public/images/wrist.png')), 'wrist diagram file missing');
// Clinician trace still carries redFlags.
const summary = fs.readFileSync(path.join(patientDir, 'components/AssessmentSummary.js'), 'utf8');
assert(summary.includes('redFlags: completedState.redFlags'), 'clinician trace lost redFlags');
console.log('clinician decisions OK: silent red-flag log, no red option overlay, wrist diagram');
