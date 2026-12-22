/**
 * 22 Dec 2026 polish fixes (second live full-walk findings):
 * - Hip groin: OA + FAI blocks asked onset/describe/aggravates/rest/
 *   clicking/stiffness/radiate/night-pain twice. FAI duplicates removed,
 *   its aggravating options merged into the retained question, and the
 *   "Advanced OA" red-flag note rewritten in plain language.
 * - Knee: OA-block and trauma/fever-block questions already answered in
 *   the front-of-knee block are suppressed for front pain only (engine
 *   dependsOn exclude rule), grammar fixed (Do your pain, Is chills),
 *   RTA/prosthesis/immunosuppression/malaise in plain language.
 * - Lumbar: paraesthesia + weakness duplicates removed, follow-ups
 *   conditional on the parent Yes.
 * - Shoulder: clavicle -> collarbone, tingling/onset/nature/night-pain
 *   duplicates and repeated location question removed.
 * - Wrist: lump follow-ups only after lump/swelling Yes, night/radiate
 *   duplicates removed.
 * - Ankle: lowercase "when?" clarified and conditional on stiffness Yes.
 * Run: node scripts/apply-20261222-polish-fixes.js  (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');
const load = (f) => JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
const save = (f, d) =>
  fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
const allQs = (d) => d.conditions.flatMap((c) => c.questions);
const byId = (d) => Object.fromEntries(allQs(d).map((q) => [q.id, q]));
function deleteQuestions(d, ids) {
  const drop = new Set(ids);
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !drop.has(q.id));
}
const eff = () => ({
  rule_out: [], increase_likelihood: [], decrease_likelihood: [],
  next_questions: [], red_flag: false, red_flag_text: null, notes: null,
});

// Plain-language / grammar pass over patient-facing questions in a region.
function polishWording(d, rewrites = {}) {
  const m = byId(d);
  for (const [id, text] of Object.entries(rewrites))
    if (m[id]) m[id].question = text;
  // Engine hides questions containing parentheses unless patientVisible is
  // explicit; plain-language parentheticals must stay visible.
  for (const id of ['ankle_q12', 'ankle_q34', 'ankle_q44', 'hip_region_q13',
    'knee_region_q15', 'knee_region_q213', 'lumbar_q47', 'wrist_region_q50'])
    if (m[id]) m[id].patientVisible = true;
  for (const q of allQs(d)) {
    if (q.clinicianOnly || q.patientVisible === false) continue;
    q.question = q.question
      .replace(/\s+/g, ' ')
      .replace(/\s+\?/g, '?')
      .replace(/\?+$/g, '?')
      .replace(/\s*[–—-]\s*\?$/g, '?')
      .replace(/grinding or crackling or grinding/gi, 'grinding or crackling')
      .replace(/^is the is the /i, 'Is the ')
      .replace(/\(Cinema sign\)/gi, '(like sitting through a film)')
      .trim();
    q.question = q.question.charAt(0).toUpperCase() + q.question.slice(1);
    for (const a of q.answers) {
      if (a.value === 'no') a.value = 'No';
      if (a.effects?.red_flag_text)
        a.effects.red_flag_text = a.effects.red_flag_text.trim();
    }
  }
}

// ------------------------------------------------------------------- hip
{
  const f = 'Hip Region.json';
  const d = load(f);
  const m = byId(d);
  // Merge FAI aggravating options into retained OA question before deleting.
  if (m.hip_region_q5 && m.hip_region_q50) {
    const have = m.hip_region_q5.answers.map((a) => a.value);
    for (const a of m.hip_region_q50.answers)
      if (!have.includes(a.value) && a.value !== 'Walking')
        m.hip_region_q5.answers.push({ value: a.value, effects: eff() });
  }
  deleteQuestions(d, ['hip_region_q48', 'hip_region_q49', 'hip_region_q50',
    'hip_region_q51', 'hip_region_q52', 'hip_region_q53', 'hip_region_q54',
    'hip_region_q60']);
  const m2 = byId(d);
  if (m2.hip_region_q10) {
    for (const a of m2.hip_region_q10.answers) {
      if (a.effects?.red_flag_text?.includes('Advanced OA')) {
        a.effects.red_flag_text =
          'Pain that disturbs your sleep can be a warning sign. Please seek medical review.';
        a.effects.notes = 'Sleep disturbed by pain';
      }
    }
  }
  polishWording(d, {
    hip_region_q2: 'Have you recently had a fall or injury to the hip?',
    hip_region_q7: 'Do you have difficulty with daily activities, such as putting on shoes or socks?',
    hip_region_q8: 'Can you walk less far than you used to?',
    hip_region_q9: 'Do you feel grinding or crackling in the hip?',
    hip_region_q23: 'Are you unable to put weight on the leg?',
    hip_region_q25: 'Have you lost weight without trying?',
    hip_region_q26: 'Do you have a fever or feel generally unwell?',
    hip_region_q27: 'Is the pain getting rapidly worse without a clear cause?',
    hip_region_q28: 'Have you ever been treated for cancer?',
  });
  save(f, d);
}

// ------------------------------------------------------------------ knee
{
  const f = 'Knee Region.json';
  const d = load(f);
  const FRONT = 'Front of the knee (around the kneecap)';
  const notFront = { questionId: 'knee_region_q1', values: [FRONT], exclude: true };
  const m = byId(d);
  // OA-block duplicates of front-block questions: keep for other locations.
  for (const id of ['knee_region_q52', 'knee_region_q54', 'knee_region_q55',
    'knee_region_q57', 'knee_region_q58', 'knee_region_q59',
    'knee_region_q60', 'knee_region_q61']) {
    if (!m[id]) continue;
    const loc = Array.isArray(m[id].dependsOn) ? m[id].dependsOn[0] : m[id].dependsOn;
    m[id].dependsOn = [loc, notFront];
  }
  // Trauma/fever-block duplicates of front-block questions, same treatment.
  for (const id of ['knee_region_q39', 'knee_region_q40', 'knee_region_q42',
    'knee_region_q44', 'knee_region_q46', 'knee_region_q50',
    'knee_region_q51', 'knee_region_q68', 'knee_region_q73',
    'knee_region_q74', 'knee_region_q75', 'knee_region_q89',
    'knee_region_q93', 'knee_region_q205', 'knee_region_q209',
    'knee_region_q210', 'knee_region_q214', 'knee_region_q216',
    'knee_region_q217', 'knee_region_q224']) {
    if (!m[id]) continue;
    const gate = Array.isArray(m[id].dependsOn) ? m[id].dependsOn[0] : m[id].dependsOn;
    m[id].dependsOn = [gate, notFront];
  }
  polishWording(d, {
    knee_region_q4: 'What does the pain feel like?',
    knee_region_q5: 'What makes your pain worse?',
    knee_region_q6: 'Is your pain relieved by rest?',
    knee_region_q12: 'Have you injured this knee before, or has it felt unstable?',
    knee_region_q17: 'Is the pain hard to pinpoint with one finger?',
    knee_region_q41: 'Is your pain made worse by stretching or tightening the muscle?',
    knee_region_q45: 'How did the injury happen?',
    knee_region_q47: 'Did you hear a pop when the injury happened?',
    knee_region_q50: 'Does the knee feel unstable or give way?',
    knee_region_q51: 'Is there swelling or bruising?',
    knee_region_q53: 'Do you have morning stiffness lasting less than 30 minutes?',
    knee_region_q55: 'Do you hear grinding or crackling when the knee moves?',
    knee_region_q58: 'Does the knee feel unstable or give way?',
    knee_region_q59: 'Does sitting or resting for a long time make the pain worse?',
    knee_region_q68: 'Did you recently twist the knee or take a direct blow to it?',
    knee_region_q70: 'Did it go back into place on its own?',
    knee_region_q72: 'Does the knee feel unstable, or has this happened more than once?',
    knee_region_q85: 'Was there a recent fall, road traffic accident, or other high-impact injury?',
    knee_region_q86: 'Was there a direct blow to the front of the knee?',
    knee_region_q87: 'Were you immediately unable to put weight on the leg?',
    knee_region_q89: 'What does the pain feel like?',
    knee_region_q91: 'Are you unable to lift the leg while keeping it straight?',
    knee_region_q92: 'Does the pain stop you from walking?',
    knee_region_q93: 'Does the knee feel unstable after the injury?',
    knee_region_q94: 'Did you hear a snap or crack when the injury happened?',
    knee_region_q99: 'Is there bruising around the knee or upper leg?',
    knee_region_q205: 'How did the pain begin?',
    knee_region_q207: 'Are you able to put weight on the leg?',
    knee_region_q208: 'Have you recently had an infection, such as a skin, urine or chest infection?',
    knee_region_q211: 'Have you recently had knee surgery, an injection, or an artificial knee joint?',
    knee_region_q212: 'Do you have diabetes, HIV, or a weakened immune system?',
    knee_region_q213: 'Do you have rheumatoid arthritis or osteoarthritis (wear-and-tear arthritis)?',
    knee_region_q214: 'Have you recently injured the knee or had an open wound near it?',
    knee_region_q215: 'Do you have chills or feel generally unwell?',
    knee_region_q224: 'Do you have a fever above 38°C?',
    knee_region_q125: 'Does the pain increase with higher load, such as a deep squat or higher jump?',
    knee_region_q129: 'Is there a history of repetitive sports, such as basketball, volleyball, or running?',
  });
  save(f, d);
}

// ---------------------------------------------------------------- lumbar
{
  const f = 'Lumbar Region.json';
  const d = load(f);
  // q13 paraesthesia duplicates q6 numbness/tingling; q15 weakness duplicates q7.
  deleteQuestions(d, ['lumbar_q13', 'lumbar_q15']);
  const m = byId(d);
  if (m.lumbar_q21)
    m.lumbar_q21.dependsOn = { questionId: 'lumbar_q6', values: ['Yes'] };
  if (m.lumbar_q30)
    m.lumbar_q30.dependsOn = { questionId: 'lumbar_q29', values: ['Yes'] };
  if (m.lumbar_q50)
    m.lumbar_q50.dependsOn = { questionId: 'lumbar_q49', values: ['Yes'] };
  polishWording(d, {
    lumbar_q6: 'Do you have numbness, tingling, or pins and needles in your legs or feet?',
    lumbar_q10: 'Do you have difficulty controlling your bladder or bowels?',
    lumbar_q12: 'Have you lost weight recently without trying?',
    lumbar_q14: 'Does your work or daily routine involve awkward postures?',
    lumbar_q16: 'Is the pain worse when you bend, twist, or cough?',
    lumbar_q17: 'Do you have pain when you rise onto your toes?',
    lumbar_q18: 'Have you recently had back surgery or an injection?',
    lumbar_q19: 'Is the pain worse with prolonged walking, standing, or straightening your back?',
    lumbar_q20: 'Does pain spread to your buttocks, thighs, or legs after walking a certain distance?',
    lumbar_q21: 'Is the numbness felt over the whole leg?',
    lumbar_q22: 'Is the pain relieved by bending forward?',
    lumbar_q24: 'Have you had difficulty getting or keeping an erection?',
    lumbar_q26: 'Did the pain start immediately after heavy lifting?',
    lumbar_q27: 'Does your work or daily routine involve long sitting, bending sideways, or twisting?',
    lumbar_q28: 'Do your symptoms feel better lying on your back with your hips and knees bent?',
    lumbar_q29: 'Does the pain spread to your buttock or leg?',
    lumbar_q30: 'Does this pain get worse with sitting and better with standing?',
    lumbar_q32: 'Have you ever had a tumour, or an injury to your lower back?',
    lumbar_q35: 'Have you recently had lower-back surgery?',
    lumbar_q36: 'Do you have difficulty starting to urinate, or feel unable to empty your bladder completely?',
    lumbar_q37: 'Do you leak stool, or have constipation?',
    lumbar_q38: 'Have you noticed reduced sexual sensation?',
    lumbar_q39: 'Does anyone in your family have ankylosing spondylitis or another autoimmune disease?',
    lumbar_q42: 'Do you have pain and stiffness in your hips or buttocks?',
    lumbar_q44: 'Do you have pain and stiffness in your neck or upper back?',
    lumbar_q45: 'Do you feel tired, sleep poorly, or generally unwell?',
    lumbar_q46: 'Do you have chest pain or discomfort, especially when breathing deeply?',
    lumbar_q47: 'Do you have red, scaly, itchy patches on your skin (psoriasis)?',
    lumbar_q48: 'Has your posture changed, such as stooping or hunching forward?',
    lumbar_q49: 'Have you had eye redness, inflammation, or sensitivity to light?',
  });
  save(f, d);
}

// -------------------------------------------------------------- shoulder
{
  const f = 'Shoulder Region.json';
  const d = load(f);
  // q15 repeated location, q16 tingling (=q4), q18/q32 onset (=q3),
  // q31 pain nature (=q17), q47 night pain (=q33_night_pain).
  deleteQuestions(d, ['shoulder_q15', 'shoulder_q16', 'shoulder_q18',
    'shoulder_q31', 'shoulder_q32', 'shoulder_q47']);
  const m = byId(d);
  if (m.shoulder_q50)
    m.shoulder_q50.dependsOn = { questionId: 'shoulder_q49', values: ['Yes'] };
  polishWording(d, {
    shoulder_q2: 'Have you recently fallen or injured the shoulder area?',
    shoulder_q4: 'Do you have tingling or unusual sensations?',
    shoulder_q5: 'Is there swelling around the shoulder?',
    shoulder_q6: 'Have you noticed any unusual movement around the shoulder?',
    shoulder_q7: 'What makes the pain worse?',
    shoulder_q12: 'Is there bruising and swelling?',
    shoulder_q14: 'Is there a bump or obvious deformity around the collarbone?',
    shoulder_q17: 'What does the pain feel like?',
    shoulder_q19: 'What currently makes the pain worse?',
    shoulder_q21: 'Does your work or daily routine involve repetitive shoulder movement?',
    shoulder_q22: 'When is the pain felt?',
    shoulder_q23: 'Do you feel weakness when moving your shoulder?',
    shoulder_q24: 'Does the pain settle significantly when you avoid the activity that caused it?',
    shoulder_q26: 'Have you had shoulder pain after repetitive use before?',
    shoulder_q27: 'Does the pain reduce with rest or anti-inflammatory medicine?',
    shoulder_q29: 'Are you over 45 years old?',
    shoulder_q30: 'Have you previously sprained the shoulder or had it jerked suddenly?',
    shoulder_q33: 'Did the pain increase sharply within a few hours?',
    shoulder_q34: 'Can you move the shoulder joint?',
    shoulder_q36: 'Has your shoulder dislocated before?',
    shoulder_q37: 'Did the first episode happen when your raised arm was pulled backwards?',
    shoulder_q38: 'Do you get a catching feeling, followed by numbness or weakness, during overhead movements?',
    shoulder_q39: 'Do you have rheumatoid arthritis?',
    shoulder_q43: 'Is there swelling at the front and top of the shoulder?',
    shoulder_q44: 'Is there swelling in the armpit?',
    shoulder_q45: 'Are you finding self-care harder, such as styling your hair, dressing, or shaving?',
    shoulder_q46: 'Have you previously had a shoulder injury, dislocation, or painful arc syndrome?',
    shoulder_q48: 'Is shoulder movement restricted in all directions?',
    shoulder_q50: 'Does the stiffness ease within 30 minutes of waking?',
  });
  const m2 = byId(d);
  if (m2.shoulder_q38)
    m2.shoulder_q38.answers = m2.shoulder_q38.answers.filter(
      (a) => !/special tests/i.test(a.value));
  save(f, d);
}

// ----------------------------------------------------------------- wrist
{
  const f = 'Wrist Region.json';
  const d = load(f);
  // q4 night symptoms duplicates wrist_night_q; q8 radiate duplicates
  // the forearm/arm split questions.
  deleteQuestions(d, ['wrist_region_q4', 'wrist_region_q8']);
  const m = byId(d);
  // Lump follow-ups only when a lump/swelling was reported.
  for (const id of ['wrist_region_q43', 'wrist_region_q44', 'wrist_region_q45',
    'wrist_region_q46', 'wrist_region_q50', 'wrist_region_q51']) {
    if (!m[id]) continue;
    const loc = Array.isArray(m[id].dependsOn) ? m[id].dependsOn[0] : m[id].dependsOn;
    m[id].dependsOn = [loc, { questionId: 'wrist_region_q42', values: ['Yes'] }];
  }
  polishWording(d, {
    wrist_region_q7: 'Do you have weakness in your grip or thumb?',
    wrist_region_q12: 'Is the weakness severe or getting worse?',
    wrist_region_q13: 'Do the symptoms involve the whole arm?',
    wrist_region_q42: 'Is there a lump or swelling on your wrist?',
    wrist_region_q43: 'How did the lump or swelling begin?',
    wrist_region_q44: 'Does the size of the lump change?',
    wrist_region_q45: 'What makes the lump or wrist pain worse?',
    wrist_region_q46: 'Was there an injury before the lump appeared?',
    wrist_region_q50: 'Is the lump hard and fixed in place (it does not move)?',
    wrist_region_q51: 'Is the lump growing quickly?',
  });
  save(f, d);
}

// ----------------------------------------------------------------- ankle
{
  const f = 'Ankle Region.json';
  const d = load(f);
  const m = byId(d);
  if (m.ankle_q4)
    m.ankle_q4.dependsOn = { questionId: 'ankle_q3', values: ['Yes'] };
  if (m.ankle_q33)
    m.ankle_q33.dependsOn = { questionId: 'ankle_q32', values: ['Yes'] };
  polishWording(d, {
    ankle_q2: 'When do you feel the pain?',
    ankle_q3: 'Do you have stiffness in the ankle joint?',
    ankle_q4: 'When is the stiffness worst?',
    ankle_q7: 'Is there swelling, redness, or warmth around the heel?',
    ankle_q8: 'Do you have pain when pushing off while walking?',
    ankle_q9: 'Does the pain reduce with rest or anti-inflammatory medicine?',
    ankle_q12: 'Have you had tendinitis (tendon inflammation) before?',
    ankle_q13: 'Did you hear a ripping or popping sensation when the pain started?',
    ankle_q15: 'Have you used steroid injections or creams on the area before?',
    ankle_q17: 'Where do you feel the pain?',
    ankle_q19: 'Is this worse in cold weather?',
    ankle_q23: 'Did the pain begin suddenly or gradually?',
    ankle_q27: 'Did you stumble on stairs, a pothole, or the pavement before the pain began?',
    ankle_q28: 'Did your ankle twist or wrench?',
    ankle_q29: 'Can you walk and put weight on the affected foot?',
    ankle_q30: 'Is the bruising faint, and did it appear slowly?',
    ankle_q31: 'Do you feel severe pain when you try to turn the foot inward?',
    ankle_q32: 'Have you sprained this ankle before?',
    ankle_q33: 'Does your ankle give way or feel unstable on uneven ground?',
    ankle_q34: 'Have you broken the fibula (the thinner shin bone) before?',
    ankle_q35: 'Did an injury twist your ankle?',
    ankle_q36: 'Do you feel pain at the front of your ankle?',
    ankle_q39: 'Did you fall before the injury?',
    ankle_q40: 'Did your ankle twist inward during the injury?',
    ankle_q41: 'Did you fall while your foot stayed planted and your body fell forward?',
    ankle_q42: 'Is there an obvious deformity in the ankle?',
    ankle_q43: 'Since the pain began, can you stand and put weight on the foot?',
    ankle_q46: 'Were you involved in a road traffic accident?',
    ankle_q48: 'Is the tissue around the heel thick and sore to press?',
    ankle_q50: 'Can you turn your foot inward and outward?',
    ankle_q52: 'Is the bruising and swelling extensive?',
    ankle_q53: 'Is feeling reduced in the foot?',
  });
  save(f, d);
}

console.log('polish fixes applied');
