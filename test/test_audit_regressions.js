/**
 * Regression tests for the clinical audit findings:
 * 1. Mandatory / safety-screening questions cannot be skipped; Hip recent fall routes to
 *    weight-bearing fracture screen instead of ruling out Hip OA and jumping to another
 *    location question, and alwaysAsk safety questions still run before completion.
 * 2. Optional skips are isolated (do not trigger Color Rule jumps across multiple
 *    "Where is the pain located?" conditions), preserve conditionContext, separate skipped
 *    items in getAssessmentSummary, and exclude skipped entries from prepareForAiAnalysis.
 * 3. Authoritative Elbow/Hip/Wrist runtime rules match Dr. Odetunde opening questions and
 *    contain zero duplicate question IDs or mojibake artifacts.
 * 4. Wrist CTS intake separates anatomical pain location (select) from nerve symptom
 *    distribution (multiselect).
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
  getAssessmentSummary,
  prepareForAiAnalysis,
} = require('../src/lib/branching-assessment-engine');

function loadRegion(fileName) {
  return JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'public', 'rules', fileName), 'utf8')
  );
}

console.log('=== TEST SUITE: CLINICAL AUDIT REGRESSIONS ===\n');

// ---------------------------------------------------------------------------
// 1. HIP: Recent fall must trigger red flag + fracture weight-bearing check,
//    never rule out Hip OA to jump straight to GTPS "Where is the pain located?",
//    and mandatory safety questions cannot be skipped.
// ---------------------------------------------------------------------------
{
  const hipRules = loadRegion('Hip Region.json');
  let state = initializeEngine(hipRules);

  const q1 = getCurrentQuestion(state);
  assert.strictEqual(q1.id, 'hip_hiposthipoa_q1');
  state = processAnswer(state, q1.id, 'Groin or front of the hip');

  const q2 = getCurrentQuestion(state);
  assert.strictEqual(q2.id, 'hip_hiposthipoa_q2');
  assert.strictEqual(q2.mandatory, true, 'Hip recent fall question must be mandatory');

  // Attempt to skip mandatory trauma question — must stay on q2
  const afterSkipAttempt = processAnswer(state, q2.id, 'Skipped');
  assert.strictEqual(
    getCurrentQuestion(afterSkipAttempt).id,
    'hip_hiposthipoa_q2',
    'Skipping mandatory safety question must not advance engine'
  );
  assert.strictEqual(
    afterSkipAttempt.answeredQuestions.length,
    state.answeredQuestions.length,
    'Skipping mandatory safety question must not record a skip'
  );

  // Answer Yes to recent fall -> red flag + immediate jump to Inability to bear weight
  state = processAnswer(state, q2.id, 'Yes (Rule out fracture)');
  assert.ok(state.redFlags.length >= 1, 'Hip fall Yes must raise a red flag');
  const qNext = getCurrentQuestion(state);
  assert.strictEqual(
    qNext.id,
    'hip_hiposthipoa_q23',
    `Expected immediate jump to hip_hiposthipoa_q23 (Inability to bear weight?), got ${qNext?.id} (${qNext?.question})`
  );
  assert.strictEqual(qNext.mandatory, true, 'Inability to bear weight must be mandatory');

  // Answering No to weight-bearing deficit proceeds straight into the rest of the urgent safety screen (q24)
  state = processAnswer(state, qNext.id, 'No');
  const qAfter23 = getCurrentQuestion(state);
  assert.strictEqual(
    qAfter23.id,
    'hip_hiposthipoa_q24',
    `Expected urgent safety continuation to hip_hiposthipoa_q24, got ${qAfter23?.id}`
  );

  // Separate check: if Hip OA is ruled out at Q1 (Lateral hip pain -> GTPS),
  // systemic alwaysAsk safety questions (q2, q23..q28) must still run before completion.
  let ruleOutState = initializeEngine(hipRules);
  ruleOutState = processAnswer(
    ruleOutState,
    'hip_hiposthipoa_q1',
    'Lateral (side) of the hip'
  );
  assert.ok(ruleOutState.ruledOutConditions.has('HIP OSTEOARTHRITIS (Hip OA)'));

  const seenIds = new Set();
  let guard = 0;
  let cur = getCurrentQuestion(ruleOutState);
  while (cur && guard < 150) {
    seenIds.add(cur.id);
    const firstOpt = (cur.answers || cur.options)[0];
    ruleOutState = processAnswer(ruleOutState, cur.id, firstOpt.value);
    if (ruleOutState.isComplete) break;
    cur = getCurrentQuestion(ruleOutState);
    guard++;
  }

  for (const requiredId of [
    'hip_hiposthipoa_q2',
    'hip_hiposthipoa_q23',
    'hip_hiposthipoa_q24',
    'hip_hiposthipoa_q25',
    'hip_hiposthipoa_q26',
    'hip_hiposthipoa_q27',
    'hip_hiposthipoa_q28',
  ]) {
    assert.ok(
      seenIds.has(requiredId),
      `Mandatory hip safety screen ${requiredId} must still be asked after Hip OA rule-out`
    );
  }
  // Duplicate non-colored trauma question inside GTPS (q16) should not re-ask after GTPS q2
  assert.ok(
    !seenIds.has('hip_gretropaisyngtp_q16'),
    'Redundant non-red GTPS trauma repeat (hip_gretropaisyngtp_q16) should be deduplicated after GTPS q2'
  );
  console.log('  PASS [1]: Hip fall red-flag routing & unskippable safety screening');
}

// ---------------------------------------------------------------------------
// 2. OPTIONAL SKIP ISOLATION & SUMMARY LABELLING
//    Skipping an optional colored question must NOT falsely trigger Color Rule
//    cascades across conditions or mark skipped answers as confirmed checks.
// ---------------------------------------------------------------------------
{
  const wristRules = loadRegion('Wrist Region.json');
  let state = initializeEngine(wristRules);

  const q1 = getCurrentQuestion(state);
  assert.strictEqual(q1.id, 'wrist_cartunsyncts_q1');
  assert.strictEqual(
    q1.mandatory,
    false,
    'Wrist location question is non-safety/optional'
  );

  // Skip q1 -> must stay within CTS progression (q1_dist), NOT trigger Color Rule to De Quervain's q1!
  state = processAnswer(state, q1.id, 'Skipped');
  assert.ok(
    !state.ruledOutConditions.has('CARPAL TUNNEL SYNDROME (CTS)'),
    'Optional Skip must not falsely rule out CTS via Color Rule'
  );
  const qDist = getCurrentQuestion(state);
  assert.strictEqual(
    qDist.id,
    'wrist_cartunsyncts_q1_dist',
    `Expected progression to wrist_cartunsyncts_q1_dist after skip, got ${qDist?.id}`
  );

  // Answer q1_dist with multiselect array
  state = processAnswer(state, qDist.id, [
    'Thumb, index, middle, and radial half of ring finger (CLASSIC CTS)',
  ]);

  const summary = getAssessmentSummary(state);
  assert.strictEqual(
    summary.answeredCount,
    1,
    'Skipped item must not increment answeredCount'
  );
  assert.strictEqual(summary.questionsSkipped.length, 1);
  assert.strictEqual(
    summary.questionsSkipped[0].conditionContext,
    'CARPAL TUNNEL SYNDROME (CTS)'
  );
  assert.ok(
    summary.unansweredSafetyCount > 0,
    'Summary must flag pending alwaysAsk wrist safety screens'
  );

  const aiPayload = prepareForAiAnalysis(state, {
    fullName: 'Test',
    age: 30,
    sex: 'Female',
  });
  assert.strictEqual(aiPayload.symptomData.length, 1);
  assert.strictEqual(aiPayload.symptomData[0].questionId, 'wrist_cartunsyncts_q1_dist');
  console.log(
    '  PASS [2]: Optional skip isolation, conditionContext & summary/AI separation'
  );
}

// ---------------------------------------------------------------------------
// 3. AUTHORITATIVE RUNTIME RULES INTEGRITY & ELBOW/WRIST/HIP CHECKS
// ---------------------------------------------------------------------------
{
  const elbowRules = loadRegion('Elbow Region.json');
  const elbowState = initializeEngine(elbowRules);
  const elbowQ1 = getCurrentQuestion(elbowState);
  assert.strictEqual(
    elbowQ1.question,
    'What part of the elbow do you feel pain?',
    'Elbow opening question must match authoritative Dr. Odetunde v2 rules'
  );

  for (const file of fs
    .readdirSync(path.join(__dirname, '..', 'public', 'rules'))
    .filter((f) => f.endsWith(' Region.json'))) {
    const raw = fs.readFileSync(
      path.join(__dirname, '..', 'public', 'rules', file),
      'utf8'
    );
    assert.ok(
      !raw.includes('\u00e2\u2020\u2019'),
      `${file} must not contain mojibake arrows`
    );
    const data = JSON.parse(raw);
    const seen = new Set();
    for (const c of data.conditions) {
      for (const q of c.questions) {
        assert.ok(!seen.has(q.id), `Duplicate question ID ${q.id} in ${file}`);
        seen.add(q.id);
      }
    }
  }
  console.log(
    '  PASS [3]: Authoritative region opening questions, zero duplicate IDs, clean UTF-8'
  );
}

// ---------------------------------------------------------------------------
// 4. WRIST CTS SEPARATES PAIN LOCATION (SELECT) & NERVE DISTRIBUTION (MULTISELECT)
// ---------------------------------------------------------------------------
{
  const wristRules = loadRegion('Wrist Region.json');
  const cts = wristRules.conditions.find(
    (c) => c.name === 'CARPAL TUNNEL SYNDROME (CTS)'
  );
  assert.ok(cts);
  const qLoc = cts.questions.find((q) => q.id === 'wrist_cartunsyncts_q1');
  const qDist = cts.questions.find((q) => q.id === 'wrist_cartunsyncts_q1_dist');
  assert.ok(qLoc && qDist);
  assert.strictEqual(qLoc.inputType, 'select');
  assert.ok(
    !qLoc.options.some((o) => /thumb, index, middle|whole hand/i.test(o.value)),
    'Wrist pain location question must no longer mix finger nerve distribution options'
  );
  assert.strictEqual(qDist.inputType, 'multiselect');
  assert.ok(
    qDist.options.some((o) => /thumb, index, middle/i.test(o.value)),
    'Wrist symptom distribution question must include classic median nerve digit option'
  );
  console.log(
    '  PASS [4]: Wrist intake cleanly separates pain location and symptom distribution'
  );
}

console.log('\n=== ALL CLINICAL AUDIT REGRESSION TESTS PASSED ===\n');
