/**
 * 22 Dec 2026 audit fixes (data only): cervical, ankle, lumbar,
 * shoulder. Covers the inverted "rule out" effects, super-override
 * pairings, ankle jumps, single-Yes diagnoses, bracket-hidden
 * questions, parseable age/sex entry criteria, missing doc
 * conditions, and recommended_tests contamination.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
} = require('../src/lib/branching-assessment-engine');

const load = (f) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const FILES = ['Cervical Region.json', 'Ankle Region.json',
  'Lumbar Region.json', 'Shoulder Region.json'];
const allQs = (f) => load(f).conditions.flatMap((c) => c.questions);
const byId = (f) => Object.fromEntries(allQs(f).map((q) => [q.id, q]));
const cond = (f, name) => load(f).conditions.find((c) => c.name === name);
// Entry-criteria state before any answers (age soft-signalling checks).
const entryState = (f, age, sex) => initializeEngine(load(f), { age, sex });
const entryLik = (f, name, age, sex) =>
  entryState(f, age, sex).suspectedConditions.get(name).likelihood;

/** Walk: red answers inside `target`, No/first-non-red elsewhere. */
function walk(file, biodata, target = null, seed = {}) {
  let state = initializeEngine(load(file), biodata);
  const seen = [];
  for (let i = 0; i < 500; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    const red = q.answers.find((a) => a.effects?.optionColor === 'red');
    let answer = seed[q.id];
    if (answer === undefined) {
      answer = target && q.conditionName === target && red
        ? red.value
        : (q.answers.find((a) => a.value === 'No') ||
           q.answers.find((a) => a.effects?.optionColor !== 'red') ||
           q.answers[0]).value;
    }
    state = processAnswer(state, q.id, answer);
  }
  return { state, seen };
}
const noDupSeen = (seen, label) => {
  const texts = seen.map((q) => q.question.toLowerCase().trim());
  assert.strictEqual(new Set(texts).size, texts.length,
    `${label}: duplicate question text in one walk`);
};

