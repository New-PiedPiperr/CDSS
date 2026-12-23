/**
 * DYNAMIC BRANCHING ASSESSMENT ENGINE V2
 * =======================================
 * A state-driven, rule-based clinical assessment engine that implements
 * conditional question branching for musculoskeletal diagnosis.
 *
 * CORE PRINCIPLES:
 * 1. Questions are conditional - shown only when relevant
 * 2. Answers can skip to different questions, trigger conditions, or rule out conditions
 * 3. Ruled-out conditions have ALL their questions skipped
 * 4. State tracks: answered questions, ruled-out conditions, suspected conditions
 * 5. Questions are resolved dynamically - never pre-rendered
 *
 * QUESTION STRUCTURE (V2):
 * {
 *   id: string,
 *   question: string,
 *   condition: string | null,       // Which condition this investigates
 *   category: string,
 *   answers: [{
 *     value: string,
 *     effects: {
 *       nextQuestionId: string | null,    // Jump to specific question
 *       skipToQuestionId: string | null,  // Skip intervening questions
 *       triggeredConditions: string[],    // Start investigating these
 *       excludedConditions: string[],     // Rule out these entirely
 *       increaseLikelihood: string[],     // Increase likelihood for these
 *       decreaseLikelihood: string[],     // Decrease likelihood for these
 *       redFlag: boolean,
 *       redFlagText: string | null,
 *       terminateAssessment: boolean,     // End assessment early if true
 *     }
 *   }],
 *   requiredConditions: string[],   // Only show if these are active/suspected
 *   excludedIfConditions: string[], // Skip if any of these are ruled out
 *   isGating: boolean,              // If true, non-affirmative answer rules out parent condition
 * }
 *
 * STATE SCHEMA:
 * {
 *   region: string,
 *   conditions: [...],              // All condition definitions from JSON
 *   questionsMap: Map<id, question>,// Quick lookup
 *   questionOrder: string[],        // Default traversal order
 *   currentQuestionId: string | null,
 *   answeredQuestions: [{           // Full Q&A log
 *     questionId, question, answer, effects, timestamp, conditionContext
 *   }],
 *   ruledOutConditions: Set<string>,// Conditions that should be skipped entirely
 *   suspectedConditions: Map<string, { likelihood, reasons, triggerAnswers }>,
 *   redFlags: [],
 *   isComplete: boolean,
 *   completionReason: string,
 *   startedAt: string,
 * }
 *
 * @module BranchingAssessmentEngine
 */

// ============================================================================
// CONSTANTS
// ============================================================================

const LIKELIHOOD_INCREMENT = 15;
const LIKELIHOOD_DECREMENT = 15;
const INITIAL_LIKELIHOOD = 50;
const HIGH_CONFIDENCE_THRESHOLD = 85;
const LOW_CONFIDENCE_THRESHOLD = 20;

// ============================================================================
// ENGINE INITIALIZATION
// ============================================================================

/**
 * Initialize a new assessment engine state from JSON rules
 * @param {Object} rulesJson - The loaded JSON rules for the region
 * @returns {Object} Initial engine state
 */
export function initializeEngine(rulesJson, biodata = null, options = {}) {
  const role = options.role || biodata?.role || 'patient';
  if (!rulesJson || !rulesJson.conditions) {
    throw new Error('Invalid rules JSON: missing conditions array');
  }

  // Build questions map and order for efficient lookup
  const questionsMap = new Map();
  const questionOrder = [];
  const conditionQuestions = new Map(); // Track which questions belong to which condition

    // Demographic gating state (conditions ruled out by entry_criteria)
    const ruledOutConditions = new Set();
    const skippedQuestions = new Set();
    const entryGatedConditions = []; // Names ruled out by demographic mismatch (for traceability)

    rulesJson.conditions.forEach((condition) => {
      const conditionName = condition.name;
      conditionQuestions.set(conditionName, []);

      (condition.questions || []).forEach((q) => {
        // Normalize question structure
        const normalizedQuestion = normalizeQuestion(q, conditionName);
        questionsMap.set(normalizedQuestion.id, normalizedQuestion);
        questionOrder.push(normalizedQuestion.id);
        conditionQuestions.get(conditionName).push(normalizedQuestion.id);
      });
    });

    // Initialize suspected conditions tracking
    const suspectedConditions = new Map();
    rulesJson.conditions.forEach((condition) => {
      // General Assessment is always active
      if (condition.name === 'General Assessment' || condition.is_general) {
        suspectedConditions.set(condition.name, {
          likelihood: INITIAL_LIKELIHOOD,
          reasons: [],
          triggerAnswers: [],
          questionCount: condition.questions?.length || 0,
          isGeneral: true,
        });
      } else {
        // Other conditions start as potential (not yet suspected)
        suspectedConditions.set(condition.name, {
          likelihood: INITIAL_LIKELIHOOD,
          reasons: [],
          triggerAnswers: [],
          questionCount: condition.questions?.length || 0,
          isGeneral: false,
          active: false, // Not yet being investigated
        });
      }
    });

    // Apply demographic gating: rule out conditions whose entry_criteria
    // (age/sex) do not match the patient. This lets the engine skip questions
    // that are not meant for the patient (e.g. Sever's Disease ~10 yrs,
    // Calcaneal Bursitis 65+) based on the age/sex they entered.
    for (const condition of rulesJson.conditions) {
      if (condition.is_general) continue;

      const evaluation = evaluateEntryCriteria(condition, biodata);
      if (!evaluation.hasCriteria) continue;

      if (evaluation.ruleOut) {
        ruledOutConditions.add(condition.name);
        entryGatedConditions.push(condition.name);

        // Mark all of this condition's questions as skipped
        const condQuestions = conditionQuestions.get(condition.name) || [];
        condQuestions.forEach((qId) => skippedQuestions.add(qId));

        const condState = suspectedConditions.get(condition.name);
        if (condState) {
          suspectedConditions.set(condition.name, {
            ...condState,
            active: false,
            ruledOut: true,
            ruledOutReason: {
              question: 'Patient demographics',
              answer: `Age ${biodata?.age ?? 'n/a'}${biodata?.sex ? `, ${biodata.sex}` : ''}`,
            },
          });
        }
      } else if (evaluation.softMismatch) {
        // Demographics don't align but condition is still possible (e.g. a girl
        // with Sever's). Lower its likelihood without ruling it out.
        const condState = suspectedConditions.get(condition.name);
        if (condState) {
          suspectedConditions.set(condition.name, {
            ...condState,
            likelihood: Math.max(
              0,
              (condState.likelihood || INITIAL_LIKELIHOOD) - LIKELIHOOD_DECREMENT
            ),
          });
        }
      } else if (evaluation.matched) {
        // Demographics match the entry criteria — nudge likelihood up.
        const condState = suspectedConditions.get(condition.name);
        if (condState) {
          suspectedConditions.set(condition.name, {
            ...condState,
            likelihood: Math.min(
              100,
              (condState.likelihood || INITIAL_LIKELIHOOD) + LIKELIHOOD_INCREMENT
            ),
          });
        }
      }
    }

    return {
      region: rulesJson.region,
      title: rulesJson.title,
      conditions: rulesJson.conditions,
      questionsMap,
      questionOrder,
      conditionQuestions,
      currentQuestionId: questionOrder[0] || null,
      answeredQuestions: [],
      ruledOutConditions,
      suspectedConditions,
      redFlags: [],
      isComplete: false,
      completionReason: null,
      startedAt: new Date().toISOString(),
      // Branching state
      pendingJump: null, // If set, next question will be this ID
      skippedQuestions, // Questions that have been skipped
      biodata, // Patient biodata snapshot (used for demographic gating / replay)
      entryGatedConditions, // Conditions ruled out by demographic mismatch
      temporaryDiagnosis: null, // Set when a red final-step answer confirms a condition
      role, // 'patient' bypasses clinician-only steps; 'clinician' sees them
      skippedClinicianTests: [], // observation/provocative/imaging steps bypassed
      pendingRedFlag: null, // clinician-only log marker; never shown to patient
      pendingDiagnosis: null, // all-red condition awaiting a document rule-out
      clinicianSuspicions: [], // clinician-confirmation-only suspicions, never patient diagnosis
      unknownQuestions: [], // explicitly skipped non-required questions, never counted answered
      skipRejectedQuestionId: null,
    };
}

/**
 * Evaluate a condition's entry_criteria against the patient's demographics.
 *
 * Age criteria are soft signalling (likelihood only, never hard gating except approximate child bands) because doc bands are typical ranges; hard gating left age gaps with no condition asked. Former hard gating (rule the condition out when the patient's age
 * falls outside the documented band) because age-specific conditions such as
 * Sever's Disease (≈10 yrs) and Calcaneal Bursitis (65+) genuinely do not
 * occur outside those ranges. Sex criteria use SOFT signalling only — they
 * adjust likelihood but never rule a condition out, since most MSK conditions
 * can affect any sex (e.g. Sever's can occur in girls despite the typical
 * male predominance).
 *
 * @param {Object} condition - Condition definition (with entry_criteria)
 * @param {Object|null} biodata - Patient biodata ({ age, sex })
 * @returns {{ hasCriteria: boolean, ruleOut: boolean, softMismatch: boolean }}
 */
