const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
} = require('../src/lib/branching-assessment-engine');
const root = path.join(__dirname, '..');
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', name), 'utf8'));

function walk(file, chooser, biodata, rules) {
  let state = initializeEngine(rules || load(file), biodata, { role: 'patient' });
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
const nonRed = (q) =>
  q.answers.find((a) => a.effects.optionColor !== 'red' && a.value !== 'Yes')?.value ||
  q.answers.find((a) => a.effects.optionColor !== 'red')?.value;

// 1. Wrist scaphoid: hollow-base-thumb route must not re-ask trauma,
// movement aggravation or swelling after the sprain block, even when a
// stale cached rules file (no duplicateOf fields) is served.
{
  const chooser = (q) => {
    if (q.id === 'wrist_region_q1') return 'Hollow at base of thumb';
    if (q.conditionName === 'Wrist Sprain') return red(q) || 'Yes';
    if (q.conditionName === 'Scaphoid Fracture') return red(q) || 'Yes';
    return nonRed(q);
  };
  for (const stale of [false, true]) {
    const rules = load('Wrist Region.json');
    if (stale) {
      rules.conditions.forEach((c) => c.questions.forEach((q) => {
        delete q.duplicateOf; delete q.duplicateAnswerMap;
      }));
    }
    const r = walk(null, chooser, { age: 25, sex: 'male' }, rules);
    assert.strictEqual(r.state.temporaryDiagnosis, 'Scaphoid Fracture');
    for (const id of ['wrist_region_q62', 'wrist_region_q64', 'wrist_region_q65']) {
      assert(!r.seen.some((q) => q.id === id), `${id} re-asked (stale=${stale})`);
    }
  }
  // Probe still asked when trauma unknown (De Quervain route).
  const deq = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Thumb side of wrist';
    if (q.id === 'wrist_region_q15') return 'Gradual';
    if (q.id === 'wrist_region_q62') return 'No';
    if (q.conditionName === "De Quervain's Tenosynovitis") return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(deq.state.temporaryDiagnosis, "De Quervain's Tenosynovitis");
  assert(deq.seen.some((q) => q.id === 'wrist_region_q62'), 'scaphoid probe missing');
  // Rules fetches must bypass HTTP cache so fixed rules reach patients.
  for (const f of [
    'src/app/(dashboard)/(patient)/patient/assessment/components/QuestionEngine.js',
    'src/lib/branching-assessment-engine.js',
    'src/lib/assessment-engine.js',
  ]) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert(src.includes("cache: 'no-store'"), `${f} rules fetch can serve stale rules`);
  }
}

// 2. Shoulder calcific document path: age 30-35 band (soft), dull,
// gradual, sharp increase within hours, night pain, cannot move.
// Onset and cannot-move carry over from the initial screen.
{
  const doc = walk('Shoulder Region.json', (q) => {
    if (q.id === 'shoulder_q1') return 'Shoulder';
    if (q.id === 'shoulder_q3') return 'Gradual';
    if (q.id === 'shoulder_initial_cannot_lift') return 'Yes';
    if (q.id === 'shoulder_initial_duration') return '12 weeks or more';
    if (q.conditionName === 'CALCIFIC TENDINITIS') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 32, sex: 'female' });
  assert.strictEqual(doc.state.temporaryDiagnosis, 'CALCIFIC TENDINITIS');
  assert(!doc.seen.some((q) => q.id === 'shoulder_calcific_onset'),
    'calcific onset re-asked after initial onset');
  assert(!doc.seen.some((q) => q.id === 'shoulder_q34'),
    'calcific can-move re-asked after initial cannot-lift');
  // Can move (non-red) exits calcific; sudden onset exits calcific.
  for (const [onset, cannot] of [['Gradual', 'No'], ['Sudden', 'Yes']]) {
    const r = walk('Shoulder Region.json', (q) => {
      if (q.id === 'shoulder_q1') return 'Shoulder';
      if (q.id === 'shoulder_q3') return onset;
      if (q.id === 'shoulder_initial_cannot_lift') return cannot;
      if (q.id === 'shoulder_q34') return 'Yes'; // can move: non-red exit
      if (q.conditionName === 'CALCIFIC TENDINITIS') return red(q) || 'Yes';
      return nonRed(q);
    }, { age: 32, sex: 'female' });
    assert.notStrictEqual(r.state.temporaryDiagnosis, 'CALCIFIC TENDINITIS',
      `calcific named on onset=${onset} cannotLift=${cannot}`);
  }
}

