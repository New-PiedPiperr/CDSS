/**
 * 22 Dec 2026 hip + knee condition rebuild.
 *
 * Both regions had every doc condition flattened into one general
 * "Initial Assessment", so the engine colour rule could never diagnose
 * or skip a condition (audit H1 / knee headline 1). This regroups the
 * existing questions, by their source_line doc blocks, into the real
 * named conditions, keeping the current narrow location / trauma /
 * fever routing gates:
 *
 *   - General block first: location (hip), location + trauma + fever
 *     (knee), plain options, fever red flag logged silently.
 *   - Each named condition: plain red-flag screening questions first
 *     (so they are asked before the coloured bundle can end the
 *     assessment; Yes logs a silent clinician red flag, No is neutral),
 *     then the coloured patient questions (all-red diagnoses and ends,
 *     one non-red answer rules the condition out and skips the rest),
 *     then clinician-only observation/test questions (patientVisible
 *     false, never presented to patients).
 *   - Duplicate-suppression dependsOn exclude rules are removed: a
 *     suppressed coloured question could never be answered, so its
 *     condition could never reach all-red. Condition skipping now
 *     limits repeats; within-condition duplicates are deleted
 *     (hip q44/q88/q90) and merged questions are split back into their
 *     doc items (hip q6 stiffness; knee q32/q33/q36/q50/q89/q126).
 *   - Doc questions deleted by earlier dedup passes that a condition
 *     needs to exist are restored under their original ids (hip OA
 *     q14/q15, FAI q48-q54/q60, snapping q91; knee ligament
 *     q46/q51, septic pain-at-rest), plus split-off items under
 *     suffixed ids. Selectable heading/junk options are removed
 *     (knee q44/q50/q71/q161/q226, hip q5 merged FAI options).
 *   - Bracket-hidden patient questions are unhidden
 *     (patientVisible: true) with plain wording (hip q37/q80; knee
 *     q102/q124/q164/q188, plus q13/q15/q213 reworded).
 *   - All-options-red and inverted reds are fixed to the doc pattern
 *     (e.g. AVN relieved-by-rest No is red, GTPS/snapping radiate and
 *     clicking No is red, OA clicking/instability No is red).
 *   - Effects are sanitised: references are remapped to real condition
 *     names where the doc annotation clearly targets one and dropped
 *     otherwise; rule_out is stripped from any red / increase /
 *     trigger option so the engine super-override cannot end the
 *     assessment on a single answer.
 *   - Doc age bands are added as entry_criteria in the only format
 *     evaluateEntryCriteria parses: a number directly followed by
 *     "years", with "and older" for a lower bound and "below" for
 *     an upper bound (two criteria for a range). Sex criteria (pes
 *     anserine female, OCD male) are soft in the engine.
 *   - recommended_tests are the doc special confirmatory tests for
 *     each condition, no headings.
 *
 * Run: node scripts/apply-20261222-hip-knee-conditions.js (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

const eff = (o = {}) => ({
  rule_out: o.ruleOut || [],
  increase_likelihood: o.increase || [],
  decrease_likelihood: [],
  next_questions: [],
  red_flag: !!o.flag,
  red_flag_text: o.flag || null,
  notes: o.notes || null,
  ...(o.red ? { optionColor: 'red' } : {}),
});
const ans = (value, o) => ({ value, effects: eff(o) });
const yn = (yes = { red: true }, no = {}) => [ans('Yes', yes), ans('No', no)];
const newQ = (id, question, category, answers, source_line, clinician = false) => ({
  id, question, category, answers, source_line, inputType: 'select',
  ...(clinician ? { clinicianOnly: true, patientVisible: false } : {}),
});
const seq = (prefix, from, to, exclude = []) => {
  const ids = [];
  for (let n = from; n <= to; n++)
    if (!exclude.includes(n)) ids.push(`${prefix}${n}`);
  return ids;
};
// evaluateEntryCriteria parses "<number> years" plus older/above/+
// (lower bound) or below/under/< (upper bound, strict: "below 61"
// allows 60), so ranges need two criteria.
const ageMin = (min) => [{ type: 'age', description: `Age ${min} years and older` }];
const ageRange = (min, max) => [
  { type: 'age', description: `Age ${min} years and older` },
  { type: 'age', description: `Age below ${max + 1} years` },
];
const sex = (s) => [{ type: 'sex', description: `Sex: ${s}` }];

const NIGHT_FLAG = 'Night pain not relieved by rest needs prompt medical assessment.';

// ------------------------------------------------------------------ hip
const HIP_GROIN = 'Groin or front of the hip';
const HIP_SIDE = 'Side of the hip';
const HIP_BUTT = 'Buttock';
const HIP_SNAP = 'Front of the hip with snapping or clicking';
const HIP_DEEP = 'Deep in the groin';
const hipGate = (values) => ({ questionId: 'hip_region_q1', values });

const hipAdded = [
  newQ('hip_region_q6b', 'How long does morning stiffness last?', 'stiffness',
    [ans('Less than 60 minutes', { red: true, notes: 'Typical OA' }),
     ans('More than 60 minutes', { notes: 'Consider inflammatory condition' })], 24),
  newQ('hip_region_q14', 'Do symptoms worsen with prolonged standing or walking?', 'general',
    yn({ red: true, notes: 'Load-related pain' }), 48),
  newQ('hip_region_q15', 'Do symptoms improve with reduced activity?', 'general',
    yn({ red: true, notes: 'Mechanical OA pattern' }), 51),
  newQ('hip_region_q48', 'How did the pain begin?', 'onset',
    [ans('Gradually, with activity', { red: true, notes: 'FAI pattern' }),
     ans('Sudden', { notes: 'Labral tear or injury' })], 205),
  newQ('hip_region_q49', 'How will you describe the pain?', 'general',
    [ans('Sharp or deep', { red: true, notes: 'FAI intra-articular' }),
     ans('Dull', { notes: 'OA' })], 208),
  newQ('hip_region_q50', 'What aggravates the pain?', 'general',
    [ans('Sitting for long periods', { red: true, notes: 'Hip flexion, FAI' }),
     ans('Squatting or deep bending', { red: true, notes: 'Classic FAI' }),
     ans('Walking', { notes: 'OA more likely' })], 211),
  newQ('hip_region_q51', 'Is the pain relieved by rest?', 'general',
    yn({ red: true, notes: 'Mechanical, FAI' }, { notes: 'Consider other pathology' }), 214),
  newQ('hip_region_q52', 'Do you feel clicking or catching?', 'general',
    yn({ red: true, notes: 'Suggests labral involvement with FAI' }), 217),
  newQ('hip_region_q53', 'Do you feel stiffness in the hip?', 'stiffness',
    yn({ red: true, notes: 'FAI/OA' }), 220),
  newQ('hip_region_q54', 'Does pain radiate below the knee?', 'radiation',
    yn({ notes: 'Suggests lumbar origin' }, { red: true }), 223),
  newQ('hip_region_q60', 'Do you have night pain that does not ease with rest?', 'temporal',
    yn({ flag: NIGHT_FLAG, notes: 'Serious pathology' }), 243),
  newQ('hip_region_q91', 'Do you feel or hear a snapping sensation in the hip when you move it?',
    'general', yn({ red: true, notes: 'Defining feature, required for diagnosis' },
      { notes: 'Not snapping hip' }), 401),
  newQ('hip_region_q91_location', 'Where is the snapping located?', 'location',
    [ans('Front of the hip'), ans('Side of the hip'),
     ans('Deep in the groin, with clicking',
       { increase: ['Hip Labral Tear'], notes: 'Consider labral tear instead' })], 404),
];

const hipSpec = {
  file: 'Hip Region.json',
  generalIds: ['hip_region_q1'],
  added: hipAdded,
  deleted: ['hip_region_q44', 'hip_region_q88', 'hip_region_q90'],
  reword: {
    hip_region_q13: 'Do you feel stiffness after sitting or resting for a while?',
    hip_region_q37: 'Is your sleep affected because lying on that side hurts?',
    hip_region_q38: 'Is the side of your hip tender when you press it?',
    hip_region_q46: 'Do you have a fever or feel generally unwell?',
    hip_region_q71: 'Did an injury leave you unable to put weight on the leg?',
    hip_region_q72: 'Do you have night pain, or do you feel generally unwell?',
    hip_region_q80: 'Have you used steroids for a long time, do you drink a lot of alcohol, or do you have sickle cell disease?',
    hip_region_q102: 'Do you have night pain, or do you feel generally unwell?',
  },
  // Exact red option values where the current colouring is all-red or
  // inverted against the doc pattern.
  redValues: {
    hip_region_q3: ['Gradually, without a clear cause'],
    hip_region_q4: ['Dull, aching'],
    hip_region_q11: ['No'],
    hip_region_q16: ['No'],
    hip_region_q17: ['No'],
    hip_region_q31: ['Gradual'],
    hip_region_q32: ['Aching, localized'],
    hip_region_q36: ['No'],
    hip_region_q39: ['Yes'],
    hip_region_q62: ['Sudden or with twisting injury'],
    hip_region_q63: ['Sharp, catching'],
    hip_region_q65: ['Pivoting/twisting'],
    hip_region_q68: ['No'],
    hip_region_q74: ['Gradual, progressive'],
    hip_region_q75: ['Deep, aching'],
    hip_region_q77: ['No'],
    hip_region_q83: ['No'],
    hip_region_q95: ['No'],
    hip_region_q97: ['No'],
  },
  // Pure red-flag screening: plain, Yes logs silently, No is neutral.
  plainFlag: {
    hip_region_q24: NIGHT_FLAG,
    hip_region_q28: 'A history of cancer with new hip pain needs prompt medical assessment.',
    hip_region_q45: NIGHT_FLAG,
    hip_region_q59: 'Severe, constant pain needs prompt medical assessment.',
    hip_region_q72: 'Night pain or feeling generally unwell needs prompt medical assessment.',
    hip_region_q87: NIGHT_FLAG,
    hip_region_q101: 'Severe, persistent pain unrelated to movement needs prompt medical assessment.',
    hip_region_q102: 'Night pain or feeling generally unwell needs prompt medical assessment.',
  },
  flagText: {
    hip_region_q6: 'Pain that is not relieved by rest needs prompt medical assessment.',
    hip_region_q76: 'Pain that is worse at rest needs prompt medical assessment.',
    hip_region_q78: 'Pain at rest needs prompt medical assessment.',
    hip_region_q79: NIGHT_FLAG,
  },
  setAnswers: {
    hip_region_q5: [
      ans('Walking, weight-bearing, stairs', { red: true }),
      ans('Rest'),
    ],
    hip_region_q6: [
      ans('Yes', { red: true, notes: 'Mechanical pattern' }),
      ans('No', { flag: 'Pain that is not relieved by rest needs prompt medical assessment.', notes: 'Consider red flag' }),
    ],
    hip_region_q94: [
      ans('Repetitive hip bending and straightening, such as running or dancing',
        { red: true, notes: 'Classic trigger' }),
      ans('Deep bending or pivoting', { notes: 'Suggests FAI/labral tear' }),
    ],
  },
  patientOverride: ['hip_region_q38'], // GTPS tenderness self-report, was clinician-only
  remap: {
    'labral pathology': 'Hip Labral Tear',
    'labral tear': 'Hip Labral Tear',
    's snapping hip': 'Snapping Hip Syndrome',
  },
  conditions: [
    {
      name: 'Hip Osteoarthritis', entry: ageMin(46), gate: hipGate([HIP_GROIN, HIP_BUTT]),
      ids: [...seq('hip_region_q', 2, 6), 'hip_region_q6b', ...seq('hip_region_q', 7, 28)],
      tests: ['FABER Test', 'FADIR Test', 'Scour Test', 'Log Roll Test', 'Trendelenburg Test'],
    },
    {
      name: 'Greater Trochanteric Pain Syndrome', entry: ageRange(30, 60),
      gate: hipGate([HIP_SIDE]), ids: seq('hip_region_q', 30, 46, [44]),
      tests: ['Single-Leg Stance Test', 'Resisted External Derotation Test', 'Ober’s Test', 'Trendelenburg Test'],
    },
    {
      name: 'Femoroacetabular Impingement', entry: ageRange(15, 40),
      gate: hipGate([HIP_GROIN]), ids: seq('hip_region_q', 48, 60),
      tests: ['FADIR Test', 'FABER Test', 'Scour Test', 'Internal Rotation Overpressure Test'],
    },
    {
      name: 'Hip Labral Tear', entry: ageRange(20, 50), gate: hipGate([HIP_DEEP]),
      ids: seq('hip_region_q', 62, 72),
      tests: ['FADIR Test', 'Scour Test', 'Log Roll Test', 'Thomas Test (Modified)'],
    },
    {
      name: 'Avascular Necrosis', entry: ageRange(20, 50),
      gate: hipGate([HIP_DEEP, HIP_BUTT]), ids: seq('hip_region_q', 74, 90, [88, 90]),
      tests: ['Log Roll Test', 'FADIR Test', 'FABER Test'],
    },
    {
      name: 'Snapping Hip Syndrome', entry: ageRange(15, 40),
      gate: hipGate([HIP_SNAP, HIP_SIDE]),
      ids: ['hip_region_q91', 'hip_region_q91_location', ...seq('hip_region_q', 92, 102)],
      tests: ['Dynamic Hip Movement Test', 'Ober’s Test (External Snapping)', 'Thomas Test (Internal Snapping)'],
    },
  ],
};

// ----------------------------------------------------------------- knee
const KNEE_FRONT = 'Front of the knee (around the kneecap)';
const KNEE_BELOW = 'Below the kneecap';
const KNEE_INNER = 'Inner side of the knee';
const KNEE_OUTER = 'Outer side of the knee';
const KNEE_BACK = 'Back of the knee';
const KNEE_DEEP = 'Deep inside the knee or all over';
const kneeLoc = (values) => ({ questionId: 'knee_region_q1', values });
const kneeTrauma = { questionId: 'knee_region_q2', values: ['Yes'] };
const kneeFever = { questionId: 'knee_general_fever', values: ['Yes'] };

const kneeAdded = [
  newQ('knee_region_q32_sounds', 'Do you hear sounds from the knee during activity?', 'general',
    [ans('Popping, clicking, snapping', { red: true }), ans('None')], 137),
  newQ('knee_region_q33_relief', 'What relieves the pain?', 'general',
    [ans('Rest', { red: true }), ans('Nothing relieves')], 143),
  newQ('knee_region_q36_duration', 'How long have you had the pain?', 'temporal',
    [ans('Acute, less than 6 weeks', { red: true, notes: 'Traumatic' }),
     ans('Chronic, more than 6 weeks', { red: true, notes: 'Degenerative' })], 155),
  newQ('knee_region_q46', 'How did your pain begin?', 'onset',
    [ans('Sudden during injury', { red: true }), ans('Gradual')], 244),
  newQ('knee_region_q50_aggravates', 'What makes your pain worse?', 'general',
    [ans('Pivoting, twisting, landing, cutting', { red: true, notes: 'ACL' }),
     ans('Bending with weight-bearing', { red: true, notes: 'PCL' }),
     ans('Rest')], 261),
  newQ('knee_region_q50_relieved', 'What relieves your pain?', 'general',
    [ans('Rest', { red: true }), ans('Nothing')], 264),
  newQ('knee_region_q51_tenderness', 'Is the ligament area tender when pressed?', 'general',
    yn({ red: true, notes: 'Ligament site' }), 267),
  newQ('knee_region_q51', 'Is there swelling or bruising?', 'inflammation',
    yn({ red: true }), 270),
  newQ('knee_region_q89_onset', 'How did the pain start?', 'onset',
    [ans('Sudden after trauma', { red: true, notes: 'Suggests fracture' }),
     ans('Gradually, without a clear cause')], 500),
  newQ('knee_region_q126_rest', 'Do you have pain at rest?', 'general',
    [ans('No pain at rest', { red: true, notes: 'Typical early tendinopathy' }),
     ans('Pain at rest', { notes: 'Suggests severe or other pathology' })], 684),
  newQ('knee_region_q206_rest', 'Is the pain present even at rest?', 'general',
    yn({ red: true, notes: 'Infection causes constant inflammatory pain' }), 1018),
];

const kneeSpec = {
  file: 'Knee Region.json',
  generalIds: ['knee_region_q1', 'knee_region_q2', 'knee_general_fever'],
  added: kneeAdded,
  deleted: [],
  reword: {
    knee_region_q15: 'Do you have pain when sitting for a long time with the knee bent, like sitting through a film?',
    knee_region_q102: 'Does your activity involve repeatedly bending the knee, such as running or cycling?',
    knee_region_q124: 'Do you have pain during loading activities such as jumping, squatting or running?',
    knee_region_q164: 'Is there a history of repetitive sports activity such as running, jumping or football?',
    knee_region_q180: 'Does the knee feel warm?',
    knee_region_q188: 'Is the pain made worse by activity such as walking, running or standing?',
    knee_region_q213: 'Do you have rheumatoid arthritis or wear-and-tear arthritis?',
    knee_region_q216: 'Do you have pain at night?',
    knee_region_q217: 'Is the knee swollen?',
    knee_region_q218: 'Does the knee feel warm?',
    knee_region_q219: 'Is the knee red?',
  },
  redValues: {
    knee_region_q3: ['Gradually, without a clear cause'],
    knee_region_q39: ['Sudden during activity'],
    knee_region_q45: ['Non-contact: cutting, pivoting, decelerating',
      'Hyperextension or rotational stress'],
    knee_region_q74: ['No'],
    knee_region_q84: ['Yes'],
    knee_region_q120: ['Yes'],
    knee_region_q137: ['Yes'],
    knee_region_q151: ['Yes'],
    knee_region_q204: ['Yes'],
    knee_region_q205: ['Sudden, rapid onset'],
    knee_region_q207: ['Unable to bear weight'],
    knee_region_q219: ['Yes'],
  },
  plainFlag: {},
  plainOnly: ['knee_region_q23'], // hip pain: referred-pain screen, not PFPS-confirming
  flagText: {},
  setAnswers: {
    knee_region_q32: yn({ red: true }),
    knee_region_q33: [
      ans('Twisting, squatting, kneeling, stairs', { red: true }),
      ans('Rest'),
    ],
    knee_region_q36: [
      ans('Yes', { notes: 'Unless re-injury' }),
      ans('No', { red: true }),
    ],
    knee_region_q38: [
      ans('Bending or straightening block', { red: true }),
      ans('Full range'),
    ],
    knee_region_q44: yn({ red: true }),
    knee_region_q50: yn({ red: true, notes: 'ACL/PCL/LCL grade II-III' }),
    knee_region_q71: yn({ red: true, notes: 'Blood in the joint likely' }),
    knee_region_q89: [
      ans('Severe sharp pain', { red: true, notes: 'Suggests acute fracture' }),
      ans('Dull ache'),
    ],
    knee_region_q126: yn({ red: true }),
    knee_region_q161: yn({ red: true }),
    knee_region_q226: yn({ red: true, notes: 'Highly suggestive of septic arthritis' }),
  },
  patientOverride: [],
  remap: {
    'meniscus tear or loose body': 'Meniscus Tears',
    meniscus: 'Meniscus Tears',
    'ligament injury or patellar instability': 'Ligament Sprains',
    'patellar instability or subluxation': 'Patellar Dislocation / Subluxation',
    'inflammatory arthritis': 'Inflammatory / Septic Arthritis',
    'ligament injury': 'Ligament Sprains',
    'MCL injury': 'Ligament Sprains',
  },
  conditions: [
    {
      name: 'Patellofemoral Pain Syndrome', entry: ageRange(15, 40),
      gate: kneeLoc([KNEE_FRONT]), ids: seq('knee_region_q', 3, 28),
      tests: ['Resisted Quadriceps Test', 'Step-Down Test', 'Clarke’s Test (Patellar Grind Test)',
        'Patellar Apprehension Test', 'Patellar Tilt Test', 'Waldron Test', 'Patellar Glide Test'],
    },
    {
      name: 'Meniscus Tears', entry: ageRange(15, 50),
      gate: kneeLoc([KNEE_INNER, KNEE_OUTER, KNEE_DEEP]),
      ids: ['knee_region_q29', 'knee_region_q31', 'knee_region_q32', 'knee_region_q32_sounds',
        'knee_region_q33', 'knee_region_q33_relief', 'knee_region_q34', 'knee_region_q35',
        'knee_region_q36', 'knee_region_q36_duration', 'knee_region_q37', 'knee_region_q38'],
      tests: ['McMurray Test', 'Apley’s Compression Test', 'Thessaly Test',
        'Joint Line Tenderness', 'Bounce Home Test', 'Ege’s Test'],
    },
    {
      name: 'Muscle Strains', entry: ageRange(15, 50), gate: kneeTrauma,
      ids: seq('knee_region_q', 39, 44),
      tests: ['Resisted Contraction Test', 'Passive Stretch Test'],
    },
    {
      name: 'Ligament Sprains', entry: ageRange(15, 50), gate: kneeTrauma,
      ids: ['knee_region_q45', 'knee_region_q46', 'knee_region_q47', 'knee_region_q49',
        'knee_region_q50', 'knee_region_q50_aggravates', 'knee_region_q50_relieved',
        'knee_region_q51_tenderness', 'knee_region_q51'],
      tests: ['Valgus Stress Test', 'Varus Stress Test', 'Lachman Test', 'Anterior Drawer Test',
        'Posterior Drawer Test', 'Godfrey (Posterior Sag) Test', 'Dial Test', 'Reverse Pivot Shift Test'],
    },
    {
      name: 'Knee Osteoarthritis', entry: ageMin(50),
      gate: kneeLoc([KNEE_FRONT, KNEE_BELOW, KNEE_INNER, KNEE_OUTER, KNEE_DEEP]),
      ids: [...seq('knee_region_q', 52, 61), ...seq('knee_region_q', 63, 67)],
      tests: ['Patellofemoral Compression Test (Grind Test)', 'Patellar Tilt Test', 'Crepitus Test',
        'Range of Motion Assessment', 'Joint Line Tenderness', 'Functional Pain Assessment'],
    },
    {
      name: 'Patellar Dislocation / Subluxation', entry: ageRange(10, 25),
      gate: kneeTrauma, ids: seq('knee_region_q', 68, 84),
      tests: ['Patella Apprehension Test', 'Patella Tracking Assessment',
        'Patellar Hyper-mobility Test', 'Q-Angle Measurement', 'Imaging (X-ray / MRI)'],
    },
    {
      name: 'Knee Fractures', entry: [], gate: kneeTrauma,
      ids: [...seq('knee_region_q', 85, 89), 'knee_region_q89_onset',
        ...seq('knee_region_q', 90, 93), ...seq('knee_region_q', 95, 101)],
      tests: ['Straight Leg Raise Test', 'Palpation Test for Patella Integrity',
        'Active Knee Extension Test', 'Patellar Compression Test', 'Axial Loading Test',
        'Palpation of Tibial Plateau', 'Weight-Bearing Test', 'Varus and Valgus Stress Test',
        'Imaging (X-ray, CT scan, MRI)'],
    },
    {
      name: 'Iliotibial Band Syndrome', entry: ageRange(15, 45),
      gate: kneeLoc([KNEE_OUTER]),
      ids: ['knee_region_q102', ...seq('knee_region_q', 104, 120)],
      tests: ['Noble Compression Test', 'Ober’s Test', 'Renne Test', 'Modified Thomas Test',
        'Palpation Test of Lateral Femoral Epicondyle', 'Imaging (MRI / Ultrasound)'],
    },
    {
      name: 'Patellar / Quadriceps Tendinopathy', entry: ageRange(15, 40),
      gate: kneeLoc([KNEE_BELOW]),
      ids: ['knee_region_q121', ...seq('knee_region_q', 123, 126), 'knee_region_q126_rest',
        ...seq('knee_region_q', 127, 131), ...seq('knee_region_q', 134, 137)],
      tests: ['Decline Squat Test', 'Resisted Knee Extension Test',
        'Single-Leg Decline Squat Test', 'Palpation Test', 'Hop Test',
        'Imaging (Ultrasound / MRI)'],
    },
    {
      name: 'Pes Anserine Bursitis', entry: [...ageRange(40, 70), ...sex('Female')],
      gate: kneeLoc([KNEE_INNER]), ids: seq('knee_region_q', 139, 161),
      tests: ['Pes Anserinus Palpation Test', 'Resisted Knee Flexion Test',
        'Resisted Hip Adduction Test', 'Hamstring Stretch Test',
        'Differentiation Test from Medial Meniscus Injury'],
    },
    {
      name: 'Osteochondritis Dissecans', entry: [...ageRange(10, 20), ...sex('Male')],
      gate: kneeLoc([KNEE_DEEP]), ids: seq('knee_region_q', 163, 183),
      tests: ['Wilson’s Test', 'Passive Condylar Palpation Test',
        'Joint Effusion Test (Stroke Test)', 'Functional Loading Test (Single-leg squat)'],
    },
    {
      name: 'Baker’s Cyst', entry: ageRange(35, 70), gate: kneeLoc([KNEE_BACK]),
      ids: seq('knee_region_q', 185, 204),
      tests: ['Foucher’s Sign', 'Popliteal Palpation Test', 'Transillumination Test',
        'Knee Effusion Test'],
    },
    {
      name: 'Inflammatory / Septic Arthritis', entry: ageMin(51), gate: kneeFever,
      ids: [...seq('knee_region_q', 205, 206), 'knee_region_q206_rest',
        ...seq('knee_region_q', 207, 208), ...seq('knee_region_q', 211, 226)],
      tests: ['Passive Joint Motion Test', 'Temperature Assessment',
        'Joint Aspiration (Arthrocentesis)', 'Joint Effusion Test (Bulge / Stroke Test)',
        'Blood Tests', 'Blood Culture', 'X-ray', 'MRI'],
    },
  ],
};

// --------------------------------------------------------------- rebuild
function rebuild(spec) {
  const filePath = path.join(RULES, spec.file);
  const d = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const byId = new Map();
  for (const c of d.conditions)
    for (const q of c.questions) byId.set(q.id, q);
  const generalExam = d.conditions.find(
    (c) => c.name === 'General Examination (clinician)');
  for (const id of spec.deleted) byId.delete(id);
  for (const q of spec.added) byId.set(q.id, JSON.parse(JSON.stringify(q)));

  const validNames = new Set(spec.conditions.map((c) => c.name));
  const isClinician = (q) =>
    q.clinicianOnly === true && !spec.patientOverride.includes(q.id);

  for (const q of byId.values()) {
    if (spec.reword[q.id]) q.question = spec.reword[q.id];
    if (spec.setAnswers[q.id])
      q.answers = JSON.parse(JSON.stringify(spec.setAnswers[q.id]));
    if (spec.redValues[q.id]) {
      const reds = new Set(spec.redValues[q.id]);
      for (const a of q.answers) {
        if (reds.has(a.value)) a.effects.optionColor = 'red';
        else delete a.effects.optionColor;
      }
    }
    if (spec.plainFlag[q.id] || (spec.plainOnly || []).includes(q.id)) {
      for (const a of q.answers) {
        delete a.effects.optionColor;
        if (spec.plainFlag[q.id] && a.value === 'Yes') {
          a.effects.red_flag = true;
          a.effects.red_flag_text = spec.plainFlag[q.id];
        }
      }
    }
    if (spec.flagText[q.id])
      for (const a of q.answers)
        if (a.effects.red_flag) a.effects.red_flag_text = spec.flagText[q.id];
    // Sanitise effects: remap to real conditions, drop the rest, and
    // never combine rule_out with a confirmation (super-override).
    for (const a of q.answers) {
      const e = a.effects;
      for (const key of ['rule_out', 'increase_likelihood', 'decrease_likelihood']) {
        const mapped = (e[key] || [])
          .map((name) => spec.remap[name] || name)
          .filter((name) => validNames.has(name));
        e[key] = [...new Set(mapped)];
      }
      if (e.optionColor === 'red' || e.increase_likelihood.length)
        e.rule_out = [];
      e.next_questions = [];
    }
  }

  const finish = (q, gate) => {
    const clinician = isClinician(q);
    if (clinician) {
      q.clinicianOnly = true;
      q.patientVisible = false;
    } else {
      delete q.clinicianOnly;
      q.patientVisible = true;
    }
    if (gate) q.dependsOn = JSON.parse(JSON.stringify(gate));
    else delete q.dependsOn;
    if (!q.inputType) q.inputType = 'select';
    return q;
  };
  const hasRed = (q) => q.answers.some((a) => a.effects.optionColor === 'red');
  // Plain (red-flag screening) first, coloured bundle next, clinician last.
  const orderClass = (q) => (isClinician(q) ? 2 : hasRed(q) ? 1 : 0);

  const conditions = [];
  const generalQuestions = spec.generalIds.map((id) => {
    const q = byId.get(id);
    if (!q) throw new Error(`${spec.file}: missing general question ${id}`);
    for (const a of q.answers) {
      delete a.effects.optionColor;
      a.effects.rule_out = [];
      a.effects.increase_likelihood = [];
      a.effects.decrease_likelihood = [];
    }
    return finish(q, null);
  });
  conditions.push({
    name: 'Initial Assessment', entry_criteria: [], questions: generalQuestions,
    recommended_tests: [], confirmation_methods: [], observations: [], is_general: true,
  });

  for (const cond of spec.conditions) {
    const questions = cond.ids.map((id) => {
      const q = byId.get(id);
      if (!q) throw new Error(`${spec.file}: missing question ${id} for ${cond.name}`);
      return finish(q, cond.gate);
    });
    const ordered = questions
      .map((q, i) => [orderClass(q), i, q])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .map(([, , q]) => q);
    const sourceLines = ordered.map((q) => q.source_line).filter((n) => n != null);
    conditions.push({
      name: cond.name,
      entry_criteria: cond.entry,
      questions: ordered,
      recommended_tests: cond.tests,
      confirmation_methods: [],
      observations: [],
      ...(sourceLines.length ? { source_line: Math.min(...sourceLines) } : {}),
    });
  }
  if (generalExam) conditions.push(generalExam);
  d.conditions = conditions;
  fs.writeFileSync(filePath, JSON.stringify(d, null, 2) + '\n');
  const total = conditions.reduce((n, c) => n + c.questions.length, 0);
  console.log(`${spec.file}: ${conditions.length} conditions, ${total} questions`);
  for (const c of conditions) {
    const patient = c.questions.filter((q) => !q.clinicianOnly);
    const coloured = patient.filter(hasRed);
    console.log(`  ${c.name}: ${c.questions.length} q, ${patient.length} patient, ` +
      `${coloured.length} coloured, ${c.questions.length - patient.length} clinician, ` +
      `${(c.recommended_tests || []).length} tests`);
  }
}

rebuild(hipSpec);
rebuild(kneeSpec);
console.log('hip/knee condition rebuild applied');
