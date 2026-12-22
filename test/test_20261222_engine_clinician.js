// Engine + clinician test-chain fixes, 22 Dec 2026 audit.
// Skip neutral, bracket visibility, age/sex criteria, no super-override,
// primary suspicion, ranked scope, red likelihood, test attachment/cleaning/
// cap, static-graph testName, specific guided diagnosis, case visibility.
import assert from 'node:assert';
import fs from 'node:fs';
import {
  initializeEngine,
  processAnswer,
  getCurrentQuestion,
  completeAssessment,
  prepareForAiAnalysis,
} from '../src/lib/branching-assessment-engine.js';
import {
  initializeGuidedTestEngine,
  getCurrentTest,
  recordTestResult,
  generateRefinedDiagnosis,
  prepareForPersistence,
  extractRecommendedTests,
  MAX_GUIDED_TEST_STEPS,
} from '../src/lib/guided-test-engine.js';

const load = (name) => JSON.parse(fs.readFileSync(`./public/rules/${name}`, 'utf8'));
const casefileTests = load('clinical-tests-for-casefile.json').conditionTests;
const bio = (age, sex = 'Female') => ({ age, sex, fullName: 'Test' });

const redQ = (id, category = 'symptom', extra = {}) => ({
  id,
  questionText: extra.text || `Question ${id}?`,
  category,
  options: [
    { value: 'Yes', effects: { optionColor: 'red', ...(extra.yesEffects || {}) } },
    { value: 'No', effects: {} },
  ],
});
const synthetic = {
  region: 'synthetic',
  conditions: [
    {
      name: 'Condition A',
      questions: [redQ('a1'), redQ('a2', 'symptom', { text: 'Pain (at night)?' })],
      recommended_tests: ['Alpha Test: Do the alpha manoeuvre.'],
    },
    {
      name: 'Condition B',
      entry_criteria: [{ type: 'age', description: 'Age (30-40)' }],
      questions: [redQ('b1')],
    },
    {
      name: 'General Examination (clinician)',
      is_general: true,
      questions: [
        {
          id: 'gen_obs',
          questionText: 'Clinician: observe gait?',
          category: 'observation',
          clinicianOnly: true,
          patientVisible: false,
          options: [{ value: 'Yes', effects: {} }],
        },
      ],
    },
  ],
};

// --- Skip is neutral, not a rule-out ---
{
  let s = initializeEngine(synthetic, bio(35));
  s = processAnswer(s, 'a1', 'Skipped');
  assert(!s.ruledOutConditions.has('Condition A'), 'skip must not rule out');
  assert.equal(getCurrentQuestion(s)?.id, 'a2', 'flow continues in same condition');
  s = processAnswer(s, 'a2', 'Yes');
  assert(!s.isComplete, 'skipped coloured question blocks diagnosis, not the condition');
  assert.equal(s.temporaryDiagnosis, null);
  // Red answer raised likelihood (50 + 15), condition active and ranked.
  assert.equal(s.suspectedConditions.get('Condition A').likelihood, 65);
  const done = completeAssessment(s);
  assert.equal(done.summary.primarySuspicion.name, 'Condition A');
  // Condition B was never investigated (only a demographic nudge): not ranked.
  assert(!done.summary.rankedConditions.some((c) => c.name === 'Condition B'));
}
// Location skip keeps existing behaviour.
{
  const loc = {
    region: 'synthetic',
    conditions: [{ name: 'Condition A', questions: [redQ('loc1', 'location'), redQ('a2')] }],
  };
  let s = initializeEngine(loc, bio(35));
  s = processAnswer(s, 'loc1', 'Skipped');
  assert(s.ruledOutConditions.has('Condition A'), 'location skip unchanged');
}

// --- Parentheses do not hide patient questions ---
{
  const s = initializeEngine(synthetic, bio(35));
  assert.equal(s.questionsMap.get('a2').patientVisible, true);
  assert.equal(getCurrentQuestion(processAnswer(s, 'a1', 'Skipped'))?.id, 'a2');
}

