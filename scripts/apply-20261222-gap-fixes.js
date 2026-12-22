/**
 * 22 Dec 2026 gap fixes (live full-walk findings):
 * - Hip/Knee/Wrist were single "Initial Assessment" blocks: every condition
 *   script ran in sequence (77/199/62 patient questions). Each condition
 *   block is now gated with dependsOn on the Q1 pain-location answer
 *   (knee mechanism blocks on trauma, septic block on fever), and the
 *   repeated "Where is the pain located?" question inside each block is
 *   removed. No scoring/likelihood changes: routing only.
 * - Examiner-style questions (tenderness/palpation, effusion, alignment,
 *   tracking, patella alta, genu recurvatum, Q angle, hypermobility,
 *   osteophytes, ligament stability, pes anserinus/popliteal findings,
 *   passive ROM, apprehension, posture observation, weak thumb opposition,
 *   systemically ill, ...) are clinicianOnly + patientVisible:false.
 * - Layman wording: Malleolus, Clavicular region, Anterior/Medial/Lateral,
 *   Gradual insidious, Crepitus, Flexion/Extension (cervical), pan typo.
 * - Cervical: trauma question added, stiffness/night-pain moved early,
 *   lower-back/buttock crossover questions and Back-Buttocks/Leg options
 *   removed. Shoulder: neck crossover options removed, posture clinician.
 *   Elbow: outer-side RA/OA questions only for outer-part pain.
 * Run: node scripts/apply-20261222-gap-fixes.js  (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

const load = (f) => JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
const save = (f, d) =>
  fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
const allQs = (d) => d.conditions.flatMap((c) => c.questions);
const byId = (d) => Object.fromEntries(allQs(d).map((q) => [q.id, q]));
const num = (id) => parseInt(id.replace(/^.*_q/, ''), 10);

const eff = (o = {}) => ({
  rule_out: [], increase_likelihood: [], decrease_likelihood: [],
  next_questions: [], red_flag: !!o.red, red_flag_text: o.red || null,
  notes: null,
});
const ans = (value, o) => ({ value, effects: eff(o) });
const yn = (yes = {}, no = {}) => [ans('Yes', yes), ans('No', no)];

function markClinician(d, ids) {
  const m = byId(d);
  for (const id of ids) {
    if (!m[id]) continue;
    m[id].clinicianOnly = true;
    m[id].patientVisible = false;
    if (!['observation', 'provocative', 'special-test', 'imaging'].includes(m[id].category))
      m[id].category = 'observation';
  }
}

function deleteQuestions(d, ids) {
  const drop = new Set(ids);
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !drop.has(q.id));
}

// Gate a numeric id range on a parent answer (location / trauma / fever).
function gateRange(d, prefix, from, to, parentId, values, except = []) {
  for (const q of allQs(d)) {
    if (!q.id.startsWith(prefix)) continue;
    const n = num(q.id);
    if (n >= from && n <= to && !except.includes(q.id))
      q.dependsOn = { questionId: parentId, values };
  }
}

const JUNK = [
  /^objective$/i, /^observation$/i, /^objective\s*\/?\s*observation$/i,
  /^special confirmatory tests/i, /^positive sign/i, /^how to perform/i,
  /^if pt,/i, /^if active/i, /^scapular rhythm/i, /^pain is agg/i,
  /^pain is alleviated/i, /^if test is done/i, /^check if the patient/i,
  /^tinel/i, /^\d+\.\s*age$/i, /^apply compression/i,
  /^palpation of anatomical/i, /^kienb/i, /^foucher/i, /^light source/i,
  /^it is a medical/i, /^temperature assessment/i, /^joint aspiration/i,
  /^purulent/i, /^elevated wbc/i, /^positive bacterial/i,
  /^\d+\.\s+(is|do|does|where|what|how|any|pain|range|joint|patella|q-angle|palpation|differentiation)/i,
  /^what aggravates the pain$/i, /^\d+–\d+ years$/i,
  /^observe the patella/i, /^leg remains elevated/i, /^tight lateral thigh/i,
];
function cleanJunkOptions(d) {
  for (const q of allQs(d)) {
    q.answers = q.answers.filter((a) => !JUNK.some((r) => r.test(a.value.trim())));
    // Embedded sub-questions leaked duplicate Yes/No/Rest options; keep first.
    q.answers = q.answers.filter(
      (a, i, arr) => arr.findIndex((b) => b.value === a.value) === i);
    // Strip leading numbering from question text.
    q.question = q.question.replace(/^\s*\d+[\.\)]\s*/, '').trim();
  }
}

