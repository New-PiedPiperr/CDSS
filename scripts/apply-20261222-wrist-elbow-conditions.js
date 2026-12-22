/**
 * 22 Dec 2026 wrist + elbow condition fixes (CDSS-FINAL-AUDIT-20261222).
 *
 * Wrist: the flattened "Initial Assessment" block is rebuilt into the
 * eight doc conditions (CTS, De Quervain, sprain, TFCC, ganglion,
 * scaphoid, intersection, Kienbock) so the engine colour rule can
 * diagnose: every condition has defining patient questions whose
 * confirming option is red and whose other option is not, so all-red
 * diagnoses and a non-red answer skips to the next condition on that
 * narrow location path. Location question wrist_region_q1 (diagram)
 * and its narrow routing are kept; it now also rules out the
 * conditions that do not match the chosen location.
 *
 * Elbow: defining patient questions get red confirming options
 * (Yes red / No non-red etc.) so all-red diagnoses and No skips.
 * RA is only probed on back/outer paths and OA only on the outer
 * path (their doc locations), not on every path.
 *
 * Both: bracket-hidden patient questions are reworded plainly and
 * marked patientVisible; exact duplicate questions are removed or
 * reworded per condition; merged option lists are split; age entry
 * criteria are written in the form the engine parser understands
 * ("40 years and older" for a doc band starting at 40; the doc
 * bands are common groups, not upper exclusions, so no upper hard
 * gate; sex is its own soft criterion);
 * recommended_tests are filled from the doc TEST sections.
 * Red flags stay silent (logged only, no termination), clinician
 * questions stay clinician-only and patient-hidden, ordered before
 * each condition's final defining question so a clinician can do
 * the hands-on checks before the diagnosis confirms. No option in a
 * non-general condition combines rule_out with red/increase, so the
 * engine super-override cannot fire.
 *
 * Wrist age bands: only bands the doc states without an "any age"
 * alternative are gated (CTS from 30; TFCC and Kienbock from 20).
 * De Quervain, ganglion, intersection and scaphoid say "any age"
 * in the doc, so they carry no hard age gate.
 *
 * Run: node scripts/apply-20261222-wrist-elbow-conditions.js (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

const load = (f) => JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
const save = (f, d) =>
  fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
const clone = (x) => JSON.parse(JSON.stringify(x));

function collect(d) {
  const map = {};
  for (const c of d.conditions)
    for (const q of c.questions || []) map[q.id] = q;
  return map;
}
function yn() {
  return [
    { value: 'Yes', effects: {} },
    { value: 'No', effects: {} },
  ];
}
function makeQ(id, question, values) {
  return {
    id,
    question,
    category: 'general',
    answers: values.map((value) => ({ value, effects: {} })),
    inputType: 'select',
  };
}
/** Lower age bound in the form the engine parser understands. */
function ageFrom(lo) {
  return [{ type: 'age', description: `Age ${lo} years and older` }];
}

/**
 * Rewrite one question: plain text, visibility, dependsOn, option
 * values, and effects. spec: { text, clinician, dependsOn,
 * options: [values] (replaces option list, notes kept by value),
 * red: [values], inc: {value: [conditions]}, out: {value: [conds]},
 * rf: {value: text}, notes: {value: text} }
 */
function applyQ(q, spec) {
  if (spec.text) q.question = spec.text;
  q.clinicianOnly = !!spec.clinician;
  q.patientVisible = !spec.clinician;
  if (spec.dependsOn) q.dependsOn = clone(spec.dependsOn);
  else delete q.dependsOn;
  if (spec.options) {
    const oldNotes = {};
    for (const a of q.answers || [])
      if (a.effects && a.effects.notes) oldNotes[a.value] = a.effects.notes;
    q.answers = spec.options.map((value) => ({
      value,
      effects: { notes: oldNotes[value] || null },
    }));
  }
  for (const a of q.answers || []) {
    const notes =
      (spec.notes && spec.notes[a.value]) ||
      (a.effects && a.effects.notes) ||
      null;
    a.effects = {
      rule_out: (spec.out && spec.out[a.value]) || [],
      increase_likelihood: (spec.inc && spec.inc[a.value]) || [],
      decrease_likelihood: [],
      next_questions: [],
      red_flag: !!(spec.rf && spec.rf[a.value]),
      red_flag_text: (spec.rf && spec.rf[a.value]) || null,
      notes,
    };
    if (spec.red && spec.red.includes(a.value))
      a.effects.optionColor = 'red';
  }
  return q;
}
/** inc helper: these option values increase the named condition. */
const inc = (cond, values) =>
  Object.fromEntries(values.map((v) => [v, [cond]]));