// 3. Hourglass/bicipital/rupture are document "(Confirmation)" sections
// with blue clinician tests: patient answers raise a clinician
// suspicion only, never a patient-facing diagnosis.
{
  const h = walk('Shoulder Region.json', (q) => {
    if (q.id === 'shoulder_q1') return 'Shoulder';
    if (['shoulder_biceps_front_pain', 'shoulder_biceps_lift_pain',
      'shoulder_q8', 'shoulder_hourglass_pain'].includes(q.id)) return 'Yes';
    return nonRed(q);
  }, { age: 40, sex: 'male' });
  assert.strictEqual(h.state.temporaryDiagnosis, null);
  assert.strictEqual(h.done.summary.primarySuspicion, null);
  assert(h.done.summary.clinicianSuspicions.some((c) => c.name === 'Hourglass Biceps'),
    'hourglass clinician suspicion not recorded');
  const shoulder = load('Shoulder Region.json');
  for (const name of ['Hourglass Biceps', 'Bicipital Tendinitis', 'Biceps Tendon Rupture']) {
    const c = shoulder.conditions.find((x) => x.name === name);
    assert.strictEqual(c.clinician_confirmation_only, true, `${name} not flagged`);
  }
}

// 4. Ankle calcaneal: document defining reds are fall from height,
// painful/swollen foot, broad heel, thick tender tissue and cannot
// invert/evert (osteoporosis and RTA are plain history, hollow below
// lateral malleolus is clinician). Four Yes then remaining No must not
// name it; the full set must.
{
  const ank = (full) => walk('Ankle Region.json', (q) => {
    if (q.id === 'ankle_q1') return 'Heel';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.conditionName === 'CALCANEAL FRACTURES') {
      if (full) return red(q) || 'Yes';
      return ['ankle_q45', 'ankle_q46', 'ankle_q47', 'ankle_q47_heel_broad']
        .includes(q.id) ? 'Yes' : (q.id === 'ankle_q50' ? 'Yes' : 'No');
    }
    return nonRed(q);
  }, { age: 50, sex: 'male' });
  assert.strictEqual(ank(false).state.temporaryDiagnosis, null);
  assert.strictEqual(ank(true).state.temporaryDiagnosis, 'CALCANEAL FRACTURES');
  // Provocation items are document red patient questions, not blue:
  // toes pulled up (compartment), heel tissue sore to press and turn
  // foot (calcaneal), forefoot squeeze (RA forefoot).
  const ankle = load('Ankle Region.json');
  const byId = {};
  ankle.conditions.forEach((c) => c.questions.forEach((q) => { byId[q.id] = q; }));
  for (const id of ['ankle_q54', 'ankle_q48', 'ankle_q50', 'ankle_q60']) {
    assert.notStrictEqual(byId[id].clinicianOnly, true, `${id} wrongly clinician-only`);
    assert.notStrictEqual(byId[id].patientVisible, false, `${id} hidden from patient`);
    assert(byId[id].answers.some((a) => a.effects.optionColor === 'red'),
      `${id} lost document red`);
  }
}

// 5. Age input must not be type=number (wheel/arrow stepping).
{
  const bio = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/components/BiodataConfirmation.js'), 'utf8');
  assert(!bio.includes('type="number"'), 'number input can step typed age');
  assert(bio.includes('inputMode="numeric"'), 'age numeric inputMode missing');
}

// 6. Shoulder all-non-red with optional skips: inconclusive, no diagnosis.
{
  const r = walk('Shoulder Region.json', (q) =>
    q.id === 'shoulder_q1' ? 'Shoulder' : nonRed(q), { age: 40, sex: 'male' });
  assert.strictEqual(r.state.temporaryDiagnosis, null);
  assert.strictEqual(r.done.summary.primarySuspicion, null);
}

console.log('ALL 20261223 FINAL LIVE FIX TESTS PASS');