const VALUE_MAP = {
  'Malleolus': 'Bony bump on the side of the ankle',
  'Clavicular region': 'Collarbone area',
  'Gradual, insidious': 'Gradually, without a clear cause',
  'Gradual, insidious onset': 'Gradually, without a clear cause',
  'Anterior knee': 'Front of the knee',
  'Anterior': 'Front',
  'Neck-Arm': 'Neck and arm',
  'Yesand Extensor Pollicis Brevisinvolvement)': 'Yes',
  'Yes, Inflammatory response)': 'Yes',
  'ABducion of the shoulder': 'Lifting the arm out to the side',
  'Abduction': 'Lifting the arm out to the side',
  'Arm flexion': 'Raising the arm forward',
  'Internal rotation': 'Turning the arm inward',
};
function laymanWording(d, extra = {}) {
  const map = { ...VALUE_MAP, ...extra };
  for (const q of allQs(d)) {
    for (const a of q.answers) if (map[a.value]) a.value = map[a.value];
    if (q.clinicianOnly || q.patientVisible === false) continue;
    q.question = q.question
      .replace(/aggravates the pan\b/gi, 'aggravates the pain')
      .replace(/\bttenderness\b/gi, 'tenderness')
      .replace(/crepitation|crepitus/gi, 'grinding or crackling')
      .replace(/,?\s*insidious/gi, '')
      .replace(/inferior pole of the patella/gi, 'bottom tip of the kneecap')
      .replace(/superior pole of patella/gi, 'top tip of the kneecap')
      .replace(/\bpatella\b/gi, 'kneecap')
      .replace(/\banterior\b/gi, 'front')
      .replace(/\bmedial\b/gi, 'inner')
      .replace(/\blateral\b/gi, 'outer')
      .replace(/\bposterior\b/gi, 'back')
      .replace(/anteriorly and superiorly to the shoulder/gi, 'at the front and top of the shoulder')
      .replace(/deep flexion/gi, 'deep bending')
      .replace(/\bflexion\b/gi, 'bending')
      .replace(/\bextension\b/gi, 'straightening')
      .replace(/\s{2,}/g, ' ')
      .trim();
    for (const a of q.answers) {
      a.value = a.value
        .replace(/\banterior\b/gi, 'front')
        .replace(/\bmedial\b/gi, 'inner')
        .replace(/\blateral\b/gi, 'outer')
        .replace(/\bposterior\b/gi, 'back')
        .replace(/anteriorly and superiorly to the shoulder/gi, 'at the front and top of the shoulder')
      .replace(/deep flexion/gi, 'deep bending')
        .replace(/\bflexion\b/gi, 'bending')
        .replace(/\bextension\b/gi, 'straightening')
        .replace(/\s{2,}/g, ' ')
        .trim();
      // Sentence-case values mangled by replacement at start.
      a.value = a.value.replace(/^(front|inner|outer|back|bending|straightening)\b/,
        (s) => s[0].toUpperCase() + s.slice(1));
    }
  }
}

// ------------------------------------------------------------------- hip
{
  const f = 'Hip Region.json';
  const d = load(f);
  const m = byId(d);
  m.hip_region_q1.question = 'Where exactly do you feel the pain?';
  const have = m.hip_region_q1.answers.map((a) => a.value);
  for (const v of ['Deep in the groin', 'Front of the hip with snapping or clicking'])
    if (!have.includes(v)) m.hip_region_q1.answers.push(ans(v));
  const GROIN = 'Groin or front of the hip', SIDE = 'Side of the hip',
    BUTT = 'Buttock', SNAP = 'Front of the hip with snapping or clicking',
    DEEP = 'Deep in the groin';
  gateRange(d, 'hip_region_q', 2, 28, 'hip_region_q1', [GROIN, BUTT]);   // OA
  gateRange(d, 'hip_region_q', 29, 46, 'hip_region_q1', [SIDE]);          // GTPS
  gateRange(d, 'hip_region_q', 47, 60, 'hip_region_q1', [GROIN]);         // FAI
  gateRange(d, 'hip_region_q', 61, 72, 'hip_region_q1', [DEEP]);          // labral
  gateRange(d, 'hip_region_q', 73, 90, 'hip_region_q1', [DEEP, BUTT]);    // AVN
  gateRange(d, 'hip_region_q', 91, 102, 'hip_region_q1', [SNAP, SIDE]);   // snapping
  deleteQuestions(d, ['hip_region_q29', 'hip_region_q47', 'hip_region_q61',
    'hip_region_q73', 'hip_region_q91']);
  cleanJunkOptions(d);
  laymanWording(d);
  save(f, d);
}