/** Keep the clinician general examination hidden and test-free. */
function normalizeGeneralExam(cond) {
  if (!cond) return cond;
  cond.is_general = true;
  cond.entry_criteria = cond.entry_criteria || [];
  cond.recommended_tests = [];
  cond.tests = [];
  for (const q of cond.questions || []) {
    q.clinicianOnly = true;
    q.patientVisible = false;
  }
  return cond;
}

// =====================================================================
// WRIST
// =====================================================================
const PALM = 'Palm side of wrist/hand';
const BACK = 'Back of hand/wrist';
const FINGERS = 'Thumb, index, middle, and thumb-side half of ring finger';
const WHOLE = 'Whole hand';
const THUMB = 'Thumb side of wrist';
const LITTLE = 'Little-finger side of wrist';

const CTS = 'Carpal Tunnel Syndrome';
const DEQ = "De Quervain's Tenosynovitis";
const SPRAIN = 'Wrist Sprain';
const TFCC = 'TFCC Injury';
const GANGLION = 'Ganglion Cyst';
const SCAPHOID = 'Scaphoid Fracture';
const INTERSECTION = 'Intersection Syndrome';
const KIENBOCK = "Kienbock's Disease";
const WRIST_CONDS = [CTS, DEQ, SPRAIN, TFCC, GANGLION, SCAPHOID, INTERSECTION, KIENBOCK];

const wristLoc = {
  [CTS]: [PALM, FINGERS, WHOLE],
  [DEQ]: [THUMB],
  [SPRAIN]: [WHOLE, BACK, LITTLE],
  [TFCC]: [LITTLE],
  [GANGLION]: [BACK, PALM],
  [SCAPHOID]: [THUMB, WHOLE],
  [INTERSECTION]: [BACK, THUMB],
  [KIENBOCK]: [BACK],
};
const locDep = (cond) => ({ questionId: 'wrist_region_q1', values: wristLoc[cond] });

