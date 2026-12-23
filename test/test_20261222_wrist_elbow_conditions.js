/**
 * 22 Dec 2026 wrist + elbow conditions (CDSS-FINAL-AUDIT-20261222).
 * Real-engine simulation: all-red inside a target condition diagnoses
 * it, a non-red answer on a defining question skips it, location
 * routing stays narrow, age criteria soft-signal, bracket questions are
 * shown plainly, no duplicate questions in a run, clinician
 * questions stay hidden, red flags log silently.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
  completeAssessment, getAssessmentSummary, collectSkippedClinicianTests,
} = require('../src/lib/branching-assessment-engine');

const load = (f) => JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const WRIST = 'Wrist Region.json';
const ELBOW = 'Elbow Region.json';

function walk(file, biodata, chooser, role = 'patient') {
  let state = initializeEngine(load(file), biodata, { role });
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    seen.push(q);
    state = processAnswer(state, q.id, chooser(q, state));
    assert.strictEqual(state.pendingRedFlag, null,
      `${file} ${q.id}: red flag must stay silent for the patient`);
  }
  assert(state.isComplete, `${file}: walk did not complete`);
  return { state, seen };
}
const redOpt = (q) =>
  q.answers.find((a) => a.effects.optionColor === 'red');
const nonRedOpt = (q) =>
  q.answers.find((a) => a.value === 'No' && a.effects.optionColor !== 'red') ||
  q.answers.find((a) => a.effects.optionColor !== 'red') ||
  q.answers[0];
const yesOpt = (q) =>
  q.answers.find((a) => a.value === 'Yes') || q.answers[0];

/**
 * Answer red (plain: Yes/first) inside the target condition and
 * non-red everywhere else, after choosing the location. flipAt
 * (1-based) turns that coloured target answer non-red instead.
 */
function targetChooser(locationId, location, target, flipAt = 0) {
  let colouredSeen = 0;
  return (q) => {
    if (q.id === locationId) return location;
    // Elbow general routing: sudden only for avulsion, tingling only
    // for ulnar priority, aggravators Yes to probe tendinopathies.
    if (q.id === 'elbow_q3')
      return target === 'Avulsion of the Distal Biceps Tendon' ? 'Sudden' : 'Gradual';
    if (q.id === 'elbow_q4')
      return target === 'Ulnar Nerve Entrapment' ? 'Yes' : 'No';
    if (['elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'].includes(q.id))
      return 'Yes';
    if (q.conditionName === target) {
      const red = redOpt(q);
      if (red) {
        colouredSeen += 1;
        return colouredSeen === flipAt ? nonRedOpt(q).value : red.value;
      }
      return yesOpt(q).value;
    }
    return nonRedOpt(q).value;
  };
}
const dupTexts = (seen) => {
  const m = new Map(); const d = [];
  for (const q of seen) {
    const k = q.question.toLowerCase().trim();
    if (m.has(k)) d.push(`${m.get(k)}+${q.id}`);
    else m.set(k, q.id);
  }
  return d;
};

/** After the flipped (non-red) defining answer, no target question follows. */
function assertSkipsAfterFlip(seen, target, flipAt) {
  let coloured = 0;
  for (let i = 0; i < seen.length; i++) {
    const q = seen[i];
    if (q.conditionName !== target) continue;
    if (q.answers.some((a) => a.effects.optionColor === 'red')) {
      coloured += 1;
      if (coloured === flipAt) {
        assert(!seen.slice(i + 1).some((x) => x.conditionName === target),
          `${target}: questions continued after non-red defining answer`);
        return;
      }
    }
  }
  assert.fail(`${target}: flipped defining question was never asked`);
}

