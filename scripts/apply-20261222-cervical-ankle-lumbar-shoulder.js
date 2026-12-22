/**
 * 22 Dec 2026 audit fixes, data only, for Cervical / Ankle / Lumbar /
 * Shoulder region JSON. Engine issues (colour all-or-nothing, skip,
 * primary suspicion ranking) are handled separately; nothing here
 * changes engine code.
 *
 * Conventions used (same as earlier 22 Dec scripts):
 * - Doc bracket notes "(Rule out X)" mean "investigate X", so they
 *   become increase_likelihood[X], never rule_out[X]. A rule_out paired
 *   with red/increase in a non-general condition is the engine
 *   super-override (ends assessment on one answer), so those pairings
 *   are removed everywhere in these four files.
 * - Shared questions are kept at first asking; later copies get a
 *   dependsOn exclude listing every earlier answer (unanswered parent
 *   still passes, e.g. when the first condition is age-gated out) and
 *   are de-redded, because the colour rule counts every red question
 *   in a condition, including suppressed duplicates that were never
 *   answered, which would make that condition undiagnosable.
 * - Age entry criteria are written in the only form the engine parser
 *   reads: a number directly followed by yrs/years, with below /
 *   above / and older. Ranges like "50-60 years" parse as the second
 *   number only, so they are rewritten as one-sided bands.
 * - Bracket-hidden patient questions (parentheses in the text hide
 *   them from patients) are reworded in plain language and given
 *   patientVisible: true.
 * - recommended_tests contamination (next condition's heading, age /
 *   sex lines, test lines) is moved to the condition it belongs to.
 *
 * Run: node scripts/apply-20261222-cervical-ankle-lumbar-shoulder.js
 * Idempotent.
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');

const load = (f) => JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
const save = (f, d) =>
  fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
const allQs = (d) => d.conditions.flatMap((c) => c.questions || []);
const byId = (d) => Object.fromEntries(allQs(d).map((q) => [q.id, q]));
const cond = (d, name) => d.conditions.find((c) => c.name === name);
const mustCond = (d, name) => {
  const c = cond(d, name);
  if (!c) throw new Error(`condition not found: ${name}`);
  return c;
};
const mustQ = (d, id) => {
  const q = byId(d)[id];
  if (!q) throw new Error(`question not found: ${id}`);
  return q;
};
const ans = (d, id, value) => {
  const a = mustQ(d, id).answers.find((x) => x.value === value);
  if (!a) throw new Error(`answer not found: ${id} = ${value}`);
  a.effects = a.effects || {};
  return a;
};
const eff = (d, id, value) => ans(d, id, value).effects;

/** Set effect fields on one answer; untouched fields keep their value. */
function setEff(d, id, value, patch) {
  Object.assign(eff(d, id, value), patch);
}
/** Remove the red (confirm) colour from every answer of a question. */
function dered(d, id) {
  for (const a of mustQ(d, id).answers) {
    if (a.effects) delete a.effects.optionColor;
  }
}
function redFlag(d, id, value, text) {
  setEff(d, id, value, { red_flag: true, red_flag_text: text });
}
const RF_DEFORMITY =
  'Visible deformity can mean a fracture or dislocation. Seek urgent medical care now.';
const RF_CAUDA =
  'Bowel, bladder or saddle-area changes with back pain are an emergency. Go to the nearest emergency department now.';

/** Suppress `id` on paths where `parentId` was actually answered. */
function suppressIfAsked(d, id, parentId) {
  const q = mustQ(d, id);
  const parent = mustQ(d, parentId);
  const rule = {
    questionId: parentId,
    values: parent.answers.map((a) => a.value),
    exclude: true,
  };
  const current = q.dependsOn
    ? Array.isArray(q.dependsOn)
      ? q.dependsOn
      : [q.dependsOn]
    : [];
  if (!current.some((r) => JSON.stringify(r) === JSON.stringify(rule)))
    current.push(rule);
  q.dependsOn = current.length === 1 ? current[0] : current;
}

function blankEffects(patch = {}) {
  return {
    rule_out: [],
    increase_likelihood: [],
    decrease_likelihood: [],
    next_questions: [],
    red_flag: false,
    red_flag_text: null,
    notes: null,
    ...patch,
  };
}
const yesNo = (yesPatch = {}, noPatch = {}) => [
  { value: 'Yes', effects: blankEffects(yesPatch) },
  { value: 'No', effects: blankEffects(noPatch) },
];
const RED = { optionColor: 'red' };

/** Add a question to a condition (after `afterId`, else at the end). */
function addQ(d, condName, question, afterId) {
  if (byId(d)[question.id]) return byId(d)[question.id];
  const c = mustCond(d, condName);
  const q = { category: 'general', inputType: 'select', ...question };
  const idx = afterId ? c.questions.findIndex((x) => x.id === afterId) : -1;
  if (idx >= 0) c.questions.splice(idx + 1, 0, q);
  else c.questions.push(q);
  return q;
}

/** Create a condition after `afterName` if it does not exist yet. */
function ensureCondition(d, name, afterName, patch = {}) {
  let c = cond(d, name);
  if (c) return c;
  c = {
    name,
    entry_criteria: [],
    questions: [],
    recommended_tests: [],
    confirmation_methods: [],
    observations: [],
    ...patch,
  };
  const idx = afterName
    ? d.conditions.findIndex((x) => x.name === afterName)
    : -1;
  if (idx >= 0) d.conditions.splice(idx + 1, 0, c);
  else d.conditions.push(c);
  return c;
}

/** Move a question into another condition (keeps its position order). */
function moveQ(d, id, condName, afterId) {
  const target = mustCond(d, condName);
  if (target.questions.some((q) => q.id === id)) return;
  let found = null;
  for (const c of d.conditions) {
    const i = c.questions.findIndex((q) => q.id === id);
    if (i >= 0) found = c.questions.splice(i, 1)[0];
  }
  if (!found) throw new Error(`moveQ: ${id} not found`);
  const idx = afterId ? target.questions.findIndex((q) => q.id === afterId) : -1;
  if (idx >= 0) target.questions.splice(idx + 1, 0, found);
  else target.questions.push(found);
}

/** Unhide a bracket-hidden patient question with plain wording. */
function unhidePlain(d, id, question) {
  const q = mustQ(d, id);
  q.question = question;
  q.patientVisible = true;
  delete q.clinicianOnly;
  if (['observation', 'provocative', 'special-test', 'imaging'].includes(
    String(q.category || '').toLowerCase()))
    q.category = 'general';
}