function fixWrist() {
  const d = load('Wrist Region.json');
  d.region = 'wrist'; // so submit resolves "Wrist Region.json"
  const byId = collect(d);
  const generalExam = d.conditions.find(
    (c) => c.name === 'General Examination (clinician)'
  );

  // Split merged option lists (onset+pain type, pain type+aggravator).
  if (!byId.wrist_region_q25b)
    byId.wrist_region_q25b = makeQ(
      'wrist_region_q25b',
      'What does the wrist pain feel like?',
      ['Sharp at first, then aching', 'Burning or tingling']
    );
  if (!byId.wrist_region_q43b)
    byId.wrist_region_q43b = makeQ(
      'wrist_region_q43b',
      'What does the lump feel like?',
      ['Mild ache or no pain', 'Severe pain']
    );
  if (!byId.wrist_region_q74b)
    byId.wrist_region_q74b = makeQ(
      'wrist_region_q74b',
      'What makes that pain worse?',
      ['Using or loading the wrist', 'Resting it']
    );
  // wrist_region_q71 was an exact duplicate of q66 (late hospital
  // report), both bracket-hidden. Keep q66 only.

  const Q = (id, spec) => applyQ(byId[id], spec);
  const clin = (cond) => ({ clinician: true, dependsOn: locDep(cond) });

  // Location (diagram question): narrow routing kept, now also rules
  // out non-matching conditions. No red options in a general block.
  const locOut = {};
  const locInc = {};
  for (const loc of [PALM, BACK, FINGERS, WHOLE, THUMB, LITTLE]) {
    locOut[loc] = WRIST_CONDS.filter((c) => !wristLoc[c].includes(loc));
    locInc[loc] = WRIST_CONDS.filter((c) => wristLoc[c].includes(loc));
  }
  Q('wrist_region_q1', { out: locOut, inc: locInc });

  // --- CTS: defining = tingling/numbness/burning, rest pain, night pain
  Q('wrist_region_q2', { dependsOn: locDep(CTS), inc: inc(CTS, ['Gradual']) });
  Q('wrist_region_q3', {
    dependsOn: locDep(CTS),
    red: ['Tingling', 'Numbness', 'Burning'],
    inc: inc(CTS, ['Tingling', 'Numbness', 'Burning']),
  });
  Q('wrist_radiate_forearm_q', {
    dependsOn: locDep(CTS),
    inc: inc(CTS, ['No']), // doc: no radiation supports CTS
  });
  Q('wrist_region_q6', { dependsOn: locDep(CTS), inc: inc(CTS, ['Yes']) });
  Q('wrist_region_q6_aggravates', {
    text: 'What makes the pain worse?',
    dependsOn: locDep(CTS),
    options: ['Repetitive wrist use', 'Impact or injury'],
    inc: inc(CTS, ['Repetitive wrist use']),
  });
  Q('wrist_region_q7', { dependsOn: locDep(CTS), inc: inc(CTS, ['Yes']) });
  Q('wrist_region_q12', {
    dependsOn: locDep(CTS),
    inc: inc(CTS, ['Yes']),
    rf: {
      Yes: 'Severe or worsening weakness needs prompt medical assessment.',
    },
  });
  Q('wrist_region_q13', { dependsOn: locDep(CTS) });
  Q('wrist_rest_q', {
    dependsOn: locDep(CTS),
    red: ['Yes'],
    inc: inc(CTS, ['Yes']),
  });
  Q('wrist_night_q', {
    dependsOn: locDep(CTS),
    red: ['Yes'],
    inc: inc(CTS, ['Yes']),
  });
  for (const id of ['wrist_region_q9', 'wrist_region_q10', 'wrist_region_q11'])
    Q(id, clin(CTS));

  // --- De Quervain: defining = thumb movement/gripping, lifting pain,
  // swelling at thumb base. q17 was bracket-hidden; now plain + shown.
  Q('wrist_region_q15', {
    text: 'How did the thumb-side pain begin?',
    dependsOn: locDep(DEQ),
    inc: inc(DEQ, ['Gradual']),
  });
  Q('wrist_region_q16', {
    text: 'What makes the thumb-side pain worse?',
    dependsOn: locDep(DEQ),
    options: ['Thumb movement or gripping', 'Straightening the wrist'],
    red: ['Thumb movement or gripping'],
    inc: inc(DEQ, ['Thumb movement or gripping']),
  });
  Q('wrist_region_q17', {
    text: 'Is there pain when lifting objects such as a child or a kettle?',
    dependsOn: locDep(DEQ),
    red: ['Yes'],
    inc: inc(DEQ, ['Yes']),
  });
  Q('wrist_region_q19', {
    text: 'Do you feel a creaking feeling near the base of your thumb?',
    dependsOn: locDep(DEQ),
    inc: inc(DEQ, ['Yes']),
  });
  Q('wrist_region_q22', {
    text: 'Was there an injury to the thumb side of your wrist?',
    dependsOn: locDep(DEQ),
  });
  Q('wrist_region_q18', {
    dependsOn: locDep(DEQ),
    red: ['Yes'],
    inc: inc(DEQ, ['Yes']),
  });
  Q('wrist_region_q20', {
    ...clin(DEQ),
    text: 'Is there tenderness over the radial styloid?',
  });
  Q('wrist_region_q21', {
    ...clin(DEQ),
    notes: { Yes: 'APL and EPB involvement' },
  });

  // --- Sprain: defining = trauma, sudden onset, swelling, movement pain
  Q('wrist_region_q24', {
    dependsOn: locDep(SPRAIN),
    options: ['Yes', 'Fall on outstretched hand', 'No trauma'],
    red: ['Yes', 'Fall on outstretched hand'],
    inc: inc(SPRAIN, ['Yes', 'Fall on outstretched hand']),
  });
  Q('wrist_region_q25', {
    text: 'How did the wrist pain begin?',
    dependsOn: locDep(SPRAIN),
    options: ['Sudden', 'Gradual'],
    red: ['Sudden'],
    inc: inc(SPRAIN, ['Sudden']),
  });
  Q('wrist_region_q25b', {
    dependsOn: locDep(SPRAIN),
    inc: inc(SPRAIN, ['Sharp at first, then aching']),
  });
  Q('wrist_region_q26', {
    text: 'Is the wrist swollen?',
    dependsOn: locDep(SPRAIN),
    red: ['Yes'],
    inc: inc(SPRAIN, ['Yes']),
  });
  Q('wrist_region_q28', {
    text: 'Is there bruising on the wrist?',
    dependsOn: locDep(SPRAIN),
    inc: inc(SPRAIN, ['Yes']),
  });
  Q('wrist_region_q31', {
    dependsOn: locDep(SPRAIN),
    rf: {
      Yes: 'Severe pain with deformity can mean a fracture or dislocation. Seek urgent medical care now.',
    },
  });
  Q('wrist_region_q32', {
    dependsOn: locDep(SPRAIN),
    rf: {
      Yes: 'Being unable to move the wrist can mean a serious injury. Seek urgent medical care now.',
    },
  });
  Q('wrist_region_q27', {
    text: 'Does moving the wrist make the pain worse?',
    dependsOn: locDep(SPRAIN),
    red: ['Yes'],
    inc: inc(SPRAIN, ['Yes']),
  });
  for (const id of ['wrist_region_q29', 'wrist_region_q30']) Q(id, clin(SPRAIN));

  // --- TFCC: defining = bending/rotating aggravator, clicking pain
  Q('wrist_region_q34', {
    text: 'Was there a fall or twisting injury to this wrist?',
    dependsOn: locDep(TFCC),
    inc: inc(TFCC, ['Yes']),
  });
  Q('wrist_region_q35', {
    text: 'What makes the little-finger-side pain worse?',
    dependsOn: locDep(TFCC),
    options: [
      'Bending the wrist toward the little-finger side, or rotating it',
      'Gripping only',
    ],
    red: ['Bending the wrist toward the little-finger side, or rotating it'],
    inc: inc(TFCC, [
      'Bending the wrist toward the little-finger side, or rotating it',
    ]),
  });
  Q('wrist_region_q37', { dependsOn: locDep(TFCC), inc: inc(TFCC, ['Yes']) });
  Q('wrist_region_q40', {
    text: 'Does the wrist feel very unstable, as if it might give way?',
    dependsOn: locDep(TFCC),
    rf: { Yes: 'Severe joint instability needs prompt medical assessment.' },
  });
  Q('wrist_region_q36', {
    text: 'Do you get pain when the wrist clicks or catches?',
    dependsOn: locDep(TFCC),
    red: ['Yes'],
    inc: inc(TFCC, ['Yes']),
  });
  for (const id of ['wrist_region_q38', 'wrist_region_q39']) Q(id, clin(TFCC));

  // --- Ganglion: defining = lump, size changes. Follow-ups only if lump.
  const lumpDep = [locDep(GANGLION), { questionId: 'wrist_region_q42', values: ['Yes'] }];
  Q('wrist_region_q42', {
    dependsOn: locDep(GANGLION),
    red: ['Yes'],
    inc: inc(GANGLION, ['Yes']),
  });
  Q('wrist_region_q43', {
    text: 'How did the lump begin?',
    dependsOn: lumpDep,
    options: ['Gradual', 'Sudden'],
    inc: inc(GANGLION, ['Gradual']),
  });
  Q('wrist_region_q43b', {
    dependsOn: lumpDep,
    inc: inc(GANGLION, ['Mild ache or no pain']),
  });
  Q('wrist_region_q45', {
    dependsOn: lumpDep,
    inc: inc(GANGLION, ['Wrist movement or loading']),
  });
  Q('wrist_region_q46', { dependsOn: lumpDep });
  Q('wrist_region_q50', {
    text: 'Is the lump hard and fixed in place, so it does not move?',
    dependsOn: lumpDep,
    rf: {
      Yes: 'A hard, immobile lump needs prompt medical assessment to rule out serious causes.',
    },
  });
  Q('wrist_region_q51', {
    dependsOn: lumpDep,
    rf: { Yes: 'A rapidly growing lump needs prompt medical assessment.' },
  });
  Q('wrist_region_q44', {
    dependsOn: lumpDep,
    red: ['Yes'],
    inc: inc(GANGLION, ['Yes']),
  });
  for (const id of ['wrist_region_q47', 'wrist_region_q48', 'wrist_region_q49'])
    Q(id, clin(GANGLION));

  // --- Scaphoid: defining = trauma, immediate onset, swelling.
  // Late-report duplicate merged into q66, plain and shown.
  Q('wrist_region_q62', {
    text: 'Was there a fall or injury to this wrist?',
    dependsOn: locDep(SCAPHOID),
    red: ['Yes'],
    inc: inc(SCAPHOID, ['Yes']),
  });
  Q('wrist_region_q63', {
    text: 'Did the pain start immediately after the fall?',
    dependsOn: locDep(SCAPHOID),
    options: ['Yes', 'No'],
    red: ['Yes'],
    inc: inc(SCAPHOID, ['Yes']),
  });
  Q('wrist_region_q64', {
    text: 'What makes the thumb-side wrist pain worse?',
    dependsOn: locDep(SCAPHOID),
    options: ['Wrist movement or gripping', 'No change'],
    inc: inc(SCAPHOID, ['Wrist movement or gripping']),
  });
  Q('wrist_region_q66', {
    text: 'Did you wait before going to hospital, ignoring the injury at first?',
    dependsOn: locDep(SCAPHOID),
    inc: inc(SCAPHOID, ['Yes']),
  });
  Q('wrist_region_q70', {
    text: 'Do you still have pain after the fall even though an X-ray looked normal?',
    dependsOn: locDep(SCAPHOID),
    inc: inc(SCAPHOID, ['Yes']),
    rf: {
      Yes: 'Persistent pain after a fall can mean a scaphoid fracture even if an X-ray looked normal. Seek medical assessment promptly.',
    },
  });
  Q('wrist_region_q65', {
    text: 'Is the thumb side of the wrist swollen?',
    dependsOn: locDep(SCAPHOID),
    red: ['Yes'],
    inc: inc(SCAPHOID, ['Yes']),
  });
  for (const id of ['wrist_region_q67', 'wrist_region_q68', 'wrist_region_q69'])
    Q(id, clin(SCAPHOID));

  // --- Intersection: defining = repetitive straightening, creaking.
  // Reachable after a De Quervain No (no duplicate-suppression gate).
  Q('wrist_region_q53', {
    text: 'How did the pain on the back of the wrist begin?',
    dependsOn: locDep(INTERSECTION),
    inc: inc(INTERSECTION, ['Gradual']),
  });
  Q('wrist_region_q54', {
    text: 'What makes the pain on the back of the wrist worse?',
    dependsOn: locDep(INTERSECTION),
    options: ['Repetitive wrist straightening', 'Thumb movement only'],
    red: ['Repetitive wrist straightening'],
    inc: inc(INTERSECTION, ['Repetitive wrist straightening']),
  });
  Q('wrist_region_q56', {
    text: 'Is the back of the wrist swollen?',
    dependsOn: locDep(INTERSECTION),
    inc: inc(INTERSECTION, ['Yes']),
  });
  Q('wrist_region_q60', {
    text: 'Was there an injury to the back of the wrist?',
    dependsOn: locDep(INTERSECTION),
    rf: {
      Yes: 'Pain after an injury to the wrist needs assessment to rule out a fracture.',
    },
  });
  Q('wrist_region_q55', {
    text: 'Do you feel creaking or squeaking on the back of the wrist?',
    dependsOn: locDep(INTERSECTION),
    red: ['Yes'],
    inc: inc(INTERSECTION, ['Yes']),
  });
  for (const id of ['wrist_region_q57', 'wrist_region_q58', 'wrist_region_q59'])
    Q(id, clin(INTERSECTION));

  // --- Kienbock: defining = deep aching, rest/night pain (red flag)
  Q('wrist_region_q73', {
    text: 'How did the pain in the middle of the back of the wrist begin?',
    dependsOn: locDep(KIENBOCK),
    inc: inc(KIENBOCK, ['Gradual']),
  });
  Q('wrist_region_q74', {
    text: 'How would you describe that pain?',
    dependsOn: locDep(KIENBOCK),
    options: ['Deep and aching', 'Sharp'],
    red: ['Deep and aching'],
    inc: inc(KIENBOCK, ['Deep and aching']),
  });
  Q('wrist_region_q74b', {
    dependsOn: locDep(KIENBOCK),
    inc: inc(KIENBOCK, ['Using or loading the wrist']),
  });
  Q('wrist_region_q76', {
    text: 'Have you repeatedly injured or loaded this wrist?',
    dependsOn: locDep(KIENBOCK),
    inc: inc(KIENBOCK, ['Yes']),
  });
  Q('wrist_region_q80', {
    dependsOn: locDep(KIENBOCK),
    inc: inc(KIENBOCK, ['Yes']),
    rf: {
      Yes: 'Progressive stiffness and pain needs prompt medical assessment.',
    },
  });
  Q('wrist_region_q81', {
    dependsOn: locDep(KIENBOCK),
    inc: inc(KIENBOCK, ['Yes']),
    rf: {
      Yes: 'Night pain not relieved by rest needs prompt medical assessment.',
    },
  });
  Q('wrist_region_q75', {
    dependsOn: locDep(KIENBOCK),
    red: ['Yes'],
    inc: inc(KIENBOCK, ['Yes']),
    rf: {
      Yes: 'Pain at rest or at night in the wrist needs prompt medical assessment.',
    },
    notes: { Yes: 'Rest or night pain' },
  });
  for (const id of ['wrist_region_q77', 'wrist_region_q78', 'wrist_region_q79'])
    Q(id, clin(KIENBOCK));

  const cond = (name, entry, tests, ids) => ({
    name,
    entry_criteria: entry,
    questions: ids.map((id) => byId[id]),
    recommended_tests: tests,
    tests,
  });
  d.conditions = [
    {
      name: 'Initial Assessment',
      is_general: true,
      entry_criteria: [],
      questions: [byId.wrist_region_q1],
      recommended_tests: [],
      tests: [],
    },
    cond(CTS, ageFrom(30),
      ["Phalen's Test", "Tinel's Sign", 'Carpal Compression Test'],
      ['wrist_region_q2', 'wrist_region_q3', 'wrist_radiate_forearm_q',
       'wrist_region_q6', 'wrist_region_q6_aggravates', 'wrist_region_q7',
       'wrist_region_q12', 'wrist_region_q13', 'wrist_rest_q',
       'wrist_region_q9', 'wrist_region_q10', 'wrist_region_q11',
       'wrist_night_q']),
    cond(DEQ, [],
      ["Finkelstein's Test", 'WHAT Test'],
      ['wrist_region_q15', 'wrist_region_q16', 'wrist_region_q17',
       'wrist_region_q19', 'wrist_region_q22',
       'wrist_region_q20', 'wrist_region_q21', 'wrist_region_q18']),
    cond(SPRAIN, [],
      ['Ligament Stress Tests'],
      ['wrist_region_q24', 'wrist_region_q25', 'wrist_region_q25b',
       'wrist_region_q26', 'wrist_region_q28', 'wrist_region_q31',
       'wrist_region_q32',
       'wrist_region_q29', 'wrist_region_q30', 'wrist_region_q27']),
    cond(TFCC, ageFrom(20),
      ['TFCC Load Test', 'Press Test'],
      ['wrist_region_q34', 'wrist_region_q35', 'wrist_region_q37',
       'wrist_region_q40',
       'wrist_region_q38', 'wrist_region_q39', 'wrist_region_q36']),
    cond(GANGLION, [],
      ['Transillumination Test'],
      ['wrist_region_q42', 'wrist_region_q43', 'wrist_region_q43b',
       'wrist_region_q45', 'wrist_region_q46', 'wrist_region_q50',
       'wrist_region_q51',
       'wrist_region_q47', 'wrist_region_q48', 'wrist_region_q49',
       'wrist_region_q44']),
    cond(SCAPHOID, [],
      ['Snuffbox Tenderness Test', 'Scaphoid Compression Test'],
      ['wrist_region_q62', 'wrist_region_q63', 'wrist_region_q64',
       'wrist_region_q66', 'wrist_region_q70',
       'wrist_region_q67', 'wrist_region_q68', 'wrist_region_q69',
       'wrist_region_q65']),
    cond(INTERSECTION, [],
      ['Resisted Wrist Extension Test'],
      ['wrist_region_q53', 'wrist_region_q54', 'wrist_region_q56',
       'wrist_region_q60',
       'wrist_region_q57', 'wrist_region_q58', 'wrist_region_q59',
       'wrist_region_q55']),
    cond(KIENBOCK, ageFrom(20),
      ['Axial Load Test'],
      ['wrist_region_q73', 'wrist_region_q74', 'wrist_region_q74b',
       'wrist_region_q76', 'wrist_region_q80', 'wrist_region_q81',
       'wrist_region_q77', 'wrist_region_q78', 'wrist_region_q79',
       'wrist_region_q75']),
    normalizeGeneralExam(generalExam),
  ];
  save('Wrist Region.json', d);
}

