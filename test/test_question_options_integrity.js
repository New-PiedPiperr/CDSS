const fs = require('fs');
const path = require('path');
const assert = require('assert');

const rulesDir = path.resolve('public/rules');
const files = fs.readdirSync(rulesDir).filter(f => f.endsWith('.json') && !f.includes('mapping') && !f.includes('casefile') && f !== 'index.json');

function getOptValue(opt) {
  if (typeof opt === 'string') return opt;
  if (opt && typeof opt === 'object') return opt.value || opt.text || '';
  return String(opt || '');
}

console.log('Testing question options integrity across', files.length, 'rule files...');

for (const file of files) {
  const fullPath = path.join(rulesDir, file);
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));

  const seenIds = new Set();
  for (const cond of data.conditions || []) {
    for (const q of cond.questions || []) {
      // Rebuilt rule files store options under `answers`, not `options`.
      const opts = (q.answers || q.options || []).map(getOptValue);
      assert(q.id && !seenIds.has(q.id), `[${file}] duplicate/missing question id ${q.id}`);
      seenIds.add(q.id);
      assert(opts.length >= 2, `[${file}] ${q.id} has <2 options`);
      assert.strictEqual(new Set(opts).size, opts.length,
        `[${file}] ${q.id} duplicate options: ${JSON.stringify(opts)}`);

      // Check for duplicate Yes/No in options
      const yesCount = opts.filter(o => o.trim().toLowerCase() === 'yes').length;
      const noCount = opts.filter(o => o.trim().toLowerCase() === 'no').length;
      assert(yesCount <= 1, `[${file}] ${q.id} has multiple Yes options: ${JSON.stringify(opts)}`);
      assert(noCount <= 1, `[${file}] ${q.id} has multiple No options: ${JSON.stringify(opts)}`);

      // Check for embedded questions
      const hasEmbeddedQ = opts.some(o => o.includes('?') || o.startsWith('Any previous') || o.startsWith('Where is your'));
      assert(!hasEmbeddedQ, `[${file}] ${q.id} has embedded question in options: ${JSON.stringify(opts)}`);

      // Check for clinical test instructions in options
      const hasClinicalTest = opts.some(o => 
        o.toLowerCase().includes('patient lies') ||
        o.toLowerCase().includes('patient is supine') ||
        o.toLowerCase().includes('procedure:') ||
        o.toLowerCase().includes('sign is positive') ||
        o.toLowerCase().includes('positive sign =') ||
        o.toLowerCase().includes('how to perform:')
      );
      assert(!hasClinicalTest, `[${file}] ${q.id} has test instructions in options: ${JSON.stringify(opts)}`);
    }
  }
}

// Specific assertions for Knee Region (condition-rebuild ids: questions
// are numbered inside standalone condition blocks, e.g. Meniscus Tears
// is knee_region_q29-q38; the old knee_mentea_*/knee_patdissub_* ids
// no longer exist).
const knee = JSON.parse(fs.readFileSync(path.join(rulesDir, 'Knee Region.json'), 'utf8'));
assert.strictEqual(knee.conditions.length, 15, 'Knee must have 15 conditions');
const kneeQuestions = {};
const kneeConditionOf = {};
for (const cond of knee.conditions || []) {
  for (const q of cond.questions || []) {
    kneeQuestions[q.id] = q;
    kneeConditionOf[q.id] = cond.name;
  }
}
assert.strictEqual(Object.keys(kneeQuestions).length, 230,
  'Knee must have 230 questions');
for (const oldId of ['knee_patdissub_q7', 'knee_mentea_q4', 'knee_musstr_q6',
  'knee_patten_q6'])
  assert(!kneeQuestions[oldId], `${oldId} is a pre-rebuild id and must be gone`);

function expectOptions(id, condition, expected) {
  assert(kneeQuestions[id], `${id} must exist`);
  assert.strictEqual(kneeConditionOf[id], condition, `${id} condition`);
  assert.deepStrictEqual(
    (kneeQuestions[id].answers || []).map(getOptValue), expected,
    `${id} options`);
}

// 1. Patellar Dislocation / Subluxation: plain Yes/No, no diagnosis
// annotations leaked into patient options.
expectOptions('knee_region_q69', 'Patellar Dislocation / Subluxation', ['Yes', 'No']);
expectOptions('knee_region_q75', 'Patellar Dislocation / Subluxation', ['Yes', 'No']);

// 2. Meniscus Tears, including the sounds split and clinician tail.
expectOptions('knee_region_q32', 'Meniscus Tears', ['Yes', 'No']);
expectOptions('knee_region_q32_sounds', 'Meniscus Tears',
  ['Popping, clicking, snapping', 'None']);
for (const id of ['knee_region_q34', 'knee_region_q35', 'knee_region_q36',
  'knee_region_q37'])
  expectOptions(id, 'Meniscus Tears', ['Yes', 'No']);
expectOptions('knee_region_q38', 'Meniscus Tears',
  ['Bending or straightening block', 'Full range']);
assert(kneeQuestions['knee_region_q37'].clinicianOnly &&
  kneeQuestions['knee_region_q38'].clinicianOnly,
  'meniscus examiner questions must be clinician-only');

// 3. Muscle Strains rest/tenderness pair.
expectOptions('knee_region_q42', 'Muscle Strains', ['Yes', 'No']);
expectOptions('knee_region_q43', 'Muscle Strains', ['Yes', 'No']);
assert(kneeQuestions['knee_region_q43'].clinicianOnly,
  'muscle tenderness examiner question must be clinician-only');

// 4. Patellar / Quadriceps Tendinopathy relief/rest/decline trio.
expectOptions('knee_region_q126', 'Patellar / Quadriceps Tendinopathy', ['Yes', 'No']);
expectOptions('knee_region_q126_rest', 'Patellar / Quadriceps Tendinopathy',
  ['No pain at rest', 'Pain at rest']);
expectOptions('knee_region_q127', 'Patellar / Quadriceps Tendinopathy', ['Yes', 'No']);

console.log('All question options integrity checks passed successfully!');
