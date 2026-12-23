const fs = require('fs');
const path = require('path');
const assert = require('assert');

const rulesDir = path.resolve('public/rules');
const load = (f) => JSON.parse(fs.readFileSync(path.join(rulesDir, f), 'utf8'));

console.log('Testing clinician tests integrity across rule files...\n');

// Condition rebuild structure: each region lists an Initial/General
// Assessment, standalone diagnosable conditions, and a clinician
// General Examination. Diagnosable conditions carry recommended_tests
// (names); wrist/elbow also carry a tests list of names. Procedures
// and positive implications live in clinical-tests-for-casefile.json.
function diagnosable(data) {
  return data.conditions.filter((c) => !c.is_general);
}
function checkRecommended(file, total, expectedCounts, min) {
  const data = load(file);
  assert.strictEqual(data.conditions.length, total,
    `${file} must have ${total} conditions, found ${data.conditions.length}`);
  const conds = diagnosable(data);
  assert.deepStrictEqual(conds.map((c) => c.name).sort(),
    Object.keys(expectedCounts).sort(), `${file} diagnosable conditions changed`);
  for (const cond of conds) {
    assert(Array.isArray(cond.recommended_tests),
      `${file} '${cond.name}' must have recommended_tests`);
    assert.strictEqual(cond.recommended_tests.length, expectedCounts[cond.name],
      `${file} '${cond.name}' recommended_tests count`);
    assert(cond.recommended_tests.length >= min,
      `${file} '${cond.name}' must have at least ${min} recommended tests`);
    for (const t of cond.recommended_tests)
      assert(typeof t === 'string' && t.trim(),
        `${file} '${cond.name}' has an empty recommended test name`);
    // Every diagnosable condition also has clinician-only examiner
    // questions in its block (patient never sees them).
    const clinQs = cond.questions.filter((q) => q.clinicianOnly);
    assert(clinQs.length >= 1 || cond.name === 'Deep Vein Thrombosis',
      `${file} '${cond.name}' has no clinician-only questions`);
    assert(clinQs.every((q) => q.patientVisible === false),
      `${file} '${cond.name}' clinician question visible to patient`);
  }
  console.log(`✓ ${file}: ${conds.length} diagnosable conditions with recommended tests + clinician questions.`);
  return data;
}

// 1. Knee: 16 conditions, 14 diagnosable (incl. DVT safety screen)
checkRecommended('Knee Region.json', 16, {
  'Patellofemoral Pain Syndrome': 7,
  'Meniscus Tears': 6,
  'Muscle Strains': 2,
  'Ligament Sprains': 8,
  'Knee Osteoarthritis': 6,
  'Patellar Dislocation / Subluxation': 5,
  'Knee Fractures': 9,
  'Iliotibial Band Syndrome': 6,
  'Patellar / Quadriceps Tendinopathy': 6,
  'Pes Anserine Bursitis': 5,
  'Osteochondritis Dissecans': 4,
  'Baker’s Cyst': 4,
  'Inflammatory / Septic Arthritis': 8,
  'Deep Vein Thrombosis': 3,
}, 2);

// 2. Hip: 8 conditions, 6 diagnosable
checkRecommended('Hip Region.json', 8, {
  'Hip Osteoarthritis': 5,
  'Greater Trochanteric Pain Syndrome': 4,
  'Femoroacetabular Impingement': 4,
  'Hip Labral Tear': 4,
  'Avascular Necrosis': 3,
  'Snapping Hip Syndrome': 3,
}, 3);

// 3. Wrist: 13 conditions, 11 diagnosable; tests list mirrors recommended
{
  const wrist = checkRecommended('Wrist Region.json', 13, {
    'Carpal Tunnel Syndrome': 3,
    "De Quervain's Tenosynovitis": 2,
    'Wrist Sprain': 1,
    'TFCC Injury': 2,
    'Ganglion Cyst': 1,
    'Scaphoid Fracture': 2,
    'Intersection Syndrome': 1,
    "Kienbock's Disease": 1,
    'Ulnar Nerve Entrapment at Wrist': 2,
    'Wrist Osteoarthritis': 1,
    'Inflammatory Arthritis': 2,
  }, 1);
  for (const cond of diagnosable(wrist)) {
    assert(Array.isArray(cond.tests), `Wrist '${cond.name}' must have tests`);
    assert.deepStrictEqual(cond.tests, cond.recommended_tests,
      `Wrist '${cond.name}' tests must mirror recommended_tests`);
  }
}

