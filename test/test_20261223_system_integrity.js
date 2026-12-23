const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
  getAssessmentSummary, replayToQuestion,
} = require('../src/lib/branching-assessment-engine');
const {
  buildDeterministicAnalysis, buildInconclusiveAnalysis, patientSafeAnalysis,
} = require('../src/lib/deterministic-analysis');
const root = path.join(__dirname, '..');
const elbow = JSON.parse(fs.readFileSync(path.join(root, 'public/rules/Elbow Region.json'), 'utf8'));

// Required location/red questions cannot be skipped or counted answered.
{
  let state = initializeEngine(elbow, { age: 40, sex: 'male' });
  const q = getCurrentQuestion(state);
  assert(q.required, 'first elbow question required');
  const after = processAnswer(state, q.id, 'Skipped');
  assert.strictEqual(after.answeredQuestions.length, 0);
  assert.strictEqual(getCurrentQuestion(after).id, q.id);
  assert.strictEqual(getAssessmentSummary(after).answeredCount, 0);
  assert.strictEqual(getAssessmentSummary(after).canSubmit, false);
}

// All-No / no engine diagnosis: no primary, deterministic null, inconclusive safe.
{
  let state = initializeEngine(elbow, { age: 40, sex: 'male' });
  for (let i = 0; i < 100 && !state.isComplete; i++) {
    const q = getCurrentQuestion(state);
    if (!q) break;
    const answer = q.answers.find((a) => a.value === 'No')?.value ||
      q.answers.find((a) => a.effects.optionColor !== 'red')?.value || q.answers[0].value;
    state = processAnswer(state, q.id, answer);
  }
  const done = completeAssessment(state);
  if (!done.temporaryDiagnosis) {
    assert.strictEqual(done.summary.primarySuspicion, null);
    assert.strictEqual(buildDeterministicAnalysis({
      temporaryDiagnosis: null,
      primarySuspicion: { name: 'Invented', likelihood: 99 },
      conditionAnalysis: [{ name: 'Invented', likelihood: 99 }],
    }), null);
    const inc = buildInconclusiveAnalysis({ redFlags: [{ redFlagText: 'x' }] });
    assert.match(inc.temporalDiagnosis, /No specific condition/);
    assert.strictEqual(patientSafeAnalysis(inc).riskLevel, undefined);
  }
}

// Missing biodata earns no demographic boost.
{
  const withAge = initializeEngine(elbow, { age: 45, sex: 'male' });
  const missing = initializeEngine(elbow, null);
  const name = 'Lateral Elbow Tendinopathy';
  assert(withAge.suspectedConditions.get(name).likelihood >
    missing.suspectedConditions.get(name).likelihood);
  assert.strictEqual(missing.suspectedConditions.get(name).likelihood, 50);
}

// Per-question edit replay truncates safely and prefills old answer.
{
  let state = initializeEngine(elbow, { age: 40, sex: 'male' });
  const q1 = getCurrentQuestion(state);
  state = processAnswer(state, q1.id, q1.answers[0].value);
  const q2 = getCurrentQuestion(state);
  state = processAnswer(state, q2.id, q2.answers[0].value);
  const rebuilt = replayToQuestion(state, q1.id);
  assert.strictEqual(rebuilt.answeredQuestions.length, 0);
  assert.strictEqual(getCurrentQuestion(rebuilt).id, q1.id);
  assert.strictEqual(rebuilt.editPrefill.value, q1.answers[0].value);
}

// Direct URL / submit guards are present in UI and API.
{
  const page = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/page.js'), 'utf8');
  assert(page.includes('setPendingRegion(regionId)'));
  assert(page.includes("setStep('biodata')"));
  const route = fs.readFileSync(path.join(root, 'src/app/api/assessment/submit/route.js'), 'utf8');
  assert(route.includes('biodataValid'));
  assert(route.includes('buildInconclusiveAnalysis'));
  assert(!route.includes('getAiPreliminaryAnalysis({'));
  const qe = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/QuestionEngine.js'), 'utf8');
  assert(qe.includes('currentQuestion.required'));
  assert(qe.includes('This question is required.'));
}
console.log('ALL 20261223 SYSTEM INTEGRITY TESTS PASS');