/** Strip every jump (next_questions) in a region file. */
function removeAllJumps(d) {
  for (const q of allQs(d))
    for (const a of q.answers || [])
      if (a.effects) a.effects.next_questions = [];
}

/**
 * Safety net for all four files: no effect may reference a condition
 * that does not exist (exact, case-insensitive), and no non-general
 * answer may pair rule_out with red/increase/trigger (super-override).
 */
function cleanBadRefs(d) {
  const names = new Set(d.conditions.map((c) => c.name.toLowerCase()));
  for (const c of d.conditions) {
    for (const q of c.questions || []) {
      for (const a of q.answers || []) {
        const e = a.effects || {};
        for (const k of ['rule_out', 'increase_likelihood',
          'decrease_likelihood', 'triggered_conditions']) {
          if (Array.isArray(e[k]))
            e[k] = e[k].filter((n) => names.has(String(n).toLowerCase()));
        }
        const confirms = e.optionColor === 'red' ||
          (e.increase_likelihood || []).length > 0 ||
          (e.triggered_conditions || []).length > 0;
        if (!c.is_general && confirms && (e.rule_out || []).length > 0)
          e.rule_out = [];
      }
    }
  }
}

// =====================================================================
// CERVICAL
// =====================================================================
function fixCervical() {
  const d = load('Cervical Region.json');
  const DISC = 'Cervical Disc Herniation';
  const SPOND = 'Cervical Spondylosis';

  // Age/sex discriminators from the doc, in parseable form. Age is a
  // hard gate in the engine; sex is a soft signal. "Below 40 years"
  // gates out over-40s, "above 40 years" gates out under-40s, age 40
  // itself passes both.
  mustCond(d, DISC).entry_criteria = [
    { type: 'age', description: 'Age (below 40 years)' },
    { type: 'sex', description: 'Sex (Male)' },
  ];
  mustCond(d, SPOND).entry_criteria = [
    { type: 'age', description: 'Age (above 40 years)' },
    { type: 'sex', description: 'Sex (Female)' },
  ];

  // Location and onset were all-red (every option confirms, nothing
  // discriminates) and Gradual carried rule_out[spondylosis], the
  // super-override that ended the assessment in 2 answers diagnosed
  // Disc Herniation. Make both plain routing questions: Sudden points
  // to disc, Gradual points to spondylosis (doc: "Gradual (Rule out
  // cervical spondylosis)" = investigate spondylosis).
  dered(d, 'cervical_q1');
  setEff(d, 'cervical_q1', 'Neck and arm', { increase_likelihood: [DISC] });
  dered(d, 'cervical_q2');
  setEff(d, 'cervical_q2', 'Sudden', {
    rule_out: [], increase_likelihood: [DISC],
  });
  setEff(d, 'cervical_q2', 'Gradual', {
    rule_out: [], increase_likelihood: [SPOND],
  });

  // Aggravating/relieving movement: both directions were red, so the
  // questions could only punish "Neither movement". Plain now.
  dered(d, 'cervical_q5');
  dered(d, 'cervical_q6');

  // Cough/restriction effects pointed at non-existent conditions
  // ("cervical myelopathy", "cervical stenosis") and were inverted
  // (doc: Yes = rule out, i.e. investigate). The clinician prompts
  // below already carry that; drop the dead effects, keep red.
  setEff(d, 'cervical_q9', 'Yes', { increase_likelihood: [] });
  setEff(d, 'cervical_q9', 'No', { rule_out: [] });
  setEff(d, 'cervical_q10', 'Yes', { increase_likelihood: [] });
  setEff(d, 'cervical_q10', 'No', { rule_out: [] });
  setEff(d, 'cervical_q25', 'Yes', { increase_likelihood: [] });
  setEff(d, 'cervical_q25', 'No', { rule_out: [] });

  // Red flags: the region had none. Trauma, night pain waking the
  // patient, and muscle weakness are logged for the clinician
  // (silent for the patient, per the 22 Dec decision).
  redFlag(d, 'cervical_trauma_q', 'Yes',
    'Neck pain after a fall, accident or injury can mean a fracture or instability. Seek urgent medical care now.');
  redFlag(d, 'cervical_q12', 'Yes',
    'Pain that wakes you at night needs prompt medical review.');
  redFlag(d, 'cervical_q13', 'Yes',
    'Muscle weakness with neck pain can mean nerve or spinal cord involvement. Seek urgent medical care now.');
  redFlag(d, 'cervical_q27', 'Yes',
    'Pain that wakes you at night needs prompt medical review.');
  redFlag(d, 'cervical_q28', 'Yes',
    'Muscle weakness with neck pain can mean nerve or spinal cord involvement. Seek urgent medical care now.');

  // Dedupe: spondylosis repeats 10 disc questions verbatim. Keep the
  // disc asking; suppress the spondylosis copy only when the disc
  // question was actually answered (when disc is age-gated out, the
  // spondylosis copy is still asked), and de-red the copies so a
  // suppressed duplicate cannot block spondylosis confirmation.
  // Spondylosis then confirms on its own questions: rest relief
  // (q22), intermittent neck/shoulder pain (q24), muscle spasms (q29).
  const dupPairs = [
    ['cervical_q15', 'cervical_q1'],   // location
    ['cervical_q16', 'cervical_q2'],   // onset
    ['cervical_stiffness_q', 'cervical_q8'],
    ['cervical_q18', 'cervical_q4'],   // numbness
    ['cervical_q19', 'cervical_q5'],   // aggravates
    ['cervical_q20', 'cervical_q6'],   // relieves
    ['cervical_q21', 'cervical_q7'],   // movement pain
    ['cervical_q23', 'cervical_q9'],   // cough/strain
    ['cervical_q25', 'cervical_q10'],  // restriction
    ['cervical_q27', 'cervical_q12'],  // night pain
    ['cervical_q28', 'cervical_q13'],  // weakness
  ];
  for (const [copy, first] of dupPairs) {
    suppressIfAsked(d, copy, first);
    dered(d, copy);
  }
  // Onset copy keeps the same routing signal as the disc asking.
  setEff(d, 'cervical_q16', 'Sudden', { increase_likelihood: [DISC] });
  setEff(d, 'cervical_q16', 'Gradual', { increase_likelihood: [SPOND] });

  // Clinician myelopathy/stenosis prompts sat under Disc and depended
  // on disc cough/restriction answers, so a spondylosis patient who
  // reported the same triggers never generated the prompt. Add the
  // spondylosis-side prompts conditional on q23/q25.
  addQ(d, SPOND, {
    id: 'cervical_clin_myelopathy_spond',
    question: 'Clinician: Pain increases with coughing/sneezing/straining. Assess to rule out cervical myelopathy; record outcome.',
    category: 'special-test', clinicianOnly: true, patientVisible: false,
    dependsOn: { questionId: 'cervical_q23', values: ['Yes'] },
    answers: ['Myelopathy suspected, refer', 'Myelopathy not suspected', 'Not done']
      .map((value) => ({ value, effects: blankEffects() })),
  });
  addQ(d, SPOND, {
    id: 'cervical_clin_stenosis_spond',
    question: 'Clinician: Neck movement restricted. Assess to rule out cervical stenosis; record outcome.',
    category: 'special-test', clinicianOnly: true, patientVisible: false,
    dependsOn: { questionId: 'cervical_q25', values: ['Yes'] },
    answers: ['Stenosis suspected, refer', 'Stenosis not suspected', 'Not done']
      .map((value) => ({ value, effects: blankEffects() })),
  });

  // recommended_tests: drop the "TESTS:" heading and the leaked
  // spondylosis location option "Back-Buttocks".
  mustCond(d, DISC).recommended_tests =
    mustCond(d, DISC).recommended_tests.filter(
      (t) => !/^(tests:?|back-buttocks)$/i.test(String(t).trim()));

  cleanBadRefs(d);
  save('Cervical Region.json', d);
  console.log('cervical OK');
}

