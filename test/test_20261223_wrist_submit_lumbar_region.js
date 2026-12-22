// Wrist pain-quality (multiselect) submit + low-back summary region.
const fs = require('fs');
const assert = require('assert');

(async () => {
  const eng = await import('../src/lib/branching-assessment-engine.js');
  const load = (n) => JSON.parse(fs.readFileSync(`public/rules/${n} Region.json`, 'utf8'));

  // Wrist: answer pain-quality multiselect with two values, walk to end.
  let s = eng.initializeEngine(load('Wrist'), { age: 30, sex: 'Male' });
  for (let i = 0; i < 60; i++) {
    const q = eng.getCurrentQuestion(s);
    if (!q) break;
    const a = q.id === 'wrist_region_q3' ? ['Tingling', 'Numbness'] : q.answers[0].value;
    s = eng.processAnswer(s, q.id, a);
    if (s.isComplete) break;
  }
  const payload = eng.prepareForAiAnalysis(s, { age: 30, sex: 'Male' });
  const bad = [];
  (function walk(v, path) {
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => typeof x === 'string') && /answer|response/.test(path)) bad.push(path);
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
    } else if (v && typeof v === 'object') {
      Object.entries(v).forEach(([k, x]) => walk(x, path ? `${path}.${k}` : k));
    }
  })(payload, '');
  assert.deepStrictEqual(bad, [], `array answers in submit payload: ${bad}`);
  const pq = payload.symptomData.find((d) => d.questionId === 'wrist_region_q3');
  assert.strictEqual(pq.response, 'Tingling, Numbness');

  // Back-navigation replay keeps multiselect selection.
  const back = eng.previousQuestion(s);
  assert(back.answeredQuestions.length === s.answeredQuestions.length - 1);

  // Low back: lumbar summary is lumbar; stale wrist state is not lumbar.
  let l = eng.initializeEngine(load('Lumbar'), { age: 30, sex: 'Male' });
  for (let i = 0; i < 60; i++) {
    const q = eng.getCurrentQuestion(l);
    if (!q) break;
    l = eng.processAnswer(l, q.id, q.answers[q.answers.length - 1].value);
    if (l.isComplete) break;
  }
  const sum = eng.getAssessmentSummary(l);
  assert.strictEqual(sum.region, 'lumbar');
  assert.strictEqual(sum.title, 'Lumbar Region');
  assert.strictEqual(eng.isEngineForRegion(l, 'lumbar'), true);
  assert.strictEqual(eng.isEngineForRegion(s, 'lumbar'), false, 'stale wrist state must not pass as lumbar');
  assert.strictEqual(eng.isEngineForRegion({ region: 'hip_region' }, 'hip'), true);
  assert.strictEqual(eng.normalizeRegionId('low-back'), 'lumbar');

  // UI guards wired.
  const qe = fs.readFileSync('src/app/(dashboard)/(patient)/patient/assessment/components/QuestionEngine.js', 'utf8');
  assert(qe.includes('!isEngineForRegion(engineState, selectedRegion)'));
  const page = fs.readFileSync('src/app/(dashboard)/(patient)/patient/assessment/page.js', 'utf8');
  assert(page.includes("'low-back': 'lumbar'"), 'low-back alias honoured');
  const summary = fs.readFileSync('src/app/(dashboard)/(patient)/patient/assessment/components/AssessmentSummary.js', 'utf8');
  assert(summary.includes('BODY_REGIONS.find'), 'summary label from selected region');
  const route = fs.readFileSync('src/app/api/assessment/submit/route.js', 'utf8');
  assert(route.includes('cleanSymptomData'), 'submit route sanitizes array answers');

  console.log('wrist pain-quality submit + lumbar summary region: PASS');
})().catch((e) => { console.error(e); process.exit(1); });