// ---------------------------------------------------------------------
// Static structure
// ---------------------------------------------------------------------
for (const [file, region] of [[WRIST, 'wrist'], [ELBOW, 'elbow']]) {
  const d = load(file);
  assert.strictEqual(d.region, region, `${file} region`);
  const names = d.conditions.map((c) => c.name);
  const ids = new Set();
  const patientTexts = new Map();
  for (const c of d.conditions) {
    if (!c.is_general && c.name !== 'Medial Ligament Injury' &&
        c.name !== 'Olecranon Bursitis')
      assert(c.recommended_tests.length > 0,
        `${file} ${c.name}: recommended_tests empty`);
    assert.deepStrictEqual(c.tests, c.recommended_tests,
      `${file} ${c.name}: tests != recommended_tests`);
    for (const crit of c.entry_criteria || [])
      assert(/years and older$/.test(crit.description) ||
             /^Age below \d+ years$/.test(crit.description) ||
             /^Age \(\d+\s*-\s*\d+\)/.test(crit.description) ||
             crit.description === 'Age (40s)' ||
             crit.description === 'Sex (Male)',
        `${file} ${c.name}: unparseable entry criterion ${crit.description}`);
    const coloured = (c.questions || []).filter((q) =>
      q.patientVisible !== false &&
      q.answers.some((a) => a.effects.optionColor === 'red'));
    if (!c.is_general && c.name !== 'Medial Ligament Injury')
      assert(coloured.length >= 1,
        `${file} ${c.name}: no defining red question, cannot diagnose`);
    for (const q of c.questions || []) {
      assert(!ids.has(q.id), `${file}: duplicate id ${q.id}`);
      ids.add(q.id);
      const values = q.answers.map((a) => a.value);
      assert.strictEqual(new Set(values).size, values.length,
        `${file} ${q.id}: duplicate options`);
      if (q.clinicianOnly) {
        assert.strictEqual(q.patientVisible, false,
          `${file} ${q.id}: clinician question patient-visible`);
      } else {
        assert.strictEqual(q.patientVisible, true,
          `${file} ${q.id}: patient question not explicitly visible`);
        assert(!q.question.includes('('),
          `${file} ${q.id}: bracket text in patient question: ${q.question}`);
        const k = q.question.toLowerCase().trim();
        assert(!patientTexts.has(k),
          `${file}: duplicate patient question ${patientTexts.get(k)}+${q.id}`);
        patientTexts.set(k, q.id);
      }
      const reds = q.answers.filter((a) => a.effects.optionColor === 'red');
      if (reds.length)
        assert(reds.length < q.answers.length,
          `${file} ${q.id}: every option red, carries no signal`);
      for (const a of q.answers) {
        const e = a.effects;
        for (const ref of [...(e.rule_out || []),
                           ...(e.increase_likelihood || [])])
          assert(names.includes(ref),
            `${file} ${q.id}: effect references unknown condition ${ref}`);
        if (!c.is_general)
          assert(!(e.rule_out.length &&
                   (e.optionColor === 'red' || e.increase_likelihood.length)),
            `${file} ${q.id}: rule_out + confirm in non-general condition`);
        assert(!e.terminateAssessment,
          `${file} ${q.id}: red flags must not terminate`);
        if (e.red_flag)
          assert(e.red_flag_text && !/AVN|→/.test(e.red_flag_text),
            `${file} ${q.id}: red flag text not plain: ${e.red_flag_text}`);
      }
    }
  }
  console.log(file, 'static OK:', names.join(' | '));
}

// Wrist diagram question kept; eight doc conditions plus ulnar/OA/inflammatory fallbacks.
{
  const d = load(WRIST);
  assert.deepStrictEqual(d.conditions.map((c) => c.name), [
    'Initial Assessment', 'Carpal Tunnel Syndrome',
    "De Quervain's Tenosynovitis", 'Wrist Sprain', 'TFCC Injury',
    'Ganglion Cyst', 'Scaphoid Fracture', 'Intersection Syndrome',
    "Kienbock's Disease", 'Ulnar Nerve Entrapment at Wrist',
    'Wrist Osteoarthritis', 'Inflammatory Arthritis',
    'General Examination (clinician)',
  ]);
  const q1 = d.conditions[0].questions[0];
  assert.strictEqual(q1.id, 'wrist_region_q1', 'wrist diagram question id');
  assert(q1.help && q1.answers.length === 9, 'wrist location options/help');
  assert(!d.conditions.some((c) =>
    c.questions.some((q) => q.id === 'wrist_region_q71')),
    'duplicate late-report question q71 still present');
}