// --- Age criteria soft (likelihood only): ranges, below, above,
// decades, teens; approximate about-10 hard; sex soft ---
{
  const gated = (description, age, sex = 'Female') => {
    const rules = {
      region: 'synthetic',
      conditions: [
        {
          name: 'Condition A',
          entry_criteria: [{ type: 'age', description }],
          questions: [redQ('a1')],
        },
      ],
    };
    const state = initializeEngine(rules, bio(age, sex));
    return {
      out: state.ruledOutConditions.has('Condition A'),
      likelihood: state.suspectedConditions.get('Condition A').likelihood,
    };
  };
  // Soft age: outside the band is never ruled out, only less likely
  // than inside the band.
  const soft = (description, inside, outside, sex = 'Female') => {
    assert(!gated(description, inside, sex).out,
      `${description}: inside band ruled out`);
    assert(!gated(description, outside, sex).out,
      `${description}: outside band ruled out`);
    assert(gated(description, outside, sex).likelihood <
      gated(description, inside, sex).likelihood,
      `${description}: likelihood not lower outside band`);
  };
  soft('Age (50-60 years)', 55, 45);
  soft('Age (50-60 years)', 55, 65);
  soft('Age (40 - 55)', 48, 60);
  soft('Age (Young adult: 18-25)', 20, 30);
  soft('Age (Below 40)', 30, 40);
  soft('Age ( 65 years and older)', 70, 60);
  soft('Age (over 50yrs)', 60, 40);
  soft('Age (40s)', 45, 55);
  soft('Age (common in teens and early adults)', 20, 45);
  // Exception: approximate about-10 still hard-gates outside its band.
  assert(!gated('Age ( About 10 yrs)', 10).out, 'approximate');
  assert(gated('Age ( About 10 yrs)', 20).out, 'approximate band not hard');
  // "Age (60-69) and Male": age and sex both only adjust likelihood.
  assert(!gated('Age (60-69) and Male.', 65, 'Female').out);
  assert(!gated('Age (60-69) and Male.', 50, 'Male').out);
  assert(
    gated('Age (60-69) and Male.', 50, 'Male').likelihood <
      gated('Age (60-69) and Male.', 65, 'Male').likelihood,
    'age mismatch lowers likelihood without ruling out'
  );
  assert(
    gated('Age (60-69) and Male.', 65, 'Male').likelihood >
      gated('Age (60-69) and Male.', 65, 'Female').likelihood,
    'sex mismatch lowers likelihood without ruling out'
  );
  assert(!gated('Sex (common in female)', 35, 'Male').out, 'female criterion, soft only');
}

// --- No super-override: one answer never diagnoses an incomplete condition ---
{
  const rules = {
    region: 'synthetic',
    conditions: [
      {
        name: 'Condition A',
        questions: [
          redQ('a1', 'onset', {
            yesEffects: {
              rule_out: ['Condition B'],
              increase_likelihood: ['Condition A'],
              triggered_conditions: ['Condition A'],
            },
          }),
          redQ('a2'),
        ],
      },
      { name: 'Condition B', questions: [redQ('b1')] },
    ],
  };
  let s = initializeEngine(rules, bio(35));
  s = processAnswer(s, 'a1', 'Yes'); // red + rule-out + confirm, condition incomplete
  assert(!s.isComplete, 'single answer must not end the assessment');
  assert.equal(s.temporaryDiagnosis, null);
  assert.equal(getCurrentQuestion(s)?.id, 'a2', 'assessment continues');
  // Real cervical gradual-onset path likewise continues if present.
  const cervical = load('Cervical Region.json');
  const q2 = cervical.conditions.flatMap((c) => c.questions).find((q) => q.id === 'cervical_q2');
  if (q2) {
    let cs = initializeEngine(cervical, bio(35));
    cs = processAnswer(cs, 'cervical_q1', 'Neck');
    cs = processAnswer(cs, 'cervical_q2', 'Gradual');
    assert(!cs.isComplete && cs.temporaryDiagnosis === null, 'cervical gradual continues');
  }
}

