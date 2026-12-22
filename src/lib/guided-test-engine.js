import testFlowGraphs from './decision-engine/test-flow-graphs.json' with { type: 'json' };
import provocativeTests from './decision-engine/test-library.json' with { type: 'json' };

/**
 * GUIDED DIAGNOSIS TEST ENGINE (FLOWCHART DRIVEN)
 * =============================================
 * Implements clinician-guided physical testing using a state-driven decision graph.
 */

export const MAX_GUIDED_TEST_STEPS = 8;

/**
 * Initialize the guided test engine state
 */
export function initializeGuidedTestEngine({
  assessmentId,
  therapistId,
  region,
  moduleSlug,
  recommendedTests = [],
  suspectedCondition = null,
}) {
  let graph = null;

  // 1. If case has dynamic recommended tests, build dynamic flowchart nodes
  if (Array.isArray(recommendedTests) && recommendedTests.length > 0) {
    const nodes = {};
    // Cap the sequence and give every step a unique node id: two tests
    // sharing a library id must not collapse into one step.
    const seenNames = new Set();
    const testList = recommendedTests
      .filter((t) => t && (t.name || typeof t === 'string'))
      .filter((t) => {
        const key = String(typeof t === 'string' ? t : t.name).trim().toLowerCase();
        if (seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      })
      .slice(0, MAX_GUIDED_TEST_STEPS);

    const nodeIdFor = (t, index) =>
      typeof t === 'object' && t.id ? `${t.id}_${index + 1}` : `dynamic_test_${index + 1}`;

    testList.forEach((t, index) => {
      const testName = typeof t === 'string' ? t : t.name;
      const testId = nodeIdFor(t, index);
      const nextId =
        index < testList.length - 1 ? nodeIdFor(testList[index + 1], index + 1) : 'terminal_node';

      nodes[testId] = {
        id: testId,
        name: testName,
        purpose: typeof t === 'object' ? t.positiveImplication || t.instruction : 'Physical test confirmation',
        instruction: typeof t === 'object' ? t.instruction : 'Perform test according to clinical guidelines',
        associatedConditions:
          typeof t === 'object' && Array.isArray(t.associatedConditions)
            ? t.associatedConditions
            : [],
        onPositive: nextId,
        onNegative: nextId,
      };
    });

    // The outcome names the condition under test, never a generic label.
    const conditionUnderTest =
      suspectedCondition ||
      testList.find((t) => t?.associatedConditions?.length)?.associatedConditions[0] ||
      null;

    nodes['terminal_node'] = {
      id: 'terminal_node',
      isTerminal: true,
      diagnosisMapping: conditionUnderTest,
      instruction: conditionUnderTest
        ? `Review the test responses against ${conditionUnderTest} to confirm or exclude it.`
        : 'Review test responses to refine clinical diagnosis.',
    };

    graph = {
      startNode: testList.length > 0 ? nodeIdFor(testList[0], 0) : null,
      nodes,
      conditionUnderTest,
    };
  }

  // 2. Fallback to static flowchart graph for region if no recommended tests
  if (!graph) {
    const regionKey =
      moduleSlug ||
      (region?.toLowerCase().includes('lumbar')
        ? 'lumbar-pain-screener'
        : region?.toLowerCase().includes('shoulder')
          ? 'shoulder-mobility-screener'
          : region?.toLowerCase().includes('cervical')
            ? 'cervical-posture-diagnostic'
            : region?.toLowerCase().includes('ankle')
              ? 'ankle-stability-test'
              : region?.toLowerCase().includes('knee')
                ? 'knee-pain-screener'
                : region?.toLowerCase().includes('elbow')
                  ? 'elbow-pain-screener'
                  : region?.toLowerCase().includes('hip')
                    ? 'hip-pain-screener'
                    : region?.toLowerCase().includes('wrist')
                      ? 'wrist-pain-screener'
                      : null);

    graph = testFlowGraphs[regionKey] || null;
  }

  const startNodeId = graph?.startNode || null;

  return {
    assessmentId,
    therapistId,
    region,
    graph,
    currentNodeId: startNodeId,
    completedTests: [],
    isComplete: false,
    terminalNode: null,
    startedAt: new Date().toISOString(),
  };
}

/**
 * Get the current test to perform
 */
export function getCurrentTest(state) {
  if (state.isComplete || !state.graph || !state.currentNodeId) {
    return null;
  }

  const node = state.graph.nodes[state.currentNodeId];
  if (!node || node.isTerminal) {
    return null;
  }

  // Find atomic test data
  const libraryTest = provocativeTests.find((t) => t.id === node.id || t.name.toLowerCase() === node.name?.toLowerCase());

  const testName = libraryTest?.name || node.name || 'Unknown Test';
  const testType = libraryTest?.type || node.testType || 'Clinical Test';

  // Determine if this is a non-provocative external report/imaging test
  const nameLower = testName.toLowerCase();
  const typeLower = String(testType).toLowerCase();
  const isImaging =
    typeLower.includes('imaging') ||
    typeLower.includes('radiograph') ||
    typeLower.includes('x-ray') ||
    typeLower.includes('ultrasound') ||
    typeLower.includes('mri') ||
    nameLower.includes('ultrasound') ||
    nameLower.includes('radiograph') ||
    nameLower.includes('x-ray') ||
    nameLower.includes('xray') ||
    nameLower.includes('mri') ||
    nameLower.includes('ct scan') ||
    nameLower.includes('scan');

  let instructions = libraryTest?.instructions || (node.instruction ? [node.instruction] : []);
  if (typeof instructions === 'string') {
    instructions = [instructions];
  }

  if (instructions.length === 0) {
    if (isImaging) {
      instructions = [
        'Review patient-provided imaging/radiographic report (Ultrasound, X-Ray, or MRI).',
        'Check for structural findings, fractures, tendon tears, or joint space narrowing.',
      ];
    } else {
      instructions = ['Perform physical test according to standard clinical protocol.'];
    }
  }

  return {
    id: node.id,
    name: testName,
    type: testType,
    isImaging,
    purpose: libraryTest?.purpose || node.purpose || '',
    instructions,
    image: libraryTest?.image || null,
    testNumber: state.completedTests.length + 1,
    isObservation: node.isObservation || false,
    source: 'Clinical Flowchart',
  };
}

/**
 * Record a test result and advance via graph matching
 */
export function recordTestResult(state, testId, result, notes = '') {
  if (state.isComplete || !state.graph || !state.currentNodeId) {
    return state;
  }

  const currentNode = state.graph.nodes[state.currentNodeId];
  if (!currentNode || currentNode.id !== testId) {
    console.warn(`Node mismatch: Expected ${state.currentNodeId}, got ${testId}`);
    return state;
  }

  // Record path taken. Static graph nodes carry no name of their own, so
  // fall back to the test library name (as getCurrentTest does for display);
  // a missing testName fails schema validation and 500s the save.
  const libraryTest = provocativeTests.find((t) => t.id === currentNode.id);
  const pathEntry = {
    testId: currentNode.id,
    testName: currentNode.name || libraryTest?.name || currentNode.id,
    result, // 'positive', 'negative' or 'skipped'
    notes,
    associatedConditions: currentNode.associatedConditions || [],
    timestamp: new Date().toISOString(),
  };

  const newCompletedTests = [...state.completedTests, pathEntry];

  // Logic: Each outcome determines next node
  const nextNodeId =
    result === 'positive' ? currentNode.onPositive : currentNode.onNegative;
  const nextNode = state.graph.nodes[nextNodeId];

  let isComplete = false;
  let terminalNode = null;

  if (!nextNode || nextNode.isTerminal) {
    isComplete = true;
    terminalNode = nextNode || null;
  }

  return {
    ...state,
    currentNodeId: nextNodeId,
    completedTests: newCompletedTests,
    isComplete,
    terminalNode,
    completedAt: isComplete ? new Date().toISOString() : null,
    completionReason: isComplete
      ? terminalNode
        ? 'terminal_node_reached'
        : 'flow_ended'
      : null,
  };
}

/**
 * Generate refined diagnosis from terminal node
 */
export function generateRefinedDiagnosis(state) {
  if (!state.isComplete) return null;

  const conditionUnderTest =
    state.graph?.conditionUnderTest || state.terminalNode?.diagnosisMapping || null;
  const positives = state.completedTests.filter((t) => t.result === 'positive');
  const negatives = state.completedTests.filter((t) => t.result === 'negative');

  // Specific outcome: name the condition the tests support or fail to support.
  let finalDiagnosis = state.terminalNode?.diagnosisMapping || null;
  if (conditionUnderTest && state.graph?.conditionUnderTest) {
    finalDiagnosis =
      positives.length > 0
        ? conditionUnderTest
        : `${conditionUnderTest} not confirmed on physical testing`;
  }
  if (!finalDiagnosis) finalDiagnosis = 'Differential Narrowed';

  const conditionsOf = (tests) => [
    ...new Set(tests.flatMap((t) => t.associatedConditions || [])),
  ];
  const confirmedConditions =
    positives.length > 0
      ? conditionsOf(positives).length
        ? conditionsOf(positives)
        : conditionUnderTest
          ? [conditionUnderTest]
          : []
      : [];
  const ruledOutConditions = conditionsOf(negatives).filter(
    (c) => !confirmedConditions.includes(c)
  );

  return {
    label: 'Clinician-Guided Diagnostic Outcome',
    finalSuspectedCondition: {
      name: finalDiagnosis,
      instruction: state.terminalNode?.instruction || 'Clinical sequence completed.',
    },
    confirmedConditions,
    ruledOutConditions,
    pathTaken: state.completedTests.map((t) => `${t.testName} (${t.result})`),
    testsPerformed: state.completedTests,
    startedAt: state.startedAt,
    completedAt: state.completedAt || new Date().toISOString(),
    supportingEvidence: positives.map((t) => ({
      test: t.testName,
      result: 'Positive',
      timestamp: t.timestamp,
    })),
    contraryEvidence: negatives.map((t) => ({
      test: t.testName,
      result: 'Negative',
      timestamp: t.timestamp,
    })),
  };
}

/**
 * Prepare for persistence (matches DiagnosisSession schema)
 */
export function prepareForPersistence(state, therapistId) {
  const refined = generateRefinedDiagnosis(state);

  return {
    therapistId,
    performedAt: state.startedAt,
    completedAt: refined?.completedAt,
    tests: state.completedTests.map((t) => ({
      testId: t.testId || null,
      testName: t.testName,
      result: t.result,
      notes: t.notes,
      associatedConditions: t.associatedConditions || [],
      timestamp: t.timestamp,
    })),
    refinedDiagnosis: {
      finalSuspectedCondition: refined?.finalSuspectedCondition?.name || null,
      confirmedConditions: refined?.confirmedConditions || [],
      ruledOutConditions: refined?.ruledOutConditions || [],
      remainingDifferentials: [],
      completionReason: state.completionReason,
    },
    isLocked: true,
  };
}

const clinicalFallbackTests = {
  'lumbar disc herniation': [
    {
      name: 'Straight Leg Raise (SLR)',
      instruction:
        'Patient supine, examiner raises leg with knee extended until pain is felt.',
      positiveImplication: 'Pain between 30-70° indicates nerve root irritation (L4-S1).',
      negativeImplication:
        'Unlikely to have significant disc herniation with nerve tension.',
    },
    {
      name: 'Slump Test',
      instruction:
        'Patient seated slumps forward, head flexed, knee extended, dorsiflexion.',
      positiveImplication: 'Increased neural tension strongly suggests disc pathology.',
      negativeImplication: 'Mechanical pain without neural component.',
    },
  ],
  sciatica: [
    {
      name: 'Straight Leg Raise (SLR)',
      instruction: 'Raise leg while patient is supine. Note angle of pain reproduction.',
      positiveImplication: 'Confirms sciatic nerve involvement.',
      negativeImplication: 'Pain may be muscular or joint-related rather than neural.',
    },
  ],
  'rotator cuff tear': [
    {
      name: 'Empty Can Test (Jobe)',
      instruction:
        'Arm at 90° abduction, 30° horizontal flexion, internal rotation. Resist downward pressure.',
      positiveImplication: 'Pain or weakness indicates supraspinatus involvement.',
      negativeImplication: 'Supraspinatus tendon likely intact.',
    },
    {
      name: 'Drop Arm Sign',
      instruction: 'Passively abduct arm to 90°, ask patient to lower it slowly.',
      positiveImplication:
        'Inability to lower arm smoothly indicates large/full cuff tear.',
      negativeImplication: 'No full-thickness tear detected.',
    },
  ],
  'impingement syndrome': [
    {
      name: 'Hawkins-Kennedy Test',
      instruction: 'Shoulder and elbow flexed to 90°, examiner forces internal rotation.',
      positiveImplication: 'Pain indicates subacromial impingement.',
      negativeImplication: 'Low likelihood of subacromial impingement.',
    },
    {
      name: 'Painful Arc',
      instruction: 'Ask patient to actively abduct arm.',
      positiveImplication: 'Pain between 60° and 120° suggests impingement.',
      negativeImplication: 'Non-impingement pattern of movement.',
    },
  ],
  'cervical radiculopathy': [
    {
      name: "Spurling's Test",
      instruction: 'Side-flex head and apply downward pressure.',
      positiveImplication: 'Radiating pain confirms nerve root compression.',
      negativeImplication: 'Unlikely to be foraminal compression.',
    },
  ],
  'ankle sprain': [
    {
      name: 'Anterior Drawer Test',
      instruction: 'Pull heel forward while stabilizing tibia.',
      positiveImplication: 'Excessive laxity indicates ATFL tear.',
      negativeImplication: 'ATFL is likely stable.',
    },
  ],
};

/**
 * Clean one raw rule-file test string into { name, instruction } or null.
 * Rule files store headings, age/sex notes, questions and full procedure
 * sentences alongside test names; none of those may reach the clinician as
 * a test "name". "Name: procedure..." splits into name + instruction.
 */
export function cleanRawTest(raw) {
  if (raw && typeof raw === 'object') {
    if (!raw.name) return null;
    return { name: String(raw.name).trim(), instruction: raw.instruction || null, raw };
  }
  if (typeof raw !== 'string') return null;
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  // Headings, demographics and fragments are not tests.
  if (
    /^(tests?|special confirmatory tests|special tests?|confirmation methods?)\s*:?$/.test(lower) ||
    /^tests? for\b/.test(lower) ||
    /^for [a-z]/.test(lower) ||
    /\(confirmation\)\s*:?$/.test(lower) ||
    /^(age|sex|gender)\b/.test(lower) ||
    /^common in\b/.test(lower) ||
    /^\d+\s*-\s*\d+\s*(years?|yrs?)\.?$/.test(lower) ||
    /^no single definitive/.test(lower) ||
    /^(yes|no)\b/.test(lower) ||
    /^(if|positive sign|sign is|the test is positive|patient is able|patient is unable)\b/.test(lower) ||
    text.includes('?')
  ) {
    return null;
  }

  // "Lasegue's Test (Straight-Leg Raise): Examiner raises..." -> name + how.
  const colon = text.indexOf(':');
  if (colon > 0 && colon <= 80) {
    const name = text.slice(0, colon).trim();
    const instruction = text.slice(colon + 1).trim();
    if (/^(tests?|radiographic confirmation|mri|.*confirmation)$/i.test(name) && !instruction) {
      return { name: titleCase(name), instruction: null };
    }
    if (name.split(' ').length <= 10) {
      return { name, instruction: instruction || null };
    }
  }
  text = text.replace(/:\s*$/, '').trim();

  // Long procedure sentences without a name prefix: keep the first clause
  // as the label and the full text as the instruction.
  if (text.length > 90) {
    const firstClause = text.split(/(?<=[.!])\s/)[0].trim();
    if (firstClause.length > 90 || !/\b(test|sign|assessment|observation|check)\b/i.test(firstClause)) {
      return null;
    }
    return { name: firstClause.replace(/\.$/, ''), instruction: text };
  }
  return { name: text.replace(/\.$/, ''), instruction: null };
}

function titleCase(str) {
  return str.replace(/\b\w/g, (c) => c.toUpperCase());
}

const normalizeName = (str) =>
  String(str || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Does a suspected-condition string (engine name or AI free text) refer to
 * this condition? Exact, containment, or strong token overlap, so
 * "Carpal tunnel syndrome" matches "CARPAL TUNNEL SYNDROME (CTS)" and
 * "hip osteoarthritis" matches "HIP OSTEOARTHRITIS (Hip OA)".
 */
export function conditionMatches(suspected, conditionName) {
  const a = normalizeName(suspected);
  const b = normalizeName(conditionName);
  if (!a || !b) return false;
  if (a === b || b.includes(a) || a.includes(b)) return true;
  const stop = new Set(['syndrome', 'disease', 'the', 'of', 'and', 'or']);
  const aTokens = new Set(a.split(' ').filter((t) => t.length > 2 && !stop.has(t)));
  const bTokens = new Set(b.split(' ').filter((t) => t.length > 2 && !stop.has(t)));
  if (!aTokens.size || !bTokens.size) return false;
  const shared = [...aTokens].filter((t) => bTokens.has(t)).length;
  return shared >= 2 && shared / Math.min(aTokens.size, bTokens.size) >= 0.6;
}

/**
 * Extract recommended physical tests based on suspected conditions.
 * Used during assessment submission to pre-populate guided test recommendations.
 *
 * Sources, in order: the region rule file's per-condition tests; the
 * clinical-tests-for-casefile mapping (hip/knee/wrist conditions live only
 * there, their rule files flatten everything into Initial Assessment); the
 * Initial Assessment test list for those flattened regions; hardcoded
 * fallbacks. Output is cleaned, deduped and capped so the guided sequence
 * is a short list of named tests, not raw rule-file sentences.
 *
 * @param {Object} rulesJson - region rules
 * @param {string[]} suspectedConditions - primary first
 * @param {Object} [options] - { region, casefileTests } where casefileTests
 *   is the conditionTests array from clinical-tests-for-casefile.json
 */
export function extractRecommendedTests(rulesJson, suspectedConditions, options = {}) {
  const suspected = (suspectedConditions || []).filter(Boolean);
  const recommendations = [];
  const seen = new Set();

  const addTest = (rawTest, conditionName, source) => {
    if (recommendations.length >= MAX_GUIDED_TEST_STEPS) return;
    const cleaned = cleanRawTest(rawTest);
    if (!cleaned) return;
    const key = normalizeName(cleaned.name);
    if (!key) return;

    const libraryTest = provocativeTests.find(
      (t) =>
        normalizeName(t.name) === key ||
        (rawTest && typeof rawTest === 'object' && t.id === rawTest.id)
    );
    const dedupeKey = libraryTest?.id || key;
    const existing = recommendations.find((r) => r._dedupeKey === dedupeKey);
    if (existing) {
      if (!existing.associatedConditions.includes(conditionName)) {
        existing.associatedConditions.push(conditionName);
      }
      return;
    }
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const name = libraryTest?.name || cleaned.name;
    recommendations.push({
      _dedupeKey: dedupeKey,
      id: libraryTest?.id || null,
      name,
      instruction:
        libraryTest?.instructions?.join(' ') ||
        cleaned.instruction ||
        (typeof rawTest === 'object' ? rawTest.instruction : null) ||
        'Perform as per clinical protocol.',
      positiveImplication:
        (typeof rawTest === 'object' && rawTest.positiveImplication) ||
        libraryTest?.purpose ||
        `Positive finding supports ${conditionName}.`,
      negativeImplication:
        (typeof rawTest === 'object' && rawTest.negativeImplication) ||
        `Negative finding makes ${conditionName} less likely.`,
      associatedConditions: [conditionName],
      source,
      image: libraryTest?.image || null,
      testType:
        (typeof rawTest === 'object' && rawTest.testType) ||
        (/radiograph|mri|x-ray|ultrasound|scan/i.test(name) ? 'imaging' : 'provocative'),
      isObservation: /^(check|clinical observation|observation)\b/i.test(name),
    });
  };

  const rawTestsOf = (condition) => [
    ...(Array.isArray(condition.tests) ? condition.tests : []),
    ...(Array.isArray(condition.recommended_tests) ? condition.recommended_tests : []),
    ...(Array.isArray(condition.confirmation_methods) ? condition.confirmation_methods : []),
  ];

  // 1. Rule-file conditions, in suspected order (primary first).
  if (rulesJson?.conditions) {
    for (const suspect of suspected) {
      for (const condition of rulesJson.conditions) {
        if (condition.is_general) continue;
        if (conditionMatches(suspect, condition.name)) {
          rawTestsOf(condition).forEach((t) => addTest(t, condition.name, 'Assessment rules'));
        }
      }
    }
  }

  // 2. Casefile mapping: the only per-condition tests for hip/knee/wrist,
  //    and a supplement for conditions whose rule entry has none.
  const regionKey = String(options.region || rulesJson?.region || '')
    .toLowerCase()
    .replace(/_region$/, '');
  if (Array.isArray(options.casefileTests)) {
    for (const suspect of suspected) {
      for (const entry of options.casefileTests) {
        if (regionKey && entry.region && entry.region !== regionKey) continue;
        if (!conditionMatches(suspect, entry.condition)) continue;
        const procedures = entry.procedures?.length
          ? entry.procedures.map((pr) => ({
              name: pr.testName,
              instruction: pr.procedure || null,
              positiveImplication: pr.positiveSign || null,
            }))
          : entry.recommendedTests || [];
        procedures.forEach((t) => addTest(t, entry.condition, 'Clinical tests mapping'));
      }
    }
  }

  // 3. Flattened regions (hip/knee/wrist): no matchable condition, so attach
  //    the region's Initial Assessment confirmatory tests, cleaned and capped.
  if (recommendations.length === 0 && rulesJson?.conditions) {
    const initial = rulesJson.conditions.find((c) => c.name === 'Initial Assessment');
    if (initial) {
      const label = suspected[0] || `${titleCase(regionKey)} assessment`;
      rawTestsOf(initial).forEach((t) => addTest(t, label, 'Region confirmatory tests'));
    }
  }

  // 4. Hardcoded fallbacks if still sparse.
  if (recommendations.length === 0) {
    suspected.forEach((suspect) => {
      Object.keys(clinicalFallbackTests).forEach((key) => {
        if (normalizeName(suspect).includes(key) || key.includes(normalizeName(suspect))) {
          clinicalFallbackTests[key].forEach((test) =>
            addTest(test, suspect, 'Clinical Guideline Pattern')
          );
        }
      });
    });
  }

  return recommendations.map(({ _dedupeKey, ...test }) => test);
}