function evaluateEntryCriteria(condition, biodata) {
  const criteria = condition.entry_criteria || [];
  if (!biodata || !Array.isArray(criteria) || criteria.length === 0) {
    return { hasCriteria: false, ruleOut: false, softMismatch: false };
  }

  const age = Number.isFinite(Number(biodata.age)) && biodata.age !== null && biodata.age !== ''
    ? Number(biodata.age)
    : null;
  const sex = (biodata.sex || '').trim().toLowerCase();

  let ruleOut = false;
  let softMismatch = false;
  let parsed = false;
  let relevantPresent = false;
  let relevantMissing = false;

  for (const criterion of criteria) {
    const type = (criterion.type || '').toLowerCase();
    const desc = (criterion.description || '').toLowerCase();

    // Sex part is evaluated independently: a criterion can carry both
    // ("Age (60-69) and Male."). Word boundaries matter: "female" must not
    // also count as "male". Sex is soft signal only, never a hard gate.
    const wantsMale = /\bmale\b|\bmen\b|\bman\b/.test(desc);
    const wantsFemale = /\bfemale\b|\bwomen\b|\bwoman\b/.test(desc);
    if (type === 'sex' || wantsMale || wantsFemale) {
      if (sex && wantsMale && !wantsFemale && sex !== 'male') softMismatch = true;
      if (sex && wantsFemale && !wantsMale && sex !== 'female') softMismatch = true;
      if (wantsMale || wantsFemale) { parsed = true; if (sex) relevantPresent = true; else relevantMissing = true; }
    }

    const isAge =
      type === 'age' ||
      desc.includes('age') ||
      desc.includes('yrs') ||
      desc.includes('years') ||
      /\d+\s*-\s*\d+/.test(desc) ||
      /\bteens?\b/.test(desc);
    if (!isAge) continue;
    if (age != null) relevantPresent = true; else relevantMissing = true;

    // Postmenopausal women: soft signal (older females), not a hard gate.
    if (desc.includes('postmenopausal') || desc.includes('post-menopausal')) {
      parsed = true;
      if (age != null && age < 45) softMismatch = true;
      if (sex && sex !== 'female') softMismatch = true;
      continue;
    }

    // "teens and early adults" / "teenagers": roughly 13-30.
    if (/\bteens?\b|teenager/.test(desc)) {
      parsed = true;
      const upper = desc.includes('early adult') ? 30 : 19;
      if (age != null && (age < 13 || age > upper)) softMismatch = true;
      continue;
    }

    // Range first: "40 - 55", "40-59", "18-25", "50-60 years", "60-69".
    const range = desc.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
    if (range) {
      parsed = true;
      const lo = parseInt(range[1], 10);
      const hi = parseInt(range[2], 10);
      if (age != null && (age < lo || age > hi)) softMismatch = true;
      continue;
    }

    // Decade: "40s" means 40-49.
    const decade = desc.match(/(\d)0s\b/);
    if (decade) {
      parsed = true;
      const lo = parseInt(decade[1], 10) * 10;
      if (age != null && (age < lo || age > lo + 9)) softMismatch = true;
      continue;
    }

    const numberMatch = desc.match(/(\d+)\s*(?:yrs?|years?)?/);
    if (!numberMatch) continue;
    const target = parseInt(numberMatch[1], 10);
    parsed = true;

    if (/and older|older|above|over|>=|\+/.test(desc)) {
      // "above 40" excludes 40 itself; "40 and older" includes it.
      const strictAbove = /\b(above|over)\b/.test(desc) && !/and older/.test(desc);
      if (age != null && (strictAbove ? age <= target : age < target)) softMismatch = true;
    } else if (/below|under|younger|</.test(desc)) {
      // "Below 40": rule out older (40 itself is outside "below 40").
      if (age != null && age >= target) softMismatch = true;
    } else {
      // "about 10 yrs": approximate band (±3 years).
      if (age != null && Math.abs(age - target) > 3) ruleOut = true;
    }
  }

  // Missing biodata must never earn the demographic match boost, and
  // unparseable criteria must not grant it either.
  return {
    hasCriteria: parsed && relevantPresent,
    ruleOut,
    softMismatch,
    matched: parsed && relevantPresent && !relevantMissing && !softMismatch && !ruleOut,
  };
}

/**
 * Clean leading question numbers (e.g. '20. ', '2. ', '14) ')
 * and parenthetical clinical notes / sign names (e.g. '(Cinema sign)', '(question mark sign)')
 */
export function cleanQuestionText(str) {
  if (typeof str !== 'string') return str;
  let clean = str.replace(/^\s*\d+[\.\)\:-]\s*/, '').trim();
  clean = clean
    .replace(
      /\s*\((Cinema sign|question mark sign|Subacute Tendinitis|Dead-arm syndrome|Link to question[^)]*)\)\s*/gi,
      ' '
    )
    .trim();
  clean = clean
    .replace(/\s+\./g, '.')
    .replace(/\s+\?/g, '?')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ');
  return clean;
}

/**
 * Clean leading option numbers/letters (e.g. 'a. ', 'b. ', 'a) ', '1. ')
 * and parenthetical clinical annotations e.g. ' (Rule out nerve involvement)'
 */
export function cleanOptionText(str) {
  if (typeof str !== 'string') return str;
  let clean = str.replace(/^\s*([a-zA-Z]|\d{1,2})[\.\)]\s+/, '').trim();
  clean = clean.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  return clean;
}

/**
 * Extract bracket annotation from raw option string if present
 */
export function extractBracketText(str) {
  if (typeof str !== 'string') return null;
  const match = str.match(/\(([^)]+)\)/);
  return match ? match[1] : null;
}

/**
 * Normalize a question to ensure consistent structure
 */
const KNOWN_DUPLICATE_TWINS = {
  wrist_region_q62: {
    duplicateOf: 'wrist_region_q24',
    duplicateAnswerMap: { Yes: 'Yes', 'Fall on outstretched hand': 'Yes' },
  },
  wrist_region_q64: {
    duplicateOf: 'wrist_region_q27',
    duplicateAnswerMap: { Yes: 'Wrist movement or gripping', No: 'No change' },
  },
  wrist_region_q65: {
    duplicateOf: 'wrist_region_q26',
    duplicateAnswerMap: { Yes: 'Yes' },
  },
  shoulder_calcific_onset: {
    duplicateOf: 'shoulder_q3',
    duplicateAnswerMap: { Gradual: 'Gradual', Sudden: 'Sudden' },
  },
  shoulder_q34: {
    duplicateOf: 'shoulder_initial_cannot_lift',
    duplicateAnswerMap: { Yes: 'No' },
  },
};

function normalizeQuestion(rawQuestion, conditionName) {
  const rawQText = rawQuestion.questionText || rawQuestion.question;
  const questionClean = cleanQuestionText(rawQText);
  const questionBracket = extractBracketText(rawQText);

  const answers = (rawQuestion.options || rawQuestion.answers || []).map((a) => {
    const rawVal = typeof a === 'string' ? a : a.value;
    const cleanDisplay = cleanOptionText(rawVal);
    const bracketAnnotation = extractBracketText(rawVal);

    return {
      value: cleanDisplay,
      rawValue: rawVal,
      bracketAnnotation,
      effects: {
        nextQuestionId:
          a.effects?.nextQuestionId ||
          a.effects?.next_question_id ||
          (Array.isArray(a.effects?.next_questions) && a.effects.next_questions.length > 0
            ? a.effects.next_questions[0]
            : typeof a.effects?.next_questions === 'string'
            ? a.effects.next_questions
            : null) ||
          a.next ||
          a.nextQuestion ||
          null,
        skipToQuestionId:
          a.effects?.skipToQuestionId ||
          a.effects?.skip_to_question_id ||
          (Array.isArray(a.effects?.skip_to_questions) && a.effects.skip_to_questions.length > 0
            ? a.effects.skip_to_questions[0]
            : typeof a.effects?.skip_to_questions === 'string'
            ? a.effects.skip_to_questions
            : null) ||
          null,
        triggeredConditions:
          a.effects?.triggeredConditions || a.effects?.triggered_conditions || [],
        excludedConditions:
          a.effects?.excludedConditions ||
          a.effects?.excluded_conditions ||
          // Map legacy rule_out to excludedConditions for backward compatibility
          a.effects?.rule_out ||
          [],
        increaseLikelihood:
          a.effects?.increaseLikelihood || a.effects?.increase_likelihood || [],
        decreaseLikelihood:
          a.effects?.decreaseLikelihood || a.effects?.decrease_likelihood || [],
        redFlag: a.effects?.red_flag || a.effects?.redFlag || false,
        redFlagText: a.effects?.red_flag_text || a.effects?.redFlagText || null,
        terminateAssessment:
          a.effects?.terminateAssessment || a.effects?.terminate_assessment || false,
        optionColor: a.effects?.optionColor || a.effects?.option_color || null,
      },
    };
  });

  return {
    id: rawQuestion.id,
    question: questionClean,
    rawQuestionText: rawQText,
    questionBracket,
    condition: conditionName,
    category: rawQuestion.category || 'general',
    answers,
    requiredConditions:
      rawQuestion.requiredConditions || rawQuestion.required_conditions || [],
    excludedIfConditions:
      rawQuestion.excludedIfConditions || rawQuestion.excluded_if_conditions || [],
    isGating: rawQuestion.isGating || rawQuestion.is_gating || false,
    mandatory:
      rawQuestion.mandatory === true ||
      rawQuestion.required === true ||
      String(rawQuestion.category || '').toLowerCase() === 'location' ||
      answers.some(
        (a) => a.effects.optionColor === 'red' || a.effects.redFlag === true
      ),
    required:
      rawQuestion.mandatory === true ||
      rawQuestion.required === true ||
      String(rawQuestion.category || '').toLowerCase() === 'location' ||
      answers.some(
        (a) => a.effects.optionColor === 'red' || a.effects.redFlag === true
      ),
    metadata: rawQuestion.metadata || {},
    inputType: rawQuestion.inputType || 'select',
    sourceLine: rawQuestion.source_line,
    // Parentheses in the question text are an aside, not a clinician-only
    // marker: they must not hide a patient question. Only an explicit
    // patientVisible:false (or clinicianOnly below) hides it.
    patientVisible:
      rawQuestion.patientVisible !== undefined ? rawQuestion.patientVisible : true,
    // Observation / provocative / imaging steps are examiner work. Patients
    // bypass them (recorded, lowers confidence, never blocks); clinicians see them.
    clinicianOnly:
      rawQuestion.clinicianOnly === true ||
      rawQuestion.clinician_only === true ||
      ['observation', 'provocative', 'special-test', 'imaging'].includes(
        String(rawQuestion.category || '').toLowerCase()
      ),
    // Conditional child: only shown when the parent answer matches.
    dependsOn: rawQuestion.dependsOn || rawQuestion.depends_on || null,
    // Known duplicate twins are also declared in the rules JSON. The
    // engine fallback keeps carry-over working even if a browser/CDN
    // serves a stale rules file from before duplicateOf was added
    // (live wrist retest re-asked scaphoid trauma/movement/swelling).
    duplicateOf:
      rawQuestion.duplicateOf || rawQuestion.duplicate_of ||
      KNOWN_DUPLICATE_TWINS[rawQuestion.id]?.duplicateOf || null,
    duplicateAnswerMap:
      rawQuestion.duplicateAnswerMap || rawQuestion.duplicate_answer_map ||
      KNOWN_DUPLICATE_TWINS[rawQuestion.id]?.duplicateAnswerMap || null,
    ruleOutProbe: rawQuestion.ruleOutProbe === true || rawQuestion.rule_out_probe === true,
    suppressedDuplicateCredit:
      rawQuestion.suppressedDuplicateCredit === true ||
      rawQuestion.suppressed_duplicate_credit === true,
    help: rawQuestion.help || rawQuestion.metadata?.help || null,
  };
}

