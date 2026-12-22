/**
 * 22 Dec 2026 polish fixes: hip groin duplicates, knee grammar/RTA and
 * front-branch duplicate suppression, lumbar paraesthesia/weakness
 * duplicates, shoulder clavicle + duplicates, wrist lump conditional,
 * ankle lowercase/conditional. Engine dependsOn array + exclude rules.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, dependsOnSatisfied,
} = require('../src/lib/branching-assessment-engine');
const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const allQs = (f) => load(f).conditions.flatMap((c) => c.questions);
const patientQs = (f) => allQs(f).filter((q) => !q.clinicianOnly && q.patientVisible !== false);

function walk(file, chooser, role = 'patient') {
  let state = initializeEngine(load(file), { age: 45, sex: 'male' }, { role });
  const seen = [];
  for (let i = 0; i < 500; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    state = processAnswer(state, q.id, chooser(q));
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  return { state, seen };
}
const noFirst = (q1, opt, extra = {}) => (q) =>
  q.id === q1 ? opt
    : extra[q.id] !== undefined ? extra[q.id]
    : q.answers.find((a) => a.value === 'No')?.value || q.answers[0].value;
// Condition rebuild: similar questions recur across standalone
// conditions after an earlier condition is skipped; only a repeat
// within the same condition is a duplicate.
const dupTexts = (seen) => {
  const seenText = new Map(); const dups = [];
  for (const q of seen) {
    const k = q.conditionName + '|' +
      q.question.toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (seenText.has(k)) dups.push(`${seenText.get(k)}+${q.id}:${q.question}`);
    else seenText.set(k, q.id);
  }
  return dups;
};

// --- Engine: array rules AND together, exclude suppresses listed answer
{
  const answered = [
    { questionId: 'loc', answer: 'Front' },
    { questionId: 'lump', answer: 'No' },
  ];
  assert(dependsOnSatisfied(answered, { questionId: 'loc', values: ['Front'] }));
  assert(!dependsOnSatisfied(answered, [
    { questionId: 'loc', values: ['Front', 'Back'] },
    { questionId: 'lump', values: ['Yes'] },
  ]), 'array AND failed');
  assert(!dependsOnSatisfied(answered,
    { questionId: 'loc', values: ['Front'], exclude: true }), 'exclude failed');
  assert(dependsOnSatisfied(answered,
    { questionId: 'loc', values: ['Back'], exclude: true }));
  assert(!dependsOnSatisfied(answered,
    { questionId: 'missing', values: ['Yes'] }), 'unanswered parent must hide');
  console.log('dependsOn array/exclude OK');
}

// --- Hip groin: no within-condition duplicates, OA then FAI both
// skipped on No answers, FAI sitting aggravator in its own block
{
  const { state, seen } = walk('Hip Region.json',
    noFirst('hip_region_q1', 'Groin or front of the hip'));
  assert(state.isComplete, 'hip groin walk incomplete');
  assert.strictEqual(seen.length, 18, `hip groin No-first ${seen.length}`);
  assert(!state.temporaryDiagnosis, 'hip groin No-first walk must not diagnose');
  assert.deepStrictEqual(dupTexts(seen), [], 'hip groin duplicates remain');
  const agg = seen.find((q) => q.id === 'hip_region_q5');
  assert(agg.answers.some((a) => /walking/i.test(a.value)), 'OA aggravator missing');
  const faiAgg = seen.find((q) => q.id === 'hip_region_q50');
  assert(faiAgg && faiAgg.answers.some((a) => /sitting/i.test(a.value)),
    'FAI sitting aggravator missing from FAI block');
  assert(!patientQs('Hip Region.json').some((q) =>
    q.answers.some((a) => /advanced oa/i.test(a.effects?.red_flag_text || ''))),
    'Advanced OA note remains');
  console.log('hip groin OK, walk', seen.length);
}

// --- Knee front (trauma+fever Yes): no duplicates, grammar/plain language.
// Soft-age red branching: Muscle Strains confirms on its red first
// options and stops the walk at 16, before ligament/OA.
{
  const { state, seen } = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Front of the knee (around the kneecap)'
      : ['knee_region_q2', 'knee_general_fever'].includes(q.id) ? 'Yes'
      : q.answers[0].value);
  assert(state.isComplete, 'knee front walk incomplete');
  assert.strictEqual(seen.length, 16, `knee front ${seen.length}`);
  assert.strictEqual(state.temporaryDiagnosis, 'Muscle Strains');
  assert(!seen.some((q) => ['knee_region_q45', 'knee_region_q52'].includes(q.id)),
    'ligament/OA entered after Muscle Strains confirmed');
  assert.deepStrictEqual(dupTexts(seen), [], 'knee front duplicates remain');
  const bad = /\bRTA\b|prosthesis|immunosuppression|malaise|do your pain|is chills|\?\?/i;
  for (const q of patientQs('Knee Region.json'))
    assert(!bad.test(q.question), `knee wording: ${q.id} ${q.question}`);
  // First-option inner walk (trauma+fever Yes) likewise stops at
  // Muscle Strains: 17 questions, OA block never entered.
  const inner = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Inner side of the knee' : q.answers[0].value);
  assert.strictEqual(inner.seen.length, 17, `knee inner ${inner.seen.length}`);
  assert.strictEqual(inner.state.temporaryDiagnosis, 'Muscle Strains');
  assert(!inner.seen.some((q) => q.id === 'knee_region_q54'),
    'OA rest question asked after Muscle Strains confirmed');
  // OA block still entered from other locations without trauma
  // (muscle/ligament gated out): inner walk confirms through
  // meniscus into OA at 22 questions.
  const innerNoTrauma = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Inner side of the knee'
      : ['knee_region_q2', 'knee_general_fever'].includes(q.id) ? 'No'
      : q.answers[0].value);
  assert.strictEqual(innerNoTrauma.seen.length, 22,
    `knee inner no-trauma ${innerNoTrauma.seen.length}`);
  assert(innerNoTrauma.seen.some((q) => q.id === 'knee_region_q54'),
    'OA rest question lost for inner knee');
  assert.strictEqual(innerNoTrauma.state.temporaryDiagnosis, 'Knee Osteoarthritis');
  console.log('knee front OK, walk', seen.length);
}

// --- Lumbar: no paraesthesia, no numbness/weakness duplicates, conditionals
{
  const qs = patientQs('Lumbar Region.json');
  assert(!qs.some((q) => /paraesthesia/i.test(q.question)), 'paraesthesia remains');
  const { state, seen } = walk('Lumbar Region.json', noFirst('lumbar_q1', 'Lower back only'));
  assert(state.isComplete, 'lumbar walk incomplete');
  assert.deepStrictEqual(dupTexts(seen), [], 'lumbar duplicates remain');
  assert(!seen.some((q) => q.id === 'lumbar_q21'), 'numbness follow-up shown after No');
  const numb = walk('Lumbar Region.json',
    noFirst('lumbar_q1', 'Radiates down one leg',
      { lumbar_q6: 'Yes', lumbar_q19: 'Yes', lumbar_q20: 'Yes' }));
  assert(numb.seen.some((q) => q.id === 'lumbar_q21'), 'numbness follow-up missing after Yes');
  console.log('lumbar OK, walk', seen.length);
}

// --- Shoulder: collarbone wording, no tingling/onset/location duplicates
{
  const qs = patientQs('Shoulder Region.json');
  assert(!qs.some((q) => /clavicle/i.test(q.question)), 'clavicle remains');
  assert(qs.find((q) => q.id === 'shoulder_q14').question.includes('collarbone'));
  const { state, seen } = walk('Shoulder Region.json', noFirst('shoulder_q1', 'Collarbone area'));
  assert(state.isComplete, 'shoulder walk incomplete');
  assert.deepStrictEqual(dupTexts(seen), [], 'shoulder duplicates remain');
  console.log('shoulder OK, walk', seen.length);
}

// --- Wrist: lump follow-ups only after Yes, no night/radiate duplicates
{
  const noLump = walk('Wrist Region.json',
    noFirst('wrist_region_q1', 'Palm side of wrist/hand'));
  assert(noLump.state.isComplete, 'wrist palm walk incomplete');
  assert(!noLump.seen.some((q) => ['wrist_region_q43', 'wrist_region_q44',
    'wrist_region_q45', 'wrist_region_q46', 'wrist_region_q50',
    'wrist_region_q51'].includes(q.id)), 'lump follow-up shown after No');
  assert.deepStrictEqual(dupTexts(noLump.seen), [], 'wrist palm duplicates remain');
  const lump = walk('Wrist Region.json', noFirst('wrist_region_q1',
    'Palm side of wrist/hand',
    { wrist_region_q42: 'Yes', wrist_region_q44: 'Yes' }));
  for (const id of ['wrist_region_q43', 'wrist_region_q44', 'wrist_region_q50',
    'wrist_region_q51'])
    assert(lump.seen.some((q) => q.id === id), `lump follow-up ${id} missing after Yes`);
  assert.strictEqual(lump.state.temporaryDiagnosis, 'Ganglion Cyst',
    'lump Yes walk must diagnose ganglion cyst');
  console.log('wrist lump OK, walks', noLump.seen.length, lump.seen.length);
}

// --- Ankle: capitalised stiffness timing, only after stiffness Yes
{
  const qs = patientQs('Ankle Region.json');
  assert(!qs.some((q) => /^[a-z]/.test(q.question)), 'lowercase question remains');
  const q4 = qs.find((q) => q.id === 'ankle_q4');
  assert.strictEqual(q4.question, 'When is the stiffness worst?');
  const stiff = walk('Ankle Region.json',
    noFirst('ankle_q1', 'Heel', { ankle_q3: 'Yes' }));
  assert(stiff.seen.some((q) => q.id === 'ankle_q4'), 'stiffness timing missing');
  const notStiff = walk('Ankle Region.json', noFirst('ankle_q1', 'Heel'));
  assert(!notStiff.seen.some((q) => q.id === 'ankle_q4'), 'stiffness timing after No');
  console.log('ankle OK');
}

// --- Every region first-option walk completes, no exact duplicate text
for (const f of ['Ankle Region.json', 'Cervical Region.json', 'Elbow Region.json',
  'Hip Region.json', 'Knee Region.json', 'Lumbar Region.json',
  'Shoulder Region.json', 'Wrist Region.json']) {
  const { state, seen } = walk(f, (q) => q.answers[0].value);
  assert(state.isComplete, `${f} first-option walk incomplete`);
  assert.deepStrictEqual(dupTexts(seen), [], `${f} duplicates: ${dupTexts(seen)}`);
  console.log(f, 'first-option walk', seen.length);
}
console.log('ALL 20261222 POLISH FIX TESTS PASS');
