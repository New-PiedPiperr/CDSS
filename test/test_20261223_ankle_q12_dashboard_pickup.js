// Ankle emergency/location branching, and clinician
// dashboard counts/queue must include unassigned pickup cases.
const fs = require('fs');
const assert = require('assert');

(async () => {
  const eng = await import('../src/lib/branching-assessment-engine.js');
  const rules = JSON.parse(fs.readFileSync('public/rules/Ankle Region.json', 'utf8'));

  // Emergency/location order: compartment first, cannot-bear-weight
  // opens malleolar, calcaneal opens with its defining question.
  const firstId = (name) =>
    rules.conditions.find((c) => c.name === name).questions[0].id;
  assert.strictEqual(firstId('Deltoid Ligament Tear'), 'ankle_q34_inner_pain');
  assert.strictEqual(firstId('MALLEOLAR FRACTURES OF THE ANKLE'), 'ankle_q43');
  assert.strictEqual(firstId('CALCANEAL FRACTURES'), 'ankle_q45');
  assert.strictEqual(rules.conditions[1].name, 'Foot Compartment Syndrome');

  const run = (chooser) => {
    let state = eng.initializeEngine(rules, { age: 30, sex: 'Male' });
    const seen = [];
    for (let i = 0; i < 60 && !state.isComplete; i++) {
      const q = eng.getCurrentQuestion(state);
      if (!q) break;
      seen.push(q.id);
      state = eng.processAnswer(state, q.id, chooser(q));
    }
    return { state, seen };
  };
  const no = (q) => q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value;

  // Heel No walk completes with no diagnosis; deltoid/fracture history
  // questions are location-gated out.
  const heel = run(no);
  assert(heel.state.isComplete && !heel.state.temporaryDiagnosis);
  assert(!heel.seen.includes('ankle_q34'), 'deltoid history on heel path');
  assert(!heel.seen.includes('ankle_q38'), 'malleolar sports on heel path');

  // Ankle, can bear weight, umbrella Yes, acute reds diagnose acute.
  const acute = run((q) => {
    if (q.id === 'ankle_q1') return 'Ankle';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.conditionName === 'MALLEOLAR FRACTURES OF THE ANKLE')
      return q.id === 'ankle_q43' ? 'Yes' : 'No';
    if (q.conditionName === 'ANKLE LIGAMENT INJURIES') return 'Yes';
    if (q.conditionName === 'Acute Injury of Lateral Ligaments')
      return q.answers.find((a) => a.effects?.optionColor === 'red')?.value || 'Yes';
    return no(q);
  });
  assert.strictEqual(acute.state.temporaryDiagnosis,
    'Acute Injury of Lateral Ligaments');

  // Cannot bear weight: no sprain/chronic diagnosis even if every
  // later answer is Yes; compartment screen runs first.
  const cannot = run((q) => {
    if (q.id === 'ankle_q1') return 'Ankle';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.id === 'ankle_q43') return 'No';
    return q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value;
  });
  assert.notStrictEqual(cannot.state.temporaryDiagnosis,
    'Acute Injury of Lateral Ligaments');
  assert(cannot.state.redFlags.length >= 1, 'cannot-bear-weight flag missing');

  // Deltoid Yes path still collects fibula history and diagnoses,
  // after malleolar rule-out probe.
  const deltoid = run((q) => {
    if (q.id === 'ankle_q1') return 'Ankle';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.conditionName === 'MALLEOLAR FRACTURES OF THE ANKLE')
      return q.id === 'ankle_q43' ? 'Yes' : 'No';
    if (q.conditionName === 'ANKLE LIGAMENT INJURIES') return 'Yes';
    if (q.conditionName === 'Acute Injury of Lateral Ligaments') return 'No';
    if (q.conditionName === 'Deltoid Ligament Tear')
      return 'Yes'; // incl. document-red prior fibular fracture q34
    return no(q);
  });
  assert(deltoid.seen.includes('ankle_q34'), 'fibula history missing on deltoid path');
  assert.strictEqual(deltoid.state.temporaryDiagnosis, 'Deltoid Ligament Tear');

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

  console.log('ankle emergency/location branching + dashboard pickup counts: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
