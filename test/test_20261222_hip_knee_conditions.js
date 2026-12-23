/**
 * 22 Dec 2026 hip + knee condition rebuild.
 *
 * Simulates the real engine for every named condition: answering red
 * on every coloured question in the target condition (skipping earlier
 * conditions with a non-red answer) must diagnose that condition and
 * end the assessment; answering non-red on the target's first coloured
 * question must rule it out and present no further target questions.
 * Also checks age entry soft-signalling, bracket-question visibility, clinician
 * hiding, silent red flags, effect references and recommended tests.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
} = require('../src/lib/branching-assessment-engine');

const load = (f) => JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const hip = load('Hip Region.json');
const knee = load('Knee Region.json');

const isRed = (a) => a.effects && a.effects.optionColor === 'red';
const hasRed = (q) => (q.answers || []).some(isRed);

// Walk policy: general routing answers from the scenario; plain
// questions answered No / first non-flag option; coloured questions
// answered red inside the target condition and non-red elsewhere
// (first coloured non-red rules that condition out and skips the
// rest). With flipTarget, the target's first coloured question that
// offers a non-red option is answered non-red instead.
function walk(data, scenario, target, flipTarget = false, plainYes = []) {
  let state = initializeEngine(data, scenario.biodata, { role: 'patient' });
  const seen = [];
  let flipped = false;
  for (let i = 0; i < 500; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    let answer;
    if (scenario.general[q.id] !== undefined) {
      answer = scenario.general[q.id];
    } else if (plainYes.includes(q.id)) {
      answer = 'Yes';
    } else if (!hasRed(q)) {
      const noFlag = q.answers.find((a) => !a.effects.redFlag);
      answer = (q.answers.find((a) => a.value === 'No') || noFlag || q.answers[0]).value;
    } else if (q.conditionName === target && !flipTarget) {
      answer = q.answers.find(isRed).value;
    } else if (q.conditionName === target && flipTarget && !flipped
      && q.answers.some((a) => !isRed(a))) {
      answer = q.answers.find((a) => !isRed(a)).value;
      flipped = true;
      seen.flippedAt = seen.length - 1;
    } else if (q.conditionName === target && flipTarget && flipped) {
      answer = q.answers.find(isRed).value; // must never be reached
    } else {
      const nonRed = q.answers.find((a) => !isRed(a));
      answer = (nonRed || q.answers.find(isRed)).value;
    }
    state = processAnswer(state, q.id, answer);
    assert.strictEqual(state.pendingRedFlag, null,
      `red flag not silent at ${q.id}`);
  }
  assert(state.isComplete, `${target}: walk did not complete`);
  return { state, seen };
}

const HIP_GROIN = 'Groin or front of the hip';
const HIP_SIDE = 'Side of the hip';
const HIP_SNAP = 'Front of the hip with snapping or clicking';
const HIP_DEEP = 'Deep in the groin';
const KNEE_FRONT = 'Front of the knee (around the kneecap)';
const KNEE_BELOW = 'Below the kneecap';
const KNEE_INNER = 'Inner side of the knee';
const KNEE_OUTER = 'Outer side of the knee';
const KNEE_BACK = 'Back of the knee';
const KNEE_DEEP = 'Deep inside the knee or all over';

const hipScenario = (age, loc, sex = 'female') => ({
  biodata: { age, sex }, general: { hip_region_q1: loc },
});
const kneeScenario = (age, loc, trauma, fever, sex = 'female') => ({
  biodata: { age, sex },
  general: { knee_region_q1: loc, knee_region_q2: trauma, knee_general_fever: fever },
});

const cases = [
  // Hip: 6 doc conditions
  [hip, 'Hip Osteoarthritis', hipScenario(50, HIP_GROIN)],
  [hip, 'Greater Trochanteric Pain Syndrome', hipScenario(40, HIP_SIDE)],
  [hip, 'Femoroacetabular Impingement',
    { biodata: { age: 25, sex: 'female' },
      general: { hip_region_q1: HIP_GROIN,
        hip_region_q3: 'Gradually, without a clear cause',
        hip_region_q4: 'Sharp' } }],
  [hip, 'Hip Labral Tear', hipScenario(30, HIP_DEEP)],
  [hip, 'Avascular Necrosis', hipScenario(30, HIP_DEEP)],
  [hip, 'Snapping Hip Syndrome', hipScenario(25, HIP_SNAP)],
  [hip, 'Snapping Hip Syndrome', hipScenario(25, HIP_SIDE)],
  // Knee: 13 doc conditions
  [knee, 'Patellofemoral Pain Syndrome', kneeScenario(25, KNEE_FRONT, 'No', 'No')],
  [knee, 'Meniscus Tears', kneeScenario(30, KNEE_INNER, 'No', 'No')],
  [knee, 'Muscle Strains', kneeScenario(30, KNEE_BACK, 'Yes', 'No')],
  [knee, 'Ligament Sprains', kneeScenario(30, KNEE_BACK, 'Yes', 'No')],
  [knee, 'Knee Osteoarthritis', kneeScenario(55, KNEE_INNER, 'No', 'No')],
  [knee, 'Patellar Dislocation / Subluxation', kneeScenario(20, KNEE_FRONT, 'Yes', 'No')],
  [knee, 'Knee Fractures', kneeScenario(30, KNEE_BACK, 'Yes', 'No')],
  [knee, 'Iliotibial Band Syndrome', kneeScenario(30, KNEE_OUTER, 'No', 'No')],
  [knee, 'Patellar / Quadriceps Tendinopathy', kneeScenario(25, KNEE_BELOW, 'No', 'No')],
  [knee, 'Pes Anserine Bursitis', kneeScenario(55, KNEE_INNER, 'No', 'No')],
  [knee, 'Osteochondritis Dissecans', kneeScenario(15, KNEE_DEEP, 'No', 'No', 'male')],
  [knee, 'Baker’s Cyst', kneeScenario(50, KNEE_BACK, 'No', 'No')],
  [knee, 'Inflammatory / Septic Arthritis', kneeScenario(55, KNEE_BACK, 'No', 'Yes')],
];

// --- Red-all diagnoses and ends; non-red first coloured skips the rest
for (const [data, target, scenario] of cases) {
  const cond = data.conditions.find((c) => c.name === target);
  assert(cond, `${target} condition missing`);
  const coloured = cond.questions.filter((q) => !q.clinicianOnly && hasRed(q));
  assert(coloured.length >= 3, `${target}: only ${coloured.length} coloured questions`);

  const red = walk(data, scenario, target);
  assert.strictEqual(red.state.temporaryDiagnosis, target,
    `${target}: red-all diagnosed ${red.state.temporaryDiagnosis}`);
  assert.strictEqual(red.state.completionReason, 'diagnosed_by_red_option',
    `${target}: ended by ${red.state.completionReason}, not the colour rule`);
  const seenIds = red.seen.map((q) => q.id);
  for (const q of coloured)
    // Duplicate gates carried over from an earlier block are answered
    // there, not re-presented in the target block.
    assert(seenIds.includes(q.id) || q.duplicateOf,
      `${target}: coloured ${q.id} never presented`);
  assert(!red.seen.some((q) => q.clinicianOnly),
    `${target}: clinician question presented to patient`);
  const summary = completeAssessment(red.state);
  assert.strictEqual(summary.temporaryDiagnosis, target);

  const flip = walk(data, scenario, target, true);
  assert.notStrictEqual(flip.state.temporaryDiagnosis, target,
    `${target}: non-red first coloured still diagnosed it`);
  assert(flip.state.ruledOutConditions.has(target),
    `${target}: not ruled out after non-red first coloured`);
  const afterFlip = flip.seen.slice(flip.seen.flippedAt + 1);
  assert(!afterFlip.some((q) => q.conditionName === target),
    `${target}: questions still presented after non-red skip`);
  console.log(`${target}: red-all diagnoses in ${red.seen.length} answers, ` +
    `non-red skips rest (${coloured.length} coloured)`);
}

// --- Bracket-hidden patient questions are now presented, plain wording
{
  const gtps = walk(hip, hipScenario(40, HIP_SIDE), 'Greater Trochanteric Pain Syndrome');
  assert(gtps.seen.some((q) => q.id === 'hip_region_q37'), 'hip q37 sleep still hidden');
  assert(gtps.seen.some((q) => q.id === 'hip_region_q38'), 'hip q38 tenderness still hidden');
  const avn = walk(hip, hipScenario(30, HIP_DEEP), 'Avascular Necrosis');
  assert(avn.seen.some((q) => q.id === 'hip_region_q80'), 'hip q80 risk factors still hidden');
  const itbs = walk(knee, kneeScenario(30, KNEE_OUTER, 'No', 'No'), 'Iliotibial Band Syndrome');
  assert(itbs.seen.some((q) => q.id === 'knee_region_q102'), 'knee q102 still hidden');
  const tend = walk(knee, kneeScenario(25, KNEE_BELOW, 'No', 'No'),
    'Patellar / Quadriceps Tendinopathy');
  assert(tend.seen.some((q) => q.id === 'knee_region_q124'), 'knee q124 still hidden');
  const ocd = walk(knee, kneeScenario(15, KNEE_DEEP, 'No', 'No', 'male'),
    'Osteochondritis Dissecans');
  assert(ocd.seen.some((q) => q.id === 'knee_region_q164'), 'knee q164 still hidden');
  const baker = walk(knee, kneeScenario(50, KNEE_BACK, 'No', 'No'), 'Baker’s Cyst');
  assert(baker.seen.some((q) => q.id === 'knee_region_q188'), 'knee q188 still hidden');
  console.log('bracket questions presented OK');
}

// --- Red flags logged silently, plain screening does not block diagnosis
{
  const oa = walk(hip, hipScenario(50, HIP_GROIN), 'Hip Osteoarthritis', false,
    ['hip_region_q26']);
  assert.strictEqual(oa.state.temporaryDiagnosis, 'Hip Osteoarthritis');
  assert(oa.state.redFlags.length >= 1, 'hip fever red flag not logged');
  assert.strictEqual(oa.state.pendingRedFlag, null);
  const septic = walk(knee, kneeScenario(55, KNEE_BACK, 'No', 'Yes'),
    'Inflammatory / Septic Arthritis');
  assert(septic.state.redFlags.length >= 1, 'knee fever red flag not logged');
  console.log('silent red flags OK');
}

// --- Age entry criteria are soft: outside the band lowers likelihood
// but never rules the condition out (no age gaps, no septic gate).
{
  const entry = (data, name, age, sex = 'female') => {
    const state = initializeEngine(data, { age, sex }, { role: 'patient' });
    return {
      gated: state.entryGatedConditions.includes(name),
      likelihood: state.suspectedConditions.get(name).likelihood,
    };
  };
  const soft = (data, name, inside, outside, sex = 'female') => {
    assert(!entry(data, name, inside, sex).gated,
      `${name}: gated inside band at ${inside}`);
    assert(!entry(data, name, outside, sex).gated,
      `${name}: gated outside band at ${outside}`);
    assert(entry(data, name, outside, sex).likelihood <
      entry(data, name, inside, sex).likelihood,
      `${name}: likelihood not lower outside band`);
  };
  soft(hip, 'Hip Osteoarthritis', 46, 45); // document >45
  soft(hip, 'Greater Trochanteric Pain Syndrome', 30, 29);
  soft(hip, 'Greater Trochanteric Pain Syndrome', 60, 61);
  soft(hip, 'Femoroacetabular Impingement', 40, 41);
  soft(hip, 'Avascular Necrosis', 50, 51);
  soft(knee, 'Patellofemoral Pain Syndrome', 40, 14);
  soft(knee, 'Patellofemoral Pain Syndrome', 40, 41);
  soft(knee, 'Knee Osteoarthritis', 50, 49);
  soft(knee, 'Patellar Dislocation / Subluxation', 25, 26);
  soft(knee, 'Osteochondritis Dissecans', 20, 21, 'male');
  // Septic arthritis has no age gate at any age.
  for (const age of [20, 50, 51])
    assert(!entry(knee, 'Inflammatory / Septic Arthritis', age).gated,
      `septic arthritis age-gated at ${age}`);
  assert(!entry(knee, 'Knee Fractures', 30).gated,
    'fracture must not age-gate');
  // Sex is soft: a girl with OCD presentation is not gated out.
  assert(!entry(knee, 'Osteochondritis Dissecans', 15, 'female').gated);
  console.log('age soft signalling OK');
}

// --- Static structure
for (const [data, label] of [[hip, 'hip'], [knee, 'knee']]) {
  const names = new Set(data.conditions.map((c) => c.name));
  const ids = data.conditions.flatMap((c) => c.questions.map((q) => q.id));
  assert.strictEqual(new Set(ids).size, ids.length, `${label}: duplicate question ids`);
  assert(names.has('Initial Assessment'), `${label}: general block missing`);
  for (const cond of data.conditions) {
    if (!cond.is_general) {
      assert(cond.recommended_tests.length > 0, `${cond.name}: no recommended tests`);
      assert(!cond.recommended_tests.some((t) => /SPECIAL CONFIRMATORY|Tests for/i.test(t)),
        `${cond.name}: heading in recommended tests`);
    }
    for (const q of cond.questions) {
      if (q.clinicianOnly) {
        assert.strictEqual(q.patientVisible, false, `${q.id}: clinician question visible`);
      } else {
        assert.strictEqual(q.patientVisible, true, `${q.id}: patient question not visible`);
        assert(!q.question.includes('('), `${q.id}: bracket in patient question`);
      }
      for (const a of q.answers) {
        assert(!/^\d+\.\s+Your Pain is/i.test(a.value), `${q.id}: selectable heading option`);
        assert(!/Differentiation Test|Sterile needle|Positive: Pain/i.test(a.value),
          `${q.id}: junk selectable option ${a.value}`);
        const e = a.effects;
        for (const key of ['rule_out', 'increase_likelihood', 'decrease_likelihood'])
          for (const ref of e[key] || [])
            assert(names.has(ref), `${q.id}: ${key} references unknown condition ${ref}`);
        if (!cond.is_general)
          assert(!(e.rule_out.length && (isRed(a) || e.increase_likelihood.length)),
            `${q.id}: super-override combination on option ${a.value}`);
      }
    }
  }
  console.log(`${label} static structure OK: ${data.conditions.length} conditions, ${ids.length} questions`);
}

// Deleted duplicates / unreachable questions stay deleted
{
  const hipIds = hip.conditions.flatMap((c) => c.questions.map((q) => q.id));
  for (const id of ['hip_region_q44', 'hip_region_q88', 'hip_region_q90'])
    assert(!hipIds.includes(id), `${id} duplicate restored`);
  console.log('duplicates removed OK');
}

console.log('ALL 20261222 HIP/KNEE CONDITION TESTS PASS');