// --- Static invariants across all four files -------------------------
for (const f of FILES) {
  const d = load(f);
  const names = new Set(d.conditions.map((c) => c.name.toLowerCase()));
  const ids = allQs(f).map((q) => q.id);
  assert.strictEqual(new Set(ids).size, ids.length, `${f}: duplicate ids`);
  for (const c of d.conditions) {
    // No condition may be a single-Yes (or zero-question) diagnosis.
    if (!c.is_general) {
      const redQs = c.questions.filter((q) =>
        q.patientVisible !== false && !q.clinicianOnly &&
        q.answers.some((a) => a.effects?.optionColor === 'red'));
      // Document-thin / clinician-confirmed shoulder conditions: sole
      // patient red (clavicle trauma, cuff jerk, hourglass pain,
      // subacute relief) or no patient reds (bicipital, biceps rupture
      // blue items clinician-only). Provisional, clinician sign-off.
      const thin = ['Clavicle Fracture', 'Cuff Disruption',
        'Hourglass Biceps', 'Subacute tendinitis OR Painfularc syndrome',
        'Bicipital Tendinitis', 'Biceps Tendon Rupture'];
      assert(redQs.length >= 2 || thin.includes(c.name),
        `${f} ${c.name}: only ${redQs.length} patient red questions`);
    }
    // Age criteria must be parseable: number + yrs/years, no ranges
    // that parse as the second number only.
    for (const crit of c.entry_criteria || []) {
      if (crit.type === 'age' && !/postmenopausal/i.test(crit.description)) {
        assert(/\d+\s*(yrs|years)/i.test(crit.description) || /teens and early adults/i.test(crit.description),
          `${f} ${c.name}: unparseable age criterion "${crit.description}"`);
        assert(!/\d+\s*-\s*\d+/.test(crit.description),
          `${f} ${c.name}: range age criterion "${crit.description}"`);
      }
    }
    // recommended_tests: no headings, age/sex lines, or other
    // conditions' section titles.
    for (const t of c.recommended_tests || []) {
      assert(!/^(tests?:?|age \(|sex \(|female|for [a-z]|special confirmatory)/i
        .test(String(t).trim()),
        `${f} ${c.name}: contaminated recommended_test "${t}"`);
    }
    for (const q of c.questions) {
      for (const a of q.answers) {
        const e = a.effects || {};
        for (const k of ['rule_out', 'increase_likelihood',
          'decrease_likelihood', 'triggered_conditions']) {
          for (const ref of e[k] || [])
            assert(names.has(String(ref).toLowerCase()),
              `${f} ${q.id}: ${k} references missing condition "${ref}"`);
        }
        // Super-override pairing: rule_out + confirm in a
        // non-general condition ends the assessment on one answer.
        const confirms = e.optionColor === 'red' ||
          (e.increase_likelihood || []).length > 0 ||
          (e.triggered_conditions || []).length > 0;
        assert(c.is_general || !confirms || !(e.rule_out || []).length,
          `${f} ${q.id} "${a.value}": super-override pairing`);
        // No jumps skipping intervening conditions.
        assert(!(e.next_questions || []).length,
          `${f} ${q.id} "${a.value}": jump remains`);
      }
    }
  }
}
console.log('static invariants OK');

// --- Cervical ---------------------------------------------------------
{
  const f = 'Cervical Region.json';
  // Gradual onset no longer ends the assessment in 2 answers.
  const gradual = walk(f, { age: 30, sex: 'male' }, null,
    { cervical_q1: 'Neck', cervical_q2: 'Gradual' });
  assert(gradual.seen.length > 2, 'Gradual still ends assessment early');
  assert.notStrictEqual(gradual.state.completionReason,
    'super_override_termination');
  noDupSeen(gradual.seen, 'cervical gradual');
  // Age entry criteria are soft: outside the band lowers likelihood
  // but never rules the condition out.
  const young = walk(f, { age: 30, sex: 'male' }, 'Cervical Disc Herniation');
  assert.strictEqual(young.state.temporaryDiagnosis,
    'Cervical Disc Herniation');
  const older = walk(f, { age: 60, sex: 'female' }, 'Cervical Spondylosis');
  assert.strictEqual(older.state.temporaryDiagnosis, 'Cervical Spondylosis');
  noDupSeen(older.seen, 'cervical spondylosis');
  assert(!older.state.entryGatedConditions.includes('Cervical Disc Herniation'),
    'disc age-gated for 60F');
  assert(!young.state.entryGatedConditions.includes('Cervical Spondylosis'),
    'spondylosis age-gated for 30M');
  assert(entryLik(f, 'Cervical Disc Herniation', 60, 'male') <
    entryLik(f, 'Cervical Disc Herniation', 30, 'male'),
    'disc likelihood not lower above its age band');
  assert(entryLik(f, 'Cervical Spondylosis', 30, 'female') <
    entryLik(f, 'Cervical Spondylosis', 60, 'female'),
    'spondylosis likelihood not lower below its age band');
  // Red flags exist now (trauma, night pain, weakness).
  const rf = allQs(f).filter((q) =>
    q.answers.some((a) => a.effects?.red_flag));
  assert(rf.length >= 3, `cervical red flags: ${rf.length}`);
  console.log('cervical OK');
}

// --- Ankle ------------------------------------------------------------
{
  const f = 'Ankle Region.json';
  // Sever's is diagnosable from patient questions at about age 10.
  const severs = walk(f, { age: 10, sex: 'male' },
    'Traction Apophysitis (Sever’s Disease)');
  assert.strictEqual(severs.state.temporaryDiagnosis,
    'Traction Apophysitis (Sever’s Disease)');
  assert(severs.seen.some((q) => q.id === 'ankle_q16'),
    'Sever insertion question not presented to patient');
  // Exception: the approximate about-10 band still hard-gates.
  assert(!entryState(f, 10, 'male').entryGatedConditions
    .includes('Traction Apophysitis (Sever’s Disease)'));
  assert(entryState(f, 20, 'male').entryGatedConditions
    .includes('Traction Apophysitis (Sever’s Disease)'),
    'Sever not gated out at 20');
  assert(entryState(f, 20, 'male').ruledOutConditions
    .has('Traction Apophysitis (Sever’s Disease)'));
  // Bursitis NB: a younger female is no longer hard-gated out.
  const bursitis = walk(f, { age: 30, sex: 'female' }, 'Calcaneal Bursitis');
  assert.strictEqual(bursitis.state.temporaryDiagnosis, 'Calcaneal Bursitis');
  // Former single-Yes conditions now need their defining questions.
  for (const target of ['Acute Injury of Lateral Ligaments',
    'Deltoid Ligament Tear', 'Foot Compartment Syndrome',
    'CALCANEAL FRACTURES', 'RA of Ankle and Hindfoot', 'OSTEOARTHRITIS',
    'Tarsal Tunnel Syndrome']) {
    const loc = target === 'CALCANEAL FRACTURES' ? 'Heel' : 'Ankle';
    const r = walk(f, { age: 35, sex: 'female' }, target,
      { ankle_q1: loc, ankle_q43: 'Yes', ankle_q28: 'Yes' });
    assert.strictEqual(r.state.temporaryDiagnosis, target,
      `ankle ${target} not diagnosed`);
    noDupSeen(r.seen, `ankle ${target}`);
  }
  // Compartment signs log red flags; bracket-hidden questions show.
  const comp = walk(f, { age: 35, sex: 'female' },
    'Foot Compartment Syndrome');
  assert(comp.state.redFlags.length >= 3,
    `compartment red flags: ${comp.state.redFlags.length}`);
  const m = byId(f);
  for (const id of ['ankle_q57', 'ankle_q58', 'ankle_q66', 'ankle_q67',
    'ankle_q68', 'ankle_q74', 'ankle_q76', 'ankle_q54']) {
    assert.strictEqual(m[id].patientVisible, true, `${id} still hidden`);
    assert(!/[()]/.test(m[id].question), `${id} still bracketed wording`);
  }
  const ra = walk(f, { age: 35, sex: 'female' }, 'RA of Ankle and Hindfoot',
    { ankle_q1: 'Ankle', ankle_q43: 'Yes', ankle_q28: 'Yes' });
  for (const id of ['ankle_q66', 'ankle_q67', 'ankle_q68'])
    assert(ra.seen.some((q) => q.id === id), `${id} not presented`);
  console.log('ankle OK');
}

// --- Lumbar -----------------------------------------------------------
{
  const f = 'Lumbar Region.json';
  // Radiating pain investigates sciatica/disc/cauda instead of
  // ruling them out before their questions start.
  const oneLeg = walk(f, { age: 30, sex: 'male' }, 'Sciatica',
    { lumbar_q1: 'Radiates down one leg' });
  assert.strictEqual(oneLeg.state.temporaryDiagnosis, 'Sciatica');
  const bothLegs = walk(f, { age: 30, sex: 'male' },
    'Cauda Equina Syndrome', { lumbar_q1: 'Radiates down both legs' });
  assert.strictEqual(bothLegs.state.temporaryDiagnosis,
    'Cauda Equina Syndrome');
  assert(bothLegs.state.redFlags.length >= 3,
    'cauda red flags missing');
  // Saddle-area questions are asked of patients now.
  for (const id of ['lumbar_q33', 'lumbar_q34'])
    assert(bothLegs.seen.some((q) => q.id === id),
      `${id} not presented to patient`);
  const disc = walk(f, { age: 30, sex: 'male' }, 'Lumbar Disc Herniation',
    { lumbar_q2: 'Sudden' });
  assert.strictEqual(disc.state.temporaryDiagnosis,
    'Lumbar Disc Herniation');
  // Age criteria parse and soft-signal: disc below 40, axial below 45.
  // Above the band neither is ruled out, only less likely.
  const older = walk(f, { age: 60, sex: 'female' },
    'Lumbar spinal stenosis');
  assert.strictEqual(older.state.temporaryDiagnosis,
    'Lumbar spinal stenosis');
  assert(!older.state.entryGatedConditions.includes('Lumbar Disc Herniation'));
  assert(!older.state.entryGatedConditions
    .includes('Axial spondyloarthropathy'));
  assert(entryLik(f, 'Lumbar Disc Herniation', 60, 'female') <
    entryLik(f, 'Lumbar Disc Herniation', 30, 'female'),
    'lumbar disc likelihood not lower above its age band');
  assert(entryLik(f, 'Axial spondyloarthropathy', 60, 'male') <
    entryLik(f, 'Axial spondyloarthropathy', 30, 'male'),
    'axial likelihood not lower above its age band');
  assert.strictEqual(cond(f, 'Non-specific low-back pain').is_general, true);
  console.log('lumbar OK');
}

// --- Shoulder ---------------------------------------------------------
{
  const f = 'Shoulder Region.json';
  // No exact duplicate patient questions in the data.
  const texts = allQs(f).filter((q) => !q.clinicianOnly)
    .map((q) => q.question.toLowerCase().trim());
  assert.strictEqual(new Set(texts).size, texts.length,
    'shoulder duplicate patient question text');
  // Collarbone + trauma presentation diagnoses Clavicle Fracture;
  // deformity screen flag logged clinician-only.
  const clav = walk(f, { age: 30, sex: 'male' }, 'Clavicle Fracture',
    { shoulder_q1: 'Collarbone area', shoulder_q2: 'Yes', shoulder_q14: 'Yes' });
  assert.strictEqual(clav.state.temporaryDiagnosis, 'Clavicle Fracture');
  assert(clav.state.redFlags.length >= 1, 'clavicle deformity red flag');
  // Subacute needs duration band + settle; arc is plain support now.
  const sub = walk(f, { age: 30, sex: 'male' },
    'Subacute tendinitis OR Painfularc syndrome',
    { shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
      shoulder_initial_duration: '6 to less than 12 weeks',
      shoulder_q24_arc: 'Yes' });
  assert.strictEqual(sub.state.temporaryDiagnosis,
    'Subacute tendinitis OR Painfularc syndrome');
  assert(sub.seen.some((q) => q.id === 'shoulder_initial_duration'));
  const acute = walk(f, { age: 30, sex: 'male' }, null, {
    shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
    shoulder_initial_duration: 'Less than 6 weeks',
    shoulder_q24: 'Yes', shoulder_q24_arc: 'Yes',
  });
  assert.notStrictEqual(acute.state.temporaryDiagnosis,
    'Subacute tendinitis OR Painfularc syndrome',
    'acute duration still diagnosed subacute');
  // Bicipital / biceps rupture: blue items clinician-only, no patient
  // all-red diagnosis (23 Dec document fidelity).
  for (const [target, bio] of [
    ['Bicipital Tendinitis', { age: 35, sex: 'male' }],
    ['Biceps Tendon Rupture', { age: 55, sex: 'male' }],
  ]) {
    const r = walk(f, bio, target,
      { shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
        shoulder_initial_duration: 'Less than 6 weeks' });
    assert.notStrictEqual(r.state.temporaryDiagnosis, target,
      `shoulder ${target} patient-diagnosed from blue items`);
  }
  // Missing doc conditions exist and are diagnosable.
  for (const [target, bio, seed] of [
    ['SLAP Lesion', { age: 35, sex: 'male' }, {}],
    ['Adhesive Capsulitis', { age: 55, sex: 'female' },
      { shoulder_initial_duration: '12 weeks or more' }],
    ['Cuff Disruption', { age: 50, sex: 'male' }, {}],
  ]) {
    const r = walk(f, bio, target,
      { shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
        shoulder_initial_duration: 'Less than 6 weeks', ...seed });
    assert.strictEqual(r.state.temporaryDiagnosis, target,
      `shoulder ${target} not diagnosed: ${r.state.temporaryDiagnosis}`);
    noDupSeen(r.seen, `shoulder ${target}`);
  }
  // Hourglass is a document "(Confirmation)" section (blue buckling /
  // end-range items): patient pain on elevation is a clinician
  // suspicion only, never a patient-facing diagnosis.
  {
    const r = walk(f, { age: 35, sex: 'male' }, 'Hourglass Biceps',
      { shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
        shoulder_initial_duration: 'Less than 6 weeks' });
    assert.notStrictEqual(r.state.temporaryDiagnosis, 'Hourglass Biceps');
    assert((r.state.clinicianSuspicions || [])
      .some((c) => c.name === 'Hourglass Biceps'),
      'hourglass clinician suspicion not recorded');
  }
  // OA age band 50-60 soft: 55 diagnoses; 40 soft-signalled, not gated.
  const oa55 = walk(f, { age: 55, sex: 'female' }, 'OSTEOARTHRITIS',
    { shoulder_q1: 'Shoulder', shoulder_q4: 'Yes',
      shoulder_initial_duration: 'Less than 6 weeks' });
  assert.strictEqual(oa55.state.temporaryDiagnosis, 'OSTEOARTHRITIS',
    'OA not diagnosed at 55');
  const young = walk(f, { age: 40, sex: 'female' }, null,
    { shoulder_q1: 'Shoulder' });
  assert(!young.state.entryGatedConditions.includes('OSTEOARTHRITIS'),
    'OA age-gated at 40');
  assert(entryLik(f, 'OSTEOARTHRITIS', 40, 'female') <
    entryLik(f, 'OSTEOARTHRITIS', 55, 'female'),
    'OA likelihood not lower below its age band');
  console.log('shoulder OK');
}

console.log('ALL 20261222 CERVICAL/ANKLE/LUMBAR/SHOULDER TESTS PASS');