// ------------------------------------------------------------------ knee
{
  const f = 'Knee Region.json';
  const d = load(f);
  const m = byId(d);
  const FRONT = 'Front of the knee (around the kneecap)',
    INNER = 'Inner side of the knee', OUTER = 'Outer side of the knee',
    BACK = 'Back of the knee', DEEP = 'Deep inside the knee or all over',
    BELOW = 'Below the kneecap';
  m.knee_region_q1.question = 'Where exactly do you feel the pain?';
  m.knee_region_q1.answers = [ans(FRONT), ans(BELOW), ans(INNER), ans(OUTER), ans(BACK), ans(DEEP)];
  // General trauma (existing q2) + fever screening gate mechanism blocks.
  m.knee_region_q2.question =
    'Did the pain start with a fall, twist, blow or other injury to the knee?';
  delete m.knee_region_q2.dependsOn;
  const qs = d.conditions[0].questions;
  if (!m.knee_general_fever) {
    const fever = {
      id: 'knee_general_fever',
      question: 'Do you have a fever, or does the knee feel hot?',
      category: 'general', inputType: 'select',
      answers: yn({ red: 'Fever with a hot, painful knee can mean joint infection. Seek urgent medical care.' }),
    };
    qs.splice(qs.findIndex((q) => q.id === 'knee_region_q2') + 1, 0, fever);
  }
  gateRange(d, 'knee_region_q', 3, 28, 'knee_region_q1', [FRONT]);        // PFPS
  gateRange(d, 'knee_region_q', 29, 38, 'knee_region_q1', [INNER, OUTER, DEEP]); // meniscus
  gateRange(d, 'knee_region_q', 39, 44, 'knee_region_q2', ['Yes']);       // muscle strain
  gateRange(d, 'knee_region_q', 45, 51, 'knee_region_q2', ['Yes']);       // ligament
  gateRange(d, 'knee_region_q', 52, 67, 'knee_region_q1', [FRONT, BELOW, INNER, OUTER, DEEP]); // OA
  gateRange(d, 'knee_region_q', 68, 84, 'knee_region_q2', ['Yes']);       // patella dislocation
  gateRange(d, 'knee_region_q', 85, 101, 'knee_region_q2', ['Yes']);      // fracture
  gateRange(d, 'knee_region_q', 102, 120, 'knee_region_q1', [OUTER]);     // ITBS
  gateRange(d, 'knee_region_q', 121, 137, 'knee_region_q1', [BELOW]);     // patellar tendinopathy
  gateRange(d, 'knee_region_q', 138, 161, 'knee_region_q1', [INNER]);     // pes anserine
  gateRange(d, 'knee_region_q', 162, 183, 'knee_region_q1', [DEEP]);      // OCD
  gateRange(d, 'knee_region_q', 184, 204, 'knee_region_q1', [BACK]);      // Baker cyst
  gateRange(d, 'knee_region_q', 205, 226, 'knee_general_fever', ['Yes']); // septic arthritis
  deleteQuestions(d, ['knee_region_q30', 'knee_region_q48', 'knee_region_q62',
    'knee_region_q103', 'knee_region_q122', 'knee_region_q138',
    'knee_region_q162', 'knee_region_q184']);
  markClinician(d, [
    'knee_region_q8', 'knee_region_q26', 'knee_region_q27', 'knee_region_q28',
    'knee_region_q37', 'knee_region_q43', 'knee_region_q49', 'knee_region_q63',
    'knee_region_q64', 'knee_region_q65', 'knee_region_q67', 'knee_region_q77',
    'knee_region_q78', 'knee_region_q79', 'knee_region_q80', 'knee_region_q81',
    'knee_region_q82', 'knee_region_q83', 'knee_region_q84', 'knee_region_q95',
    'knee_region_q96', 'knee_region_q114', 'knee_region_q118', 'knee_region_q119',
    'knee_region_q134', 'knee_region_q135', 'knee_region_q136', 'knee_region_q137',
    'knee_region_q152', 'knee_region_q153', 'knee_region_q157', 'knee_region_q159',
    'knee_region_q160', 'knee_region_q175', 'knee_region_q177', 'knee_region_q179',
    'knee_region_q181', 'knee_region_q183', 'knee_region_q198', 'knee_region_q199',
    'knee_region_q200', 'knee_region_q201', 'knee_region_q202', 'knee_region_q203',
    'knee_region_q204', 'knee_region_q220', 'knee_region_q221', 'knee_region_q222',
    'knee_region_q223', 'knee_region_q226',
  ]);
  cleanJunkOptions(d);
  laymanWording(d);
  const m2 = byId(d);
  if (m2.knee_region_q100)
    m2.knee_region_q100.question =
      'Is bending or straightening your knee severely restricted by pain?';
  if (m2.knee_region_q22)
    m2.knee_region_q22.question =
      'Is the pain exactly at the bottom tip of your kneecap?';
  save(f, d);
}