// --- Primary suspicion = temporary diagnosis; payload carries it + skipped checks ---
{
  let s = initializeEngine(synthetic, bio(35));
  s = processAnswer(s, 'a1', 'Yes');
  s = processAnswer(s, 'a2', 'Yes'); // condition complete: diagnosed
  assert.equal(s.temporaryDiagnosis, 'Condition A');
  const done = completeAssessment(s);
  assert.equal(done.summary.primarySuspicion.name, 'Condition A');
  const payload = prepareForAiAnalysis(s, bio(35));
  assert.equal(payload.temporaryDiagnosis, 'Condition A');
  assert.equal(payload.primarySuspicion.name, 'Condition A');
  assert(
    payload.skippedClinicianTests.some((t) => t.id === 'gen_obs'),
    'skipped clinician checks in submit payload'
  );
}

// --- Hip/knee/wrist tests attach via mapping; fallback attaches region tests ---
{
  const hip = extractRecommendedTests(load('Hip Region.json'), ['Hip osteoarthritis'], {
    region: 'hip_region',
    casefileTests,
  });
  assert(hip.length > 0 && hip.some((t) => /FABER/.test(t.name)), 'hip OA tests attach');
  const knee = extractRecommendedTests(load('Knee Region.json'), ['Meniscus tear'], {
    region: 'knee_region',
    casefileTests,
  });
  assert(knee.some((t) => /McMurray/.test(t.name)), 'knee meniscus tests attach');
  const wrist = extractRecommendedTests(load('Wrist Region.json'), ['Carpal tunnel syndrome'], {
    region: 'wrist_region',
    casefileTests,
  });
  assert(wrist.some((t) => /Phalen/.test(t.name)), 'wrist CTS tests attach');
  // No matchable condition at all: flattened region confirmatory list,
  // cleaned + capped (synthetic, as rule files gain real conditions).
  const flattened = {
    region: 'knee_region',
    conditions: [
      {
        name: 'Initial Assessment',
        is_general: true,
        questions: [],
        recommended_tests: [
          'SPECIAL CONFIRMATORY TESTS',
          ...Array.from({ length: 20 }, (_, i) => `Test Number ${i + 1}`),
        ],
      },
    ],
  };
  const fallback = extractRecommendedTests(flattened, ['Knee pain'], {
    region: 'knee_region',
    casefileTests,
  });
  assert(fallback.length > 0 && fallback.length <= MAX_GUIDED_TEST_STEPS);
  assert(!fallback.some((t) => /SPECIAL CONFIRMATORY/.test(t.name)));
}

// --- Tests are named steps, not raw sentences; capped ---
{
  const sciatica = extractRecommendedTests(load('Lumbar Region.json'), ['Sciatica'], {
    region: 'lumbar',
    casefileTests,
  });
  assert(sciatica.length <= MAX_GUIDED_TEST_STEPS);
  assert(sciatica.some((t) => /Lasegue/.test(t.name) && t.name.length < 60));
  assert(sciatica.find((t) => /Lasegue/.test(t.name)).instruction.length > 20);
  assert(!sciatica.some((t) => /^(TESTS|Age|Sex)/.test(t.name)));
  const cuff = extractRecommendedTests(load('Shoulder Region.json'), ['Cuff Disruption'], {
    region: 'shoulder',
    casefileTests,
  });
  assert(cuff.length > 0 && cuff.length <= MAX_GUIDED_TEST_STEPS, 'cuff capped');
  assert(!cuff.some((t) => t.name.length > 90 || t.name.includes('?')));
}