// ============================================================================
// QUESTION RESOLUTION
// ============================================================================

/**
 * Check if a condition is treated as general/initial assessment
 */
function isGeneralCondition(state, conditionName) {
  if (!conditionName) return false;
  if (
    conditionName === 'Non-specific low-back pain' ||
    conditionName === 'Initial Assessment' ||
    conditionName === 'General Assessment'
  ) {
    return true;
  }
  const condState = state.suspectedConditions.get(conditionName);
  return condState?.isGeneral === true;
}

function conditionDefinition(state, conditionName) {
  return (state.conditions || []).find((c) => c.name === conditionName) || null;
}

function normalizedAnswerValue(value) {
  return String(value ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').trim().toLowerCase();
}

function answerMatchesValues(answer, values) {
  const wanted = (values || []).map(normalizedAnswerValue);
  const got = [normalizedAnswerValue(answer), ...String(answer ?? '').split(',').map(normalizedAnswerValue)];
  return got.some((g) => wanted.includes(g));
}

function questionRedValues(question) {
  return [...(question.answers || []), ...(question.options || [])]
    .filter((a) => (a.effects || {}).optionColor === 'red')
    .map((a) => a.value);
}

function isSuppressedDuplicate(state, question) {
  const rules = Array.isArray(question.dependsOn) ? question.dependsOn : [question.dependsOn];
  return rules.some((rule) => {
    if (!rule?.exclude || !rule.questionId) return false;
    const parent = state.answeredQuestions.find((aq) => aq.questionId === rule.questionId);
    return !!parent && answerMatchesValues(parent.answer, rule.values || []);
  });
}

/**
 * Duplicate carry-over with answer mapping. The same concept (onset,
 * description, aggravator, relief, clicking, instability, trauma,
 * swelling) is asked once in the first block that reaches it; later
 * blocks' twins are suppressed and inherit the answer, translated
 * through duplicateAnswerMap when option wording differs between
 * blocks (e.g. OA "Dull, aching" -> FAI "Dull"). A twin answer with
 * no mapping (OA aggravator "Rest" has no FAI equivalent) does not
 * suppress the duplicate: that block still asks its own question.
 * Returns the mapped answer value, or null when not carried over.
 */
function duplicateCarriedAnswer(state, question) {
  if (!question?.duplicateOf) return null;
  if ((state.answeredQuestions || []).some((aq) => aq.questionId === question.id)) return null;
  const twin = (state.answeredQuestions || []).find(
    (aq) => aq.questionId === question.duplicateOf
  );
  if (!twin) return null;
  const map = question.duplicateAnswerMap;
  if (!map) return twin.answer;
  if (Object.prototype.hasOwnProperty.call(map, twin.answer)) return map[twin.answer];
  const key = Object.keys(map).find(
    (k) => k.toLowerCase() === String(twin.answer).toLowerCase()
  );
  return key ? map[key] : null;
}

/**
 * Complete an all-red / any-red diagnosis, or defer it while a document
 * rule-out condition or confirming question is still outstanding.
 */
// Document "(Confirmation)" conditions whose defining items are blue
// clinician tests (hourglass/bicipital/rupture biceps): patient answers
// may raise a clinician suspicion, never a patient-facing diagnosis.
const CLINICIAN_CONFIRMATION_ONLY = new Set([
  'Hourglass Biceps', 'Bicipital Tendinitis', 'Biceps Tendon Rupture',
]);
function isClinicianConfirmationOnly(state, conditionName) {
  return (
    conditionDefinition(state, conditionName)?.clinician_confirmation_only === true ||
    CLINICIAN_CONFIRMATION_ONLY.has(conditionName)
  );
}

function deferOrCompleteDiagnosis(newState, hostCondition) {
  const hostDef = conditionDefinition(newState, hostCondition);
  if (isClinicianConfirmationOnly(newState, hostCondition) && newState.role !== 'clinician') {
    newState.clinicianSuspicions = [
      ...(newState.clinicianSuspicions || []).filter((c) => c.name !== hostCondition),
      {
        name: hostCondition,
        likelihood: newState.suspectedConditions.get(hostCondition)?.likelihood ?? null,
        tests: hostDef.recommended_tests || hostDef.tests || [],
      },
    ];
    (newState.conditionQuestions.get(hostCondition) || []).forEach((qId) => {
      if (!newState.answeredQuestions.some((aq) => aq.questionId === qId)) {
        newState.skippedQuestions.add(qId);
      }
    });
    return;
  }
  // Entries are condition names, or { condition, when: { questionId,
  // values } } for a rule-out that only applies on a trigger answer
  // (hip OA clicking Yes must rule out labral; clicking No must not
  // force a labral probe before OA can be named).
  const ruleOutConditions = (hostDef?.rule_out_before_diagnosis || [])
    .map((entry) =>
      typeof entry === 'string' ? { condition: entry } : entry
    )
    .filter(
      (entry) =>
        entry.condition &&
        entry.condition !== hostCondition &&
        !newState.ruledOutConditions.has(entry.condition) &&
        newState.temporaryDiagnosis !== entry.condition &&
        (!entry.when ||
          dependsOnSatisfied(newState.answeredQuestions, entry.when))
    )
    .map((entry) => entry.condition);
  const confirmAfter = (hostDef?.confirm_after_questions || []).filter((qId) => {
    const q = newState.questionsMap.get(qId);
    if (!q || newState.answeredQuestions.some((aq) => aq.questionId === qId)) return false;
    if ((newState.unknownQuestions || []).some((uq) => uq.questionId === qId)) return false;
    if (!dependsOnSatisfied(newState.answeredQuestions, q.dependsOn)) return false;
    if (q.clinicianOnly && newState.role !== 'clinician') return false;
    if (q.patientVisible === false && newState.role !== 'clinician') return false;
    return true;
  });
  if (ruleOutConditions.length > 0 || confirmAfter.length > 0) {
    newState.pendingDiagnosis = {
      condition: hostCondition,
      ruleOutConditions,
      confirmAfterQuestions: confirmAfter,
    };
    const targetId =
      confirmAfter[0] ||
      ruleOutConditions
        .flatMap((name) => newState.conditionQuestions.get(name) || [])
        .find((qId) => {
          const q = newState.questionsMap.get(qId);
          // canShowQuestion also skips duplicate questions already
          // answered in an earlier block, so the jump lands on the
          // first rule-out question that will actually be asked.
          return (
            q &&
            !newState.answeredQuestions.some((aq) => aq.questionId === qId) &&
            !(newState.unknownQuestions || []).some((uq) => uq.questionId === qId) &&
            canShowQuestion(newState, q)
          );
        });
    if (targetId) newState.pendingJump = targetId;
    return;
  }
  newState.pendingDiagnosis = null;
  newState.isComplete = true;
  newState.completionReason = 'diagnosed_by_red_option';
  newState.temporaryDiagnosis = hostCondition;
}

function ruleOutConditionInState(newState, conditionName, reasonQuestion, reasonAnswer) {
  newState.ruledOutConditions.add(conditionName);
  (newState.conditionQuestions.get(conditionName) || []).forEach((qId) => {
    if (!newState.answeredQuestions.some((aq) => aq.questionId === qId)) {
      newState.skippedQuestions.add(qId);
    }
  });
  const condState = newState.suspectedConditions.get(conditionName);
  if (condState) {
    newState.suspectedConditions.set(conditionName, {
      ...condState,
      active: false,
      ruledOut: true,
      ruledOutReason: { question: reasonQuestion, answer: reasonAnswer },
    });
  }
}

/**
 * Emergency screen mode (`diagnosis_mode: "any_red"`): every eligible
 * question in the block is asked, a non-red answer never discards the
 * rest, and one or more red answers diagnose at block end. Zero reds
 * rules the screen out and flow continues. Used for cauda equina and
 * spinal infection/tumour screening, where a single trigger matters.
 */
function settleAnyRedCondition(newState, hostCondition) {
  const hostDef = conditionDefinition(newState, hostCondition);
  if (!hostDef || hostDef.diagnosis_mode !== 'any_red') return;
  if (newState.isComplete || newState.ruledOutConditions.has(hostCondition)) return;
  if (newState.temporaryDiagnosis === hostCondition) return;
  const questions = (newState.conditionQuestions.get(hostCondition) || [])
    .map((qId) => newState.questionsMap.get(qId))
    .filter(Boolean)
    .filter((q) => {
      if (q.patientVisible === false && newState.role !== 'clinician') return false;
      if (q.clinicianOnly && newState.role !== 'clinician') return false;
      const isPendingRuleOut =
        newState.pendingDiagnosis?.ruleOutConditions?.includes(hostCondition);
      if (!isPendingRuleOut && !dependsOnSatisfied(newState.answeredQuestions, q.dependsOn)) {
        return false;
      }
      return true;
    });
  if (!questions.length) return;
  const settled = questions.every(
    (q) =>
      newState.answeredQuestions.some((aq) => aq.questionId === q.id) ||
      (newState.unknownQuestions || []).some((uq) => uq.questionId === q.id)
  );
  if (!settled) return;
  const hasRed = questions.some((q) => {
    const redValues = questionRedValues(q);
    return newState.answeredQuestions.some(
      (aq) => aq.questionId === q.id && answerMatchesValues(aq.answer, redValues)
    );
  });
  if (hasRed) {
    const condState = newState.suspectedConditions.get(hostCondition);
    if (condState) {
      newState.suspectedConditions.set(hostCondition, {
        ...condState,
        active: true,
        likelihood: Math.max(condState.likelihood || INITIAL_LIKELIHOOD, 85),
      });
    }
    deferOrCompleteDiagnosis(newState, hostCondition);
  } else {
    ruleOutConditionInState(
      newState,
      hostCondition,
      'Emergency screen completed with no trigger answer',
      'No'
    );
  }
}

/**
 * Diagnosis of exclusion (`fallback_diagnosis` on a general block, e.g.
 * non-specific low-back pain): only at natural completion, only when no
 * condition diagnosed, and only when every required screen answer holds.
 */
function findFallbackDiagnosis(state) {
  if (state.temporaryDiagnosis || state.pendingDiagnosis) return null;
  for (const cond of state.conditions || []) {
    const fallback = cond.fallback_diagnosis;
    if (!fallback) continue;
    if (isClinicianConfirmationOnly(state, cond.name) && state.role !== 'clinician') continue;
    if (state.ruledOutConditions?.has(cond.name) && !cond.is_general) continue;
    const requires = fallback === true ? {} : fallback.requires || {};
    const answersOk = Object.entries(requires).every(([qId, values]) => {
      const aq = (state.answeredQuestions || []).find((a) => a.questionId === qId);
      return !!aq && answerMatchesValues(aq.answer, values);
    });
    if (!answersOk) continue;
    if (fallback !== true && fallback.requires_no_red_flags && (state.redFlags || []).length > 0) {
      continue;
    }
    return cond.name;
  }
  return null;
}

function applyFallbackDiagnosis(newState) {
  const fallback = findFallbackDiagnosis(newState);
  if (!fallback) return false;
  newState.temporaryDiagnosis = fallback;
  newState.isComplete = true;
  newState.completionReason = 'fallback_diagnosis';
  const condState = newState.suspectedConditions.get(fallback);
  if (condState) {
    newState.suspectedConditions.set(fallback, {
      ...condState,
      active: true,
      likelihood: Math.max(condState.likelihood || INITIAL_LIKELIHOOD, 70),
    });
  }
  return true;
}

/**
 * Get the next valid question to display based on current state
 * This is the core branching logic
 * @param {Object} state - Current engine state
 * @returns {Object|null} Next question object or null if complete
 */
export function getCurrentQuestion(state) {
  if (state.isComplete) {
    return null;
  }

  // If there's a pending jump (from a previous answer), use that
  if (state.pendingJump) {
    const jumpQuestion = state.questionsMap.get(state.pendingJump);
    if (jumpQuestion && canShowQuestion(state, jumpQuestion)) {
      return formatQuestionForDisplay(state, jumpQuestion);
    }
    // If jump target is invalid or ruled out, continue with normal flow
  }

  // Find next valid question from current position
  const currentIndex = state.currentQuestionId
    ? state.questionOrder.indexOf(state.currentQuestionId)
    : 0;

  for (let i = currentIndex; i < state.questionOrder.length; i++) {
    const questionId = state.questionOrder[i];

    // Skip already answered questions
    if (state.answeredQuestions.some((aq) => aq.questionId === questionId)) {
      continue;
    }

    if ((state.unknownQuestions || []).some((uq) => uq.questionId === questionId)) continue;
    const candidate = state.questionsMap.get(questionId);
    const probeExempt = candidate?.ruleOutProbe &&
      dependsOnSatisfied(state.answeredQuestions, candidate.dependsOn);
    if (state.skippedQuestions.has(questionId) && !probeExempt) {
      continue;
    }

    const question = state.questionsMap.get(questionId);
    if (question && canShowQuestion(state, question)) {
      return formatQuestionForDisplay(state, question);
    }
  }

  // No more questions available
  return null;
}

/**
 * dependsOn may be one rule or an array of rules (all must pass).
 * A rule with exclude:true passes when the parent answer is NOT listed,
 * used to suppress a duplicate already asked in another branch. If the
 * parent was never asked, an exclude rule passes (nothing to suppress
 * against), while a positive rule still fails.
 */
export function dependsOnSatisfied(answeredQuestions, dependsOn) {
  if (!dependsOn) return true;
  const rules = Array.isArray(dependsOn) ? dependsOn : [dependsOn];
  return rules.every((rule) => {
    if (Array.isArray(rule?.anyOf)) {
      return rule.anyOf.some((sub) => dependsOnSatisfied(answeredQuestions, sub));
    }
    if (!rule?.questionId) return true;
    const parent = (answeredQuestions || []).find(
      (aq) => aq.questionId === rule.questionId
    );
    if (!parent) return !!rule.exclude;
    // Option display strips parentheticals, so compare without them:
    // "Front of the knee (around the kneecap)" answers as "Front of the knee".
    const norm = (v) =>
      String(v).replace(/\s*\([^)]*\)\s*/g, ' ').trim().toLowerCase();
    const wanted = (rule.values || []).map(norm);
    if (!wanted.length) return true;
    // Full answer first: single-select values may themselves contain commas
    // (e.g. wrist finger distribution); split only as multiselect fallback.
    const got = [
      norm(parent.answer || ''),
      ...String(parent.answer || '').split(',').map(norm),
    ];
    const matches = got.some((g) => wanted.includes(g));
    return rule.exclude ? !matches : matches;
  });
}

