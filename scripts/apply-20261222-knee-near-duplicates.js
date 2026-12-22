/**
 * 22 Dec 2026 knee near-duplicate fixes.
 *
 * The front-of-knee trauma+fever walk was 55 questions because the
 * front, muscle, OA, patellar-dislocation, fracture and septic blocks
 * re-ask near-identical things (prolonged sitting, rest relief, night
 * pain, kneecap out of place, instability, locking, pop/snap, walking).
 * Other locations were worse (inner 82, outer/deep 80, below 71).
 *
 * Approach: keep the first asking, suppress the later equivalent only
 * on paths where the earlier question was actually answered. That uses
 * dependsOn exclude rules listing every answer of the earlier question;
 * an exclude rule whose parent was never asked now passes (engine), so
 * the later question still appears on paths that never saw the earlier
 * one. Same-block exact repeats are deleted, with wording merged into
 * the retained question. No scoring/likelihood effects are invented;
 * retained questions keep their existing effects.
 *
 * Run: node scripts/apply-20261222-knee-near-duplicates.js (idempotent)
 */
const fs = require('fs');
const path = require('path');
const RULES = path.join(__dirname, '..', 'public', 'rules');
const f = 'Knee Region.json';
const d = JSON.parse(fs.readFileSync(path.join(RULES, f), 'utf8'));
const allQs = () => d.conditions.flatMap((c) => c.questions);
const byId = () => Object.fromEntries(allQs().map((q) => [q.id, q]));
const FRONT = 'Front of the knee (around the kneecap)';
const notFront = { questionId: 'knee_region_q1', values: [FRONT], exclude: true };

function addRules(id, rules) {
  const q = byId()[id];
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
// Suppress `id` when `parentId` was answered at all (any option).
function suppressIfAsked(id, parentId) {
  const parent = byId()[parentId];
  if (!parent) return;
  addRules(id, [{
    questionId: parentId,
    values: parent.answers.map((a) => a.value),
    exclude: true,
  }]);
}
// Suppress `id` when `parentId` was answered with one of `values`.
function suppressIf(id, parentId, values) {
  addRules(id, [{ questionId: parentId, values, exclude: true }]);
}
function deleteQuestions(ids) {
  const drop = new Set(ids);
  for (const c of d.conditions)
    c.questions = c.questions.filter((q) => !drop.has(q.id));
}

// --- Wording merges into retained questions, grammar in below-kneecap block
{
  const m = byId();
  if (m.knee_region_q47)
    m.knee_region_q47.question =
      'Did you hear a pop, snap or crack when the injury happened?';
  if (m.knee_region_q10)
    m.knee_region_q10.question =
      'Do you have pain at night, or is your sleep affected by pain?';
  if (m.knee_region_q121)
    m.knee_region_q121.question =
      'Does your activity involve jumping, sprinting, or frequent knee loading?';
  if (m.knee_region_q130)
    m.knee_region_q130.question = 'Does the pain improve after warm-up activity?';
}

// --- Front block already asked these: suppress later equivalents for
// front pain only (q15 sitting bent, q6 rest relief, q10 night/sleep,
// q21 kneecap out, q20 instability, q19 locking).
for (const id of ['knee_region_q24', 'knee_region_q25', 'knee_region_q56',
  'knee_region_q69', 'knee_region_q72', 'knee_region_q76'])
  addRules(id, [notFront]);

// --- Conditional follow-ups / already-established facts
suppressIf('knee_region_q70', 'knee_region_q21', ['No']); // went back in: only if it came out
suppressIf('knee_region_q86', 'knee_region_q45', ['Direct blow / contact']);
suppressIf('knee_region_q92', 'knee_region_q87', ['Yes']); // stops walking vs unable to bear weight
suppressIf('knee_region_q150', 'knee_region_q68', ['Yes']); // direct trauma inner knee
suppressIf('knee_region_q214', 'knee_region_q2', ['Yes']); // recent injury already established

// --- Later block re-asks an earlier location-block question:
// suppress only where the earlier one was asked.
const pairs = [
  // onset
  ['knee_region_q39', 'knee_region_q31'],
  ['knee_region_q123', 'knee_region_q39'],
  ['knee_region_q139', 'knee_region_q31'],
  ['knee_region_q163', 'knee_region_q31'],
  ['knee_region_q187', 'knee_region_q39'],
  ['knee_region_q205', 'knee_region_q3'],
  ['knee_region_q205', 'knee_region_q31'],
  ['knee_region_q205', 'knee_region_q39'],
  ['knee_region_q205', 'knee_region_q123'],
  ['knee_region_q205', 'knee_region_q187'],
  // aggravated by activity
  ['knee_region_q52', 'knee_region_q33'],
  ['knee_region_q75', 'knee_region_q33'],
  ['knee_region_q75', 'knee_region_q52'],
  ['knee_region_q166', 'knee_region_q33'],
  ['knee_region_q166', 'knee_region_q52'],
  ['knee_region_q60', 'knee_region_q33'],
  // relieved by rest
  ['knee_region_q54', 'knee_region_q42'],
  ['knee_region_q126', 'knee_region_q54'],
  ['knee_region_q126', 'knee_region_q42'],
  ['knee_region_q144', 'knee_region_q54'],
  ['knee_region_q144', 'knee_region_q42'],
  ['knee_region_q167', 'knee_region_q54'],
  ['knee_region_q167', 'knee_region_q42'],
  ['knee_region_q106', 'knee_region_q54'],
  ['knee_region_q106', 'knee_region_q42'],
  // instability / giving way
  ['knee_region_q50', 'knee_region_q35'],
  ['knee_region_q58', 'knee_region_q35'],
  ['knee_region_q58', 'knee_region_q50'],
  ['knee_region_q72', 'knee_region_q35'],
  ['knee_region_q172', 'knee_region_q35'],
  ['knee_region_q172', 'knee_region_q58'],
  // locking / catching / clicking
  ['knee_region_q76', 'knee_region_q32'],
  ['knee_region_q169', 'knee_region_q32'],
  ['knee_region_q169', 'knee_region_q76'],
  ['knee_region_q171', 'knee_region_q32'],
  ['knee_region_q170', 'knee_region_q55'],
  // previous injury / surgery, twisting mechanism
  ['knee_region_q61', 'knee_region_q36'],
  ['knee_region_q68', 'knee_region_q29'],
  // night pain / sleep
  ['knee_region_q73', 'knee_region_q10'],
  ['knee_region_q151', 'knee_region_q56'],
  ['knee_region_q216', 'knee_region_q10'],
  ['knee_region_q216', 'knee_region_q56'],
  ['knee_region_q216', 'knee_region_q151'],
  // pain nature, stiffness, warmth
  ['knee_region_q89', 'knee_region_q40'],
  ['knee_region_q173', 'knee_region_q53'],
  ['knee_region_q218', 'knee_region_q180'],
];
for (const [id, parent] of pairs) suppressIfAsked(id, parent);

// --- Same-block exact repeats, deleted (retained question in brackets):
// q46 onset [q39], q51 swelling/bruising [q44], q94 snap/crack [q47
// merged], q209 fever history [general fever gate], q210 joint
// swelling history [q217 present], q132 squatting pain [q124 loading],
// q133 deeper squat [q125 higher load].
deleteQuestions(['knee_region_q46', 'knee_region_q51', 'knee_region_q94',
  'knee_region_q209', 'knee_region_q210', 'knee_region_q132',
  'knee_region_q133']);

fs.writeFileSync(path.join(RULES, f), JSON.stringify(d, null, 2) + '\n');
console.log('knee near-duplicate fixes applied');