// 4. Elbow: 11 conditions, 9 diagnosable. Olecranon Bursitis has no
// named tests in the rebuilt data (pinned here so it cannot silently
// change); every other diagnosable condition has at least one.
{
  const elbow = load('Elbow Region.json');
  assert.strictEqual(elbow.conditions.length, 11, 'Elbow must have 11 conditions');
  const expected = {
    'Lateral Elbow Tendinopathy': 3,
    'Medial Epicondylitis': 2,
    'Ulnar Nerve Entrapment': 1,
    'Medial Ligament Injury': 1,
    'Avulsion of the Distal Biceps Tendon': 1,
    'Distal Biceps Tendinopathy': 1,
    'Olecranon Bursitis': 0,
    'Rheumatoid Arthritis': 2,
    'Osteoarthritis': 1,
  };
  const conds = diagnosable(elbow);
  assert.deepStrictEqual(conds.map((c) => c.name).sort(),
    Object.keys(expected).sort(), 'Elbow diagnosable conditions changed');
  for (const cond of conds) {
    assert(Array.isArray(cond.tests), `Elbow '${cond.name}' must have tests`);
    assert.strictEqual(cond.tests.length, expected[cond.name],
      `Elbow '${cond.name}' tests count`);
    assert.deepStrictEqual(cond.tests, cond.recommended_tests,
      `Elbow '${cond.name}' tests must mirror recommended_tests`);
    for (const t of cond.tests)
      assert(typeof t === 'string' && t.trim(), `Elbow '${cond.name}' empty test name`);
  }
  console.log('✓ Elbow Region.json: 9 diagnosable conditions with tests (Olecranon Bursitis: none named).');
}

// 5. clinical-tests-for-casefile.json: procedures/positive implications.
// Still the pre-rebuild 66-condition mapping (knee has 12 entries; the
// rebuilt Ligament Sprains condition is not in it yet).
const caseFileJson = load('clinical-tests-for-casefile.json');
assert(Array.isArray(caseFileJson.conditionTests),
  'clinical-tests-for-casefile.json must have conditionTests array');
assert.strictEqual(caseFileJson.conditionTests.length, 66,
  'casefile tests must map exactly 66 conditions');

const kneeCaseTests = caseFileJson.conditionTests.filter((c) => c.region === 'knee');
assert.strictEqual(kneeCaseTests.length, 12, '12 knee conditions must be in casefile tests');
for (const ct of kneeCaseTests) {
  assert(ct.recommendedTests.length >= 2,
    `Knee condition '${ct.condition}' in casefile must have >=2 tests`);
  assert(ct.procedures.length >= 2,
    `Knee condition '${ct.condition}' in casefile must have >=2 procedures`);
  for (const proc of ct.procedures) {
    assert(proc.testName, `Knee '${ct.condition}' procedure missing testName`);
    assert(proc.procedure, `Knee '${ct.condition}' ${proc.testName} missing procedure`);
    // positiveSign is present but empty in the current casefile data;
    // pin the field's presence without inventing content for it.
    assert('positiveSign' in proc,
      `Knee '${ct.condition}' ${proc.testName} missing positiveSign field`);
  }
}
console.log('✓ clinical-tests-for-casefile.json verified with all conditions and procedures.');

// 6. clinical-tests-mapping.json
const mappingJson = load('clinical-tests-mapping.json');
assert(Array.isArray(mappingJson.conditionMappings),
  'clinical-tests-mapping.json must have conditionMappings');
assert.strictEqual(mappingJson.conditionMappings.length, 66,
  'must have exactly 66 condition mappings');
assert(Array.isArray(mappingJson.questionResponseTests),
  'Must have questionResponseTests array');
assert(mappingJson.questionResponseTests.length > 500,
  'Must have detailed question-to-test mappings');
console.log(`✓ clinical-tests-mapping.json verified with ${mappingJson.conditionMappings.length} conditions and ${mappingJson.questionResponseTests.length} response mappings.`);

console.log('\nAll clinician tests integrity checks passed successfully!');
