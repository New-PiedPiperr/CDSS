const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
  getAssessmentSummary, collectSkippedClinicianTests,
} = require('../src/lib/branching-assessment-engine');
const root = path.join(__dirname, '..');
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', name), 'utf8'));

function walk(file, chooser, biodata = { age: 45, sex: 'male' }, role = 'patient') {
  let state = initializeEngine(load(file), biodata, { role });
  const seen = [];
  for (let i = 0; i < 300 && !state.isComplete; i++) {
    const q = getCurrentQuestion(state);
    if (!q) break;
    seen.push(q);
    const answer = chooser(q, state);
    assert(answer != null, `${file} no answer for ${q.id}`);
    state = processAnswer(state, q.id, answer);
  }
  return { state, seen, done: completeAssessment(state) };
}
const red = (q) => q.answers.find((a) => a.effects.optionColor === 'red')?.value;
const nonRed = (q) => q.answers.find((a) => a.effects.optionColor !== 'red')?.value;
const byId = (map, fallback) => (q) => map[q.id] ?? fallback(q);

// --- Cervical: document-true herniation diagnoses, myelopathy probe listed.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck', cervical_q2: 'Sudden',
    cervical_q4: 'Yes', cervical_q5: 'Bending your neck forward',
    cervical_q6: 'Tilting your head back', cervical_q7: 'Yes',
    cervical_q8: 'Yes', cervical_q9: 'Yes', cervical_q10: 'No',
    cervical_q11: 'No', cervical_q12: 'No', cervical_q13: 'Yes',
    cervical_q14: 'Yes',
  };
  const { state, seen } = walk('Cervical Region.json', byId(answers, red), { age: 35, sex: 'male' });
  assert.strictEqual(state.temporaryDiagnosis, 'Cervical Disc Herniation');
  assert(!seen.some((q) => q.clinicianOnly), 'cervical clinician leak');
  assert(collectSkippedClinicianTests(state).some((t) => t.id === 'cervical_clin_myelopathy'));
}
// Cervical spondylosis via carry-over duplicates.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck and arm', cervical_q16: 'Gradual',
    cervical_q18: 'Yes', cervical_q19: 'Tilting your head back',
    cervical_q20: 'Bending your neck forward', cervical_q21: 'No',
    cervical_q22: 'Yes', cervical_q23: 'No', cervical_q24: 'Yes',
    cervical_q25: 'No', cervical_q26: 'Yes', cervical_q27: 'Yes',
    cervical_q28: 'Yes', cervical_q29: 'Yes',
    // herniation twins if asked first
    cervical_q2: 'Gradual', cervical_q4: 'Yes',
    cervical_q5: 'Tilting your head back', cervical_q6: 'Bending your neck forward',
    cervical_q7: 'No', cervical_q9: 'No', cervical_q10: 'No',
    cervical_q11: 'Yes', cervical_q12: 'Yes', cervical_q13: 'Yes',
  };
  const { state } = walk('Cervical Region.json', byId(answers, red), { age: 55, sex: 'female' });
  assert.strictEqual(state.temporaryDiagnosis, 'Cervical Spondylosis',
    `spondylosis carry-over got ${state.temporaryDiagnosis}`);
}
// Anti-document spondylosis does not diagnose; probes reachable clinician.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck', cervical_q2: 'Sudden',
    cervical_q4: 'Yes', cervical_q5: 'Bending your neck forward',
    cervical_q6: 'Tilting your head back', cervical_q7: 'Yes', cervical_q8: 'Yes',
    cervical_q9: 'Yes', cervical_q10: 'Yes',
    cervical_q22: 'Yes', cervical_q24: 'Yes', cervical_q29: 'Yes',
  };
  const { state, seen } = walk('Cervical Region.json',
    byId(answers, (q) => q.clinicianOnly ? q.answers.at(-1).value : nonRed(q)),
    { age: 55, sex: 'female' }, 'clinician');
  assert.notStrictEqual(state.temporaryDiagnosis, 'Cervical Spondylosis');
  assert(seen.some((q) => q.id.includes('myelopathy')), 'myelopathy probe unreachable');
  assert(seen.some((q) => q.id.includes('stenosis')), 'stenosis probe unreachable');
}
// Back/leg location diagnoses neither.
{
  const { state } = walk('Cervical Region.json',
    byId({ cervical_trauma_q: 'No', cervical_q1: 'Leg' }, red), { age: 45, sex: 'female' });
  assert.strictEqual(state.temporaryDiagnosis, null);
}
console.log('ALL 20261223 ALL-REGIONS EMERGENCY TESTS PASS (cervical)');