// ---------------------------------------------------------------------
// All-red diagnoses, No skips (wrist)
// ---------------------------------------------------------------------
const wristTargets = [
  // location, condition, biodata, bracket question that must be shown
  ['Palm side of wrist/hand', 'Carpal Tunnel Syndrome', { age: 45, sex: 'female' }],
  ['Thumb, index, middle, and thumb-side half of ring finger',
   'Carpal Tunnel Syndrome', { age: 45, sex: 'female' }],
  ['Thumb side of wrist', "De Quervain's Tenosynovitis",
   { age: 35, sex: 'female' }, 'wrist_region_q17'],
  ['Back of hand/wrist', 'Wrist Sprain', { age: 30, sex: 'male' }],
  ['Little-finger side of wrist', 'TFCC Injury', { age: 30, sex: 'male' }],
  ['Back of hand/wrist', 'Ganglion Cyst', { age: 30, sex: 'female' }],
  ['Palm side of wrist/hand', 'Ganglion Cyst', { age: 30, sex: 'female' }],
  ['Thumb side of wrist', 'Scaphoid Fracture',
   { age: 25, sex: 'male' }, 'wrist_region_q66'],
  ['Whole hand', 'Scaphoid Fracture', { age: 25, sex: 'male' }],
  ['Thumb side of wrist', 'Intersection Syndrome', { age: 30, sex: 'male' }],
  ['Back of hand/wrist', 'Intersection Syndrome', { age: 30, sex: 'female' }],
  ['Back of hand/wrist', "Kienbock's Disease", { age: 30, sex: 'male' }],
];
for (const [loc, target, bio, bracketId] of wristTargets) {
  const w = walk(WRIST, bio, targetChooser('wrist_region_q1', loc, target));
  assert.strictEqual(w.state.temporaryDiagnosis, target,
    `wrist ${loc} all-red should diagnose ${target}, got ${w.state.temporaryDiagnosis}`);
  assert.deepStrictEqual(dupTexts(w.seen), [], `wrist ${target} duplicates`);
  assert(!w.seen.some((q) => q.clinicianOnly), `wrist ${target} clinician leak`);
  if (bracketId)
    assert(w.seen.some((q) => q.id === bracketId),
      `wrist ${target}: bracket question ${bracketId} not shown`);
  const summary = getAssessmentSummary(w.state);
  assert(summary.recommendedTests.length > 0,
    `wrist ${target}: no recommended tests on diagnosis`);
  // No on the first defining question skips the whole condition.
  const no = walk(WRIST, bio, targetChooser('wrist_region_q1', loc, target, 1));
  assert(no.state.ruledOutConditions.has(target),
    `wrist ${target}: non-red first defining answer did not skip it`);
  assert.notStrictEqual(no.state.temporaryDiagnosis, target);
  assertSkipsAfterFlip(no.seen, target, 1);
  // Yes then No on the second defining question also skips it.
  const yn = walk(WRIST, bio, targetChooser('wrist_region_q1', loc, target, 2));
  assert(yn.state.ruledOutConditions.has(target),
    `wrist ${target}: yes-then-no did not skip it`);
  console.log('wrist', target, 'via', loc, 'OK,', w.seen.length, 'questions');
}

// Intersection is reachable after answering No to De Quervain
// (previously only reachable by skipping those questions).
{
  const w = walk(WRIST, { age: 30, sex: 'male' },
    targetChooser('wrist_region_q1', 'Thumb side of wrist',
      'Intersection Syndrome'));
  assert(w.seen.some((q) => q.conditionName === "De Quervain's Tenosynovitis"));
  assert.strictEqual(w.state.temporaryDiagnosis, 'Intersection Syndrome');
  // Scaphoid red flag logged silently on the diagnosed path.
  const s = walk(WRIST, { age: 25, sex: 'male' },
    targetChooser('wrist_region_q1', 'Thumb side of wrist', 'Scaphoid Fracture'));
  assert(s.state.redFlags.length >= 1, 'scaphoid red flag not logged');
}

