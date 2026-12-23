const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeEngine, getCurrentQuestion, processAnswer, completeAssessment,
  getAssessmentSummary, collectSkippedClinicianTests,
} = require('../src/lib/branching-assessment-engine');
const root = path.join(__dirname, '..');
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'public/rules', name), 'utf8'));

function walk(file, chooser, biodata = { age: 45, sex: 'male' }, role = 'patient') {
  let state = initializeEngine(load(file), biodata, { role });
  const seen = [];
  for (let i = 0; i < 300 && !state.isComplete; i++) {
    const q = getCurrentQuestion(state);
    if (!q) break;
    seen.push(q);
    const answer = chooser(q, state);
    assert(answer != null, `${file} no answer for ${q.id}`);
    state = processAnswer(state, q.id, answer);
  }
  return { state, seen, done: completeAssessment(state) };
}
const red = (q) => q.answers.find((a) => a.effects.optionColor === 'red')?.value;
const nonRed = (q) => q.answers.find((a) => a.effects.optionColor !== 'red')?.value;
const byId = (map, fallback) => (q) => map[q.id] ?? fallback(q);

// --- Cervical: document-true herniation diagnoses, myelopathy probe listed.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck', cervical_q2: 'Sudden',
    cervical_q4: 'Yes', cervical_q5: 'Bending your neck forward',
    cervical_q6: 'Tilting your head back', cervical_q7: 'Yes',
    cervical_q8: 'Yes', cervical_q9: 'Yes', cervical_q10: 'No',
    cervical_q11: 'No', cervical_q12: 'No', cervical_q13: 'Yes',
    cervical_q14: 'Yes',
  };
  const { state, seen } = walk('Cervical Region.json', byId(answers, red), { age: 35, sex: 'male' });
  assert.strictEqual(state.temporaryDiagnosis, 'Cervical Disc Herniation');
  assert(!seen.some((q) => q.clinicianOnly), 'cervical clinician leak');
  assert(collectSkippedClinicianTests(state).some((t) => t.id === 'cervical_clin_myelopathy'));
}
// Cervical spondylosis via carry-over duplicates.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck and arm', cervical_q16: 'Gradual',
    cervical_q18: 'Yes', cervical_q19: 'Tilting your head back',
    cervical_q20: 'Bending your neck forward', cervical_q21: 'No',
    cervical_q22: 'Yes', cervical_q23: 'No', cervical_q24: 'Yes',
    cervical_q25: 'No', cervical_q26: 'Yes', cervical_q27: 'Yes',
    cervical_q28: 'Yes', cervical_q29: 'Yes',
    // herniation twins if asked first
    cervical_q2: 'Gradual', cervical_q4: 'Yes',
    cervical_q5: 'Tilting your head back', cervical_q6: 'Bending your neck forward',
    cervical_q7: 'No', cervical_q9: 'No', cervical_q10: 'No',
    cervical_q11: 'Yes', cervical_q12: 'Yes', cervical_q13: 'Yes',
  };
  const { state } = walk('Cervical Region.json', byId(answers, red), { age: 55, sex: 'female' });
  assert.strictEqual(state.temporaryDiagnosis, 'Cervical Spondylosis',
    `spondylosis carry-over got ${state.temporaryDiagnosis}`);
}
// Anti-document spondylosis does not diagnose; probes reachable clinician.
{
  const answers = {
    cervical_trauma_q: 'No', cervical_q1: 'Neck', cervical_q2: 'Sudden',
    cervical_q4: 'Yes', cervical_q5: 'Bending your neck forward',
    cervical_q6: 'Tilting your head back', cervical_q7: 'Yes', cervical_q8: 'Yes',
    cervical_q9: 'Yes', cervical_q10: 'Yes',
    cervical_q22: 'Yes', cervical_q24: 'Yes', cervical_q29: 'Yes',
  };
  const { state, seen } = walk('Cervical Region.json',
    byId(answers, (q) => q.clinicianOnly ? q.answers.at(-1).value : nonRed(q)),
    { age: 55, sex: 'female' }, 'clinician');
  assert.notStrictEqual(state.temporaryDiagnosis, 'Cervical Spondylosis');
  assert(seen.some((q) => q.id.includes('myelopathy')), 'myelopathy probe unreachable');
  assert(seen.some((q) => q.id.includes('stenosis')), 'stenosis probe unreachable');
}
// Back/leg location diagnoses neither.
{
  const { state } = walk('Cervical Region.json',
    byId({ cervical_trauma_q: 'No', cervical_q1: 'Leg' }, red), { age: 45, sex: 'female' });
  assert.strictEqual(state.temporaryDiagnosis, null);
}
console.log('ALL 20261223 ALL-REGIONS EMERGENCY TESTS PASS (cervical)');

