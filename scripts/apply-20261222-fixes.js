/**
 * 22 Dec 2026 client fixes (Dr Odetunde comments + Gemini meeting):
 * - Elbow rebuilt from Elbow_Region.docx: location branching, split compound
 *   Q5 into 4, Q6 yes -> level child only, layman Q15/Q16, no diagnosis
 *   names in options, observation/provocative = clinicianOnly, imaging =
 *   recommended_tests only.
 * - All regions: strip junk options (headings / test instructions that leaked
 *   in as answers), mark examiner questions clinicianOnly, flag red-flag
 *   answers so the UI overlay fires.
 * - Wrist/Hip: layman labels, personalised wording, split compounds,
 *   pain-feel multiselect.
 * Run: node scripts/apply-20261222-fixes.js  (idempotent-ish; elbow rebuilt)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

const eff = (o = {}) => ({
  rule_out: o.rule_out || [],
  increase_likelihood: o.inc || [],
  decrease_likelihood: [],
  next_questions: [],
  red_flag: !!o.red,
  red_flag_text: o.red || null,
  notes: null,
  ...(o.color ? { optionColor: o.color } : {}),
});
const ans = (value, o) => ({ value, effects: eff(o) });
const yn = (yes = {}, no = {}) => [ans('Yes', yes), ans('No', no)];
const q = (id, question, answers, extra = {}) => ({
  id, question, category: extra.category || 'general', answers,
  inputType: extra.inputType || 'select',
  ...(extra.clinicianOnly ? { clinicianOnly: true, patientVisible: false } : {}),
  ...(extra.dependsOn ? { dependsOn: extra.dependsOn } : {}),
  ...(extra.help ? { help: extra.help } : {}),
});

// ---------------------------------------------------------------- elbow
function buildElbow() {
  const L = 'Lateral Elbow Tendinopathy', M = 'Medial Epicondylitis',
    U = 'Ulnar Nerve Entrapment', ML = 'Medial Ligament Injury',
    DBT = 'Distal Biceps Tendinopathy', AV = 'Avulsion of the Distal Biceps Tendon',
    OB = 'Olecranon Bursitis', RA = 'Rheumatoid Arthritis', OA = 'Osteoarthritis';
  const all = [L, M, U, ML, DBT, AV, OB, RA, OA];
  const keep = (...ks) => ({ rule_out: all.filter((c) => !ks.includes(c)) });
  const cond = (name, questions, extra = {}) => ({
    name, entry_criteria: extra.entry || [], questions,
    tests: extra.tests || [], recommended_tests: extra.recommended || [],
  });
  return {
    region: 'elbow', title: 'Elbow Region', source_file: 'Elbow Region.docx',
    extracted_at: new Date().toISOString(),
    conditions: [
      cond('General Assessment', [
        q('elbow_q1', 'What part of the elbow do you feel pain in?', [
          ans('In the front', keep(DBT, AV, RA, OA)),
          ans('At the back', keep(OB, RA, OA)),
          ans('On the outer part', { ...keep(L, RA, OA), inc: [L] }),
          ans('At the inner part', { ...keep(M, U, ML, RA, OA), inc: [M] }),
        ], { category: 'location', help: 'Outer part = thumb side when your palm faces forward. Inner part = little-finger side.' }),
        q('elbow_q2', 'Do you have a recent history of fall or trauma in the affected region?', yn()),
        q('elbow_q3', 'Was the pain onset sudden or gradual?', [
          ans('Sudden', { inc: [AV] }), ans('Gradual'),
        ]),
        q('elbow_q4', 'Do you experience tingling or abnormal sensations?', yn({ inc: [U] })),
        // Q5 split into 4 separate responses (Dr Odetunde)
        q('elbow_q5a', 'Does lifting an object aggravate this pain?', yn({ inc: [L, M] })),
        q('elbow_q5b', 'Does repetitive wrist extension (bending your wrist back again and again) aggravate this pain?', yn({ inc: [L] })),
        q('elbow_q5c', 'Does gripping objects tightly aggravate this pain?', yn({ inc: [L, M] })),
        q('elbow_q5d', 'Does twisting or rotating the forearm, as in using a screwdriver or opening a door knob, aggravate this pain?', yn({ inc: [L, M] })),
      ], {}),
      cond(L, [
        q('elbow_lat_q1', 'Does your job or daily tasks involve repetitive forearm movement?', yn({ inc: [L] })),
        q('elbow_lat_q1_level', 'Describe the level of your repetitive activities involving the forearm prior to this condition.',
          [ans('Low'), ans('Medium'), ans('High', { inc: [L] })],
          { dependsOn: { questionId: 'elbow_lat_q1', values: ['Yes'] } }),
        q('elbow_lat_q2', 'Do your symptoms radiate to the forearm?', yn()),
        q('elbow_lat_q3', 'Do you experience early morning stiffness?', yn()),
        q('elbow_lat_q4', 'Do you experience weakness in the muscles of the forearm?', yn()),
        q('elbow_lat_q5', 'Do you experience discomfort during activities involving lifting, shaking of hands, and gripping?', yn({ inc: [L] })),
        q('elbow_lat_obs1', 'Observation: is palpation of the lateral epicondyle (outer elbow bone) painful?', yn(),
          { category: 'observation', clinicianOnly: true }),
        q('elbow_lat_test1', "Provocative test, Maudsley's test: resisted extension of the middle finger elicits pain. Positive?", yn(),
          { category: 'provocative', clinicianOnly: true }),
        q('elbow_lat_test2', "Provocative test, Cozen's test: pain on resisted wrist extension. Positive?", yn(),
          { category: 'provocative', clinicianOnly: true }),
        q('elbow_lat_test3', "Provocative test, Mill's sign: pain at the epicondyle on forced palmar flexion against resistance with elbow extended. Positive?", yn(),
          { category: 'provocative', clinicianOnly: true }),
      ], { entry: [{ type: 'age', description: 'Age (40 - 55)' }] }),
      cond(M, [
        q('elbow_med_q1', 'Is tenderness present over the inner side of your elbow?', yn({ inc: [M] })),
        q('elbow_med_q2', 'Does your job or daily tasks involve repetitive forearm movement?', yn({ inc: [M] })),
        q('elbow_med_q2_level', 'Describe the level of your repetitive activities involving the forearm prior to this condition.',
          [ans('Low'), ans('Medium'), ans('High', { inc: [M] })],
          { dependsOn: { questionId: 'elbow_med_q2', values: ['Yes'] } }),
        q('elbow_med_q3', 'Do your symptoms radiate to the forearm?', yn()),
        q('elbow_med_q4', 'Do you experience early morning stiffness?', yn()),
        q('elbow_med_q5', 'Do you experience weakness in the muscles of the forearm?', yn()),
        q('elbow_med_q6', 'Do you experience discomfort during activities involving lifting and shaking of hands?', yn({ inc: [M] })),
        q('elbow_med_test1', 'Observation: pain when the patient resists forearm pronation with the forearm in extension. Positive?', yn(),
          { category: 'observation', clinicianOnly: true }),
        q('elbow_med_test2', 'Observation: pain when the patient resists wrist flexion with the forearm in extension and supination. Positive?', yn(),
          { category: 'observation', clinicianOnly: true }),
      ], { entry: [{ type: 'age', description: 'Age (40 - 55)' }] }),
      cond(U, [
        q('elbow_uln_q1', 'Do you experience pain, numbness or abnormal sensation in the forearm, fourth and ring finger?', yn({ inc: [U] })),
        q('elbow_uln_q2', 'Do you experience weakness of the hand muscles?', yn({ inc: [U] })),
        q('elbow_uln_obs1', 'Observation: is muscle bulk in the hand reduced (atrophy)?', yn(),
          { category: 'observation', clinicianOnly: true }),
      ]),
      cond(ML, [
        q('elbow_mcl_test1', 'Provocative test, valgus stress test: increased laxity of the medial ligament and pain at about 30 degrees flexion. Positive?', yn(),
          { category: 'provocative', clinicianOnly: true }),
      ]),
      cond(DBT, [
        q('elbow_dbt_q1', 'Do you exercise often by lifting weights?', yn({ inc: [DBT] })),
        q('elbow_dbt_obs1', 'Observation: is pain present on resisted forearm supination?', yn(),
          { category: 'observation', clinicianOnly: true }),
      ], { entry: [{ type: 'age', description: 'Age (40-59)' }] }),
      cond(AV, [
        q('elbow_av_q1', 'Did you perform any strenuous activity recently involving your forearm?', yn({ inc: [AV] })),
        q('elbow_av_q2', 'Do you feel weakness in the front portion of your forearm?', yn({
          inc: [AV], red: 'Sudden elbow pain with weakness can mean a torn biceps tendon. This needs urgent assessment, ideally within days, because repair works best early.',
        })),
        q('elbow_av_q3', 'Did you feel a tearing sensation accompanying the pain onset?', yn({
          inc: [AV], red: 'A tearing sensation at onset can mean a torn tendon. Seek urgent medical assessment.',
        })),
        q('elbow_av_q4', 'Did you observe a shift in the position of the biceps belly (the muscle bunching up)?', yn({
          inc: [AV], red: 'A shifted biceps muscle suggests tendon avulsion. Seek urgent medical assessment.',
        })),
        q('elbow_av_test1', "Special test, O'Driscoll's hook test: biceps tendon cannot be hooked in the antecubital fossa. Positive?", yn(),
          { category: 'provocative', clinicianOnly: true }),
      ], { entry: [{ type: 'age', description: 'Age (40s)' }] }),
      cond(OB, [
        q('elbow_ob_q1', 'Do you have a history of repeated pressure or friction to the back of the elbow (leaning on it)?', yn({ inc: [OB] })),
        q('elbow_ob_q2', 'Is the back of your elbow swollen or engorged?', yn({ inc: [OB] })),
      ]),
      cond(RA, [
        q('elbow_ra_q1', 'Is a nodule (lump) present at the back of the elbow?', yn({ inc: [RA] })),
        q('elbow_ra_q2', 'Do you smoke?', yn()),
        q('elbow_ra_q3', 'Do you have episodes of fever that resolve spontaneously?', yn({
          inc: [RA], red: 'Fever with joint symptoms can mean infection or inflammatory disease. Seek medical assessment promptly.',
        })),
        q('elbow_ra_q4', 'Is there a swelling at the outer side of your elbow?', yn()),
        q('elbow_ra_q5', 'Do you feel pain at the outer side of your elbow?', yn()),
      ], { recommended: ['Radiographic confirmation: osteopenia, bone erosions, destruction of the radial head, widening of the sigmoid notch', 'Laboratory tests as necessary'] }),
      cond(OA, [
        q('elbow_oa_q1', 'Do you work a manual job?', yn()),
        q('elbow_oa_q2', 'Have you had a previous history of fracture, dislocation, or gout?', yn({ inc: [OA] })),
        q('elbow_oa_q3', 'Are bending and straightening movements limited at the elbow?', yn({ inc: [OA] })),
        q('elbow_oa_q4', 'Do you experience increasing limitations in performing self-care (styling hair, dressing, shaving)?', yn()),
        q('elbow_oa_q5', 'Do you experience pain in the outer part of the elbow?', yn()),
        q('elbow_oa_q6', 'Is tenderness present around the joint?', yn()),
        q('elbow_oa_q7', 'Do you hear a crackling sound on moving the elbow?', yn({ inc: [OA] })),
      ], {
        entry: [{ type: 'age', description: 'Age (60-69) and Male.' }],
        recommended: ['Radiographic confirmation: joint space narrowing, osteophyte formation, subchondral sclerosis'],
      }),
    ],
  };
}

// ---------------------------------------------------------------- generic
const JUNK = [
  /^(objective|observation|red flag|special( confirmatory)? tests?|age|tests?|what is the mechanism of injury|pain type|morning stiffness|5\.|1\.|2\.|3\.|4\.|6\.|7\.|8\.)$/i,
  /^(sign is positive|if positive|positive if|patient |examiner |the patient |pt )/i,
  /indicates |suggests |rule out |\(primary|\(key sign|\(classic/i,
  /^[A-Z][A-Z /()'’-]{8,}$/, // ALL-CAPS condition headings leaked as options
  /^(15|20|30|40|50|65)[–-]\d+ years|^any age|^older$|^>50 years/i,
  /test$/i, /test:/i, /axial load/i,
];
const isJunk = (v) => typeof v === 'string' && JUNK.some((r) => r.test(v.trim()));

const CLINICIAN_TEXT = /tenderness (over|around|present|when pressing)|palpation|resisted|rom reduced|range of motion|antalgic|trendelenburg|muscle (bulk|wasting|weakness \(gluteals\))|thenar|reduced sensation|transillumination|crepitus with|internal rotation|gait|ligament stress|axial (thumb )?compression|snuffbox|pronation\/supination|visible or palpable (cystic|snapping)|snapping reproduced|clicking reproduced|single-leg stance \(30|pain with (combined|multiple hip|flexion \+)|end-range|hip rom asymmetry|grip strength (reduced|weak)/i;

const RED = [
  [/deformity/i, 'Visible deformity can mean a fracture or dislocation. Seek urgent medical care now.'],
  [/unable to move/i, 'Being unable to move the joint can mean a serious injury. Seek urgent medical care now.'],
  [/hard,? immobile|hard and immobile/i, 'A hard, immobile lump needs prompt medical assessment to rule out serious causes.'],
  [/rapid(ly)? (unexplained )?(growth|growing|worsening)/i, 'Rapid growth or worsening needs prompt medical assessment.'],
  [/fever/i, 'Fever with joint pain can mean joint infection. Seek urgent medical care now.'],
  [/unexplained weight loss/i, 'Unexplained weight loss with joint or back pain needs prompt medical assessment.'],
  [/bowel|bladder|saddle/i, 'Bowel, bladder or saddle-area changes with back pain are an emergency. Go to the nearest emergency department now.'],
  [/inability to bear weight|unable to bear weight|trauma with inability/i, 'Being unable to bear weight after injury can mean a fracture. Seek urgent medical care now.'],
  [/hot,? swollen|hot swollen/i, 'A hot, swollen joint can mean infection. Seek urgent medical care now.'],
  [/persistent pain after fall/i, 'Persistent pain after a fall can mean a scaphoid fracture even if an X-ray looked normal. Seek medical assessment promptly.'],
  [/night pain not relieved by rest/i, 'Night pain not relieved by rest needs prompt medical assessment.'],
  [/severe instability/i, 'Severe joint instability needs prompt medical assessment.'],
  [/severe progressive weakness/i, 'Severe progressive weakness needs prompt medical assessment.'],
  [/progressive stiffness and pain/i, 'Progressive stiffness and pain needs prompt medical assessment.'],
];

function cleanRegion(j) {
  for (const c of j.conditions || []) {
    for (const qq of c.questions || []) {
      // Preserve leaked provocative-test names as clinician recommended tests.
      for (const a of qq.answers || []) {
        if (isJunk(a.value) && /test/i.test(a.value) && a.value.length < 80) {
          c.recommended_tests = [...new Set([...(c.recommended_tests || []), a.value.replace(/^\d+\.\s*/, '')])];
        }
      }
      qq.answers = (qq.answers || []).filter((a) => !isJunk(a.value));
      if (CLINICIAN_TEXT.test(qq.question || '')) {
        qq.clinicianOnly = true; qq.patientVisible = false;
        if (!qq.category || qq.category === 'general') qq.category = 'observation';
      }
      for (const [re, text] of RED) {
        if (re.test(qq.question || '')) {
          for (const a of qq.answers) {
            if (/^yes/i.test(a.value)) {
              a.effects = a.effects || {};
              a.effects.red_flag = true; a.effects.red_flag_text = text;
            }
          }
        }
      }
    }
    c.questions = (c.questions || []).filter((qq) => (qq.answers || []).length >= 2);
  }
  return j;
}