// Narrow wrist location paths: exactly these conditions are probed.
{
  const paths = {
    'Palm side of wrist/hand': ['Carpal Tunnel Syndrome', 'Ganglion Cyst',
      'Scaphoid Fracture', 'Ulnar Nerve Entrapment at Wrist',
      'Wrist Osteoarthritis', 'Inflammatory Arthritis'],
    'Thumb, index, middle, and thumb-side half of ring finger':
      ['Carpal Tunnel Syndrome', 'Wrist Osteoarthritis', 'Inflammatory Arthritis'],
    'Whole hand': ['Carpal Tunnel Syndrome', 'Wrist Sprain', 'Scaphoid Fracture',
      'Ulnar Nerve Entrapment at Wrist', 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Back of hand/wrist': ['Wrist Sprain', 'Ganglion Cyst', 'Scaphoid Fracture',
      'Intersection Syndrome', "Kienbock's Disease", 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Thumb side of wrist': ["De Quervain's Tenosynovitis",
      'Scaphoid Fracture', 'Intersection Syndrome', 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Little-finger side of wrist': ['Wrist Sprain', 'TFCC Injury',
      'Ulnar Nerve Entrapment at Wrist', 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Hollow at base of thumb': ["De Quervain's Tenosynovitis", 'Wrist Sprain',
      'Ganglion Cyst', 'Scaphoid Fracture', 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Middle of back of wrist': ['Wrist Sprain', 'Ganglion Cyst',
      'Scaphoid Fracture', "Kienbock's Disease", 'Wrist Osteoarthritis',
      'Inflammatory Arthritis'],
    'Back of forearm on thumb side, above wrist': ['Intersection Syndrome',
      'Wrist Osteoarthritis', 'Inflammatory Arthritis'],
  };
  for (const [loc, expected] of Object.entries(paths)) {
    const w = walk(WRIST, { age: 45, sex: 'female' },
      (q) => q.id === 'wrist_region_q1' ? loc : nonRedOpt(q).value);
    const probed = [...new Set(w.seen.map((q) => q.conditionName))]
      .filter((n) => n !== 'Initial Assessment');
    assert.deepStrictEqual(probed, expected, `wrist path ${loc}: ${probed}`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `wrist path ${loc} duplicates`);
    assert.strictEqual(w.state.temporaryDiagnosis, null);
  }
  console.log('wrist narrow location paths OK');
}

// Wrist age criteria are soft: under the doc band the condition is
// still probed and diagnosable, only less likely at entry.
{
  const entryLik = (file, name, age, sex) =>
    initializeEngine(load(file), { age, sex })
      .suspectedConditions.get(name).likelihood;
  const young = walk(WRIST, { age: 25, sex: 'female' },
    targetChooser('wrist_region_q1', 'Palm side of wrist/hand',
      'Carpal Tunnel Syndrome'));
  assert(young.seen.some((q) => q.conditionName === 'Carpal Tunnel Syndrome'),
    'CTS not probed at 25 despite soft 30+ criterion');
  assert.strictEqual(young.state.temporaryDiagnosis,
    'Carpal Tunnel Syndrome', 'CTS not diagnosable at 25');
  assert(!young.state.entryGatedConditions.includes('Carpal Tunnel Syndrome'));
  assert(entryLik(WRIST, 'Carpal Tunnel Syndrome', 25, 'female') <
    entryLik(WRIST, 'Carpal Tunnel Syndrome', 45, 'female'),
    'CTS likelihood not lower below its age band');
  // CTS red-all ends the walk, so check Ganglion on a non-red walk.
  const youngNonRed = walk(WRIST, { age: 25, sex: 'female' },
    (q) => q.id === 'wrist_region_q1'
      ? 'Palm side of wrist/hand' : nonRedOpt(q).value);
  assert(youngNonRed.seen.some((q) => q.conditionName === 'Ganglion Cyst'));
  const teen = walk(WRIST, { age: 15, sex: 'male' },
    (q) => q.id === 'wrist_region_q1'
      ? 'Little-finger side of wrist' : nonRedOpt(q).value);
  assert(teen.seen.some((q) => q.conditionName === 'TFCC Injury'),
    'TFCC not probed at 15 despite soft 20+ criterion');
  assert(entryLik(WRIST, 'TFCC Injury', 15, 'male') <
    entryLik(WRIST, 'TFCC Injury', 30, 'male'),
    'TFCC likelihood not lower below its age band');
  const teenBack = walk(WRIST, { age: 15, sex: 'male' },
    (q) => q.id === 'wrist_region_q1'
      ? 'Back of hand/wrist' : nonRedOpt(q).value);
  assert(teenBack.seen.some((q) => q.conditionName === "Kienbock's Disease"),
    'Kienbock not probed at 15 despite soft 20+ criterion');
  assert(entryLik(WRIST, "Kienbock's Disease", 15, 'male') <
    entryLik(WRIST, "Kienbock's Disease", 30, 'male'),
    'Kienbock likelihood not lower below its age band');
  console.log('wrist age soft signalling OK');
}