// --- Lumbar: CES any-red screen first, first No does not discard rest.
{
  const { state, seen } = walk('Lumbar Region.json', (q) => {
    if (q.id === 'lumbar_q1') return 'Radiates down one leg';
    if (q.id === 'lumbar_q33') return 'No';
    if (q.id === 'lumbar_q36') return 'Yes';
    if (q.conditionName === 'Cauda Equina Syndrome') return nonRed(q);
    return nonRed(q);
  });
  assert.strictEqual(state.temporaryDiagnosis, 'Cauda Equina Syndrome');
  const ids = seen.map((q) => q.id);
  for (const id of ['lumbar_q33', 'lumbar_q34', 'lumbar_q36', 'lumbar_q37'])
    assert(ids.includes(id), `CES ${id} discarded after first No`);
  assert(!seen.some((q) => ['Sciatica', 'Lumbar Disc Herniation'].includes(q.conditionName)),
    'CES pre-empted by sciatica/disc');
  assert(!seen.some((q) => q.clinicianOnly), 'lumbar clinician leak');
}
// Lumbar NSLBP fallback + infection screen.
{
  const nslbp = walk('Lumbar Region.json', (q) => {
    if (q.id === 'lumbar_q1') return 'Lower back only';
    if (['lumbar_q6', 'lumbar_q7', 'lumbar_q8', 'lumbar_q36', 'lumbar_q37',
      'lumbar_q38', 'lumbar_q11', 'lumbar_q12'].includes(q.id)) return 'No';
    return nonRed(q);
  });
  assert.strictEqual(nslbp.done.temporaryDiagnosis, 'Non-specific low-back pain',
    `NSLBP fallback got ${nslbp.done.temporaryDiagnosis}`);
  const fever = walk('Lumbar Region.json', (q) => {
    if (q.id === 'lumbar_q1') return 'Lower back only';
    if (q.id === 'lumbar_q11') return 'Yes';
    return nonRed(q);
  });
  assert.strictEqual(fever.state.temporaryDiagnosis,
    'Spinal infection / tumour (screen)');
}

// --- Knee: septic first, DVT chest path, fracture trauma, all-non-red none.
{
  const septic = walk('Knee Region.json', (q) => {
    if (q.id === 'knee_region_q1') return 'Front of the knee (around the kneecap)';
    if (q.conditionName === 'Inflammatory / Septic Arthritis') return red(q);
    return nonRed(q);
  });
  assert.strictEqual(septic.state.temporaryDiagnosis,
    'Inflammatory / Septic Arthritis');
  const dvt = walk('Knee Region.json', (q) => {
    if (q.id === 'knee_region_q1') return 'Back of the knee';
    if (q.id === 'knee_dvt_q1') return 'Chest pain';
    if (q.conditionName === 'Deep Vein Thrombosis') return 'Yes';
    return nonRed(q);
  });
  assert.strictEqual(dvt.state.temporaryDiagnosis, 'Deep Vein Thrombosis');
  assert(dvt.state.redFlags.length >= 1, 'DVT flag not logged');
  const fracture = walk('Knee Region.json', (q) => {
    if (q.id === 'knee_region_q1') return 'Front of the knee (around the kneecap)';
    if (q.id === 'knee_region_q2') return 'Yes';
    if (q.id === 'knee_dvt_q1') return 'None of these';
    if (q.conditionName === 'Knee Fractures') return red(q);
    return nonRed(q);
  });
  assert.strictEqual(fracture.state.temporaryDiagnosis, 'Knee Fractures');
  const none = walk('Knee Region.json', (q) =>
    q.id === 'knee_region_q1' ? 'Front of the knee (around the kneecap)' : nonRed(q));
  assert.strictEqual(none.state.temporaryDiagnosis, null);
  assert(!none.seen.some((q) => q.clinicianOnly), 'knee clinician leak');
}