// =====================================================================
// ANKLE
// =====================================================================
function fixAnkle() {
  const d = load('Ankle Region.json');
  const MALLEOLAR = 'MALLEOLAR FRACTURES OF THE ANKLE';
  const CALCANEAL = 'CALCANEAL FRACTURES';
  const COMPARTMENT = 'Foot Compartment Syndrome';
  const RA_FOREFOOT = 'RHEUMATOID ARTHRITIS';
  const RA_HINDFOOT = 'RA of Ankle and Hindfoot';
  const OA = 'OSTEOARTHRITIS';

  // Jumps: morning stiffness jumped to Osteoarthritis and sharp pain
  // jumped to Tarsal Tunnel, permanently skipping every condition in
  // between. No ankle answer jumps any more; the signals become
  // likelihood increases and the flow walks in order.
  removeAllJumps(d);

  // General block: invented red options in a general condition (red
  // does nothing there), and stiffness "No" ruled out Osteoarthritis
  // (doc: Yes = investigate OA; morning stiffness = confirm OA).
  dered(d, 'ankle_q2');
  dered(d, 'ankle_q3');
  setEff(d, 'ankle_q3', 'Yes', { increase_likelihood: [OA] });
  setEff(d, 'ankle_q3', 'No', { rule_out: [] });
  dered(d, 'ankle_q4');
  setEff(d, 'ankle_q4', 'Morning', {
    increase_likelihood: [OA], triggered_conditions: [],
  });

  // Achilles Tendinopathy: sudden onset excluded Rupture and sharp
  // pain triggered+jumped to Tarsal Tunnel; both doc notes mean
  // investigate that condition.
  setEff(d, 'ankle_q5_onset', 'Sudden', {
    rule_out: [], increase_likelihood: ['Achilles Tendon Rupture'],
  });
  setEff(d, 'ankle_q6', 'Sharp and pinching', {
    increase_likelihood: ['Tarsal Tunnel Syndrome'],
    triggered_conditions: [],
  });

  // Achilles Tendon Rupture: tests ended with Sever's age/sex lines;
  // a ripping/popping onset is a red flag.
  const rupture = mustCond(d, 'Achilles Tendon Rupture');
  rupture.recommended_tests = rupture.recommended_tests.filter(
    (t) => !/^(age \(|female$)/i.test(String(t).trim()));
  redFlag(d, 'ankle_q13', 'Yes',
    'A ripping or popping feeling at the heel can mean a torn Achilles tendon. Seek urgent medical care now.');

  // Sever's Disease: its only question was clinician-only, so it
  // could never be diagnosed. Make the insertion-pain question
  // patient-visible and add the defining activity pattern (heel pain
  // in a growing child, worse with running/jumping, eases with rest).
  const q16 = mustQ(d, 'ankle_q16');
  q16.question =
    'Is the pain at the back of the heel, where the heel cord attaches?';
  q16.category = 'general';
  q16.patientVisible = true;
  delete q16.clinicianOnly;
  const SEVERS = 'Traction Apophysitis (Sever’s Disease)';
  addQ(d, SEVERS, {
    id: 'ankle_q16_activity',
    question: 'Does the heel pain get worse with running, jumping or sport?',
    answers: yesNo(RED),
  }, 'ankle_q16');
  addQ(d, SEVERS, {
    id: 'ankle_q16_rest',
    question: 'Does the heel pain ease when you rest the foot?',
    answers: yesNo(RED),
  }, 'ankle_q16_activity');
  // Tests ended with Calcaneal Bursitis age/sex lines.
  mustCond(d, SEVERS).recommended_tests =
    mustCond(d, SEVERS).recommended_tests.filter(
      (t) => !/^(age \(|female)/i.test(String(t).trim()));

  // Calcaneal Bursitis: doc says 65+, female, "NB: can occur in
  // younger females", male also listed. The hard 65+ age gate
  // contradicted the NB, so age is dropped and sex kept as the soft
  // signal. Add the doc observation as a clinician question + test.
  mustCond(d, 'Calcaneal Bursitis').entry_criteria = [
    { type: 'sex', description: 'Sex (Female, NB: can occur in younger females)' },
  ];
  addQ(d, 'Calcaneal Bursitis', {
    id: 'ankle_q20_observation',
    question: 'Clinician: Does the posterior portion of the calcaneum look more prominent?',
    category: 'observation', clinicianOnly: true, patientVisible: false,
    answers: yesNo(),
  }, 'ankle_q20');
  mustCond(d, 'Calcaneal Bursitis').recommended_tests = [
    'Observation: check if the posterior portion of the calcaneum looks more prominent.',
  ];

  // Plantar Fasciitis: tests ended with the next heading.
  mustCond(d, 'Plantar Fasciitis').recommended_tests =
    mustCond(d, 'Plantar Fasciitis').recommended_tests.filter(
      (t) => !/^for ankle ligament/i.test(String(t).trim()));

  // Ankle Ligament Injuries: twist Yes increased a non-existent
  // "fracture" and No excluded it (doc: Yes = investigate fracture);
  // cannot bear weight only increased "fracture" (doc: No = confirm
  // fracture). Point both at the real fracture condition, and log
  // inability to bear weight as a red flag.
  setEff(d, 'ankle_q28', 'Yes', {
    increase_likelihood: [MALLEOLAR, 'Acute Injury of Lateral Ligaments'],
  });
  setEff(d, 'ankle_q28', 'No', { rule_out: [] });
  setEff(d, 'ankle_q29', 'No', { increase_likelihood: [MALLEOLAR] });
  redFlag(d, 'ankle_q29', 'No',
    'Being unable to bear weight on the foot can mean a fracture. Seek urgent medical care now.');

  // Acute Injury of Lateral Ligaments was a single-Yes diagnosis.
  // Add the defining outer-ankle swelling/bruising and pain site.
  addQ(d, 'Acute Injury of Lateral Ligaments', {
    id: 'ankle_q31_swelling',
    question: 'Is there swelling or bruising on the outer side of the ankle?',
    answers: yesNo(RED),
  }, 'ankle_q31');
  addQ(d, 'Acute Injury of Lateral Ligaments', {
    id: 'ankle_q31_site',
    question: 'Is the pain worst on the outer side of the ankle, below the ankle bone?',
    answers: yesNo(RED),
  }, 'ankle_q31_swelling');

  // Deltoid Ligament Tear was a single Yes on a history question
  // (previous fibula fracture). Demote that to a likelihood signal
  // and add the defining inner-ankle pain and outward-turn injury.
  dered(d, 'ankle_q34');
  setEff(d, 'ankle_q34', 'Yes', {
    increase_likelihood: ['Deltoid Ligament Tear'],
  });
  addQ(d, 'Deltoid Ligament Tear', {
    id: 'ankle_q34_inner_pain',
    question: 'Is the pain and swelling on the inner side of the ankle?',
    answers: yesNo(RED),
  }, 'ankle_q34');
  addQ(d, 'Deltoid Ligament Tear', {
    id: 'ankle_q34_mechanism',
    question: 'Did the injury turn your foot outward?',
    answers: yesNo(RED),
  }, 'ankle_q34_inner_pain');

  // Tibiofibular tears: clinician No excluded non-existent
  // "fracture"; recommended_tests held 16 entries spanning the
  // malleolar, calcaneal, compartment and RA sections. Keep only
  // the squeeze test here; the rest is redistributed below.
  setEff(d, 'ankle_q37', 'No', { rule_out: [] });
  mustCond(d, 'Tears of Inferior Tibiofibular Ligaments').recommended_tests = [
    'Squeeze Test: Compress the leg firmly above the ankle. Test is positive if pain is felt over the syndesmosis.',
  ];

  // Malleolar Fractures: no recommended tests despite the doc TEST
  // section; inability to bear weight is a red flag. Playing sports
  // and the second fall mechanism were hard red requirements, so a
  // fracture patient who does not play sports was ruled out at the
  // first question; both become likelihood signals.
  mustCond(d, MALLEOLAR).recommended_tests = [
    'Confirm fracture using radiographic imaging',
  ];
  dered(d, 'ankle_q38');
  setEff(d, 'ankle_q38', 'Yes', { increase_likelihood: [MALLEOLAR] });
  dered(d, 'ankle_q41');
  setEff(d, 'ankle_q41', 'Yes', { increase_likelihood: [MALLEOLAR] });
  redFlag(d, 'ankle_q43', 'No',
    'Being unable to bear weight on the foot can mean a fracture. Seek urgent medical care now.');

  // Foot Compartment Syndrome was merged into Calcaneal Fractures,
  // so it could never be the diagnosis, and the calcaneal
  // super-override (cannot invert/evert: red + rule_out compartment)
  // skipped its questions entirely. Split it into its own condition
  // right after Calcaneal Fractures, with red flags on its signs.
  ensureCondition(d, COMPARTMENT, CALCANEAL);
  for (const id of ['ankle_q51', 'ankle_q52', 'ankle_q53', 'ankle_q54'])
    moveQ(d, id, COMPARTMENT);
  setEff(d, 'ankle_q50', 'No', {
    rule_out: [], increase_likelihood: [COMPARTMENT],
  });
  // Osteoporosis and road traffic accident were hard red
  // requirements (a fall-from-height fracture without either was
  // ruled out); they are risk/mechanism signals, not defining signs.
  dered(d, 'ankle_q44');
  setEff(d, 'ankle_q44', 'Yes', { increase_likelihood: [CALCANEAL] });
  dered(d, 'ankle_q46');
  setEff(d, 'ankle_q46', 'Yes', { increase_likelihood: [CALCANEAL] });
  mustCond(d, CALCANEAL).recommended_tests = ['Radiographic Confirmation'];
  const RF_COMPARTMENT =
    'Intense foot pain with extensive swelling or reduced feeling can mean compartment syndrome, a surgical emergency. Go to the nearest emergency department now.';
  redFlag(d, 'ankle_q51', 'Yes', RF_COMPARTMENT);
  redFlag(d, 'ankle_q52', 'Yes', RF_COMPARTMENT);
  redFlag(d, 'ankle_q53', 'Yes', RF_COMPARTMENT);
  // q54: clinical wording, no plain gloss, and Yes increased the
  // non-existent "ation" (doc: refer for laboratory confirmation).
  unhidePlain(d, 'ankle_q54',
    'Does gently pulling your toes up increase the pain in your foot?');
  setEff(d, 'ankle_q54', 'Yes', { increase_likelihood: [] });
  redFlag(d, 'ankle_q54', 'Yes', RF_COMPARTMENT);
  mustCond(d, COMPARTMENT).recommended_tests = [
    'Check if two-point discrimination is present.',
    'Check if pain is present on passive movement of the toes',
    'Refer for laboratory confirmation.',
  ];

  // Bracket-hidden patient questions, reworded plainly: forefoot RA
  // (q57/q58), RA hindfoot movement/valgus (q66-q68, q68 carries the
  // deformity red flag), OA movement limitation (q74), tarsal tunnel
  // foot-muscle weakness (q76).
  unhidePlain(d, 'ankle_q57',
    'Do you feel pain at the joints at the base of your toes?');
  unhidePlain(d, 'ankle_q58',
    'Are the joints at the base of your toes swollen?');
  unhidePlain(d, 'ankle_q66',
    'Is it painful to turn your foot inward and outward?');
  unhidePlain(d, 'ankle_q67',
    'Is the movement limited when you turn your foot inward and outward?');
  unhidePlain(d, 'ankle_q68',
    'Does your foot turn outward in a way that looks deformed?');
  redFlag(d, 'ankle_q68', 'Yes', RF_DEFORMITY);
  unhidePlain(d, 'ankle_q74',
    'Is movement limited when you pull your foot up toward your shin or point it down away from your shin?');
  unhidePlain(d, 'ankle_q76', 'Do you experience weakness in your foot muscles?');

  // RA forefoot had no tests; its observation/radiographic lines were
  // stranded in the tibiofibular list. RA hindfoot tests ended with
  // the Osteoarthritis heading and OA radiographic line.
  mustCond(d, RA_FOREFOOT).recommended_tests = [
    'Check for the following deformities: a flattened anterior arch, hallux valgus, claw toes, prominence of the metatarsal head in the soles (feels like walking on stones), presence of subcutaneous nodules.',
    'Radiographic confirmation: check for osteoporosis, and periarticular erosion at the metatarsophalangeal joint.',
  ];
  mustCond(d, RA_HINDFOOT).recommended_tests = [
    'Radiographic confirmation. Check for osteoporosis, erosion of the tarsal and ankle joints and the swelling of soft-tissues.',
  ];

  // Osteoarthritis: the doc pain-and-stiffness question was missing,
  // tests were empty, and the gait observation was stranded. Add all
  // three; the radiographic line comes from the RA hindfoot list.
  addQ(d, OA, {
    id: 'ankle_q71',
    question: 'Do you have pain and stiffness in the ankle joint?',
    answers: yesNo(RED),
  }, 'ankle_q70');
  addQ(d, OA, {
    id: 'ankle_q74_observation',
    question: 'Clinician: Check for palpable anterior osteophytes, tenderness along the anterior joint line, antalgic gait, and outward turning of the foot as the patient walks.',
    category: 'observation', clinicianOnly: true, patientVisible: false,
    answers: yesNo(),
  });
  mustCond(d, OA).recommended_tests = [
    'Radiographic confirmation – check for joint space narrowing, osteophytes formation, subchondral sclerosis, and cyst formation.',
  ];

  cleanBadRefs(d);
  save('Ankle Region.json', d);
  console.log('ankle OK');
}

// =====================================================================
// LUMBAR
// =====================================================================
function fixLumbar() {
  const d = load('Lumbar Region.json');
  const SCIATICA = 'Sciatica';
  const DISC = 'Lumbar Disc Herniation';
  const CAUDA = 'Cauda Equina Syndrome';
  const AXIAL = 'Axial spondyloarthropathy';

  // Non-specific low-back pain is the general block; without
  // is_general it leaked into ranked conditions / primary suspicion.
  mustCond(d, 'Non-specific low-back pain').is_general = true;

  // Inverted rule-outs: doc bracket notes mean investigate, but they
  // were coded as literal exclusions, so radiating leg pain ruled
  // out Sciatica before its questions started, sudden onset ruled
  // out Disc Herniation, and pain down both legs ruled out Cauda
  // Equina. All become likelihood increases; the matching "No"
  // exclusions (several pointing at non-existent compound names)
  // are removed.
  setEff(d, 'lumbar_q1', 'Radiates down one leg', {
    rule_out: [], increase_likelihood: [SCIATICA, DISC],
  });
  setEff(d, 'lumbar_q1', 'Radiates down both legs', {
    rule_out: [], increase_likelihood: [CAUDA],
  });
  setEff(d, 'lumbar_q2', 'Sudden', {
    rule_out: [], increase_likelihood: [DISC],
  });
  setEff(d, 'lumbar_q4', 'Standing', { rule_out: [] });
  setEff(d, 'lumbar_q6', 'Yes', { increase_likelihood: [DISC, CAUDA] });
  setEff(d, 'lumbar_q6', 'No', { rule_out: [] });
  setEff(d, 'lumbar_q7', 'Yes', { increase_likelihood: [CAUDA] });
  setEff(d, 'lumbar_q7', 'No', { rule_out: [] });
  redFlag(d, 'lumbar_q7', 'Yes',
    'Leg weakness with back pain can mean nerve involvement. Seek urgent medical care now.');
  setEff(d, 'lumbar_q10', 'No', { rule_out: [] });
  // Fever red-flag text was copied from joint regions.
  setEff(d, 'lumbar_q11', 'Yes', { increase_likelihood: [] });
  redFlag(d, 'lumbar_q11', 'Yes',
    'Fever with back pain can mean a spinal infection. Seek urgent medical care now.');
  setEff(d, 'lumbar_q11', 'No', { rule_out: [] });
  setEff(d, 'lumbar_q12', 'Yes', { increase_likelihood: [] });
  redFlag(d, 'lumbar_q12', 'Yes',
    'Unexplained weight loss with back pain needs prompt medical review.');
  setEff(d, 'lumbar_q12', 'No', { rule_out: [] });

  // Sciatica confirmation rested on posture, bending, toe-rise and
  // recent surgery. Posture and surgery history become signals; add
  // the defining below-the-knee radiation question.
  dered(d, 'lumbar_q14');
  setEff(d, 'lumbar_q14', 'Yes', { increase_likelihood: [SCIATICA] });
  dered(d, 'lumbar_q18');
  setEff(d, 'lumbar_q18', 'Yes', { increase_likelihood: [SCIATICA] });
  addQ(d, SCIATICA, {
    id: 'lumbar_q15',
    question: 'Does the pain shoot down the back of your leg, below the knee?',
    answers: yesNo(RED),
  }, 'lumbar_q14');

  // Stenosis: tests ended with the disc age line. The whole-leg
  // numbness follow-up is red but only shown after numbness Yes in
  // the general block, so a No there made stenosis undiagnosable;
  // demote it to a signal. Erectile dysfunction is not a defining
  // requirement either.
  mustCond(d, 'Lumbar spinal stenosis').recommended_tests =
    mustCond(d, 'Lumbar spinal stenosis').recommended_tests.filter(
      (t) => !/^age \(/i.test(String(t).trim()));
  dered(d, 'lumbar_q21');
  setEff(d, 'lumbar_q21', 'Yes', {
    increase_likelihood: ['Lumbar spinal stenosis'],
  });
  dered(d, 'lumbar_q24');
  setEff(d, 'lumbar_q24', 'Yes', {
    increase_likelihood: ['Lumbar spinal stenosis'],
  });

  // Disc Herniation: "Age (Below 40)" never parsed (no yrs/years),
  // so it never gated but still granted the entry likelihood bonus.
  // Work-posture history becomes a signal, not a requirement.
  mustCond(d, DISC).entry_criteria = [
    { type: 'age', description: 'Age (below 40 years)' },
  ];
  dered(d, 'lumbar_q27');
  setEff(d, 'lumbar_q27', 'Yes', { increase_likelihood: [DISC] });
  const discTests = mustCond(d, DISC).recommended_tests.filter(
    (t) => !/^tests:?$/i.test(String(t).trim()));
  if (!discTests.some((t) => /mri/i.test(t))) discTests.push('MRI test.');
  mustCond(d, DISC).recommended_tests = discTests;

  // Cauda Equina: tests ended with the axial age/sex lines. The
  // saddle-area sensation questions are patient-reportable but were
  // clinician-only, so patients were never asked them; make them
  // patient questions with red flags. Tumour/trauma history and
  // recent surgery become signals, not requirements.
  mustCond(d, CAUDA).recommended_tests =
    mustCond(d, CAUDA).recommended_tests.filter(
      (t) => !/^(age \(|sex \()/i.test(String(t).trim()));
  dered(d, 'lumbar_q32');
  setEff(d, 'lumbar_q32', 'Yes', { increase_likelihood: [CAUDA] });
  unhidePlain(d, 'lumbar_q33',
    'Do you have reduced feeling in the area around your genitals?');
  redFlag(d, 'lumbar_q33', 'Yes', RF_CAUDA);
  unhidePlain(d, 'lumbar_q34',
    'Do you have reduced feeling in your inner thighs or groin?');
  redFlag(d, 'lumbar_q34', 'Yes', RF_CAUDA);
  dered(d, 'lumbar_q35');
  setEff(d, 'lumbar_q35', 'Yes', { increase_likelihood: [CAUDA] });

  // Axial spondyloarthropathy: "teens and early adults" never
  // parsed. Onset is typically before 45; sex ratio is a soft signal.
  mustCond(d, AXIAL).entry_criteria = [
    { type: 'age', description: 'Age (below 45 years)' },
    { type: 'sex', description: 'Sex (Male)' },
  ];

  cleanBadRefs(d);
  save('Lumbar Region.json', d);
  console.log('lumbar OK');
}

// =====================================================================
// SHOULDER
// =====================================================================
function fixShoulder() {
  const d = load('Shoulder Region.json');
  const CLAVICLE = 'Clavicle Fracture';
  const IMPINGEMENT = 'Shoulder Impingement Syndrome';
  const SUBACUTE = 'Subacute tendinitis OR Painfularc syndrome';
  const CHRONIC = 'Chronic Tendinitis';
  const CUFF = 'Cuff Disruption';
  const CALCIFIC = 'CALCIFIC TENDINITIS';
  const BICEPS_TEND = 'Bicipital Tendinitis';
  const BICEPS_RUPT = 'Biceps Tendon Rupture';
  const HOURGLASS = 'Hourglass Biceps';
  const SLAP = 'SLAP Lesion';
  const ADHESIVE = 'Adhesive Capsulitis';
  const SUBLUX = 'RECURRENT SHOULDER SUBLUXATION';
  const RA = 'RHEUMATOID ARTHRITIS';
  const OA = 'OSTEOARTHRITIS';
  const collarboneOnly = {
    questionId: 'shoulder_q1', values: ['Collarbone area'],
  };

  // Bad references: tingling pointed at non-existent "nerve
  // involvement" (the clinician Spurling prompt already carries the
  // cervical-radiculitis branch), and the subluxation catching
  // question at a compound non-existent condition.
  setEff(d, 'shoulder_q4', 'Yes', { increase_likelihood: [] });
  setEff(d, 'shoulder_q4', 'No', { rule_out: [] });
  setEff(d, 'shoulder_q38', 'Yes', { increase_likelihood: [] });
  setEff(d, 'shoulder_q38', 'No', { rule_out: [] });

  // Clavicle Fracture: the doc's first condition was folded into
  // Initial Assessment, so a collarbone presentation could only fall
  // through to a tendinitis label. Give it its own condition right
  // after Initial Assessment, gated to collarbone-area pain, and
  // move the deformity question and clinician check into it.
  ensureCondition(d, CLAVICLE, 'Initial Assessment');
  moveQ(d, 'shoulder_clin_collarbone', CLAVICLE);
  moveQ(d, 'shoulder_q14', CLAVICLE, 'shoulder_clin_collarbone');
  const q14 = mustQ(d, 'shoulder_q14');
  q14.dependsOn = collarboneOnly;
  setEff(d, 'shoulder_q14', 'Yes', { optionColor: 'red' });
  redFlag(d, 'shoulder_q14', 'Yes', RF_DEFORMITY);
  addQ(d, CLAVICLE, {
    id: 'shoulder_clavicle_site',
    question: 'Is the pain worst directly over the collarbone?',
    dependsOn: collarboneOnly,
    answers: yesNo(RED),
  }, 'shoulder_q14');
  addQ(d, CLAVICLE, {
    id: 'shoulder_clavicle_lift',
    question: 'Is it painful or difficult to lift the arm on the affected side?',
    dependsOn: collarboneOnly,
    answers: yesNo(RED),
  }, 'shoulder_clavicle_site');
  // Location routing: shoulder pain rules out the collarbone
  // condition and vice versa (general block, so no super-override).
  setEff(d, 'shoulder_q1', 'Shoulder', { rule_out: [CLAVICLE] });
  setEff(d, 'shoulder_q1', 'Collarbone area', {
    rule_out: [IMPINGEMENT],
  });
  mustCond(d, CLAVICLE).recommended_tests = [
    'Radiographic confirmation: fracture is seen in the middle of the clavicle; check how far out of place the broken fragments are (displacement).',
  ];

  // Subacute tendinitis was a single-Yes diagnosis; the doc duration
  // bands were missing. Add duration (6 to under 12 weeks is the
  // subacute band) and the painful-arc pattern.
  addQ(d, SUBACUTE, {
    id: 'shoulder_q24_duration',
    question: 'For how long have you felt this present pain?',
    answers: [
      { value: 'Less than 6 weeks', effects: blankEffects() },
      { value: '6 to less than 12 weeks', effects: blankEffects(RED) },
      { value: '12 weeks or more', effects: blankEffects() },
    ],
  });
  // Duration first, then the existing settle-with-rest question.
  const sub = mustCond(d, SUBACUTE);
  sub.questions.sort((a, b) =>
    (a.id === 'shoulder_q24_duration' ? -1 : 0) -
    (b.id === 'shoulder_q24_duration' ? -1 : 0));
  addQ(d, SUBACUTE, {
    id: 'shoulder_q24_arc',
    question: 'Does the pain catch as you raise your arm out to the side, then ease as the arm gets higher?',
    answers: yesNo(RED),
  }, 'shoulder_q24');

  // Cuff Disruption: "over 45" was a red patient question and the
  // only other question was sprain history, so it confirmed on age +
  // history. Age becomes a signal; add the defining inability to
  // lift / hold the arm out to the side.
  dered(d, 'shoulder_q29');
  setEff(d, 'shoulder_q29', 'Yes', { increase_likelihood: [CUFF] });
  addQ(d, CUFF, {
    id: 'shoulder_q30_lift',
    question: 'Can you lift your arm out to the side and hold it up?',
    answers: [
      { value: 'Yes', effects: blankEffects() },
      { value: 'No', effects: blankEffects(RED) },
    ],
  }, 'shoulder_q30');
  addQ(d, CUFF, {
    id: 'shoulder_q30_weakness',
    question: 'Does the arm feel weak when you try to raise it?',
    answers: yesNo(RED),
  }, 'shoulder_q30_lift');

  // Missing doc conditions. Their text survived only inside the
  // Cuff (33 items) and Calcific (64 items) recommended_tests lists;
  // those lists are redistributed to the condition each test belongs
  // to, and each condition gets patient questions from the doc.
  ensureCondition(d, BICEPS_TEND, CALCIFIC);
  addQ(d, BICEPS_TEND, {
    id: 'shoulder_biceps_front_pain',
    question: 'Is the pain at the front of the shoulder?',
    answers: yesNo(RED),
  });
  addQ(d, BICEPS_TEND, {
    id: 'shoulder_biceps_lift_pain',
    question: 'Does lifting with your palm facing up make the front-of-shoulder pain worse?',
    answers: yesNo(RED),
  }, 'shoulder_biceps_front_pain');
  mustCond(d, BICEPS_TEND).recommended_tests = [
    'Speed Test: Place the arm in shoulder flexion, forearm supination and elbow extension; the examiner applies downward pressure. Positive if pain in the bicipital groove is reproduced.',
    'Yergason’s test: Forearm supinated, examiner applies resistance against supination. Positive if pain in the bicipital groove is reproduced.',
  ];

  ensureCondition(d, BICEPS_RUPT, BICEPS_TEND, {
    entry_criteria: [
      { type: 'age', description: 'Age (50 years and older)' },
    ],
  });
  addQ(d, BICEPS_RUPT, {
    id: 'shoulder_biceps_lump',
    question: 'Is there a prominent lump in the lower part of your upper arm?',
    answers: yesNo(RED),
  });
  addQ(d, BICEPS_RUPT, {
    id: 'shoulder_biceps_bruise',
    question: 'Did the upper arm become painful and bruised when this started?',
    answers: yesNo(RED),
  }, 'shoulder_biceps_lump');
  addQ(d, BICEPS_RUPT, {
    id: 'shoulder_biceps_clin_resist',
    question: 'Clinician: Ask the patient to lift or offer resistance to biceps contraction; record weakness or deformity.',
    category: 'special-test', clinicianOnly: true, patientVisible: false,
    answers: ['Weak or deformed', 'Normal', 'Not done']
      .map((value) => ({ value, effects: blankEffects() })),
  }, 'shoulder_biceps_bruise');
  mustCond(d, BICEPS_RUPT).recommended_tests = [
    'Ask the patient to lift or offer resistance to biceps contraction.',
  ];

  ensureCondition(d, HOURGLASS, BICEPS_RUPT);
  addQ(d, HOURGLASS, {
    id: 'shoulder_hourglass_buckle',
    question: 'Does the shoulder seem to catch or buckle when you raise your arm?',
    answers: yesNo(RED),
  });
  addQ(d, HOURGLASS, {
    id: 'shoulder_hourglass_pain',
    question: 'Do you feel pain when you raise the shoulder?',
    answers: yesNo(RED),
  }, 'shoulder_hourglass_buckle');
  addQ(d, HOURGLASS, {
    id: 'shoulder_hourglass_range',
    question: 'Can you raise the arm all the way to the end of its range?',
    answers: [
      { value: 'Yes', effects: blankEffects() },
      { value: 'No', effects: blankEffects(RED) },
    ],
  }, 'shoulder_hourglass_pain');

  ensureCondition(d, SLAP, HOURGLASS);
  addQ(d, SLAP, {
    id: 'shoulder_slap_fall',
    question: 'Did this start with a fall or injury onto an outstretched hand?',
    answers: yesNo(RED),
  });
  addQ(d, SLAP, {
    id: 'shoulder_slap_click',
    question: 'Do you feel a painful click when you lift your arm above shoulder height?',
    answers: yesNo(RED),
  }, 'shoulder_slap_fall');
  addQ(d, SLAP, {
    id: 'shoulder_slap_weakness',
    question: 'Does your arm feel weak during activities above shoulder height?',
    answers: yesNo(RED),
  }, 'shoulder_slap_click');
  mustCond(d, SLAP).recommended_tests = [
    'O’Brien’s test: Arm flexed to 90 degrees, elbow extended, adducted 10-15 degrees and maximally internally rotated; patient resists downward pressure, then repeats in supination. Positive if pain on the first manoeuvre is reduced or eliminated by the second.',
  ];

  ensureCondition(d, ADHESIVE, SLAP, {
    entry_criteria: [
      { type: 'age', description: 'Age (40 years and older)' },
    ],
  });
  addQ(d, ADHESIVE, {
    id: 'shoulder_adhesive_stiffness',
    question: 'Has stiffness in the shoulder been getting progressively worse?',
    answers: yesNo(RED),
  });
  addQ(d, ADHESIVE, {
    id: 'shoulder_adhesive_outward',
    question: 'Is it difficult to turn your shoulder outward or take your arm away from your body?',
    answers: yesNo(RED),
  }, 'shoulder_adhesive_stiffness');
  addQ(d, ADHESIVE, {
    id: 'shoulder_adhesive_inward',
    question: 'Is it difficult to turn your shoulder inward or move your arm across your body?',
    answers: yesNo(RED),
  }, 'shoulder_adhesive_outward');
  addQ(d, ADHESIVE, {
    id: 'shoulder_adhesive_night',
    question: 'Is the pain worse at night?',
    answers: yesNo({ increase_likelihood: [ADHESIVE] }),
  }, 'shoulder_adhesive_inward');
  addQ(d, ADHESIVE, {
    id: 'shoulder_adhesive_history',
    question: 'Have you had diabetes, Dupuytren’s contracture, high cholesterol, an overactive thyroid, heart disease, or a stroke?',
    patientVisible: true,
    answers: yesNo({ increase_likelihood: [ADHESIVE] }),
  }, 'shoulder_adhesive_night');
  mustCond(d, ADHESIVE).recommended_tests = [
    'Check if active and passive range of motion is full across the shoulder joint; both are limited in adhesive capsulitis.',
    'Rule out other causes of stiffness with imaging.',
  ];

  // Subluxation entry "18-25" never parsed; a hard under-25 gate
  // would also exclude older recurrent cases, so the inert criterion
  // (which only granted a likelihood bonus) is dropped.
  mustCond(d, SUBLUX).entry_criteria = [];

  // RA: doc "common in women" was dropped; tests were stranded in
  // the calcific list.
  mustCond(d, RA).entry_criteria = [
    { type: 'sex', description: 'Sex (Female)' },
  ];
  mustCond(d, RA).recommended_tests = [
    'Radiographic confirmation – check for periarticular erosions, subchondral sclerosis, and resorption.',
  ];

  // Osteoarthritis: "50-60 years" parsed as 60 only, gating in
  // roughly ages 57-63 and out 50-56 and 64+. Rewrite as 50 and
  // older. Add the missing doc night-pain question as a signal, and
  // point the restriction "No" at the now-real Adhesive Capsulitis
  // (doc: investigate adhesive capsulitis) instead of excluding a
  // non-existent compound name.
  mustCond(d, OA).entry_criteria = [
    { type: 'age', description: 'Age (50 years and older)' },
  ];
  addQ(d, OA, {
    id: 'shoulder_q47',
    question: 'Do you feel the pain more at night?',
    answers: yesNo({ increase_likelihood: [OA, ADHESIVE] }),
  }, 'shoulder_q46');
  setEff(d, 'shoulder_q48', 'No', {
    rule_out: [], increase_likelihood: [ADHESIVE],
  });
  mustCond(d, OA).recommended_tests = [
    'Radiographic confirmation – check for distortion of the joint, subchondral sclerosis, osteophyte formation, and narrowing of articular space.',
  ];

  // recommended_tests redistribution: impingement, subacute, chronic
  // and calcific lists were empty or held every later section.
  mustCond(d, IMPINGEMENT).recommended_tests = [
    'The painful arc: ask the patient to abduct the arm across range of motion actively; pain aggravated between 60-120 degrees and alleviated if the shoulder is laterally rotated on abduction indicates impingement.',
    'Neer Impingement Sign: Stabilise the scapula with one hand and raise the unaffected side to full flexion with abduction and internal rotation passively.',
    'Hawkins-Kennedy Test: Arm at 90 degrees elevation in the scapular plane and 90 degrees flexion; stabilise the upper arm and internally rotate with the other hand. Positive when pain is felt in the anterolateral aspect of the shoulder.',
    'Jobe’s test: Elevate arm in scapular plane, extend elbow, thumb points towards floor with arm internally rotated; patient holds position against downward pressure. Pain indicates supraspinatus irritation.',
    'Rule out acromioclavicular osteoarthritis, glenohumeral instability and SLAP lesions.',
  ];
  mustCond(d, SUBACUTE).recommended_tests = [
    'Palpate the anterior edge of the acromion with the arm in extension and flexion; pain present indicates subacute tendinitis.',
  ];
  mustCond(d, CHRONIC).recommended_tests = [
    'Check tenderness along the bicipital groove or on moving the biceps tendon; bicipital tendinitis can co-exist with other rotator cuff pathologies.',
  ];
  mustCond(d, CUFF).recommended_tests = [
    'Empty Can Test for supraspinatus: Abduct to 90 degrees, 30 degrees flexion and internal rotation; examiner applies downward pressure. Affected side weaker than unaffected suggests supraspinatus tear.',
    'Infraspinatus Test: Arms close to body, elbow flexed to 90 degrees of forward elevation in scapular plane; external rotation against resistance. Lack of power indicates infraspinatus weakness.',
    'Subscapularis (Belly Press Test): Hand on abdomen, elbow forward, press hand into abdomen. Elbow moving backwards suggests subscapularis tear.',
    'Lag Sign for external rotation: Lift arm slightly from body and hold in external rotation; hand recoiling to neutral suggests infraspinatus or supraspinatus tear.',
    'Drop Sign: Arm at 90 degrees abduction, elbow at right angle and arm maximally rotated; arm dropping suggests infraspinatus or posterior rotator cuff tear.',
    'Lift-Off Test (subscapularis): Hand on back at mid-lumbar spine, lift hand from back and hold; inability suggests subscapularis weakness.',
    'Check if the patient can complete full abduction of the arm; inability to initiate abduction suggests full tear, active abduction possible suggests partial tear.',
  ];
  mustCond(d, CALCIFIC).recommended_tests = [
    'Check X-ray to rule out asymptomatic calcification.',
  ];

  cleanBadRefs(d);
  save('Shoulder Region.json', d);
  console.log('shoulder OK');
}

fixCervical();
fixAnkle();
fixLumbar();
fixShoulder();