// ---------------------------------------------------------------------
// All-red diagnoses, No skips (elbow)
// ---------------------------------------------------------------------
const elbowTargets = [
  ['On the outer part', 'Lateral Elbow Tendinopathy', { age: 45, sex: 'male' }],
  ['At the inner part', 'Medial Epicondylitis', { age: 45, sex: 'female' }],
  ['At the inner part', 'Ulnar Nerve Entrapment', { age: 45, sex: 'male' }],
  ['In the front', 'Avulsion of the Distal Biceps Tendon',
   { age: 45, sex: 'male' }, 'elbow_av_q4'],
  ['In the front', 'Distal Biceps Tendinopathy', { age: 45, sex: 'male' }],
  ['At the back', 'Olecranon Bursitis',
   { age: 45, sex: 'female' }, 'elbow_ob_q1'],
  ['At the back', 'Rheumatoid Arthritis',
   { age: 45, sex: 'female' }, 'elbow_ra_q1'],
  ['On the outer part', 'Rheumatoid Arthritis', { age: 45, sex: 'female' }],
  ['On the outer part', 'Osteoarthritis',
   { age: 65, sex: 'male' }, 'elbow_oa_q4'],
  // Sex criterion is soft: a 65-year-old woman can still reach OA.
  ['On the outer part', 'Osteoarthritis', { age: 65, sex: 'female' }],
];
for (const [loc, target, bio, bracketId] of elbowTargets) {
  const w = walk(ELBOW, bio, targetChooser('elbow_q1', loc, target));
  assert.strictEqual(w.state.temporaryDiagnosis, target,
    `elbow ${loc} all-red should diagnose ${target}, got ${w.state.temporaryDiagnosis}`);
  assert.deepStrictEqual(dupTexts(w.seen), [], `elbow ${target} duplicates`);
  assert(!w.seen.some((q) => q.clinicianOnly), `elbow ${target} clinician leak`);
  assert(w.seen.some((q) => q.id === 'elbow_q5b'),
    'elbow bracket question elbow_q5b not shown');
  if (bracketId)
    assert(w.seen.some((q) => q.id === bracketId),
      `elbow ${target}: bracket question ${bracketId} not shown`);
  if (target !== 'Olecranon Bursitis')
    assert(getAssessmentSummary(w.state).recommendedTests.length > 0,
      `elbow ${target}: no recommended tests on diagnosis`);
  const no = walk(ELBOW, bio, targetChooser('elbow_q1', loc, target, 1));
  assert(no.state.ruledOutConditions.has(target),
    `elbow ${target}: non-red first defining answer did not skip it`);
  assert.notStrictEqual(no.state.temporaryDiagnosis, target);
  assertSkipsAfterFlip(no.seen, target, 1);
  console.log('elbow', target, 'via', loc, 'OK,', w.seen.length, 'questions');
}

// RA/OA only where location matches; narrow elbow paths.
{
  const paths = {
    // Gradual, no tingling, aggravators Yes, then No everywhere:
    // location condition first, RA/OA remain reachable after it fails.
    'In the front': ['Distal Biceps Tendinopathy',
      'Rheumatoid Arthritis', 'Osteoarthritis'],
    'At the back': ['Olecranon Bursitis', 'Rheumatoid Arthritis',
      'Osteoarthritis'],
    'On the outer part': ['Lateral Elbow Tendinopathy',
      'Rheumatoid Arthritis', 'Osteoarthritis'],
    'At the inner part': ['Medial Epicondylitis', 'Ulnar Nerve Entrapment',
      'Rheumatoid Arthritis', 'Osteoarthritis'],
  };
  for (const [loc, expected] of Object.entries(paths)) {
    const w = walk(ELBOW, { age: 65, sex: 'male' },
      (q) => q.id === 'elbow_q1' ? loc
        : q.id === 'elbow_q3' ? 'Gradual'
        : q.id === 'elbow_q4' ? 'No'
        : ['elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'].includes(q.id) ? 'Yes'
        : nonRedOpt(q).value);
    const probed = [...new Set(w.seen.map((q) => q.conditionName))]
      .filter((n) => n !== 'General Assessment');
    assert.deepStrictEqual(probed, expected, `elbow path ${loc}: ${probed}`);
    assert.deepStrictEqual(dupTexts(w.seen), [], `elbow path ${loc} duplicates`);
  }
  // Young outer-elbow patient: lateral (40+) and OA (60+) are soft,
  // so still probed at 25 with lower entry likelihood; RA probed too;
  // no OA primary suspicion at 25.
  const young = walk(ELBOW, { age: 25, sex: 'female' },
    (q) => q.id === 'elbow_q1' ? 'On the outer part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' ? 'No'
      : ['elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'].includes(q.id) ? 'Yes'
      : nonRedOpt(q).value);
  for (const name of ['Lateral Elbow Tendinopathy', 'Osteoarthritis']) {
    assert(young.seen.some((q) => q.conditionName === name),
      `${name} not probed at 25 despite soft age criterion`);
    assert(!young.state.entryGatedConditions.includes(name),
      `${name} age-gated at 25`);
  }
  const elbowLik = (name, age, sex) =>
    initializeEngine(load(ELBOW), { age, sex })
      .suspectedConditions.get(name).likelihood;
  assert(elbowLik('Lateral Elbow Tendinopathy', 25, 'female') <
    elbowLik('Lateral Elbow Tendinopathy', 45, 'female'),
    'lateral likelihood not lower below its age band');
  assert(elbowLik('Osteoarthritis', 25, 'male') <
    elbowLik('Osteoarthritis', 65, 'male'),
    'elbow OA likelihood not lower below its age band');
  assert(young.seen.some((q) => q.conditionName === 'Rheumatoid Arthritis'));
  const done = completeAssessment(young.state);
  assert(!done.summary.primarySuspicion ||
         done.summary.primarySuspicion.name !== 'Osteoarthritis',
    'OA primary suspicion for 25-year-old');
  // Avulsion red flags logged silently, three of them.
  const av = walk(ELBOW, { age: 45, sex: 'male' },
    targetChooser('elbow_q1', 'In the front',
      'Avulsion of the Distal Biceps Tendon'));
  assert(av.state.redFlags.length >= 3,
    `avulsion red flags ${av.state.redFlags.length} < 3`);
  console.log('elbow narrow paths, age soft signalling, silent red flags OK');
}