// --- Ankle: compartment before calcaneal, cannot-weight blocks sprain.
{
  const calc = walk('Ankle Region.json', (q) => {
    if (q.id === 'ankle_q1') return 'Heel';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.conditionName === 'CALCANEAL FRACTURES') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(calc.state.temporaryDiagnosis, 'CALCANEAL FRACTURES');
  assert(calc.seen.findIndex((q) => q.conditionName === 'Foot Compartment Syndrome') <
    calc.seen.findIndex((q) => q.conditionName === 'CALCANEAL FRACTURES'),
    'compartment not screened before calcaneal');
  const comp = walk('Ankle Region.json', (q) => {
    if (q.id === 'ankle_q1') return 'Heel';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(comp.state.temporaryDiagnosis, 'Foot Compartment Syndrome');
  const cannot = walk('Ankle Region.json', (q) => {
    if (q.id === 'ankle_q1') return 'Ankle';
    if (q.conditionName === 'Foot Compartment Syndrome') return 'No';
    if (q.id === 'ankle_q43') return 'No';
    return q.answers.find((a) => a.value === 'Yes')?.value || q.answers[0].value;
  }, { age: 30, sex: 'male' });
  assert.notStrictEqual(cannot.state.temporaryDiagnosis,
    'Acute Injury of Lateral Ligaments');
  const fore = walk('Ankle Region.json', (q) =>
    q.id === 'ankle_q1' ? 'Forefoot/toes' : nonRed(q), { age: 45, sex: 'female' });
  assert(fore.seen.some((q) => q.conditionName === 'RHEUMATOID ARTHRITIS'),
    'forefoot RA not probed');
  assert.strictEqual(fore.state.temporaryDiagnosis, null);
}

// --- Wrist: scaphoid probe releases/replaces, fallbacks reachable.
{
  const deq = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Thumb side of wrist';
    if (q.id === 'wrist_region_q62') return 'No';
    if (q.conditionName === "De Quervain's Tenosynovitis") return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 35, sex: 'female' });
  assert.strictEqual(deq.state.temporaryDiagnosis, "De Quervain's Tenosynovitis");
  assert(deq.seen.some((q) => q.id === 'wrist_region_q62'),
    'scaphoid probe missing after De Quervain all-red');
  const scaph = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Thumb side of wrist';
    if (q.conditionName === "De Quervain's Tenosynovitis" ||
        q.conditionName === 'Scaphoid Fracture') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 25, sex: 'male' });
  assert.strictEqual(scaph.state.temporaryDiagnosis, 'Scaphoid Fracture');
  const ulnar = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Little-finger side of wrist';
    if (q.conditionName === 'Ulnar Nerve Entrapment at Wrist') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 40, sex: 'female' });
  assert.strictEqual(ulnar.state.temporaryDiagnosis,
    'Ulnar Nerve Entrapment at Wrist');
  const oa = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Back of forearm on thumb side, above wrist';
    if (q.conditionName === 'Wrist Osteoarthritis') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 60, sex: 'female' });
  assert.strictEqual(oa.state.temporaryDiagnosis, 'Wrist Osteoarthritis');
  const infl = walk('Wrist Region.json', (q) => {
    if (q.id === 'wrist_region_q1') return 'Back of forearm on thumb side, above wrist';
    if (q.conditionName === 'Inflammatory Arthritis') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 40, sex: 'female' });
  assert.strictEqual(infl.state.temporaryDiagnosis, 'Inflammatory Arthritis');
  assert(!infl.seen.some((q) => q.clinicianOnly), 'wrist clinician leak');
}