// ----------------------------------------------------------------- wrist
{
  const f = 'Wrist Region.json';
  const d = load(f);
  const m = byId(d);
  const PALM = 'Palm side of wrist/hand', BACK = 'Back of hand/wrist',
    THUMB = 'Thumb side of wrist', LITTLE = 'Little-finger side of wrist',
    FINGERS = 'Thumb, index, middle, and thumb-side half of ring finger',
    WHOLE = 'Whole hand';
  m.wrist_region_q1.question = 'Where exactly do you feel the pain?';
  const have = m.wrist_region_q1.answers.map((a) => a.value);
  for (const v of [THUMB, LITTLE])
    if (!have.includes(v)) m.wrist_region_q1.answers.push(ans(v));
  gateRange(d, 'wrist_', 2, 13, 'wrist_region_q1', [PALM, FINGERS, WHOLE]); // CTS (q2/q3 splits incl.)
  gateRange(d, 'wrist_region_q', 14, 22, 'wrist_region_q1', [THUMB]);       // De Quervain
  gateRange(d, 'wrist_region_q', 23, 32, 'wrist_region_q1', [WHOLE, BACK, LITTLE]); // sprain
  gateRange(d, 'wrist_region_q', 33, 40, 'wrist_region_q1', [LITTLE]);      // TFCC
  gateRange(d, 'wrist_region_q', 41, 51, 'wrist_region_q1', [BACK, PALM]);  // ganglion
  gateRange(d, 'wrist_region_q', 52, 60, 'wrist_region_q1', [BACK, THUMB]); // intersection
  gateRange(d, 'wrist_region_q', 61, 71, 'wrist_region_q1', [THUMB, WHOLE]); // scaphoid
  gateRange(d, 'wrist_region_q', 72, 81, 'wrist_region_q1', [BACK]);        // Kienbock
  // Split-compound children keep their own ids; gate them with CTS block.
  for (const id of ['wrist_rest_q', 'wrist_night_q', 'wrist_radiate_forearm_q', 'wrist_radiate_arm_q'])
    if (m[id]) m[id].dependsOn = { questionId: 'wrist_region_q1', values: [PALM, FINGERS, WHOLE] };
  deleteQuestions(d, ['wrist_region_q14', 'wrist_region_q23', 'wrist_region_q33',
    'wrist_region_q41', 'wrist_region_q52', 'wrist_region_q61', 'wrist_region_q72']);
  markClinician(d, ['wrist_region_q11', 'wrist_region_q57']);
  cleanJunkOptions(d);
  laymanWording(d);
  save(f, d);
}

