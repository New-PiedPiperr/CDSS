/**
 * 22 Dec 2026 client fixes: elbow branching, split compounds, conditional
 * level, clinician-only bypass, red-flag overlay trigger, wrist/hip layman
 * wording, and a full walk of every region against its rules document.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
  getAssessmentSummary, collectSkippedClinicianTests,
} = require('../src/lib/branching-assessment-engine');

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));

// Walk a region answering first option (or a chooser), return seen questions.
function walk(file, chooser, biodata = { age: 45, sex: 'male' }, role = 'patient') {
  let state = initializeEngine(load(file), biodata, { role });
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    const answer = chooser ? chooser(q, state) : q.answers[0]?.value;
    if (answer === undefined) break;
    state = processAnswer(state, q.id, answer);
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  return { state, seen };
}

// --- Elbow: outer pain reaches lateral, never medial/biceps questions
{
  const { state, seen } = walk('Elbow Region.json', (q) =>
    q.id === 'elbow_q1' ? 'On the outer part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' ? 'No'
      : q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
        q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value);
  assert.strictEqual(state.temporaryDiagnosis, 'Lateral Elbow Tendinopathy',
    'all-red outer walk must diagnose lateral tendinopathy');
  const ids = seen.map((q) => q.id);
  assert(ids.includes('elbow_lat_q1'), 'outer pain must reach lateral questions');
  assert(!ids.some((i) => i.startsWith('elbow_med') || i.startsWith('elbow_dbt') || i.startsWith('elbow_av')),
    'outer pain must not see medial/biceps questions: ' + ids.join(','));
  assert(!seen.some((q) => q.clinicianOnly), 'patient must not see clinician-only elbow tests');
  console.log('elbow outer branching OK', ids.length, 'questions');
}
// --- Elbow: inner pain never asks Maudsley/lateral first
{
  const { state, seen } = walk('Elbow Region.json', (q) =>
    q.id === 'elbow_q1' ? 'At the inner part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' || q.id === 'elbow_uln_q1' ? 'No'
      : q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
        q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value);
  assert.strictEqual(state.temporaryDiagnosis, 'Medial Epicondylitis',
    'inner walk must diagnose medial epicondylitis');
  const ids = seen.map((q) => q.id);
  assert(ids.includes('elbow_med_q1') && !ids.some((i) => i.startsWith('elbow_lat')),
    'inner pain must reach medial, not lateral');
  console.log('elbow inner branching OK');
}
// --- Elbow Q5 split, Q6 level only if yes, no diagnosis in options, layman
{
  const j = load('Elbow Region.json');
  const qs = j.conditions.flatMap((c) => c.questions);
  for (const id of ['elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'])
    assert(qs.find((q) => q.id === id), id + ' missing');
  assert(!qs.some((q) => q.answers.some((a) => /tendinopathy|epicondylitis/i.test(a.value))),
    'diagnosis name leaked into elbow options');
  assert(qs.find((q) => q.id === 'elbow_ra_q4').question.includes('outer side of your elbow'));
  const no = walk('Elbow Region.json', (q) => q.id === 'elbow_q1' ? 'On the outer part' : 'No');
  assert(!no.seen.some((q) => q.id === 'elbow_lat_q1_level'), 'level shown despite No');
  const yes = walk('Elbow Region.json', (q) =>
    q.id === 'elbow_q1' ? 'On the outer part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' ? 'No'
      : q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
        q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value);
  assert(yes.seen.some((q) => q.id === 'elbow_lat_q1_level'), 'level missing after Yes');
  console.log('elbow Q5/Q6/layman OK');
}
// --- Red flag: tearing sensation logged for clinician, no patient banner
{
  let state = initializeEngine(load('Elbow Region.json'), { age: 45, sex: 'male' });
  state = processAnswer(state, 'elbow_q1', 'In the front');
  state = processAnswer(state, 'elbow_av_q3', 'Yes');
  assert(!state.pendingRedFlag, 'red flag must not create patient banner'); assert(/tearing/i.test(state.redFlags[0].redFlagText), 'red flag log text missing');
  assert(state.redFlags.length === 1, 'red flag not recorded');
  console.log('red flag silent log OK');
}
// --- Clinician role sees provocative tests; patient summary notes skipped
{
  const elbowRed = (q) =>
    q.id === 'elbow_q1' ? 'On the outer part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' ? 'No'
      : q.answers.find((a) => a.effects.optionColor === 'red')?.value ||
        q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value;
  const clin = walk('Elbow Region.json', elbowRed, { age: 45, sex: 'male' }, 'clinician');
  assert(clin.seen.some((q) => q.id === 'elbow_lat_test1'), 'clinician must see Maudsley');
  const pat = walk('Elbow Region.json', elbowRed);
  const summary = getAssessmentSummary(pat.state);
  assert(summary.skippedClinicianTests.length > 0 && summary.confidenceNote, 'skipped tests/confidence note missing');
  console.log('clinician bypass + confidence OK, skipped', summary.skippedClinicianTests.length);
}
// --- Wrist wording / splits / multiselect
{
  const j = load('Wrist Region.json');
  const qs = j.conditions.flatMap((c) => c.questions);
  const byId = Object.fromEntries(qs.map((q) => [q.id, q]));
  assert(byId.wrist_region_q2.question === 'How did your symptoms start?');
  assert(byId.wrist_region_q3.inputType === 'multiselect');
  assert(byId.wrist_region_q3.answers.some((a) => a.value === 'Unable to pinpoint the location'));
  assert(byId.wrist_region_q3.answers.some((a) => a.value === 'Dull pain'));
  for (const id of ['wrist_rest_q', 'wrist_night_q', 'wrist_radiate_forearm_q'])
    assert(byId[id], id + ' missing (split compound)');
  assert(byId.wrist_region_q42.question === 'Is there a lump or swelling on your wrist?');
  // Scaphoid delayed-presentation question (was wrist_region_q71 pre-rebuild).
  assert(/wait before going to hospital/.test(byId.wrist_region_q66.question));
  assert(!qs.some((q) => q.answers.some((a) => /dorsal|palmar|radial wrist|ulnar/i.test(a.value))),
    'wrist jargon option remains');
  console.log('wrist wording OK');
}
// --- Hip layman
{
  const j = load('Hip Region.json');
  const vals = j.conditions.flatMap((c) => c.questions.flatMap((q) => q.answers.map((a) => a.value)));
  assert(vals.includes('Groin or front of the hip') && vals.includes('Side of the hip'));
  assert(vals.some((v) => v.includes('Repetitive hip bending and straightening')));
  assert(!vals.some((v) => /anterior hip|lateral hip|flexion\/extension/i.test(v)), 'hip jargon remains');
  console.log('hip wording OK');
}
// --- Every region: walk completes, no junk options, no clinician Q for patient
for (const f of ['Ankle Region.json', 'Cervical Region.json', 'Elbow Region.json',
  'Hip Region.json', 'Knee Region.json', 'Lumbar Region.json',
  'Shoulder Region.json', 'Wrist Region.json']) {
  const j = load(f);
  for (const c of j.conditions) for (const q of c.questions) {
    assert(q.answers.length >= 2, `${f} ${q.id} has <2 answers`);
    for (const a of q.answers)
      assert(!/^(objective|observation|red flag|special confirmatory tests)$/i.test(a.value),
        `${f} ${q.id} junk option ${a.value}`);
  }
  const { state, seen } = walk(f);
  assert(seen.length > 0, f + ' walk saw no questions');
  assert(!seen.some((q) => q.clinicianOnly), f + ' patient saw clinician-only question');
  console.log(f, 'walk OK:', seen.length, 'asked,', state.answeredQuestions.length, 'answered, complete =', state.isComplete);
}
console.log('ALL 20261222 CLIENT FIX TESTS PASS');