/**
 * Determine if a question should be shown based on current state
 * @param {Object} state - Current engine state
 * @param {Object} question - Question to evaluate
 * @returns {boolean} Whether question should be shown
 */
export function canShowQuestion(state, question) {
  // 1. Check if question's condition is ruled out. A clinician rule-out
  // probe triggered by that very answer (cough/restriction Yes) stays
  // reachable for clinicians and listed as skipped for patients.
  if (
    question.condition &&
    state.ruledOutConditions.has(question.condition) &&
    !isGeneralCondition(state, question.condition) &&
    !(question.ruleOutProbe && dependsOnSatisfied(state.answeredQuestions, question.dependsOn))
  ) {
    return false;
  }

  // 1a. Respect patient visibility flag
  if (question.patientVisible === false && state.role !== 'clinician') {
    return false;
  }

  // 1b. Clinician-only steps (observation/provocative/imaging) are bypassed
  // for patients. They are recorded as skipped in processAnswer/getCurrentQuestion
  // via collectSkippedClinicianTests, never shown as patient questions.
  if (question.clinicianOnly && state.role !== 'clinician') {
    return false;
  }

  // 1c. Conditional child question(s): every dependsOn rule must pass.
  // A pending document rule-out may probe its condition even when the
  // general answers did not route there first (medial positive, then
  // ulnar rule-out despite tingling No).
  const isPendingRuleOut =
    state.pendingDiagnosis?.ruleOutConditions?.includes(question.condition);
  if (
    !isPendingRuleOut &&
    !dependsOnSatisfied(state.answeredQuestions, question.dependsOn)
  ) {
    return false;
  }

  // Duplicate already answered in an earlier block: never re-ask the
  // same concept (onset/description/aggravator gates) in a later block.
  if (duplicateCarriedAnswer(state, question) != null) return false;

  // 2. Check excludedIfConditions - skip if any listed condition is ruled out
  if (question.excludedIfConditions && question.excludedIfConditions.length > 0) {
    for (const excludedCond of question.excludedIfConditions) {
      if (state.ruledOutConditions.has(excludedCond)) {
        return false;
      }
    }
  }

  // 3. Check requiredConditions - only show if ALL listed conditions are active/suspected
  if (question.requiredConditions && question.requiredConditions.length > 0) {
    for (const reqCond of question.requiredConditions) {
      const condState = state.suspectedConditions.get(reqCond);
      // Condition must be suspected (active) and not ruled out
      if (!condState || !condState.active || state.ruledOutConditions.has(reqCond)) {
        return false;
      }
    }
  }

  // 4. For condition-specific questions (non-General), check if condition is being investigated
  if (question.condition && question.condition !== 'General Assessment') {
    const condState = state.suspectedConditions.get(question.condition);
    // Skip condition questions if condition isn't active yet (needs to be triggered first)
    // UNLESS this is the first question for this condition (allows investigation to start)
    const conditionQuestions = state.conditionQuestions.get(question.condition) || [];
    const isFirstConditionQuestion = conditionQuestions[0] === question.id;

    // For now, allow condition questions if condition hasn't been explicitly ruled out
    // This maintains backward compatibility while adding rule-out capability
    if (
      state.ruledOutConditions.has(question.condition) &&
      !isGeneralCondition(state, question.condition) &&
      !(question.ruleOutProbe && dependsOnSatisfied(state.answeredQuestions, question.dependsOn))
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Format question for display in component
 */
function formatQuestionForDisplay(state, question) {
  // Calculate progress metrics
  const totalQuestions = state.questionOrder.length;
  const answeredCount = state.answeredQuestions.length;
  const skippedCount = state.skippedQuestions.size;

  // Estimate remaining questions (excluding ruled-out conditions)
  let remainingEstimate = 0;
  for (const qId of state.questionOrder) {
    if (!state.answeredQuestions.some((aq) => aq.questionId === qId)) {
      const q = state.questionsMap.get(qId);
      if (q && canShowQuestion(state, q)) {
        remainingEstimate++;
      }
    }
  }

  return {
    id: question.id,
    question: question.question,
    answers: question.answers,
    category: question.category,
    inputType: question.inputType,
    metadata: question.metadata,
    conditionName: question.condition,
    isGating: question.isGating,
    mandatory: !!question.mandatory,
    required: !!question.required,
    clinicianOnly: !!question.clinicianOnly,
    help: question.help || null,
    // Progress info
    answeredCount: state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length,
    unknownCount: (state.unknownQuestions || []).length,
    totalQuestions,
    remainingEstimate,
    progressPercent: Math.round(
      (state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length /
        Math.max(1, state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length + remainingEstimate)) * 100
    ),
    ruledOutCount: state.ruledOutConditions.size,
    skippedCount,
  };
}

// ============================================================================
// ANSWER PROCESSING
// ============================================================================

/**
 * Process an answer and update engine state with branching logic
 * @param {Object} state - Current engine state
 * @param {string} questionId - ID of the question being answered
 * @param {string} answerValue - The selected answer value
 * @returns {Object} Updated engine state
 */
export function normalizeRegionId(region) {
  const r = String(region || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (['low_back','lower_back','lowback','lowerback'].includes(r)) return 'lumbar';
  return r.replace(/_region$/, '');
}

export function isEngineForRegion(state, selectedRegion) {
  if (!state || !selectedRegion) return false;
  return normalizeRegionId(state.region) === normalizeRegionId(selectedRegion);
}

export function processAnswer(state, questionId, answerValue) {
  const question = state.questionsMap.get(questionId);
  if (!question) {
    console.warn(`Question not found: ${questionId}`);
    return state;
  }

  // Required questions (location, document-red defining, red-flag screen,
  // or explicitly mandatory) cannot be skipped. A skip attempt neither
  // advances nor records an answer, so it cannot silently eliminate a
  // condition or submit an empty assessment.
  if (answerValue === 'Skipped' && question.required) {
    return { ...state, skipRejectedQuestionId: questionId };
  }
  // Non-required skip is unknown, not answered and not a negative answer.
  if (answerValue === 'Skipped') {
    const currentIndex = state.questionOrder.indexOf(questionId);
    const newState = {
      ...state,
      currentQuestionId: state.questionOrder[currentIndex + 1] || null,
      pendingJump: null,
      skippedQuestions: new Set(state.skippedQuestions),
      unknownQuestions: [
        ...(state.unknownQuestions || []).filter((uq) => uq.questionId !== questionId),
        { questionId, question: question.question, conditionContext: question.condition, timestamp: new Date().toISOString() },
      ],
      skipRejectedQuestionId: null,
    };
    newState.skippedQuestions.add(questionId);
    if (question.condition) settleAnyRedCondition(newState, question.condition);
    if (!newState.isComplete && !getCurrentQuestion(newState)) {
      if (!applyFallbackDiagnosis(newState)) {
        newState.isComplete = true;
        newState.completionReason = 'all_relevant_questions_answered';
      }
    }
    return newState;
  }
  const isNeutralSkip = false;

  // Find the selected answer(s)
  const isMulti = Array.isArray(answerValue);
  // Multiselect answers must be stored as text everywhere (reasons,
  // rule-outs, red flags): the DB schema types answer/response as String,
  // and an array there made wrist pain-quality submissions fail to save.
  const answerDisplay = isMulti ? answerValue.join(', ') : answerValue;
  let selectedAnswer;
  let effects;

  if (isMulti) {
    const matchedAnswers = (question.answers || []).filter(
      (a) => answerValue.includes(a.value) || answerValue.some((av) => a.value?.toLowerCase() === av?.toLowerCase())
    );
    const hasTerminate = matchedAnswers.some((a) => a.effects?.terminateAssessment);
    const hasRedFlag = matchedAnswers.some((a) => a.effects?.redFlag);
    const redFlagObj = matchedAnswers.find((a) => a.effects?.redFlag && a.effects?.redFlagText);
    const hasRedOption = matchedAnswers.some((a) => (a.effects || {}).optionColor === 'red');
    const hasBlackOption = matchedAnswers.some((a) => (a.effects || {}).optionColor === 'black');

    effects = {
      nextQuestionId: null,
      skipToQuestionId: null,
      triggeredConditions: [...new Set(matchedAnswers.flatMap((a) => a.effects?.triggeredConditions || []))],
      excludedConditions: [...new Set(matchedAnswers.flatMap((a) => a.effects?.excludedConditions || []))],
      increaseLikelihood: [...new Set(matchedAnswers.flatMap((a) => a.effects?.increaseLikelihood || []))],
      decreaseLikelihood: [...new Set(matchedAnswers.flatMap((a) => a.effects?.decreaseLikelihood || []))],
      redFlag: hasRedFlag,
      redFlagText: redFlagObj?.effects?.redFlagText || null,
      terminateAssessment: hasTerminate,
      optionColor: hasRedOption ? 'red' : hasBlackOption ? 'black' : null,
    };
    selectedAnswer = {
      value: answerValue.join(', '),
      rawValue: answerValue,
      effects,
    };
  } else {
    selectedAnswer = question.answers.find(
      (a) =>
        a.value === answerValue || a.value?.toLowerCase() === answerValue?.toLowerCase()
    );

    effects = selectedAnswer?.effects || {
      nextQuestionId: null,
      skipToQuestionId: null,
      triggeredConditions: [],
      excludedConditions: [],
      increaseLikelihood: [],
      decreaseLikelihood: [],
      redFlag: false,
      redFlagText: null,
      terminateAssessment: false,
      optionColor: null,
    };
  }

  // Create answered question record
  const answeredQuestion = {
    questionId: question.id,
    question: question.question,
    rawQuestionText: question.rawQuestionText || question.question,
    questionBracket: question.questionBracket || null,
    answer: answerDisplay,
    rawValue: selectedAnswer?.rawValue || answerValue,
    bracketAnnotation: selectedAnswer?.bracketAnnotation || null,
    conditionContext: question.condition,
    category: question.category,
    effects: { ...effects },
    timestamp: new Date().toISOString(),
  };

  // Clone state for immutable update
  const newState = {
    ...state,
    answeredQuestions: [...state.answeredQuestions, answeredQuestion],
    ruledOutConditions: new Set(state.ruledOutConditions),
    suspectedConditions: new Map(state.suspectedConditions),
    redFlags: [...state.redFlags],
    skippedQuestions: new Set(state.skippedQuestions),
    unknownQuestions: (state.unknownQuestions || []).filter((uq) => uq.questionId !== questionId),
    clinicianSuspicions: [...(state.clinicianSuspicions || [])],
    skipRejectedQuestionId: null,
    pendingJump: null,
  };

  // Process excluded conditions (rule-outs)
  if (effects.excludedConditions && effects.excludedConditions.length > 0) {
    for (const condName of effects.excludedConditions) {
      const matchingCondition = findMatchingCondition(newState, condName);
      if (matchingCondition) {
        newState.ruledOutConditions.add(matchingCondition);

        // Mark all questions for this condition as skipped
        const condQuestions = newState.conditionQuestions.get(matchingCondition) || [];
        condQuestions.forEach((qId) => {
          if (!newState.answeredQuestions.some((aq) => aq.questionId === qId)) {
            newState.skippedQuestions.add(qId);
          }
        });

        // Update condition state
        const condState = newState.suspectedConditions.get(matchingCondition);
        if (condState) {
          newState.suspectedConditions.set(matchingCondition, {
            ...condState,
            active: false,
            ruledOut: true,
            ruledOutReason: {
              question: question.question,
              answer: answerDisplay,
            },
          });
        }
      }
    }
  }

  // Process option color semantics
  if (effects.optionColor === 'black') {
    const hostCondition = question.condition;
    if (hostCondition && !newState.ruledOutConditions.has(hostCondition)) {
      newState.ruledOutConditions.add(hostCondition);
      if (!isGeneralCondition(newState, hostCondition)) {
        const condQuestions = newState.conditionQuestions.get(hostCondition) || [];
        condQuestions.forEach((qId) => {
          if (!newState.answeredQuestions.some((aq) => aq.questionId === qId)) {
            newState.skippedQuestions.add(qId);
          }
        });
      }
      const condState = newState.suspectedConditions.get(hostCondition);
      if (condState) {
        newState.suspectedConditions.set(hostCondition, {
          ...condState,
          active: false,
          ruledOut: true,
          ruledOutReason: {
            question: question.question,
            answer: answerDisplay,
          },
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // COLOR RULE
  // A condition is confirmed (assessment terminates, temporary diagnosis set
  // to that condition) ONLY when EVERY coloured (red/confirm) option belonging
  // to the condition has been answered in the confirming direction ("yes").
  // A single red "yes" is not enough on its own — all must be "yes" first.
  //
  // If a question offers a coloured option and the user selects the
  // non-coloured alternative instead, the current condition is skipped (ruled
  // out) and the flow proceeds to the next condition's question. Plain
  // questions (with no coloured option) are unaffected and flow normally.
  // ---------------------------------------------------------------------------
  if (
    question.condition &&
    !question.clinicianOnly &&
    question.patientVisible !== false &&
    conditionDefinition(newState, question.condition)?.diagnosis_mode !== 'any_red' &&
    !newState.ruledOutConditions.has(question.condition) &&
    !newState.isComplete
  ) {
    const hostCondition = question.condition;
    const condQuestions = (newState.conditionQuestions.get(hostCondition) || [])
      .map((qid) => newState.questionsMap.get(qid))
      .filter(Boolean);

    // Questions within this condition that expose a coloured (red) confirm option.
    // Check both the options[] and answers[] arrays (the engine resolves the
    // selected answer from either) so a red option is never missed.
    const coloredQuestions = condQuestions.filter((q) =>
      q.patientVisible !== false &&
      [...(q.answers || []), ...(q.options || [])].some(
        (a) => (a.effects || {}).optionColor === 'red'
      )
    );

    if (coloredQuestions.length > 0) {
      const currentQuestionHasColor = [
        ...(question.answers || []),
        ...(question.options || []),
      ].some((a) => (a.effects || {}).optionColor === 'red');

      if (currentQuestionHasColor) {
        const isRedSelection = effects.optionColor === 'red';

        if (isRedSelection) {
          if (!isGeneralCondition(newState, hostCondition)) {
            // A red (confirming) answer raises the host condition's
            // likelihood, so ranked order reflects what was actually found.
            const condState = newState.suspectedConditions.get(hostCondition);
            if (condState) {
              newState.suspectedConditions.set(hostCondition, {
                ...condState,
                active: true,
                likelihood: Math.min(
                  100,
                  (condState.likelihood || INITIAL_LIKELIHOOD) + LIKELIHOOD_INCREMENT
                ),
                reasons: [
                  ...(condState.reasons || []),
                  { type: 'increase', question: question.question, answer: answerDisplay },
                ],
              });
            }
            // Terminate only once ALL coloured options for a non-general
            // condition have been confirmed (every one answered "yes").
            // A skipped coloured question neither confirms nor rules out,
            // so it blocks diagnosis without discarding the condition.
            const allConfirmed = coloredQuestions.every((q) => {
              // A question may expose more than one coloured (red) option, so the
              // confirmation counts if the recorded answer matches ANY of them.
              const redValues = [...(q.answers || []), ...(q.options || [])]
                .filter((a) => (a.effects || {}).optionColor === 'red')
                .map((a) => a.value);
              const answeredRed = (questionId) => newState.answeredQuestions.some(
                (aq) => aq.questionId === questionId && (redValues.includes(aq.answer) || String(aq.answer).split(', ').some((v) => redValues.includes(v)))
              );
              const carried = duplicateCarriedAnswer(newState, q);
              return answeredRed(q.id) ||
                (carried != null && redValues.includes(carried)) ||
                (q.suppressedDuplicateCredit && isSuppressedDuplicate(newState, q));
            });

            if (allConfirmed) deferOrCompleteDiagnosis(newState, hostCondition);
          }
        } else if (!isNeutralSkip) {
          // Non-coloured alternative chosen on a confirmation question → skip the
          // condition and proceed to the next condition's question.
          if (!isGeneralCondition(newState, hostCondition)) {
            newState.ruledOutConditions.add(hostCondition);
            condQuestions.forEach((q) => {
              if (!newState.answeredQuestions.some((aq) => aq.questionId === q.id)) {
                newState.skippedQuestions.add(q.id);
              }
            });
            const condState = newState.suspectedConditions.get(hostCondition);
            if (condState) {
              newState.suspectedConditions.set(hostCondition, {
                ...condState,
                active: false,
                ruledOut: true,
                ruledOutReason: { question: question.question, answer: answerDisplay },
              });
            }
            // Some conditions sit earlier in question order than the
            // condition that triggers their probe (ulnar before medial,
            // so tingling can prioritise it). Jump back to it when the
            // triggering condition is ruled out.
            const hostDef = (newState.conditions || []).find(
              (c) => c.name === hostCondition
            );
            for (const targetName of hostDef?.then_probe_after_rule_out || []) {
              if (newState.ruledOutConditions.has(targetName)) continue;
              const targetId = (
                newState.conditionQuestions.get(targetName) || []
              ).find((qId) => {
                const q = newState.questionsMap.get(qId);
                return (
                  q &&
                  !q.clinicianOnly &&
                  q.patientVisible !== false &&
                  !newState.answeredQuestions.some(
                    (aq) => aq.questionId === qId
                  ) &&
                  dependsOnSatisfied(newState.answeredQuestions, q.dependsOn)
                );
              });
              if (targetId) {
                newState.pendingJump = targetId;
                break;
              }
            }
          }
        }
      }
    }
  }

  // Emergency any-red screens settle at block end, whatever the last
  // question's colour was.
  if (question.condition) settleAnyRedCondition(newState, question.condition);

  // Duplicate carry-over: a suppressed duplicate whose twin answer is
  // non-red for this condition rules this condition out before its
  // unique questions are asked (anti-document spondylosis guard).
  for (const cond of newState.conditions || []) {
    if (newState.ruledOutConditions.has(cond.name) || newState.temporaryDiagnosis === cond.name) continue;
    const dupQuestions = (newState.conditionQuestions.get(cond.name) || [])
      .map((qid) => newState.questionsMap.get(qid))
      .filter((q) => q?.duplicateOf);
    for (const q of dupQuestions) {
      const twin = newState.answeredQuestions.find((aq) => aq.questionId === q.duplicateOf);
      const carried = duplicateCarriedAnswer(newState, q);
      if (!twin || carried == null) continue;
      const redValues = (q.answers || [])
        .filter((a) => a.effects.optionColor === 'red')
        .map((a) => a.value);
      if (redValues.length && !redValues.includes(carried) &&
          !String(carried).split(', ').some((v) => redValues.includes(v))) {
        newState.ruledOutConditions.add(cond.name);
        (newState.conditionQuestions.get(cond.name) || []).forEach((qid) => {
          if (!newState.answeredQuestions.some((aq) => aq.questionId === qid)) {
            newState.skippedQuestions.add(qid);
          }
        });
        const condState = newState.suspectedConditions.get(cond.name);
        if (condState) {
          newState.suspectedConditions.set(cond.name, {
            ...condState, active: false, ruledOut: true,
            ruledOutReason: { question: twin.question, answer: twin.answer },
          });
        }
        break;
      }
    }
  }

  // Resolve a deferred diagnosis once every rule-out and confirming
  // question is settled. If the rule-out condition diagnosed itself,
  // that diagnosis stands and pending was already cleared.
  if (newState.pendingDiagnosis && !newState.isComplete) {
    const pending = newState.pendingDiagnosis;
    const ruleOutSettled = (pending.ruleOutConditions || []).every((name) => {
      if (newState.ruledOutConditions.has(name)) return true;
      if (newState.temporaryDiagnosis === name) return true;
      const remaining = (newState.conditionQuestions.get(name) || [])
        .map((qId) => newState.questionsMap.get(qId))
        .filter(Boolean)
        .filter(
          (q) =>
            !newState.answeredQuestions.some((aq) => aq.questionId === q.id) &&
            !(newState.unknownQuestions || []).some((uq) => uq.questionId === q.id) &&
            canShowQuestion(newState, q)
        );
      return remaining.length === 0;
    });
    const confirmSettled = (pending.confirmAfterQuestions || []).every(
      (qId) =>
        newState.answeredQuestions.some((aq) => aq.questionId === qId) ||
        (newState.unknownQuestions || []).some((uq) => uq.questionId === qId)
    );
    if (newState.ruledOutConditions.has(pending.condition)) {
      newState.pendingDiagnosis = null;
    } else if (ruleOutSettled && confirmSettled) {
      newState.pendingDiagnosis = null;
      newState.isComplete = true;
      newState.completionReason = 'diagnosed_by_red_option';
      newState.temporaryDiagnosis = pending.condition;
    }
  }

  // Process gating question logic
  if (question.isGating && question.condition) {
    // For gating questions, a negative answer rules out the parent condition
    const isNegativeAnswer =
      !isNeutralSkip &&
      ['no', 'none', 'never', 'not applicable', 'n/a', 'skipped'].includes(
        String(answerValue).toLowerCase()
      );

    if (isNegativeAnswer) {
      newState.ruledOutConditions.add(question.condition);
      const condQuestions = newState.conditionQuestions.get(question.condition) || [];
      condQuestions.forEach((qId) => {
        if (!newState.answeredQuestions.some((aq) => aq.questionId === qId)) {
          newState.skippedQuestions.add(qId);
        }
      });
    }
  }

  // Process triggered conditions
  if (effects.triggeredConditions && effects.triggeredConditions.length > 0) {
    for (const condName of effects.triggeredConditions) {
      const matchingCondition = findMatchingCondition(newState, condName);
      if (matchingCondition && !newState.ruledOutConditions.has(matchingCondition)) {
        const condState = newState.suspectedConditions.get(matchingCondition);
        if (condState) {
          newState.suspectedConditions.set(matchingCondition, {
            ...condState,
            active: true,
            triggerAnswers: [
              ...(condState.triggerAnswers || []),
              { question: question.question, answer: answerDisplay },
            ],
          });
        }
      }
    }
  }

  // Process likelihood changes
  if (effects.increaseLikelihood && effects.increaseLikelihood.length > 0) {
    for (const condName of effects.increaseLikelihood) {
      const matchingCondition = findMatchingCondition(newState, condName);
      if (matchingCondition && !newState.ruledOutConditions.has(matchingCondition)) {
        const condState = newState.suspectedConditions.get(matchingCondition);
        if (condState) {
          newState.suspectedConditions.set(matchingCondition, {
            ...condState,
            active: true,
            likelihood: Math.min(
              100,
              (condState.likelihood || INITIAL_LIKELIHOOD) + LIKELIHOOD_INCREMENT
            ),
            reasons: [
              ...(condState.reasons || []),
              { type: 'increase', question: question.question, answer: answerDisplay },
            ],
          });
        }
      }
    }
  }

  if (effects.decreaseLikelihood && effects.decreaseLikelihood.length > 0) {
    for (const condName of effects.decreaseLikelihood) {
      const matchingCondition = findMatchingCondition(newState, condName);
      if (matchingCondition) {
        const condState = newState.suspectedConditions.get(matchingCondition);
        if (condState) {
          const newLikelihood = Math.max(
            0,
            (condState.likelihood || INITIAL_LIKELIHOOD) - LIKELIHOOD_DECREMENT
          );
          newState.suspectedConditions.set(matchingCondition, {
            ...condState,
            likelihood: newLikelihood,
            reasons: [
              ...(condState.reasons || []),
              { type: 'decrease', question: question.question, answer: answerDisplay },
            ],
          });

          // Auto rule-out if likelihood drops too low
          if (newLikelihood < LOW_CONFIDENCE_THRESHOLD) {
            newState.ruledOutConditions.add(matchingCondition);
          }
        }
      }
    }
  }

  // Process red flags
  if (effects.redFlag) {
    newState.pendingRedFlag = null; // log only, no patient banner
    newState.redFlags.push({
      question: question.question,
      answer: answerDisplay,
      redFlagText: effects.redFlagText || 'Clinical concern detected',
      conditionContext: question.condition,
      timestamp: new Date().toISOString(),
    });
  }

/**
 * Find first unanswered question for a condition referenced in bracket text
 * e.g. "Rule out nerve involvement", "Suspect sciatica", "Rule out fracture"
 */
function findTargetQuestionFromBracket(state, bracketText) {
  if (!bracketText || typeof bracketText !== 'string') return null;

  const term = bracketText
    .replace(/^(rule out|suspect|suggests|consider|possible|rule out prior)\s+/i, '')
    .trim()
    .toLowerCase();

  if (!term || term.length < 3) return null;

  for (const cond of state.conditions) {
    const condName = (cond.name || cond.condition || '').toLowerCase();
    const isMatch =
      condName.includes(term) ||
      term.split(/[\/\s]/).some((t) => t.length >= 4 && condName.includes(t));

    if (isMatch) {
      const qIds = state.conditionQuestions.get(cond.name || cond.condition);
      if (qIds && qIds.length > 0) {
        for (const qId of qIds) {
          if (!state.answeredQuestions.some((aq) => aq.questionId === qId)) {
            return qId;
          }
        }
      }
    }
  }

  return null;
}

  // Handle branching (nextQuestionId or skipToQuestionId or Bracket Condition Jump)
  if (effects.nextQuestionId) {
    newState.pendingJump = effects.nextQuestionId;
    const currentIndex = newState.questionOrder.indexOf(questionId);
    const targetIndex = newState.questionOrder.indexOf(effects.nextQuestionId);
    if (currentIndex >= 0 && targetIndex > currentIndex) {
      for (let i = currentIndex + 1; i < targetIndex; i++) {
        newState.skippedQuestions.add(newState.questionOrder[i]);
      }
    }
  } else if (effects.skipToQuestionId) {
    newState.pendingJump = effects.skipToQuestionId;
    // Mark all questions between current and target as skipped
    const currentIndex = newState.questionOrder.indexOf(questionId);
    const targetIndex = newState.questionOrder.indexOf(effects.skipToQuestionId);
    if (currentIndex >= 0 && targetIndex > currentIndex) {
      for (let i = currentIndex + 1; i < targetIndex; i++) {
        newState.skippedQuestions.add(newState.questionOrder[i]);
      }
    }
  } else if (
    selectedAnswer &&
    !effects.redFlag &&
    effects.optionColor !== 'red' &&
    selectedAnswer.bracketAnnotation
  ) {
    const targetQId = findTargetQuestionFromBracket(newState, selectedAnswer.bracketAnnotation);
    if (targetQId) {
      newState.pendingJump = targetQId;
    }
  }

  // Check for assessment termination
  if (effects.terminateAssessment && !newState.isComplete) {
    newState.isComplete = true;
    newState.completionReason = 'terminated_by_answer';
  } else if (!newState.isComplete) {
    // Update current question pointer
    const currentIndex = newState.questionOrder.indexOf(questionId);
    newState.currentQuestionId = newState.questionOrder[currentIndex + 1] || null;

    // Check if we've exhausted all questions
    const nextQuestion = getCurrentQuestion(newState);
    if (!nextQuestion && !applyFallbackDiagnosis(newState)) {
      newState.isComplete = true;
      newState.completionReason = 'all_relevant_questions_answered';
    }
  }

  // No super-override: a single answer never diagnoses on its own. A
  // condition is diagnosed only when it is complete (every coloured
  // question answered in the confirming direction, colour rule above),
  // however many rule-outs or confirmations that one answer also carries.

  return newState;
}

/**
 * Resolve a condition reference (from a rule effect) to a real condition name.
 *
 * Matching is EXACT (then case-insensitive-exact) only. The previous
 * `includes()` partial-match fallback was unsafe for medical taxonomy: e.g.
 * searching "CL" would match "ACL Injury", and with 4 knee ligaments
 * (ACL/MCL/LCL/PCL) a substring could resolve to the wrong condition and
 * cross-contaminate the assessment. Effect references are validated to match
 * condition names exactly (scripts/validate_region.mjs), so a non-match here
 * means a bad reference — and returning null (no rule-out / no change) is the
 * safe outcome rather than guessing.
 */
function findMatchingCondition(state, searchName) {
  if (!searchName) return null;

  // Exact match first.
  if (state.suspectedConditions.has(searchName)) {
    return searchName;
  }

  // Case-insensitive exact match (tolerates casing differences only).
  const searchLower = searchName.toLowerCase().trim();
  for (const [condName] of state.suspectedConditions) {
    if (condName.toLowerCase().trim() === searchLower) {
      return condName;
    }
  }

  return null;
}

// ============================================================================
// NAVIGATION
// ============================================================================

/**
 * Move back to the previous question (undo last answer)
 * @param {Object} state - Current engine state
 * @returns {Object} Reverted engine state
 */
/**
 * Value to pre-select when returning to a question already answered
 * (Previous button, or back from summary), so the earlier choice is
 * visibly highlighted. Returns [] for multiselect/checkbox, null for
 * single-select/open-ended when there is nothing to prefill. A skipped
 * question prefills nothing; values that are not current options are
 * dropped rather than shown as a fake selection.
 */
export function getBackPrefill(question, answeredQuestions) {
  const isMulti =
    question?.inputType === 'multiselect' || question?.inputType === 'checkbox';
  const empty = isMulti ? [] : null;
  if (!question || !Array.isArray(answeredQuestions)) return empty;

  const entry = [...answeredQuestions]
    .reverse()
    .find((aq) => aq.questionId === question.id);
  if (!entry || entry.answer === 'Skipped') return empty;

  const options = Array.isArray(question.answers) ? question.answers : [];
  if (isMulti) {
    const values = Array.isArray(entry.rawValue)
      ? entry.rawValue
      : typeof entry.answer === 'string'
        ? entry.answer.split(', ')
        : [];
    return values.filter((v) => options.some((a) => a.value === v));
  }
  if (options.length > 0) {
    const match = options.find(
      (a) =>
        a.value === entry.answer ||
        a.value?.toLowerCase() === String(entry.answer).toLowerCase()
    );
    return match ? match.value : null;
  }
  // Open-ended: prefill the typed text.
  return typeof entry.answer === 'string' ? entry.answer : null;
}

export function replayToQuestion(state, questionId) {
  if (!state) return state;
  const idx = state.answeredQuestions.findIndex((aq) => aq.questionId === questionId);
  if (idx < 0) return state;
  const editPrefill = getBackPrefill(state.questionsMap.get(questionId), state.answeredQuestions);
  const freshState = initializeEngine(
    { region: state.region, title: state.title, conditions: state.conditions },
    state.biodata,
    { role: state.role }
  );
  let rebuilt = freshState;
  for (const aq of state.answeredQuestions.slice(0, idx)) {
    rebuilt = processAnswer(rebuilt, aq.questionId, aq.rawValue ?? aq.answer);
  }
  rebuilt.isComplete = false;
  rebuilt.completionReason = null;
  rebuilt.temporaryDiagnosis = null;
  rebuilt.editPrefill = { questionId, value: editPrefill };
  return rebuilt;
}

export function previousQuestion(state) {
  if (!state || (state.answeredQuestions.length === 0 && !(state.unknownQuestions || []).length)) {
    return state;
  }
  const lastUnknown = (state.unknownQuestions || []).at(-1);
  const lastAnswer = state.answeredQuestions.at(-1);
  if (lastUnknown && (!lastAnswer || lastUnknown.timestamp >= lastAnswer.timestamp)) {
    const freshState = initializeEngine(
      { region: state.region, title: state.title, conditions: state.conditions },
      state.biodata,
      { role: state.role }
    );
    let rebuiltState = freshState;
    for (const aq of state.answeredQuestions) {
      rebuiltState = processAnswer(rebuiltState, aq.questionId, aq.rawValue ?? aq.answer);
    }
    for (const uq of (state.unknownQuestions || []).slice(0, -1)) {
      rebuiltState = processAnswer(rebuiltState, uq.questionId, 'Skipped');
    }
    rebuiltState.isComplete = false;
    rebuiltState.completionReason = null;
    rebuiltState.temporaryDiagnosis = null;
    return rebuiltState;
  }

  // Get all answers except the last one
  const remainingAnswers = state.answeredQuestions.slice(0, -1);

  // Re-initialize and replay answers (preserve biodata so demographic
  // gating is re-applied consistently).
  const freshState = initializeEngine(
    {
      region: state.region,
      title: state.title,
      conditions: state.conditions,
    },
    state.biodata,
    { role: state.role }
  );

  let rebuiltState = freshState;
  for (const aq of remainingAnswers) {
    rebuiltState = processAnswer(rebuiltState, aq.questionId, aq.rawValue ?? aq.answer);
  }

  // Ensure returning to questions clears completion flags
  rebuiltState.isComplete = false;
  rebuiltState.completionReason = null;
  rebuiltState.temporaryDiagnosis = null;
  if (rebuiltState.pendingDiagnosis?.condition === rebuiltState.temporaryDiagnosis)
    rebuiltState.pendingDiagnosis = null;

  return rebuiltState;
}

// ============================================================================
// COMPLETION & SUMMARY
// ============================================================================

/**
 * Mark the assessment as complete and generate summary
 * @param {Object} state - Current engine state
 * @returns {Object} Final state with summary
 */
export function completeAssessment(state) {
  const rawDiagnosis = state.temporaryDiagnosis || findFallbackDiagnosis(state);
  const effectiveDiagnosis =
    rawDiagnosis && isClinicianConfirmationOnly(state, rawDiagnosis) &&
    state.role !== 'clinician'
      ? null
      : rawDiagnosis;
  // Rank conditions by likelihood (excluding ruled-out and never-investigated:
  // a condition nobody asked about, with only a demographic nudge, must not
  // outrank one the answers actually pointed at).
  const investigated = new Set(
    (state.answeredQuestions || [])
      .map((aq) => aq.conditionContext)
      .filter(Boolean)
  );
  if (effectiveDiagnosis) investigated.add(effectiveDiagnosis);
  const rankedConditions = [];

  for (const [name, condState] of state.suspectedConditions) {
    if (
      !state.ruledOutConditions.has(name) &&
      !condState.isGeneral &&
      investigated.has(name)
    ) {
      const condDef = (state.conditions || []).find((c) => c.name === name);
      rankedConditions.push({
        name,
        likelihood: condState.likelihood || 0,
        active: condState.active,
        reasons: condState.reasons || [],
        triggerAnswers: condState.triggerAnswers || [],
        tests: condDef?.recommended_tests || condDef?.tests || [],
      });
    }
  }

  // Sort by likelihood descending
  rankedConditions.sort((a, b) => b.likelihood - a.likelihood);

  // Get ruled-out conditions with reasons
  const ruledOutWithReasons = [];
  for (const condName of state.ruledOutConditions) {
    const condState = state.suspectedConditions.get(condName);
    const condDef = (state.conditions || []).find((c) => c.name === condName);
    ruledOutWithReasons.push({
      name: condName,
      ruledOutReason: condState?.ruledOutReason || {
        question: 'Unknown',
        answer: 'Unknown',
      },
      tests: condDef?.tests || [],
    });
  }

  // Only an engine diagnosis (all-red, any-red screen, or exclusion
  // fallback) is a primary suspicion. A ranked likelihood, location, or
  // demographic nudge must never diagnose an all-No assessment.
  const primarySuspicion = effectiveDiagnosis
    ? rankedConditions.find((c) => c.name === effectiveDiagnosis) || {
        name: effectiveDiagnosis,
        likelihood: Math.max(
          state.suspectedConditions.get(effectiveDiagnosis)?.likelihood ??
            INITIAL_LIKELIHOOD,
          70
        ),
        active: true,
        reasons: [],
        triggerAnswers: [],
        tests:
          conditionDefinition(state, effectiveDiagnosis)?.recommended_tests ||
          conditionDefinition(state, effectiveDiagnosis)?.tests ||
          [],
      }
    : null;

  return {
    ...state,
    temporaryDiagnosis: effectiveDiagnosis,
    isComplete: true,
    completionReason:
      state.completionReason ||
      (effectiveDiagnosis && !state.temporaryDiagnosis
        ? 'fallback_diagnosis'
        : 'manually_completed'),
    completedAt: new Date().toISOString(),
    summary: {
      totalQuestionsAnswered: state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length,
      totalQuestionsSkipped: (state.unknownQuestions || []).length,
      unknownQuestions: state.unknownQuestions || [],
      canSubmit:
        state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length > 0 &&
        !(state.unknownQuestions || []).some(
          (uq) => state.questionsMap.get(uq.questionId)?.required
        ),
      redFlagsDetected: state.redFlags.length,
      conditionsRuledOut: ruledOutWithReasons,
      suspectedConditions: [
        ...(primarySuspicion &&
        !rankedConditions.some((c) => c.name === primarySuspicion.name)
          ? [primarySuspicion]
          : []),
        ...rankedConditions.filter(
          (c) => c.name === effectiveDiagnosis || c.likelihood > INITIAL_LIKELIHOOD
        ),
      ],
      rankedConditions,
      // A confirmed temporary diagnosis is the primary suspicion, ahead of
      // any likelihood ranking.
      primarySuspicion: primarySuspicion,
      clinicianSuspicions: state.clinicianSuspicions || [],
      differentialDiagnoses: rankedConditions
        .filter((c) => c !== primarySuspicion)
        .slice(0, 3),
    },
  };
}

/**
 * Get assessment summary for display before AI analysis
 * @param {Object} state - Current engine state
 * @returns {Object} Summary object for patient review
 */
export function getAssessmentSummary(state) {
  const tempDiag = state.temporaryDiagnosis || (state.isComplete ? findFallbackDiagnosis(state) : null);
  let recommendedTests = [];

  if (tempDiag && state.conditions) {
    const condDef = state.conditions.find((c) => c.name === tempDiag);
    if (condDef && Array.isArray(condDef.recommended_tests)) {
      recommendedTests = condDef.recommended_tests;
    } else if (condDef && Array.isArray(condDef.tests)) {
      recommendedTests = condDef.tests;
    }
  }

  return {
    region: state.region,
    title: state.title,
    temporaryDiagnosis: tempDiag,
    recommendedTests,
    questionsAnswered: state.answeredQuestions.map((aq) => ({
      questionId: aq.questionId,
      question: aq.question,
      answer: aq.answer,
      category: aq.category,
      conditionContext: aq.conditionContext,
    })),
    questionsSkipped: (state.unknownQuestions || []).length,
    unknownQuestions: state.unknownQuestions || [],
    canSubmit:
      state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length > 0 &&
      !(state.unknownQuestions || []).some(
        (uq) => state.questionsMap.get(uq.questionId)?.required
      ),
    conditionsRuledOut: Array.from(state.ruledOutConditions),
    redFlagsDetected: state.redFlags,
    skippedClinicianTests: collectSkippedClinicianTests(state),
    confidenceNote:
      collectSkippedClinicianTests(state).length > 0
        ? 'Some hands-on checks were not done, so this result is not final until a clinician examines you in person.'
        : null,
    startedAt: state.startedAt,
    answeredCount: state.answeredQuestions.filter((aq) => aq.answer !== 'Skipped').length,
  };
}

/**
 * Prepare data for AI temporal diagnosis
 * @param {Object} state - Completed engine state
 * @param {Object} biodata - Patient biodata snapshot
 * @returns {Object} Payload for AI analysis API
 */
export function prepareForAiAnalysis(state, biodata) {
  const completedState = completeAssessment(state);

  return {
    region: completedState.region,
    biodata: biodata,
    symptomData: completedState.answeredQuestions.map((aq) => ({
      questionId: aq.questionId,
      question: aq.question,
      response: Array.isArray(aq.answer) ? aq.answer.join(', ') : aq.answer,
      questionCategory: aq.category,
      conditionContext: aq.conditionContext,
      effects: aq.effects,
    })),
    temporaryDiagnosis: completedState.temporaryDiagnosis || null,
    skippedClinicianTests: collectSkippedClinicianTests(completedState),
    redFlags: completedState.redFlags,
    conditionsRuledOut: completedState.summary.conditionsRuledOut,
    suspectedConditions: completedState.summary.suspectedConditions,
    conditionAnalysis: completedState.summary.rankedConditions,
    primarySuspicion: completedState.summary.primarySuspicion,
    clinicianSuspicions: completedState.summary.clinicianSuspicions || [],
    differentialDiagnoses: completedState.summary.differentialDiagnoses,
    assessmentMetadata: {
      startedAt: completedState.startedAt,
      completedAt: completedState.completedAt,
      totalQuestionsAnswered: completedState.summary.totalQuestionsAnswered,
      totalQuestionsSkipped: completedState.summary.totalQuestionsSkipped,
      unknownQuestions: completedState.summary.unknownQuestions,
      canSubmit: completedState.summary.canSubmit,
      completionReason: completedState.completionReason,
      engineVersion: 'v2-branching',
    },
  };
}

/**
 * Plain wording for a hands-on check, for the patient summary.
 * The raw clinician question is never shown to patients: it carries
 * clinical terms (effusion, palpation, named tests) they should not
 * have to decode. Checks are grouped by what the clinician would do,
 * so the summary list stays short and readable.
 */
export function plainSkippedTestLabel(question) {
  const text = `${question?.id || ''} ${question?.question || ''}`.toLowerCase();
  if (/general_exam_gate|general examination/.test(text))
    return 'a full hands-on examination';
  if (/qvas|pain score/.test(text)) return 'scoring your pain with the clinician';
  if (/dermatome|sensation|numbness/.test(text))
    return 'checking feeling in your skin';
  if (/myotome|muscle charting|weak|atrophy|wasting|muscle bulk|grip strength/.test(text))
    return 'checking muscle strength';
  if (/\b(gait|stance|squat|hopping|walking)\b/.test(text))
    return 'watching how you walk and stand';
  if (/swelling|effusion|lump|mass|cyst|transillumination/.test(text))
    return 'checking for swelling or a lump';
  if (/tenderness|palpat|pressing/.test(text))
    return 'pressing gently to find sore spots';
  if (/clicking|snapping|crepitus|locking/.test(text))
    return 'checking for clicking, snapping or locking';
  if (/ligament stability|laxity|stress test|apprehension|hypermobility/.test(text))
    return 'checking how steady the joint is';
  if (/alignment|deformity|posture|displacement|tracking|patella alta|recurvatum|q angle|osteophyte|bony enlargement|hollow|sagging|bump/.test(text))
    return 'looking at the shape and position of the area';
  if (/range of motion|\brom\b|rotation|flexion|extension|restricted|limitation|reduced|end-range|movement/.test(text))
    return 'checking how far it moves';
  if (/systemically ill/.test(text))
    return 'checking how unwell you look and feel';
  if (/flexibility|tight/.test(text)) return 'checking how tight the muscles are';
  if (/pain|resisted|provocative|special test|compression|distraction|spurling|hook|maudsley|cozen|mill|valgus|tendinitis|radiculitis|myelopathy|stenosis/.test(text))
    return 'gentle movement and pressure checks';
  return 'a hands-on check by the clinician';
}

/**
 * Clinician-only steps the patient bypassed: every observation/provocative/
 * imaging question in conditions that were not ruled out and not answered.
 */
export function collectSkippedClinicianTests(state) {
  if (!state?.questionsMap) return [];
  const answered = new Set((state.answeredQuestions || []).map((a) => a.questionId));
  const out = [];
  for (const q of state.questionsMap.values()) {
    if (!q.clinicianOnly || answered.has(q.id)) continue;
    // General-exam gate is an optional clinician prompt, not a skipped test.
    if (q.id.endsWith('_general_exam_gate')) continue;
    if (q.condition && state.ruledOutConditions?.has(q.condition) && !q.ruleOutProbe) continue;
    // Location/mechanism-gated blocks the patient never entered are not
    // "skipped tests" for their presentation; only list gated tests whose
    // parent answer actually routed into that block.
    if (!dependsOnSatisfied(state.answeredQuestions, q.dependsOn)) continue;
    out.push({
      id: q.id,
      question: q.question,
      patientLabel: plainSkippedTestLabel(q),
      condition: q.condition,
      category: q.category,
    });
  }
  return out;
}

// ============================================================================
// UTILITIES
// ============================================================================

/**
 * Load rules for a specific region
 * @param {string} region - Region identifier (e.g., 'ankle', 'lumbar')
 * @returns {Promise<Object|null>} Loaded rules or null if not found
 */
export async function loadRegionRules(region) {
  try {
    const regionName = region.charAt(0).toUpperCase() + region.slice(1);
    const response = await fetch(`/rules/${regionName} Region.json`, { cache: 'no-store' });
    if (!response.ok) {
      console.warn(`Rules not found for region: ${region}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.error(`Error loading rules for region ${region}:`, error);
    return null;
  }
}

/**
 * Load the rules index
 * @returns {Promise<Object|null>} Rules index or null
 */
export async function loadRulesIndex() {
  try {
    const response = await fetch('/rules/index.json', { cache: 'no-store' });
    if (!response.ok) {
      return null;
    }
    return await response.json();
  } catch (error) {
    console.error('Error loading rules index:', error);
    return null;
  }
}

/**
 * Serialize state for persistence (handles Map and Set)
 */
export function serializeState(state) {
  if (!state) return null;

  return {
    ...state,
    questionsMap: Object.fromEntries(state.questionsMap || new Map()),
    conditionQuestions: Object.fromEntries(state.conditionQuestions || new Map()),
    ruledOutConditions: Array.from(state.ruledOutConditions || new Set()),
    suspectedConditions: Object.fromEntries(state.suspectedConditions || new Map()),
    skippedQuestions: Array.from(state.skippedQuestions || new Set()),
  };
}

/**
 * Deserialize state from persistence
 */
export function deserializeState(serialized) {
  if (!serialized) return null;

  return {
    ...serialized,
    questionsMap: new Map(Object.entries(serialized.questionsMap || {})),
    conditionQuestions: new Map(Object.entries(serialized.conditionQuestions || {})),
    ruledOutConditions: new Set(serialized.ruledOutConditions || []),
    suspectedConditions: new Map(Object.entries(serialized.suspectedConditions || {})),
    skippedQuestions: new Set(serialized.skippedQuestions || []),
  };
}