// ----------------------------------------------------------------- ankle
{
  const f = 'Ankle Region.json';
  const d = load(f);
  markClinician(d, ['ankle_q16', 'ankle_q26', 'ankle_q49', 'ankle_q59']);
  cleanJunkOptions(d);
  laymanWording(d);
  const m = byId(d);
  if (m.ankle_q1) m.ankle_q1.question = 'Where exactly do you feel the pain?';
  if (m.ankle_q44)
    m.ankle_q44.question = 'Have you been told you have weak bones (osteoporosis)?';
  if (m.ankle_q81)
    m.ankle_q81.question =
      'Do symptoms worsen when you turn your foot outward forcefully, or pull your toes up toward your shin?';
  if (m.ankle_q82)
    m.ankle_q82.question =
      'Do you feel a stabbing pain on the inner sole of your foot while walking?';
  save(f, d);
}

// -------------------------------------------------------------- cervical
{
  const f = 'Cervical Region.json';
  const d = load(f);
  deleteQuestions(d, ['cervical_q11', 'cervical_q26']); // lumbar crossover
  const m = byId(d);
  if (m.cervical_q15)
    m.cervical_q15.answers = m.cervical_q15.answers.filter(
      (a) => !/back-buttocks|^leg$/i.test(a.value));
  // Trauma screening + stiffness/night pain early in the first block.
  const disc = d.conditions[0].questions;
  if (!m.cervical_trauma_q) {
    const trauma = {
      id: 'cervical_trauma_q',
      question: 'Did the neck pain start after a fall, accident or other injury?',
      category: 'history', inputType: 'select', answers: yn(),
    };
    disc.splice(disc.findIndex((q) => q.id === 'cervical_q2') + 1, 0, trauma);
  }
  const early = ['cervical_q1', 'cervical_q2', 'cervical_trauma_q',
    'cervical_q8', 'cervical_q12'];
  d.conditions[0].questions = [
    ...early.map((id) => disc.find((q) => q.id === id)).filter(Boolean),
    ...disc.filter((q) => !early.includes(q.id)),
  ];
  // Spondylosis block: add stiffness (night pain q27 already present).
  const spond = d.conditions[1].questions;
  if (!byId(d).cervical_stiffness_q) {
    spond.splice(spond.findIndex((q) => q.id === 'cervical_q16') + 1, 0, {
      id: 'cervical_stiffness_q',
      question: 'Do you experience stiffness in your neck?',
      category: 'stiffness', inputType: 'select', answers: yn(),
    });
  }
  cleanJunkOptions(d);
  laymanWording(d, {
    'Flexion': 'Bending your neck forward',
    'Extension': 'Tilting your head back',
  });
  save(f, d);
}

// -------------------------------------------------------------- shoulder
{
  const f = 'Shoulder Region.json';
  const d = load(f);
  markClinician(d, ['shoulder_q13', 'shoulder_q25', 'shoulder_q28']);
  const m = byId(d);
  if (m.shoulder_q1) m.shoulder_q1.question = 'Where exactly do you feel the pain?';
  if (m.shoulder_q15) {
    // Neck crossover removed; keep id/options shape for existing tests.
    m.shoulder_q15.question = 'Where is the pain worse?';
    m.shoulder_q15.answers = m.shoulder_q15.answers.filter(
      (a) => !/^neck/i.test(a.value));
    if (!m.shoulder_q15.answers.some((a) => a.value === 'Shoulder and upper arm'))
      m.shoulder_q15.answers.push(ans('Shoulder and upper arm'));
  }
  cleanJunkOptions(d);
  laymanWording(d);
  save(f, d);
}

// ----------------------------------------------------------------- elbow
{
  const f = 'Elbow Region.json';
  const d = load(f);
  const m = byId(d);
  // Repeated outer-location questions only when pain is on the outer part.
  for (const id of ['elbow_ra_q4', 'elbow_ra_q5', 'elbow_oa_q5'])
    if (m[id]) m[id].dependsOn = { questionId: 'elbow_q1', values: ['On the outer part'] };
  if (m.elbow_med_q1)
    m.elbow_med_q1.question = 'Is the inner side of your elbow sore when you press it?';
  if (m.elbow_oa_q6)
    m.elbow_oa_q6.question = 'Is your elbow sore when you press around the joint?';
  cleanJunkOptions(d);
  save(f, d);
}

// ---------------------------------------------------------------- lumbar
{
  const f = 'Lumbar Region.json';
  const d = load(f);
  cleanJunkOptions(d);
  laymanWording(d);
  save(f, d);
}

console.log('gap fixes applied');