// ---------------------------------------------------------------- wrist/hip wording
function wristFixes(j) {
  const byId = {};
  for (const c of j.conditions) for (const qq of c.questions) byId[qq.id] = qq;
  const set = (id, fn) => { if (byId[id]) fn(byId[id]); };
  const rename = (qq, map) => qq.answers.forEach((a) => { if (map[a.value]) a.value = map[a.value]; });

  set('wrist_region_q1', (qq) => {
    qq.question = 'Where is the pain located?';
    qq.help = 'Palm side = the side your palm is on. Back of hand/wrist = the opposite side. Thumb side and little-finger side are labelled in the options.';
    rename(qq, {
      'Palmar wrist/hand': 'Palm side of wrist/hand',
      'Dorsal wrist': 'Back of hand/wrist',
      'Thumb, index, middle, and radial half of ring finger': 'Thumb, index, middle, and thumb-side half of ring finger',
    });
    qq.answers = qq.answers.filter((a) => a.value !== 'Symptoms distribution');
  });
  set('wrist_region_q2', (qq) => { qq.question = 'How did your symptoms start?'; });
  set('wrist_region_q3', (qq) => {
    qq.question = 'What does the pain feel like?';
    qq.inputType = 'multiselect';
    qq.answers = [
      ans('Tingling'), ans('Numbness'), ans('Burning'),
      ans('Sharp, localised pain'), ans('Dull pain'), ans('Unable to pinpoint the location'),
    ];
  });
  // split rest vs night, forearm vs arm (insert after q3 block questions)
  const cond = j.conditions[0];
  const idx = (id) => cond.questions.findIndex((x) => x.id === id);
  if (!byId['wrist_rest_q']) {
    cond.questions.splice(idx('wrist_region_q3') + 1, 0,
      q('wrist_rest_q', 'Do you experience pain at rest?', yn()),
      q('wrist_night_q', 'Do you experience pain at night?', yn()),
      q('wrist_radiate_forearm_q', 'Does pain radiate above the wrist into the forearm?', yn()),
      q('wrist_radiate_arm_q', 'Does pain radiate above the wrist into the arm?', yn()));
  }
  set('wrist_region_q42', (qq) => { qq.question = 'Is there a lump/swelling on your wrist?'; });
  set('wrist_region_q47', (qq) => { qq.question = 'Is there a lump/swelling on your wrist?'; });
  set('wrist_region_q31', (qq) => {
    qq.question = 'Is there severe pain with visible deformity?';
    qq.answers = yn({ red: 'Severe pain with deformity can mean a fracture or dislocation. Seek urgent medical care now.' });
  });
  set('wrist_region_q32', (qq) => {
    qq.question = 'Are you unable to move the wrist?';
    qq.answers = yn({ red: 'Being unable to move the wrist can mean a serious injury. Seek urgent medical care now.' });
  });
  set('wrist_region_q50', (qq) => {
    qq.question = 'Is the lump hard and immobile (does not move)?';
    qq.answers = yn({ red: 'A hard, immobile lump needs prompt medical assessment to rule out serious causes.' });
  });
  set('wrist_region_q51', (qq) => {
    qq.question = 'Is the lump growing rapidly?';
    qq.answers = yn({ red: 'A rapidly growing lump needs prompt medical assessment.' });
  });
  set('wrist_region_q71', (qq) => {
    qq.question = 'Did you report your condition at the hospital late (you ignored the injury initially)?';
  });
  set('wrist_region_q66', (qq) => {
    qq.question = 'Did you report your condition at the hospital late (you ignored the injury initially)?';
  });
  set('wrist_region_q75', (qq) => {
    qq.question = 'Do you experience pain at rest or at night?';
  });
  // layman location labels everywhere in wrist
  for (const qq of cond.questions) rename(qq, {
    'Dorsal wrist': 'Back of hand/wrist',
    'Volar wrist': 'Palm side of wrist',
    'Radial wrist': 'Thumb side of wrist',
    'Ulnar wrist': 'Little-finger side of wrist',
    'Ulnar side of wrist': 'Little-finger side of wrist',
    'Radial side': 'Thumb side',
    'Dorsal central wrist': 'Back of wrist, centre',
    'Radial/ulnar wrist': 'Thumb side or little-finger side of wrist',
    'Dorsal radial forearm': 'Back of forearm near the thumb side',
    'Ulnar deviation or rotation': 'Bending wrist toward little-finger side, or rotating it',
    'Radial styloid': 'Thumb-side wrist bone',
    'Radial wrist/anatomical snuffbox': 'Thumb side of wrist (hollow at the base of the thumb)',
  });
  return j;
}

