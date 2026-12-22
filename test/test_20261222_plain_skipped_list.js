/**
 * 22 Dec 2026: patient summary skipped-checks list is plain wording.
 * Raw clinician questions carry clinical terms and must never be shown
 * to patients; the summary shows grouped plain labels instead.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer,
  collectSkippedClinicianTests, getAssessmentSummary, plainSkippedTestLabel,
} = require('../src/lib/branching-assessment-engine');

const load = (f) => JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'rules', f), 'utf8'));
const allQs = (f) => load(f).conditions.flatMap((c) => c.questions);

const CLINICAL = /effusion|palpat|tenderness|malleolus|epicondyle|provocative|observation|myotome|dermatome|qvas|rom\b|range of motion|atrophy|avascular|malunited|spurling|myelopathy|stenosis|radiculitis|crepitus|osteophyte|popliteal|pes anserinus|iliotibial|quadriceps|patella|patellar|ligament|flexion|extension|pronation|supination|abduction|adduction|dorsiflex|plantarflex|inversion|eversion|antecubital|thenar|styloid|snuffbox|lunate|transillumination|antalgic|trendelenburg|gluteal|iliopsoas|trochanter|acromion|bicipital|tendinitis|valgus|maudsley|cozen|clinician:/i;

const FILES = ['Ankle Region.json', 'Cervical Region.json', 'Elbow Region.json',
  'Hip Region.json', 'Knee Region.json', 'Lumbar Region.json',
  'Shoulder Region.json', 'Wrist Region.json'];

// Every clinician-only question in every region maps to a plain label.
for (const f of FILES) {
  const clin = allQs(f).filter((q) => q.clinicianOnly);
  assert(clin.length > 0, `${f} no clinician questions`);
  for (const q of clin) {
    const label = plainSkippedTestLabel(q);
    assert(label && label.length > 3, `${f} ${q.id} empty label`);
    assert(!CLINICAL.test(label), `${f} ${q.id} clinical label: ${label}`);
  }
  console.log(f, clin.length, 'clinician checks -> plain labels OK');
}

// Patient walks: skipped list labels plain, short, confidence note plain.
for (const f of FILES) {
  let state = initializeEngine(load(f), { age: 45, sex: 'male' }, { role: 'patient' });
  for (let i = 0; i < 600; i++) {
    const q = getCurrentQuestion(state);
    if (!q || state.isComplete) break;
    state = processAnswer(state, q.id, q.answers[0].value);
    if (state.pendingRedFlag) state = { ...state, pendingRedFlag: null };
  }
  assert(state.isComplete, `${f} patient walk incomplete`);
  const skipped = collectSkippedClinicianTests(state);
  const labels = [...new Set(skipped.map((t) => t.patientLabel))];
  assert(labels.every((l) => l && !CLINICAL.test(l)),
    `${f} clinical skipped label: ${labels.join(' | ')}`);
  assert(labels.length <= 8, `${f} skipped list too long: ${labels.length}`);
  const summary = getAssessmentSummary(state);
  if (skipped.length > 0) {
    assert(summary.confidenceNote && !CLINICAL.test(summary.confidenceNote),
      `${f} clinical confidence note`);
  }
  console.log(f, 'skipped', skipped.length, '-> labels:', labels.join('; ') || '(none)');
}

// Summary UI renders patientLabel, never the raw clinician question.
const ui = fs.readFileSync(path.join(__dirname, '..',
  'src/app/(dashboard)/(patient)/patient/assessment/components/AssessmentSummary.js'), 'utf8');
assert(ui.includes('patientLabel'), 'summary UI does not use patientLabel');
assert(!/skippedClinicianTests\.map\(\(t\) => t\.question\)/.test(ui),
  'summary UI still joins raw clinician questions');
assert(!ui.includes('Clinician tests not done'), 'old clinical heading remains');

console.log('ALL 20261222 PLAIN SKIPPED-LIST TESTS PASS');
