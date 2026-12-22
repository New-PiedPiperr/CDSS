// Ankle Q12 No must advance to the next condition, and clinician
// dashboard counts/queue must include unassigned pickup cases.
const fs = require('fs');
const assert = require('assert');

(async () => {
  const eng = await import('../src/lib/branching-assessment-engine.js');
  const rules = JSON.parse(fs.readFileSync('public/rules/Ankle Region.json', 'utf8'));

  // Defining (red) question first in the three ankle conditions that
  // used to open with a plain history/risk question.
  const firstId = (name) =>
    rules.conditions.find((c) => c.name === name).questions[0].id;
  assert.strictEqual(firstId('Deltoid Ligament Tear'), 'ankle_q34_inner_pain');
  assert.strictEqual(firstId('MALLEOLAR FRACTURES OF THE ANKLE'), 'ankle_q39');
  assert.strictEqual(firstId('CALCANEAL FRACTURES'), 'ankle_q45');

  // No walk: Q12 is Deltoid inner pain; No skips Deltoid entirely and
  // advances to the next condition instead of asking fibula history.
  let state = eng.initializeEngine(rules, { age: 30, sex: 'Male' });
  const seen = [];
  for (let i = 1; i <= 30; i++) {
    const q = eng.getCurrentQuestion(state);
    if (!q) break;
    seen.push(q.id);
    const answer = q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value;
    state = eng.processAnswer(state, q.id, answer);
    if (i === 12) {
      assert.strictEqual(q.id, 'ankle_q34_inner_pain', `Q12 was ${q.id}`);
      assert.strictEqual(
        eng.getCurrentQuestion(state)?.id,
        'ankle_q35',
        'Q12 No must advance to next condition (Tears of Inferior Tibiofibular Ligaments)'
      );
    }
    if (state.isComplete) break;
  }
  assert(!seen.includes('ankle_q34'), 'fibula history must not follow a Deltoid No');
  assert(!seen.includes('ankle_q38'), 'sports must not follow a Malleolar No');
  assert(!seen.includes('ankle_q44'), 'osteoporosis must not follow a Calcaneal No');
  assert(state.isComplete, 'ankle No walk completes');

  // Yes path still collects the plain history question and diagnoses.
  state = eng.initializeEngine(rules, { age: 30, sex: 'Male' });
  const yesSeen = [];
  for (let i = 0; i < 40 && !state.isComplete; i++) {
    const q = eng.getCurrentQuestion(state);
    if (!q) break;
    yesSeen.push(q.id);
    // Rule out everything before Deltoid, then confirm Deltoid.
    const answer =
      q.conditionName === 'Deltoid Ligament Tear'
        ? q.id === 'ankle_q34'
          ? 'No'
          : 'Yes'
        : q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value;
    state = eng.processAnswer(state, q.id, answer);
  }
  assert(yesSeen.includes('ankle_q34'), 'fibula history still asked on Deltoid Yes path');
  assert.strictEqual(state.temporaryDiagnosis, 'Deltoid Ligament Tear');

  // Dashboard pickup counts: assigned + unassigned awaiting pickup,
  // matching Case View, for total/review/urgent/queue/hero.
  const dash = fs.readFileSync(
    'src/app/(dashboard)/(clinician)/clinician/dashboard/page.js',
    'utf8'
  );
  assert(dash.includes("{ clinicianId: null, status: { $in: PICKUP_STATUSES } }"), 'pickup filter');
  assert(dash.includes('DiagnosisSession.countDocuments(openVisibleCases)'), 'review count includes pickup');
  assert(dash.includes('...openVisibleCases'), 'urgent/total include pickup');
  assert(dash.includes('DiagnosisSession.find(visibleCases)'), 'queue includes pickup');
  assert(dash.includes('pickupCount'), 'hero pickup count');
  assert(!dash.includes('DiagnosisSession.find({ clinicianId })'), 'no assigned-only queue');

  // Answer advance is synchronous and a just-completed state is not
  // reverted by the load effect.
  const qe = fs.readFileSync(
    'src/app/(dashboard)/(patient)/patient/assessment/components/QuestionEngine.js',
    'utf8'
  );
  assert(!qe.includes('setTimeout'), 'no delayed advance timer');
  assert(
    qe.includes("engineState.isComplete && currentStep === 'questions'"),
    'complete state only reverted when returning from summary'
  );

  console.log('ankle Q12 No advance + dashboard pickup counts: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