function hipFixes(j) {
  for (const c of j.conditions) for (const qq of c.questions) {
    qq.answers.forEach((a) => {
      const map = {
        'Groin/anterior hip': 'Groin or front of the hip',
        'Lateral hip': 'Side of the hip',
        'Anterior hip': 'Front of the hip with snapping',
        'Repetitive hip flexion/extension': 'Repetitive hip bending/straightening (running, dancing)',
      };
      if (map[a.value]) a.value = map[a.value];
    });
    qq.question = qq.question
      .replace(/^Severe Do you/, 'Do you')
      .replace(/Is the Is the/, 'Is the')
      .replace(/Do you experience Do you experience/, 'Do you experience');
  }
  return j;
}

// ---------------------------------------------------------------- run
for (const f of fs.readdirSync(RULES).filter((x) => x.endsWith('Region.json'))) {
  const p = path.join(RULES, f);
  let j = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (f === 'Elbow Region.json') j = buildElbow();
  else j = cleanRegion(j);
  if (f === 'Wrist Region.json') j = wristFixes(cleanRegion(j));
  if (f === 'Hip Region.json') j = hipFixes(j);
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
  const qs = (j.conditions || []).reduce((n, c) => n + (c.questions || []).length, 0);
  console.log(f, 'conditions', (j.conditions || []).length, 'questions', qs);
}