// --- Elbow urgent/diagnosed result: avulsion + RA primary, patient-safe.
(async () => {
  const { buildDeterministicAnalysis, patientSafeAnalysis } =
    await import('../src/lib/deterministic-analysis.js');
  const avulsion = walk('Elbow Region.json', (q) => {
    if (q.id === 'elbow_q1') return 'In the front';
    if (q.id === 'elbow_q3') return 'Sudden';
    if (q.conditionName === 'Avulsion of the Distal Biceps Tendon')
      return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 40, sex: 'male' });
  assert.strictEqual(avulsion.state.temporaryDiagnosis,
    'Avulsion of the Distal Biceps Tendon');
  const ra = walk('Elbow Region.json', (q) => {
    if (q.id === 'elbow_q1') return 'At the back';
    if (q.id === 'elbow_q3') return 'Gradual';
    if (q.conditionName === 'Olecranon Bursitis' ||
        q.conditionName === 'Rheumatoid Arthritis') return red(q) || 'Yes';
    return nonRed(q);
  }, { age: 50, sex: 'female' });
  assert.strictEqual(ra.state.temporaryDiagnosis, 'Rheumatoid Arthritis',
    `RA primary got ${ra.state.temporaryDiagnosis}`);
  for (const [result, name] of [
    [avulsion, 'Avulsion of the Distal Biceps Tendon'],
    [ra, 'Rheumatoid Arthritis'],
  ]) {
    const analysis = buildDeterministicAnalysis({
      temporaryDiagnosis: result.state.temporaryDiagnosis,
      primarySuspicion: result.done.primarySuspicion,
      conditionAnalysis: result.done.conditionAnalysis,
      redFlags: result.state.redFlags,
    });
    const safe = patientSafeAnalysis(analysis);
    assert.strictEqual(safe.primaryDiagnosis, name);
    assert(safe.temporalDiagnosis.includes(name));
    assert(safe.confidenceScore > 0);
    assert(!('riskLevel' in safe), 'patient analysis carries riskLevel');
  }
  // Result navigation + patient Progress source guards.
  const assessment = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/assessment/page.js'), 'utf8');
  assert(assessment.includes("currentStep === 'analyzing' || currentStep === 'complete'"),
    'region param can reset a submitted result');
  assert(assessment.includes('result.primaryDiagnosis'),
    'complete screen does not show named primary diagnosis');
  const progress = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/progress/page.js'), 'utf8');
  const charts = fs.readFileSync(path.join(root,
    'src/app/(dashboard)/(patient)/patient/progress/ProgressCharts.js'), 'utf8');
  for (const src of [progress, charts]) {
    assert(!/riskLevel|Urgent|Clinical Risk|riskDistribution/.test(src),
      'patient Progress still exposes clinician risk');
  }
  assert(progress.includes('patientFacingAnalysis?.primaryDiagnosis'),
    'patient Progress does not show named diagnosis');
  const submit = fs.readFileSync(path.join(root,
    'src/app/api/assessment/submit/route.js'), 'utf8');
  assert(submit.includes('primaryDiagnosis: aiAnalysisResult.primaryDiagnosis'),
    'submit response missing patient-safe primaryDiagnosis');
  assert(!submit.includes('redFlagsCount'), 'submit response leaks redFlagsCount');
  console.log('ALL 20261223 EMERGENCY + RESULT TESTS PASS');
})().catch((e) => { console.error(e); process.exit(1); });
