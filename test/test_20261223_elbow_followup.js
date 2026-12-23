/**
 * Elbow follow-up: typed biodata isolation, deterministic analysis
 * fallback, and RA primary after olecranon rule-out.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
} = require('../src/lib/branching-assessment-engine');
const {
  buildDeterministicAnalysis, isUsableAiAnalysis, patientSafeAnalysis,
} = require('../src/lib/deterministic-analysis');

const root = path.join(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(
  path.join(root, 'public', 'rules', 'Elbow Region.json'), 'utf8'));

function walk(answers) {
  let state = initializeEngine(rules, { age: 47, sex: 'male' });
  for (let i = 0; i < 100; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    const answer = answers[q.id] ||
      q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
      q.answers[0].value;
    state = processAnswer(state, q.id, answer);
  }
  assert(state.isComplete);
  return completeAssessment(state);
}
const general = {
  elbow_q1: 'At the back', elbow_q2: 'No', elbow_q3: 'Gradual',
  elbow_q4: 'No', elbow_q5a: 'Yes', elbow_q5b: 'Yes',
  elbow_q5c: 'Yes', elbow_q5d: 'Yes',
};

// Olecranon Yes/Yes + RA all-red: RA is primary, olecranon secondary.
{
  const done = walk(general);
  assert.strictEqual(done.temporaryDiagnosis, 'Rheumatoid Arthritis');
  assert.strictEqual(done.summary.primarySuspicion.name, 'Rheumatoid Arthritis');
  const analysis = buildDeterministicAnalysis({
    temporaryDiagnosis: done.temporaryDiagnosis,
    primarySuspicion: done.summary.primarySuspicion,
    conditionAnalysis: done.summary.rankedConditions,
    differentialDiagnoses: done.summary.differentialDiagnoses,
    redFlags: [{ redFlagText: 'clinician only' }],
  });
  assert.strictEqual(analysis.primaryDiagnosis, 'Rheumatoid Arthritis');
  assert.match(analysis.temporalDiagnosis, /Rheumatoid Arthritis/);
  assert(!/Olecranon/.test(analysis.temporalDiagnosis));
  assert(analysis.confidenceScore > 0);
  const safe = patientSafeAnalysis(analysis);
  assert.strictEqual(safe.riskLevel, undefined);
  assert(!JSON.stringify(safe).match(/red flag|clinician only/i));
}

// Diagnosed lateral / medial / avulsion never need the AI provider.
for (const name of [
  'Lateral Elbow Tendinopathy',
  'Medial Epicondylitis',
  'Avulsion of the Distal Biceps Tendon',
]) {
  const analysis = buildDeterministicAnalysis({
    temporaryDiagnosis: name,
    primarySuspicion: { name, likelihood: 92 },
    conditionAnalysis: [{ name, likelihood: 92 }],
  });
  assert.strictEqual(analysis.primaryDiagnosis, name);
  assert.strictEqual(analysis.confidenceScore, 92);
  assert(isUsableAiAnalysis(analysis));
}
assert(!isUsableAiAnalysis({
  temporalDiagnosis: 'Unable to generate AI analysis', confidenceScore: 0,
}));
assert(!isUsableAiAnalysis({
  temporalDiagnosis: 'Assessment inconclusive', confidenceScore: 40,
}));

// Biodata isolation: per-tab sessionStorage, no shared localStorage,
// frozen snapshot, typed fields cannot be overwritten by prefill.
{
  const store = fs.readFileSync(path.join(root, 'src/store/assessmentStore.js'), 'utf8');
  assert(store.includes('sessionStorage.getItem'));
  assert(store.includes('sessionStorage.setItem'));
  assert(!store.includes('localStorage.getItem'));
  assert(!store.includes('localStorage.setItem'));
  assert(store.includes('Object.freeze'));
  assert(store.includes('assessmentInstanceId'));

  const biodata = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/BiodataConfirmation.js'), 'utf8');
  assert(biodata.includes('touchedFieldsRef.current.add(field)'));
  assert(biodata.includes("touchedFieldsRef.current.has('age')"));
  assert(biodata.includes('prefilledRef'));
}

// Submission route: deterministic diagnosis precedes AI and the patient
// response carries no risk level.
{
  const route = fs.readFileSync(path.join(root,
    'src/app/api/assessment/submit/route.js'), 'utf8');
  assert(route.indexOf('buildDeterministicAnalysis') <
    route.indexOf('getAiPreliminaryAnalysis({'));
  assert(route.includes('patientSafeAnalysis(aiAnalysisResult)'));
  assert(!route.includes('riskLevel: aiAnalysisResult.riskLevel'));
}

console.log('ALL 20261223 ELBOW FOLLOWUP TESTS PASS');