// =====================================================================
// ELBOW
// =====================================================================
const LAT = 'Lateral Elbow Tendinopathy';
const MED = 'Medial Epicondylitis';
const ULN = 'Ulnar Nerve Entrapment';
const MCL = 'Medial Ligament Injury';
const AVULSION = 'Avulsion of the Distal Biceps Tendon';
const DBT = 'Distal Biceps Tendinopathy';
const OLECRANON = 'Olecranon Bursitis';
const RA = 'Rheumatoid Arthritis';
const OA = 'Osteoarthritis';

function fixElbow() {
  const d = load('Elbow Region.json');
  const byId = collect(d);
  const generalExam = d.conditions.find(
    (c) => c.name === 'General Examination (clinician)'
  );
  const Q = (id, spec) => applyQ(byId[id], spec);
  const clin = { clinician: true };
  const redYes = (cond) => ({ red: ['Yes'], inc: inc(cond, ['Yes']) });
  const plainYes = (cond) => ({ inc: inc(cond, ['Yes']) });

  // General: location rules out non-matching conditions, RA/OA only
  // where their doc location matches (RA back/outer, OA outer).
  Q('elbow_q1', {
    out: {
      'In the front': [LAT, MED, ULN, MCL, OLECRANON, RA, OA],
      'At the back': [LAT, MED, ULN, MCL, DBT, AVULSION, OA],
      'On the outer part': [MED, ULN, MCL, DBT, AVULSION, OLECRANON],
      'At the inner part': [LAT, DBT, AVULSION, OLECRANON, RA, OA],
    },
    inc: {
      'In the front': [AVULSION, DBT],
      'At the back': [OLECRANON, RA],
      'On the outer part': [LAT, RA, OA],
      'At the inner part': [MED, ULN, MCL],
    },
  });
  Q('elbow_q2', {
    text: 'Have you recently fallen or injured the elbow area?',
    inc: { Yes: [AVULSION, MCL] },
    rf: {
      Yes: 'Elbow pain after a fall or injury needs prompt assessment to rule out fracture or tendon tear.',
    },
  });
  Q('elbow_q3', { inc: { Sudden: [AVULSION] } });
  Q('elbow_q4', {
    text: 'Do you get tingling or unusual feelings in the arm or hand?',
    inc: { Yes: [ULN] },
  });
  Q('elbow_q5a', {
    text: 'Does lifting an object make the pain worse?',
    inc: { Yes: [LAT, MED] },
  });
  // q5b was bracket-hidden; plain wording, shown to patients.
  Q('elbow_q5b', {
    text: 'Does bending your wrist back again and again make the pain worse?',
    inc: { Yes: [LAT] },
  });
  Q('elbow_q5c', {
    text: 'Does gripping objects tightly make the pain worse?',
    inc: { Yes: [LAT, MED] },
  });
  Q('elbow_q5d', {
    text: 'Does twisting or rotating the forearm, as in using a screwdriver or opening a door knob, make the pain worse?',
    inc: { Yes: [LAT, MED] },
  });

  // Lateral: defining = repetitive forearm movement, discomfort on
  // lifting/shaking/gripping. Shared questions reworded for the outer
  // elbow so they are not exact duplicates of the medial block.
  Q('elbow_lat_q1', {
    text: 'Does your job or daily tasks involve repeated forearm movement that strains the outer elbow?',
    ...redYes(LAT),
  });
  Q('elbow_lat_q1_level', {
    text: 'How heavy is that repeated forearm activity for the outer elbow?',
    dependsOn: { questionId: 'elbow_lat_q1', values: ['Yes'] },
    inc: { High: [LAT] },
  });
  Q('elbow_lat_q2', {
    text: 'Does the pain spread from the outer elbow into the forearm?',
    ...plainYes(LAT),
  });
  Q('elbow_lat_q3', {
    text: 'Do you get stiffness in the outer elbow early in the morning?',
    ...plainYes(LAT),
  });
  Q('elbow_lat_q4', {
    text: 'Do the forearm muscles feel weak when the outer elbow hurts?',
    ...plainYes(LAT),
  });
  Q('elbow_lat_q5', {
    text: 'Do you get discomfort in the outer elbow when lifting, shaking hands, or gripping?',
    ...redYes(LAT),
  });
  for (const id of ['elbow_lat_obs1', 'elbow_lat_test1', 'elbow_lat_test2', 'elbow_lat_test3'])
    Q(id, clin);

  // Medial: defining = inner elbow sore to press, repetitive
  // movement, discomfort on lifting/shaking hands.
  Q('elbow_med_q1', redYes(MED));
  Q('elbow_med_q2', {
    text: 'Does your job or daily tasks involve repeated forearm movement that strains the inner elbow?',
    ...redYes(MED),
  });
  Q('elbow_med_q2_level', {
    text: 'How heavy is that repeated forearm activity for the inner elbow?',
    dependsOn: { questionId: 'elbow_med_q2', values: ['Yes'] },
    inc: { High: [MED] },
  });
  Q('elbow_med_q3', {
    text: 'Does the pain spread from the inner elbow into the forearm?',
    ...plainYes(MED),
  });
  Q('elbow_med_q4', {
    text: 'Do you get stiffness in the inner elbow early in the morning?',
    ...plainYes(MED),
  });
  Q('elbow_med_q5', {
    text: 'Do the forearm muscles feel weak when the inner elbow hurts?',
    ...plainYes(MED),
  });
  Q('elbow_med_q6', {
    text: 'Do you get discomfort in the inner elbow when lifting or shaking hands?',
    ...redYes(MED),
  });
  for (const id of ['elbow_med_test1', 'elbow_med_test2']) Q(id, clin);

  // Ulnar: defining = forearm/ring/little finger symptoms, hand weakness
  Q('elbow_uln_q1', {
    text: 'Do you get pain, numbness, or unusual feelings in the forearm, ring finger, and little finger?',
    ...redYes(ULN),
  });
  Q('elbow_uln_q2', redYes(ULN));
  Q('elbow_uln_obs1', clin);
  // Medial ligament injury is clinician-only in the doc (valgus test).
  Q('elbow_mcl_test1', clin);

  // Avulsion (probed before tendinopathy on the front path):
  // defining = weakness, tearing, biceps bunching/shifting (red flags).
  // q4 was bracket-hidden; plain wording, shown to patients.
  Q('elbow_av_q1', plainYes(AVULSION));
  Q('elbow_av_q2', {
    text: 'Do you feel weakness in the front of your forearm?',
    ...redYes(AVULSION),
    rf: {
      Yes: 'Sudden elbow pain with weakness can mean a torn biceps tendon. This needs urgent assessment, ideally within days, because repair works best early.',
    },
  });
  Q('elbow_av_q3', {
    ...redYes(AVULSION),
    rf: {
      Yes: 'A tearing sensation at onset can mean a torn tendon. Seek urgent medical assessment.',
    },
  });
  Q('elbow_av_q4', {
    text: 'Did the biceps muscle bunch up or shift position?',
    ...redYes(AVULSION),
    rf: {
      Yes: 'A shifted biceps muscle suggests tendon avulsion. Seek urgent medical assessment.',
    },
  });
  Q('elbow_av_test1', clin);

  // Distal biceps tendinopathy: one doc patient question (weight lifting)
  Q('elbow_dbt_q1', redYes(DBT));
  Q('elbow_dbt_obs1', clin);

  // Olecranon: defining = repeated pressure, swollen back of elbow.
  // Both were bracket-hidden / jargon ("engorged"); now plain + shown.
  Q('elbow_ob_q1', {
    text: 'Have you repeatedly pressed or leaned on the back of the elbow?',
    ...redYes(OLECRANON),
  });
  Q('elbow_ob_q2', {
    text: 'Is the back of the elbow swollen?',
    ...redYes(OLECRANON),
  });

  // RA (back/outer only): defining = lump at back of elbow, fever
  // episodes. q1 was bracket-hidden; plain wording, shown.
  const outerDep = { questionId: 'elbow_q1', values: ['On the outer part'] };
  Q('elbow_ra_q2', plainYes(RA));
  Q('elbow_ra_q4', { dependsOn: outerDep, ...plainYes(RA) });
  Q('elbow_ra_q5', { dependsOn: outerDep, ...plainYes(RA) });
  Q('elbow_ra_q1', {
    text: 'Is there a lump at the back of the elbow?',
    ...redYes(RA),
  });
  Q('elbow_ra_q3', {
    ...redYes(RA),
    rf: {
      Yes: 'Fever with joint symptoms can mean infection or inflammatory disease. Seek medical assessment promptly.',
    },
  });

  // OA (outer only): defining = limited bending/straightening,
  // crackling. q4 was bracket-hidden; plain wording, shown.
  Q('elbow_oa_q1', plainYes(OA));
  Q('elbow_oa_q2', plainYes(OA));
  Q('elbow_oa_q4', {
    text: 'Are you finding self-care harder, such as styling hair, dressing, or shaving?',
    ...plainYes(OA),
  });
  Q('elbow_oa_q6', plainYes(OA));
  Q('elbow_oa_q5', {
    text: 'Is the outer part of your elbow the main place it hurts?',
    dependsOn: outerDep,
    ...plainYes(OA),
  });
  Q('elbow_oa_q3', redYes(OA));
  Q('elbow_oa_q7', redYes(OA));

  const cond = (name, entry, tests, ids) => ({
    name,
    entry_criteria: entry,
    questions: ids.map((id) => byId[id]),
    recommended_tests: tests,
    tests,
  });
  d.conditions = [
    {
      name: 'General Assessment',
      is_general: true,
      entry_criteria: [],
      questions: ['elbow_q1', 'elbow_q2', 'elbow_q3', 'elbow_q4',
        'elbow_q5a', 'elbow_q5b', 'elbow_q5c', 'elbow_q5d'].map((id) => byId[id]),
      recommended_tests: [],
      tests: [],
    },
    cond(LAT, ageFrom(40),
      ["Maudsley's Test", "Cozen's Test", "Mill's Sign"],
      ['elbow_lat_q1', 'elbow_lat_q1_level', 'elbow_lat_q2', 'elbow_lat_q3',
       'elbow_lat_q4',
       'elbow_lat_obs1', 'elbow_lat_test1', 'elbow_lat_test2', 'elbow_lat_test3',
       'elbow_lat_q5']),
    cond(MED, ageFrom(40),
      ['Resisted forearm pronation test', 'Resisted wrist flexion test'],
      ['elbow_med_q1', 'elbow_med_q2', 'elbow_med_q2_level', 'elbow_med_q3',
       'elbow_med_q4', 'elbow_med_q5',
       'elbow_med_test1', 'elbow_med_test2', 'elbow_med_q6']),
    cond(ULN, [],
      ['Check hand muscle bulk for atrophy'],
      ['elbow_uln_q1', 'elbow_uln_obs1', 'elbow_uln_q2']),
    cond(MCL, [], ['Valgus Stress Test'], ['elbow_mcl_test1']),
    cond(AVULSION, ageFrom(40),
      ["O'Driscoll's Hook Test"],
      ['elbow_av_q1', 'elbow_av_q2', 'elbow_av_q3',
       'elbow_av_test1', 'elbow_av_q4']),
    cond(DBT, ageFrom(40),
      ['Resisted forearm supination test'],
      ['elbow_dbt_obs1', 'elbow_dbt_q1']),
    // Doc gives no special test for olecranon bursitis.
    cond(OLECRANON, [], [], ['elbow_ob_q1', 'elbow_ob_q2']),
    cond(RA, [],
      ['Radiographic confirmation: osteopenia, bone erosions, destruction of the radial head, widening of the sigmoid notch',
       'Laboratory tests as necessary'],
      ['elbow_ra_q2', 'elbow_ra_q4', 'elbow_ra_q5', 'elbow_ra_q1', 'elbow_ra_q3']),
    cond(OA,
      [...ageFrom(60), { type: 'sex', description: 'Sex (Male)' }],
      ['Radiographic confirmation: joint space narrowing, osteophyte formation, subchondral sclerosis'],
      ['elbow_oa_q1', 'elbow_oa_q2', 'elbow_oa_q4', 'elbow_oa_q6',
       'elbow_oa_q5', 'elbow_oa_q3', 'elbow_oa_q7']),
    normalizeGeneralExam(generalExam),
  ];
  save('Elbow Region.json', d);
}

fixWrist();
fixElbow();
console.log('wrist + elbow condition fixes applied');
