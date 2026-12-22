/**
 * 22 Dec 2026 mild-overlap fixes + cervical/shoulder clinician paths +
 * general-features clinician exam.
 *
 * Approach (same as knee near-duplicates): keep the first asking,
 * suppress the later equivalent only on paths where the earlier
 * question was actually answered (dependsOn exclude listing every
 * earlier answer; unanswered parent passes). Wording merged into the
 * retained question. No scoring/likelihood effects invented: retained
 * questions keep existing effects, new clinician questions have empty
 * effects and are clinician-only.
 *
 * Cervical: doc triggers already carry effects (cough/strain Yes ->
 * +cervical myelopathy, restriction Yes -> +cervical stenosis). Added
 * clinician-only Spurling, distraction, rotation observation and
 * myelopathy/stenosis rule-out prompts conditional on those triggers,
 * from Cervical_Region.docx. Shoulder: collarbone path gated away
 * from impingement block, tingling Yes routes to clinician Spurling
 * (cervical radiculitis branch in Shoulder_Region.docx).
 *
 * General Features: data exists (General_Features.docx: Pain QVAS,
 * muscle charting 0-5, ROM ranges, myotome, dermatome) but no
 * selectable region. Added per-region clinician-only general exam
 * behind a clinician gate question ("record general examination?")
 * so patients never see it and it never enters the patient
 * skipped-tests list (children depend on the gate answer).
 *
 * Run: node scripts/apply-20261222-mild-overlaps.js (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

function load(f) {
  return JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
}
function save(f, d) {
  fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
}
const allQs = (d) => d.conditions.flatMap((c) => c.questions);
const byId = (d) => Object.fromEntries(allQs(d).map((q) => [q.id, q]));

function addRules(d, id, rules) {
  const q = byId(d)[id];
  if (!q) return;
  const current = q.dependsOn
    ? (Array.isArray(q.dependsOn) ? q.dependsOn : [q.dependsOn])
    : [];
  for (const rule of rules) {
    const key = JSON.stringify(rule);
    if (!current.some((r) => JSON.stringify(r) === key)) current.push(rule);
  }
  q.dependsOn = current.length === 1 ? current[0] : current;
}
function suppressIfAsked(d, id, parentId) {
  const parent = byId(d)[parentId];
  if (!parent) return;
  addRules(d, id, [{
    questionId: parentId,
    values: parent.answers.map((a) => a.value),
    exclude: true,
  }]);
}
function suppressIf(d, id, parentId, values) {
  addRules(d, id, [{ questionId: parentId, values, exclude: true }]);
}
function deleteQuestions(d, ids) {
  const drop = new Set(ids);
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !drop.has(q.id));
}
function reword(d, id, question) {
  const q = byId(d)[id];
  if (q) q.question = question;
}
function addOption(d, id, value) {
  const q = byId(d)[id];
  if (q && !q.answers.some((a) => a.value === value))
    q.answers.push({
      value,
      effects: {
        rule_out: [], increase_likelihood: [], decrease_likelihood: [],
        next_questions: [], red_flag: false, red_flag_text: null, notes: null,
      },
    });
}
const emptyEffects = () => ({
  rule_out: [], increase_likelihood: [], decrease_likelihood: [],
  next_questions: [], red_flag: false, red_flag_text: null, notes: null,
});
function clinicianQ(id, question, values, dependsOn) {
  const q = {
    id, question, category: 'special-test',
    clinicianOnly: true, patientVisible: false,
    answers: values.map((value) => ({ value, effects: emptyEffects() })),
  };
  if (dependsOn) q.dependsOn = dependsOn;
  return q;
}
function appendQuestions(d, conditionName, questions) {
  const cond = d.conditions.find((c) => c.name === conditionName) || d.conditions[0];
  const existing = new Set(allQs(d).map((q) => q.id));
  for (const q of questions)
    if (!existing.has(q.id)) cond.questions.push(q);
}
// Move (or add) questions into a final clinician general-exam condition,
// so condition jumps/rule-outs cannot skip past them.
function generalExamQuestions(d, questions) {
  const ids = new Set(questions.map((q) => q.id));
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !ids.has(q.id));
  let cond = d.conditions.find((c) => c.name === 'General Examination (clinician)');
  if (!cond) {
    cond = {
      name: 'General Examination (clinician)', entry_criteria: [],
      questions: [], recommended_tests: [], confirmation_methods: [],
      observations: [], is_general: true,
    };
    d.conditions.push(cond);
  }
  cond.questions = questions;
}
// Insert questions before an existing question id (move if present).
function insertBefore(d, conditionName, beforeId, questions) {
  const ids = new Set(questions.map((q) => q.id));
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !ids.has(q.id));
  const cond = d.conditions.find((c) => c.name === conditionName);
  const idx = cond.questions.findIndex((q) => q.id === beforeId);
  cond.questions.splice(idx < 0 ? cond.questions.length : idx, 0, ...questions);
}

// ---------------------------------------------------------------- HIP
{
  const f = 'Hip Region.json';
  const d = load(f);
  // Groin: aggravates already covers walking; rest already covers
  // reduced activity. Merge standing into aggravators, drop repeats.
  addOption(d, 'hip_region_q5', 'Standing for long periods');
  deleteQuestions(d, ['hip_region_q14', 'hip_region_q15']);
  // Sleep disturbed vs red-flag night pain: clarify, keep both.
  reword(d, 'hip_region_q10', 'Is your sleep disturbed by pain?');
  reword(d, 'hip_region_q24',
    'Do you have night pain that does not ease with rest?');
  // Side block re-asks snapping block equivalents and vice versa.
  for (const [id, parent] of [
    ['hip_region_q92', 'hip_region_q31'], // onset
    ['hip_region_q93', 'hip_region_q32'], // describe
    ['hip_region_q94', 'hip_region_q33'], // aggravates
    ['hip_region_q96', 'hip_region_q34'], // relieved by rest
    ['hip_region_q97', 'hip_region_q36'], // radiate below knee
    ['hip_region_q44', 'hip_region_q30'], // trauma history
    // Buttock/deep AVN block re-asks groin/deep block
    ['hip_region_q74', 'hip_region_q3'],
    ['hip_region_q74', 'hip_region_q62'],
    ['hip_region_q75', 'hip_region_q4'],
    ['hip_region_q75', 'hip_region_q63'],
    ['hip_region_q76', 'hip_region_q5'],
    ['hip_region_q76', 'hip_region_q65'],
    ['hip_region_q77', 'hip_region_q6'],
    ['hip_region_q77', 'hip_region_q67'],
    ['hip_region_q83', 'hip_region_q11'],
    ['hip_region_q83', 'hip_region_q68'],
    ['hip_region_q82', 'hip_region_q8'], // walking tolerance
    ['hip_region_q88', 'hip_region_q78'], // pain at rest twice
    ['hip_region_q79', 'hip_region_q10'], // night pain vs sleep disturbed
  ]) suppressIfAsked(d, id, parent);
  save(f, d);
}

// ---------------------------------------------------------------- KNEE
{
  const f = 'Knee Region.json';
  const d = load(f);
  // Instability asked in combined history + alone: history = injury only.
  reword(d, 'knee_region_q12', 'Have you injured this knee before?');
  // Swelling timing clarifications (activity vs within 2h vs immediate).
  reword(d, 'knee_region_q7',
    'Do you get swelling after activity, rather than straight after an injury?');
  reword(d, 'knee_region_q88',
    'Was there severe swelling straight away, within minutes of the injury?');
  // Fever/hot knee already established: warmth re-ask suppressed,
  // redness kept as separate sign.
  suppressIf(d, 'knee_region_q218', 'knee_general_fever', ['Yes']);
  // Unable to bear weight: immediate (q87) vs now (q207).
  reword(d, 'knee_region_q207', 'Are you able to put weight on the leg now?');
  // Difficulty straightening vs bending/straightening restricted.
  suppressIf(d, 'knee_region_q100', 'knee_region_q90', ['Yes']);
  reword(d, 'knee_region_q100',
    'Is bending your knee severely restricted by pain?');
  // Injury start vs mechanism vs high-impact: mechanism already asked,
  // keep high-impact only as severity refinement wording.
  reword(d, 'knee_region_q85',
    'Was it a high-impact injury, such as a fall from height or a road traffic accident?');
  save(f, d);
}

// ---------------------------------------------------------------- WRIST
{
  const f = 'Wrist Region.json';
  const d = load(f);
  // Radiate forearm + arm merged; night + wake merged.
  reword(d, 'wrist_radiate_forearm_q',
    'Does pain travel above the wrist into the forearm or arm?');
  deleteQuestions(d, ['wrist_radiate_arm_q', 'wrist_region_q5']);
  reword(d, 'wrist_night_q',
    'Do you have pain at night, or do symptoms wake you from sleep?');
  // Lump aggravator is lump-specific, not general pain aggravator.
  reword(d, 'wrist_region_q45', 'What makes the lump itself worse?');
  // Later blocks re-ask onset/trauma/swelling/aggravates.
  for (const [id, parent] of [
    ['wrist_region_q53', 'wrist_region_q25'],
    ['wrist_region_q53', 'wrist_region_q15'],
    ['wrist_region_q54', 'wrist_region_q27'],
    ['wrist_region_q54', 'wrist_region_q16'],
    ['wrist_region_q55', 'wrist_region_q19'],
    ['wrist_region_q56', 'wrist_region_q26'],
    ['wrist_region_q56', 'wrist_region_q18'],
    ['wrist_region_q56', 'wrist_region_q42'],
    ['wrist_region_q60', 'wrist_region_q24'],
    ['wrist_region_q60', 'wrist_region_q22'],
    ['wrist_region_q62', 'wrist_region_q24'],
    ['wrist_region_q63', 'wrist_region_q25'],
    ['wrist_region_q63', 'wrist_region_q15'],
    ['wrist_region_q64', 'wrist_region_q27'],
    ['wrist_region_q64', 'wrist_region_q16'],
    ['wrist_region_q65', 'wrist_region_q26'],
    ['wrist_region_q65', 'wrist_region_q18'],
    ['wrist_region_q65', 'wrist_region_q42'],
    ['wrist_region_q73', 'wrist_region_q25'],
    ['wrist_region_q34', 'wrist_region_q24'],
    ['wrist_region_q28', 'wrist_region_q26'], // swelling/bruising vs swelling
  ]) suppressIfAsked(d, id, parent);
  reword(d, 'wrist_region_q28', 'Is there bruising?');
  save(f, d);
}

// ---------------------------------------------------------------- CERVICAL
{
  const f = 'Cervical Region.json';
  const d = load(f);
  // Numbness vs impaired sensations merged.
  reword(d, 'cervical_q4',
    'Do you feel numbness, tingling, or reduced feeling in your arm or forearm?');
  deleteQuestions(d, ['cervical_q14']);
  reword(d, 'cervical_q18',
    'Do you feel numbness, tingling, or reduced feeling in your arm or forearm?');
  // Aggravate/relieve need a neither option so first option is not forced.
  for (const id of ['cervical_q5', 'cervical_q6', 'cervical_q19', 'cervical_q20'])
    addOption(d, id, 'Neither movement');
  reword(d, 'cervical_q7',
    'Apart from bending forward or tilting back, does moving your neck increase the pain?');
  reword(d, 'cervical_q21',
    'Apart from bending forward or tilting back, does moving your neck increase the pain?');
  // Clinician-only tests from the doc, conditional rule-out prompts.
  insertBefore(d, 'Cervical Disc Herniation', 'cervical_q13', [
    clinicianQ('cervical_clin_spurling',
      'Clinician: Spurling test (neck extension, side flexion to affected side, axial compression). Positive if pain radiates to the arm.',
      ['Positive', 'Negative', 'Not done']),
    clinicianQ('cervical_clin_distraction',
      'Clinician: Cervical distraction test (supine, slight flexion, traction). Positive if symptoms reduce or are eliminated.',
      ['Positive', 'Negative', 'Not done']),
    clinicianQ('cervical_clin_rotation',
      'Clinician: Is cervical rotation on the affected side less than 60 degrees?',
      ['Yes', 'No', 'Not done']),
    clinicianQ('cervical_clin_myelopathy',
      'Clinician: Pain increases with coughing/sneezing/straining. Assess to rule out cervical myelopathy; record outcome.',
      ['Myelopathy suspected, refer', 'Myelopathy not suspected', 'Not done'],
      { questionId: 'cervical_q9', values: ['Yes'] }),
    clinicianQ('cervical_clin_stenosis',
      'Clinician: Neck movement restricted. Assess to rule out cervical stenosis; record outcome.',
      ['Stenosis suspected, refer', 'Stenosis not suspected', 'Not done'],
      { questionId: 'cervical_q10', values: ['Yes'] }),
  ]);
  save(f, d);
}

// ---------------------------------------------------------------- SHOULDER
{
  const f = 'Shoulder Region.json';
  const d = load(f);
  // Swelling vs bruising+swelling; aggravates duplicates merged.
  reword(d, 'shoulder_q12', 'Is there bruising?');
  addOption(d, 'shoulder_q7', 'Turning the arm inward');
  addOption(d, 'shoulder_q7', 'Sleeping on the affected side');
  deleteQuestions(d, ['shoulder_q19']);
  // Pain raising arm implied if overhead/elevation aggravates.
  suppressIf(d, 'shoulder_q8', 'shoulder_q7',
    ['Overhead movement', 'Elevation above shoulder height']);
  // Collarbone (fracture) path: impingement block not asked;
  // deformity question only on collarbone path or after trauma.
  for (const id of ['shoulder_q17', 'shoulder_q21', 'shoulder_q22', 'shoulder_q23'])
    suppressIf(d, id, 'shoulder_q1', ['Collarbone area']);
  suppressIf(d, 'shoulder_q14', 'shoulder_q1', ['Shoulder']);
  // Tingling Yes -> cervical radiculitis branch: clinician Spurling.
  appendQuestions(d, 'Initial Assessment', [
    clinicianQ('shoulder_clin_spurling',
      'Clinician: Tingling reported. Spurling test for cervical radiculitis (seated, side flexion to affected side with axial compression). Positive if shoulder/neck pain is replicated.',
      ['Positive', 'Negative', 'Not done'],
      { questionId: 'shoulder_q4', values: ['Yes'] }),
    clinicianQ('shoulder_clin_collarbone',
      'Clinician: Collarbone injury. Check alignment/sagging and bump or deformity; radiographic confirmation for fracture and displacement.',
      ['Fracture suspected, refer for X-ray', 'No fracture signs', 'Not done'],
      { questionId: 'shoulder_q1', values: ['Collarbone area'] }),
  ]);
  save(f, d);
}

// ---------------------------------------------------------------- ANKLE
{
  const f = 'Ankle Region.json';
  const d = load(f);
  // Pain+stiffness repeats stiffness question; plain wording for history.
  deleteQuestions(d, ['ankle_q71']);
  reword(d, 'ankle_q70',
    'Have you had an ankle fracture that healed badly, repeated ankle giving way, or been told the ankle bone lost its blood supply?');
  reword(d, 'ankle_q49',
    'Clinician: Is the hollow below the outer ankle bone lost?');
  save(f, d);
}

// ---------------------------------------------------------------- GENERAL FEATURES
// Per-region clinician general exam from General_Features.docx.
const GENERAL = {
  'Cervical Region.json': {
    prefix: 'cervical', cond: 'Cervical Disc Herniation',
    muscle: ['Scapula elevators', 'Scapula depressors', 'Scapula adductors', 'Scapula abductors'],
    rom: [['Flexion', '0-45 degrees'], ['Extension', '0-45 degrees'],
      ['Side flexion', '0-45 degrees'], ['Rotation', '0-60 degrees']],
    myotome: 'C5 shoulder abduction, C6 elbow flexion/wrist extension, C7 elbow extension, C8 thumb extension, T1 finger abduction',
    dermatome: 'C2-C8 and T1 skin areas (neck, shoulder, arm, forearm, hand)',
  },
  'Shoulder Region.json': {
    prefix: 'shoulder', cond: 'Initial Assessment',
    muscle: ['Shoulder flexors', 'Shoulder extensors', 'Shoulder abductors',
      'Shoulder adductors', 'External rotators', 'Internal rotators'],
    rom: [['Flexion', '0-180 degrees'], ['Extension', '0-60 degrees'],
      ['Abduction', '0-180 degrees'], ['Internal rotation', '0-70 degrees'],
      ['External rotation', '0-90 degrees']],
    myotome: 'C5 shoulder abduction, C6 elbow flexion/wrist extension, C7 elbow extension, C8 thumb extension, T1 finger abduction',
    dermatome: 'C4-C8 and T1 skin areas (shoulder, arm, forearm, hand)',
  },
  'Elbow Region.json': {
    prefix: 'elbow', cond: 'General Assessment',
    muscle: ['Elbow flexors', 'Elbow extensors', 'Forearm pronators', 'Forearm supinators'],
    rom: [['Flexion-extension', '0-150 degrees'], ['Supination', '0-80 degrees'],
      ['Pronation', '0-80 degrees']],
    myotome: 'C5 shoulder abduction, C6 elbow flexion/wrist extension, C7 elbow extension, C8 thumb extension, T1 finger abduction',
    dermatome: 'C5-C8 and T1 skin areas (arm, forearm, hand)',
  },
  'Wrist Region.json': {
    prefix: 'wrist', cond: 'Initial Assessment',
    muscle: ['Wrist extensors', 'Wrist flexors'],
    rom: [['Flexion', '0-80 degrees'], ['Extension', '0-70 degrees'],
      ['Ulnar deviation', '0-30 degrees'], ['Radial deviation', '0-20 degrees']],
    myotome: 'C6 wrist extension, C7 elbow extension, C8 thumb extension/wrist ulnar deviation, T1 finger abduction',
    dermatome: 'C6-C8 and T1 skin areas (forearm and hand)',
  },
  'Hip Region.json': {
    prefix: 'hip', cond: 'Initial Assessment',
    muscle: [],
    rom: [],
    myotome: 'L2 hip flexion, L3 knee extension',
    dermatome: 'L1-L3 skin areas (groin, front of thigh, knee)',
  },
  'Knee Region.json': {
    prefix: 'knee', cond: 'Initial Assessment',
    muscle: ['Knee flexors (hamstrings)', 'Knee extensors (quadriceps)'],
    rom: [['Flexion', '0-135 degrees']],
    myotome: 'L2 hip flexion, L3 knee extension, S2 knee flexion',
    dermatome: 'L2-L4 and S1-S2 skin areas (thigh, knee, leg)',
  },
  'Lumbar Region.json': {
    prefix: 'lumbar', cond: 'Non-specific low-back pain',
    muscle: [],
    rom: [['Flexion', '0-80 degrees'], ['Extension', '0-30 degrees'],
      ['Side flexion', '0-40 degrees'], ['Rotation', '0-45 degrees']],
    myotome: 'L2 hip flexion, L3 knee extension, L4 ankle dorsiflexion, L5 big toe extension, S1 ankle plantarflexion, S2 knee flexion',
    dermatome: 'L1-S4 skin areas (back, buttock, thigh, leg, foot, perineum)',
  },
  'Ankle Region.json': {
    prefix: 'ankle', cond: 'General Assessment',
    muscle: ['Ankle dorsiflexors', 'Ankle plantarflexors'],
    rom: [['Plantar flexion', '0-50 degrees'], ['Dorsiflexion', '0-15 degrees'],
      ['Inversion', '0-35 degrees'], ['Eversion', '0-20 degrees']],
    myotome: 'L4 ankle dorsiflexion, L5 big toe extension, S1 ankle plantarflexion',
    dermatome: 'L4-S1 skin areas (leg and foot)',
  },
};

for (const [f, g] of Object.entries(GENERAL)) {
  const d = load(f);
  const gate = `${g.prefix}_general_exam_gate`;
  const dep = { questionId: gate, values: ['Yes'] };
  const qs = [
    clinicianQ(gate,
      'Clinician: Record the general examination (pain score, muscle charting, range of motion, myotome, dermatome)?',
      ['Yes', 'No']),
    clinicianQ(`${g.prefix}_general_qvas`,
      'Clinician: Pain score (QVAS). Record the score.',
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], dep),
  ];
  g.muscle.forEach((m, i) => qs.push(clinicianQ(
    `${g.prefix}_general_muscle_${i + 1}`,
    `Clinician: Muscle charting, ${m.toLowerCase()} (rating 0-5).`,
    ['0', '1', '2', '3', '4', '5'], dep)));
  g.rom.forEach(([m, range], i) => qs.push(clinicianQ(
    `${g.prefix}_general_rom_${i + 1}`,
    `Clinician: Range of motion, ${m.toLowerCase()} (normal ${range}).`,
    ['Full', 'Reduced', 'Not done'], dep)));
  qs.push(clinicianQ(`${g.prefix}_general_myotome`,
    `Clinician: Myotome assessment (${g.myotome}).`,
    ['Normal', 'Reduced', 'Absent', 'Not done'], dep));
  qs.push(clinicianQ(`${g.prefix}_general_dermatome`,
    `Clinician: Dermatome assessment, ${g.dermatome}.`,
    ['Normal', 'Reduced', 'Absent', 'Not done'], dep));
  generalExamQuestions(d, qs);
  save(f, d);
}

console.log('mild-overlap + clinician + general-features fixes applied');