// Medial ligament injury stays clinician-only, listed as a skipped
// hands-on check on the inner path, never asked of the patient.
{
  const w = walk(ELBOW, { age: 45, sex: 'male' },
    (q) => q.id === 'elbow_q1' ? 'At the inner part'
      : q.id === 'elbow_q3' ? 'Gradual'
      : q.id === 'elbow_q4' ? 'No'
      : ['elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'].includes(q.id) ? 'Yes'
      : nonRedOpt(q).value);
  assert(!w.seen.some((q) => q.id === 'elbow_mcl_test1'));
  assert(collectSkippedClinicianTests(w.state)
    .some((q) => q.id === 'elbow_mcl_test1'),
    'valgus stress test missing from skipped clinician checks');
}

// Clinician role reaches the general examination gate; patient never does.
for (const [file, locId, loc] of [
  [WRIST, 'wrist_region_q1', 'Palm side of wrist/hand'],
  [ELBOW, 'elbow_q1', 'On the outer part'],
]) {
  const bio = { age: 45, sex: 'male' };
  const p = walk(file, bio,
    (q) => q.id === locId ? loc : nonRedOpt(q).value);
  assert(!p.seen.some((q) => q.clinicianOnly), `${file} patient clinician leak`);
  const c = walk(file, bio,
    (q) => q.id === locId ? loc : nonRedOpt(q).value, 'clinician');
  assert(c.seen.some((q) => q.id.endsWith('_general_exam_gate')),
    `${file} clinician never reached general examination`);
  console.log(file, 'clinician gate OK');
}

// Clinician role does the hands-on checks before the final defining
// answer confirms the diagnosis; patients never see them.
{
  const lat = walk(ELBOW, { age: 45, sex: 'male' },
    targetChooser('elbow_q1', 'On the outer part',
      'Lateral Elbow Tendinopathy'), 'clinician');
  assert(lat.seen.some((q) => q.id === 'elbow_lat_test1'),
    'clinician never saw Maudsley test');
  assert.strictEqual(lat.state.temporaryDiagnosis,
    'Lateral Elbow Tendinopathy');
  const cts = walk(WRIST, { age: 45, sex: 'female' },
    targetChooser('wrist_region_q1', 'Palm side of wrist/hand',
      'Carpal Tunnel Syndrome'), 'clinician');
  assert(cts.seen.some((q) => q.id === 'wrist_region_q9'),
    'clinician never saw CTS observation');
  assert.strictEqual(cts.state.temporaryDiagnosis, 'Carpal Tunnel Syndrome');
  console.log('clinician checks before diagnosis OK');
}

console.log('ALL 20261222 WRIST/ELBOW CONDITION TESTS PASS');