// --- Static graph: recorded testName is defined, outcome specific ---
{
  let s = initializeGuidedTestEngine({ assessmentId: 'x', therapistId: 'y', region: 'knee_region' });
  let guard = 0;
  while (!s.isComplete && guard++ < 20) {
    const current = getCurrentTest(s);
    assert(current, 'static graph has a current test');
    s = recordTestResult(s, current.id, 'positive');
    const last = s.completedTests[s.completedTests.length - 1];
    assert(last.testName && last.testName !== 'undefined', 'testName persisted');
  }
  assert(s.isComplete);
  const refined = generateRefinedDiagnosis(s);
  assert(refined.finalSuspectedCondition.name);
  assert(!/undefined|Physical Testing Sequence/.test(refined.finalSuspectedCondition.name));
  assert(prepareForPersistence(s, 'y').tests.every((t) => t.testName));
}

// --- Dynamic outcome names the condition; duplicate ids do not collapse ---
{
  const tests = [
    { id: 'dup', name: 'Straight Leg Raise', associatedConditions: ['Sciatica'] },
    { id: 'dup', name: 'Slump Test', associatedConditions: ['Sciatica'] },
  ];
  let s = initializeGuidedTestEngine({
    assessmentId: 'x',
    therapistId: 'y',
    region: 'lumbar',
    recommendedTests: tests,
    suspectedCondition: 'Sciatica',
  });
  s = recordTestResult(s, getCurrentTest(s).id, 'positive');
  assert(!s.isComplete, 'second test still runs despite shared library id');
  s = recordTestResult(s, getCurrentTest(s).id, 'positive');
  assert(s.isComplete);
  const persistence = prepareForPersistence(s, 'y');
  assert.equal(persistence.refinedDiagnosis.finalSuspectedCondition, 'Sciatica');
  assert.deepEqual(persistence.refinedDiagnosis.confirmedConditions, ['Sciatica']);

  let neg = initializeGuidedTestEngine({
    assessmentId: 'x',
    therapistId: 'y',
    region: 'lumbar',
    recommendedTests: tests,
    suspectedCondition: 'Sciatica',
  });
  neg = recordTestResult(neg, getCurrentTest(neg).id, 'negative');
  neg = recordTestResult(neg, getCurrentTest(neg).id, 'negative');
  const negPersistence = prepareForPersistence(neg, 'y');
  assert.match(negPersistence.refinedDiagnosis.finalSuspectedCondition, /Sciatica not confirmed/);
  assert.deepEqual(negPersistence.refinedDiagnosis.ruledOutConditions, ['Sciatica']);
}

// --- Chain wiring: submit filename/mapping/trace, case page, cases list ---
{
  const submit = fs.readFileSync('src/app/api/assessment/submit/route.js', 'utf8');
  assert(submit.includes("replace(/_region$/, '')"), 'region filename normalised');
  assert(submit.includes('clinical-tests-for-casefile.json'), 'mapping loaded');
  assert(submit.includes('skippedClinicianTests'), 'skipped checks persisted');
  assert(submit.includes('temporaryDiagnosis'), 'temporary diagnosis persisted');
  const model = fs.readFileSync('src/models/DiagnosisSession.js', 'utf8');
  assert(model.includes('skippedClinicianTests'), 'schema keeps skipped checks');
  assert(model.includes('testType: String'), 'schema keeps testType');
  const casePage = fs.readFileSync(
    'src/app/(dashboard)/(clinician)/clinician/cases/[id]/page.js',
    'utf8'
  );
  assert(!casePage.includes('if (displayTests.length === 0) return null'));
  assert(casePage.includes('Start Test'), 'Start Test visible in empty state too');
  assert(casePage.includes('Clinician Checks Still To Do'));
  assert(casePage.includes('Claim this case'));
  const casesPage = fs.readFileSync(
    'src/app/(dashboard)/(clinician)/clinician/cases/page.js',
    'utf8'
  );
  assert(casesPage.includes("clinicianId: null, status: { \$in: ['pending_review', 'submitted_to_therapist'] }"), 'new cases visible');
}

console.log('test_20261222_engine_clinician: all assertions passed');
