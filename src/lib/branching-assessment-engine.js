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
export function initializeEngine(rulesJson, biodata = null) {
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

      // Mark non-safety questions for this condition as skipped
      const condQuestions = conditionQuestions.get(condition.name) || [];
      condQuestions.forEach((qId) => {
        const qDef = questionsMap.get(qId);
        if (!qDef?.alwaysAsk) {
          skippedQuestions.add(qId);
        }
      });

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
    } else {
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
  };
}

/**
 * Evaluate a condition's entry_criteria against the patient's demographics.
 *
 * Age criteria use hard gating (rule the condition out when the patient's age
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

  const age = Number.isFinite(Number(biodata.age)) ? Number(biodata.age) : null;
  const sex = (biodata.sex || '').trim().toLowerCase();

  let ruleOut = false;
  let softMismatch = false;

  for (const criterion of criteria) {
    const type = (criterion.type || '').toLowerCase();
    const desc = (criterion.description || '').toLowerCase();

    const isAge =
      type === 'age' ||
      desc.includes('age') ||
      desc.includes('yrs') ||
      desc.includes('years');
    const isSex = type === 'sex' || desc.includes('male') || desc.includes('female');

    if (isAge) {
      // Postmenopausal women → soft signal (older females), not a hard gate.
      if (desc.includes('postmenopausal') || desc.includes('post-menopausal')) {
        if (age != null && age < 45) softMismatch = true;
        if (sex && sex !== 'female') softMismatch = true;
        continue;
      }

      const numberMatch = desc.match(/(\d+)\s*(?:yrs?|years?)/);
      if (!numberMatch) continue;
      const target = parseInt(numberMatch[1], 10);

      if (
        desc.includes('and older') ||
        desc.includes('older') ||
        desc.includes('+') ||
        desc.includes('above')
      ) {
        // "65 years and older" / "above 40 years" → rule out anyone younger.
        if (age != null && age < target) ruleOut = true;
      } else if (desc.includes('below') || desc.includes('under') || desc.includes('<')) {
        // "below 40 years" → rule out anyone older.
        if (age != null && age > target) ruleOut = true;
      } else {
        // "about 10 yrs" / "10 yrs" → approximate band (±3 years).
        const band = 3;
        if (age != null && Math.abs(age - target) > band) ruleOut = true;
      }
      continue;
    }

    if (isSex) {
      const wantsMale = desc.includes('male');
      const wantsFemale = desc.includes('female');
      if (!sex) continue;
      if (wantsMale && !wantsFemale && sex !== 'male') softMismatch = true;
      else if (wantsFemale && !wantsMale && sex !== 'female') softMismatch = true;
    }
  }

  return { hasCriteria: true, ruleOut, softMismatch };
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
          (Array.isArray(a.effects?.skip_to_questions) &&
          a.effects.skip_to_questions.length > 0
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

  const hasSafetyEffect = answers.some((a) =>
    Boolean(a.effects?.redFlag || a.effects?.terminateAssessment)
  );
  const alwaysAsk = Boolean(rawQuestion.alwaysAsk || rawQuestion.always_ask);
  const mandatory = Boolean(rawQuestion.mandatory || hasSafetyEffect || alwaysAsk);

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
    mandatory,
    alwaysAsk,
    isSafetyQuestion: Boolean(hasSafetyEffect || alwaysAsk || rawQuestion.mandatory),
    safetyConcept: rawQuestion.safetyConcept || rawQuestion.safety_concept || null,
    metadata: rawQuestion.metadata || {},
    inputType: rawQuestion.inputType || 'select',
    sourceLine: rawQuestion.source_line,
    patientVisible:
      rawQuestion.patientVisible !== undefined
        ? rawQuestion.patientVisible
        : !questionBracket, // hide from patient if bracket text exists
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

  // 1. If there's an explicit pending jump (e.g., red-flag follow-up), allow alwaysAsk targets
  if (state.pendingJump) {
    const jumpQuestion = state.questionsMap.get(state.pendingJump);
    if (
      jumpQuestion &&
      (canShowQuestion(state, jumpQuestion) || jumpQuestion.alwaysAsk) &&
      !state.answeredQuestions.some((aq) => aq.questionId === jumpQuestion.id) &&
      jumpQuestion.patientVisible !== false
    ) {
      return formatQuestionForDisplay(state, jumpQuestion);
    }
    // If jump target is invalid or ruled out, continue with normal flow
  }

  // 2. Find next valid question from current position along normal condition order
  const currentIndex = state.currentQuestionId
    ? state.questionOrder.indexOf(state.currentQuestionId)
    : 0;

  for (let i = Math.max(0, currentIndex); i < state.questionOrder.length; i++) {
    const questionId = state.questionOrder[i];

    // Skip already answered questions
    if (state.answeredQuestions.some((aq) => aq.questionId === questionId)) {
      continue;
    }

    // Skip explicitly skipped questions
    if (state.skippedQuestions.has(questionId)) {
      continue;
    }

    const question = state.questionsMap.get(questionId);
    if (question && canShowQuestion(state, question)) {
      return formatQuestionForDisplay(state, question);
    }
  }

  // 3. Safety-screen backstop: ensure any unanswered alwaysAsk mandatory safety
  // questions are still asked before completion even if their host condition was ruled out.
  for (const questionId of state.questionOrder) {
    if (state.answeredQuestions.some((aq) => aq.questionId === questionId)) {
      continue;
    }
    const question = state.questionsMap.get(questionId);
    if (question && question.alwaysAsk && question.patientVisible !== false) {
      return formatQuestionForDisplay(state, question);
    }
  }

  // No more questions available
  return null;
}

/**
 * Determine if a question should be shown based on current state
 * @param {Object} state - Current engine state
 * @param {Object} question - Question to evaluate
 * @returns {boolean} Whether question should be shown
 */
export function canShowQuestion(state, question) {
  // 1. Check if question's condition is ruled out
  if (
    question.condition &&
    state.ruledOutConditions.has(question.condition) &&
    !isGeneralCondition(state, question.condition)
  ) {
    return false;
  }

  // 1a. Respect patient visibility flag
  if (question.patientVisible === false) {
    return false;
  }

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
      !isGeneralCondition(state, question.condition)
    ) {
      return false;
    }
  }

  // 5. Deduplicate overlapping non-mandatory/non-colored safety questions once the same
  // clinical safetyConcept has already been answered in this session.
  if (!question.alwaysAsk && question.safetyConcept) {
    const hasRedOpt = (question.answers || []).some(
      (a) => a.effects?.optionColor === 'red'
    );
    if (!hasRedOpt) {
      const conceptAlreadyAnswered = (state.answeredQuestions || []).some((aq) => {
        if (aq.isSkipped || aq.answer === 'Skipped') return false;
        const prevQ = state.questionsMap?.get(aq.questionId);
        return prevQ?.safetyConcept === question.safetyConcept;
      });
      if (conceptAlreadyAnswered) {
        return false;
      }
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
  const answeredCount = state.answeredQuestions.filter(
    (aq) => !aq.isSkipped && aq.answer !== 'Skipped'
  ).length;
  const skippedCount = state.skippedQuestions.size;

  // Estimate remaining questions (excluding ruled-out conditions & skipped items)
  let remainingEstimate = 0;
  for (const qId of state.questionOrder) {
    if (
      !state.answeredQuestions.some((aq) => aq.questionId === qId) &&
      !state.skippedQuestions.has(qId)
    ) {
      const q = state.questionsMap.get(qId);
      if (q && (canShowQuestion(state, q) || q.alwaysAsk)) {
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
    mandatory: Boolean(question.mandatory),
    alwaysAsk: Boolean(question.alwaysAsk),
    isSafetyQuestion: Boolean(question.isSafetyQuestion),
    // Progress info
    answeredCount,
    totalQuestions,
    remainingEstimate,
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
export function processAnswer(state, questionId, answerValue) {
  const question = state.questionsMap.get(questionId);
  if (!question) {
    console.warn(`Question not found: ${questionId}`);
    return state;
  }

  const isSkipAction =
    typeof answerValue === 'string' && answerValue.trim().toLowerCase() === 'skipped';

  // Hard block: mandatory / safety questions CANNOT be skipped or bypassed.
  if (isSkipAction && question.mandatory) {
    return state;
  }

  // Handle skipping a non-mandatory question WITHOUT triggering rule-outs or Color Rule skips.
  if (isSkipAction) {
    const currentIndex = state.questionOrder.indexOf(questionId);
    const skippedRecord = {
      questionId: question.id,
      question: question.question,
      rawQuestionText: question.rawQuestionText || question.question,
      questionBracket: question.questionBracket || null,
      answer: 'Skipped',
      rawValue: 'Skipped',
      bracketAnnotation: null,
      conditionContext: question.condition,
      category: question.category,
      isSkipped: true,
      effects: {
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
      },
      timestamp: new Date().toISOString(),
    };

    const nextSkippedSet = new Set(state.skippedQuestions);
    nextSkippedSet.add(questionId);

    const nextState = {
      ...state,
      answeredQuestions: [...state.answeredQuestions, skippedRecord],
      skippedQuestions: nextSkippedSet,
      pendingJump: null,
      currentQuestionId:
        currentIndex >= 0 ? state.questionOrder[currentIndex + 1] || null : null,
    };

    const nextQuestion = getCurrentQuestion(nextState);
    if (!nextQuestion) {
      nextState.isComplete = true;
      nextState.completionReason = 'all_relevant_questions_answered';
    }
    return nextState;
  }

  // Find the selected answer(s)
  const isMulti = Array.isArray(answerValue);
  let selectedAnswer;
  let effects;

  if (isMulti) {
    const lowerInputs = answerValue.map((av) => av?.toLowerCase());
    const matchedAnswers = (question.answers || []).filter(
      (a) =>
        answerValue.includes(a.value) ||
        answerValue.includes(a.rawValue) ||
        lowerInputs.includes(a.value?.toLowerCase()) ||
        lowerInputs.includes(a.rawValue?.toLowerCase())
    );
    const hasTerminate = matchedAnswers.some((a) => a.effects?.terminateAssessment);
    const hasRedFlag = matchedAnswers.some((a) => a.effects?.redFlag);
    const redFlagObj = matchedAnswers.find(
      (a) => a.effects?.redFlag && a.effects?.redFlagText
    );
    const hasRedOption = matchedAnswers.some(
      (a) => (a.effects || {}).optionColor === 'red'
    );
    const hasBlackOption = matchedAnswers.some(
      (a) => (a.effects || {}).optionColor === 'black'
    );

    effects = {
      nextQuestionId: null,
      skipToQuestionId: null,
      triggeredConditions: [
        ...new Set(matchedAnswers.flatMap((a) => a.effects?.triggeredConditions || [])),
      ],
      excludedConditions: [
        ...new Set(matchedAnswers.flatMap((a) => a.effects?.excludedConditions || [])),
      ],
      increaseLikelihood: [
        ...new Set(matchedAnswers.flatMap((a) => a.effects?.increaseLikelihood || [])),
      ],
      decreaseLikelihood: [
        ...new Set(matchedAnswers.flatMap((a) => a.effects?.decreaseLikelihood || [])),
      ],
      redFlag: hasRedFlag,
      redFlagText: redFlagObj?.effects?.redFlagText || null,
      terminateAssessment: hasTerminate,
      optionColor: hasRedOption ? 'red' : hasBlackOption ? 'black' : null,
    };
    selectedAnswer = {
      value: matchedAnswers.map((a) => a.value).join(', ') || answerValue.join(', '),
      rawValue: answerValue,
      effects,
    };
  } else {
    const lowerVal = typeof answerValue === 'string' ? answerValue.toLowerCase() : '';
    selectedAnswer = question.answers.find(
      (a) =>
        a.value === answerValue ||
        a.rawValue === answerValue ||
        (lowerVal && a.value?.toLowerCase() === lowerVal) ||
        (lowerVal && a.rawValue?.toLowerCase() === lowerVal)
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
    answer: isMulti ? answerValue.join(', ') : answerValue,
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
    pendingJump: null,
  };

  // Process excluded conditions (rule-outs)
  if (effects.excludedConditions && effects.excludedConditions.length > 0) {
    for (const condName of effects.excludedConditions) {
      const matchingCondition = findMatchingCondition(newState, condName);
      if (matchingCondition) {
        newState.ruledOutConditions.add(matchingCondition);

        // Mark non-safety questions for this condition as skipped
        const condQuestions = newState.conditionQuestions.get(matchingCondition) || [];
        condQuestions.forEach((qId) => {
          const qDef = newState.questionsMap.get(qId);
          if (
            !qDef?.alwaysAsk &&
            !newState.answeredQuestions.some((aq) => aq.questionId === qId)
          ) {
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
              answer: answerValue,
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
          const qDef = newState.questionsMap.get(qId);
          if (
            !qDef?.alwaysAsk &&
            !newState.answeredQuestions.some((aq) => aq.questionId === qId)
          ) {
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
            answer: answerValue,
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
    const coloredQuestions = condQuestions.filter(
      (q) =>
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
          // Confirm this option; terminate only once ALL coloured options for a non-general
          // condition have been confirmed (every one answered "yes").
          if (!isGeneralCondition(newState, hostCondition)) {
            const allConfirmed = coloredQuestions.every((q) => {
              // A question may expose more than one coloured (red) option, so the
              // confirmation counts if the recorded answer matches ANY of them.
              const redValues = [...(q.answers || []), ...(q.options || [])]
                .filter((a) => (a.effects || {}).optionColor === 'red')
                .flatMap((a) => [a.value, a.rawValue].filter(Boolean));
              return newState.answeredQuestions.some(
                (aq) =>
                  aq.questionId === q.id &&
                  (redValues.includes(aq.answer) || redValues.includes(aq.rawValue))
              );
            });

            if (allConfirmed) {
              const hasPendingAlwaysAsk = Array.from(newState.questionsMap.values()).some(
                (q) =>
                  q.alwaysAsk &&
                  q.patientVisible !== false &&
                  !newState.answeredQuestions.some((aq) => aq.questionId === q.id)
              );
              newState.temporaryDiagnosis = hostCondition;
              if (!hasPendingAlwaysAsk) {
                newState.isComplete = true;
                newState.completionReason = 'diagnosed_by_red_option';
              } else {
                // Skip remaining non-safety questions so flow jumps straight to unanswered safety screening
                for (const [qId, qDef] of newState.questionsMap) {
                  if (
                    !qDef.alwaysAsk &&
                    !newState.answeredQuestions.some((aq) => aq.questionId === qId)
                  ) {
                    newState.skippedQuestions.add(qId);
                  }
                }
              }
            }
          }
        } else {
          // Non-coloured alternative chosen on a confirmation question → skip the
          // condition and proceed to the next condition's question.
          if (!isGeneralCondition(newState, hostCondition)) {
            newState.ruledOutConditions.add(hostCondition);
            condQuestions.forEach((q) => {
              if (
                !q.alwaysAsk &&
                !newState.answeredQuestions.some((aq) => aq.questionId === q.id)
              ) {
                newState.skippedQuestions.add(q.id);
              }
            });
            const condState = newState.suspectedConditions.get(hostCondition);
            if (condState) {
              newState.suspectedConditions.set(hostCondition, {
                ...condState,
                active: false,
                ruledOut: true,
                ruledOutReason: { question: question.question, answer: answerValue },
              });
            }
          }
        }
      }
    }
  }

  // Process gating question logic
  if (question.isGating && question.condition) {
    // For gating questions, a negative answer rules out the parent condition
    const isNegativeAnswer = [
      'no',
      'none',
      'never',
      'not applicable',
      'n/a',
      'skipped',
    ].includes(answerValue.toLowerCase());

    if (isNegativeAnswer) {
      newState.ruledOutConditions.add(question.condition);
      const condQuestions = newState.conditionQuestions.get(question.condition) || [];
      condQuestions.forEach((qId) => {
        const qDef = newState.questionsMap.get(qId);
        if (
          !qDef?.alwaysAsk &&
          !newState.answeredQuestions.some((aq) => aq.questionId === qId)
        ) {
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
              { question: question.question, answer: answerValue },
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
              { type: 'increase', question: question.question, answer: answerValue },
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
              { type: 'decrease', question: question.question, answer: answerValue },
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
    newState.redFlags.push({
      question: question.question,
      answer: answerValue,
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
    const targetQId = findTargetQuestionFromBracket(
      newState,
      selectedAnswer.bracketAnnotation
    );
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
    if (!nextQuestion) {
      newState.isComplete = true;
      newState.completionReason = 'all_relevant_questions_answered';
    }
  }

  // ---------------------------------------------------------------------------
  // SUPER OVERRIDE
  // Any option designated with BOTH a rule-out (excludedConditions) AND a
  // confirmation (triggeredConditions / increaseLikelihood / coloured red
  // option) must trigger immediate termination, regardless of the Color Rule
  // above. It takes precedence over the normal branching/confirmation flow.
  // Placed after the standard termination check so it does not override an
  // explicit `terminateAssessment` reason that already fired.
  // ---------------------------------------------------------------------------
  if (!newState.isComplete) {
    const hasRuleOut = (effects.excludedConditions || []).length > 0;
    const hasConfirm =
      (effects.triggeredConditions || []).length > 0 ||
      (effects.increaseLikelihood || []).length > 0 ||
      effects.optionColor === 'red';

    if (
      hasRuleOut &&
      hasConfirm &&
      !isGeneralCondition(newState, question.condition) &&
      !effects.nextQuestionId
    ) {
      const hostCondition = question.condition;
      newState.isComplete = true;
      newState.completionReason = 'super_override_termination';
      if (hostCondition) {
        newState.temporaryDiagnosis = hostCondition;
      }
    }
  }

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
export function previousQuestion(state) {
  if (!state || state.answeredQuestions.length === 0) {
    return state;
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
    state.biodata
  );

  let rebuiltState = freshState;
  for (const aq of remainingAnswers) {
    rebuiltState = processAnswer(rebuiltState, aq.questionId, aq.answer);
  }

  // Ensure returning to questions clears completion flags
  rebuiltState.isComplete = false;
  rebuiltState.completionReason = null;
  rebuiltState.temporaryDiagnosis = null;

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
  // Rank conditions by likelihood (excluding ruled-out)
  const rankedConditions = [];

  for (const [name, condState] of state.suspectedConditions) {
    if (!state.ruledOutConditions.has(name) && !condState.isGeneral) {
      const condDef = (state.conditions || []).find((c) => c.name === name);
      rankedConditions.push({
        name,
        likelihood: condState.likelihood || 0,
        active: condState.active,
        reasons: condState.reasons || [],
        triggerAnswers: condState.triggerAnswers || [],
        tests: condDef?.tests || [],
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

  return {
    ...state,
    isComplete: true,
    completionReason: state.completionReason || 'manually_completed',
    completedAt: new Date().toISOString(),
    summary: {
      totalQuestionsAnswered: state.answeredQuestions.length,
      totalQuestionsSkipped: state.skippedQuestions.size,
      redFlagsDetected: state.redFlags.length,
      conditionsRuledOut: ruledOutWithReasons,
      suspectedConditions: rankedConditions.filter(
        (c) => c.active || c.likelihood > INITIAL_LIKELIHOOD
      ),
      rankedConditions,
      primarySuspicion:
        rankedConditions.find((c) => c.active) || rankedConditions[0] || null,
      differentialDiagnoses: rankedConditions.slice(1, 4),
    },
  };
}

/**
 * Get assessment summary for display before AI analysis
 * @param {Object} state - Current engine state
 * @returns {Object} Summary object for patient review
 */
export function getAssessmentSummary(state) {
  const tempDiag = state.temporaryDiagnosis || null;
  let recommendedTests = [];

  if (tempDiag && state.conditions) {
    const condDef = state.conditions.find((c) => c.name === tempDiag);
    if (condDef && Array.isArray(condDef.recommended_tests)) {
      recommendedTests = condDef.recommended_tests;
    } else if (condDef && Array.isArray(condDef.tests)) {
      recommendedTests = condDef.tests;
    }
  }

  const allEntries = state.answeredQuestions || [];
  const answeredOnly = allEntries.filter(
    (aq) => !aq.isSkipped && aq.answer !== 'Skipped'
  );
  const skippedOnly = allEntries.filter((aq) => aq.isSkipped || aq.answer === 'Skipped');

  // Check if any alwaysAsk mandatory safety question remains unanswered
  // (exempting emergency early termination where urgent flag aborted remaining intake)
  let unansweredSafetyCount = 0;
  if (state.completionReason !== 'terminated_by_answer') {
    for (const qId of state.questionOrder || []) {
      const q = state.questionsMap?.get(qId);
      if (q?.alwaysAsk && q.patientVisible !== false) {
        const answered = answeredOnly.some((aq) => aq.questionId === qId);
        if (!answered) unansweredSafetyCount++;
      }
    }
    for (const sq of skippedOnly) {
      const q = state.questionsMap?.get(sq.questionId);
      if (q?.mandatory && !q?.alwaysAsk) {
        unansweredSafetyCount++;
      }
    }
  }

  return {
    region: state.region,
    title: state.title,
    temporaryDiagnosis: tempDiag,
    recommendedTests,
    questionsAnswered: answeredOnly.map((aq) => ({
      questionId: aq.questionId,
      question: aq.question,
      answer: aq.answer,
      category: aq.category,
      conditionContext: aq.conditionContext,
      isRedFlag: Boolean(aq.effects?.redFlag),
    })),
    questionsSkipped: skippedOnly.map((aq) => ({
      questionId: aq.questionId,
      question: aq.question,
      answer: 'Skipped',
      category: aq.category,
      conditionContext: aq.conditionContext,
    })),
    questionsSkippedCount: state.skippedQuestions.size,
    conditionsRuledOut: Array.from(state.ruledOutConditions),
    redFlagsDetected: state.redFlags,
    startedAt: state.startedAt,
    answeredCount: answeredOnly.length,
    unansweredSafetyCount,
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
  const clinicalAnswered = completedState.answeredQuestions.filter(
    (aq) => !aq.isSkipped && aq.answer !== 'Skipped'
  );

  return {
    region: completedState.region,
    biodata: biodata,
    symptomData: clinicalAnswered.map((aq) => ({
      questionId: aq.questionId,
      question: aq.question,
      response: aq.answer,
      questionCategory: aq.category,
      conditionContext: aq.conditionContext,
      effects: aq.effects,
    })),
    redFlags: completedState.redFlags,
    conditionsRuledOut: completedState.summary.conditionsRuledOut,
    suspectedConditions: completedState.summary.suspectedConditions,
    conditionAnalysis: completedState.summary.rankedConditions,
    primarySuspicion: completedState.summary.primarySuspicion,
    differentialDiagnoses: completedState.summary.differentialDiagnoses,
    assessmentMetadata: {
      startedAt: completedState.startedAt,
      completedAt: completedState.completedAt,
      totalQuestionsAnswered: clinicalAnswered.length,
      totalQuestionsSkipped: completedState.skippedQuestions.size,
      completionReason: completedState.completionReason,
      engineVersion: 'v2-branching',
    },
  };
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
    const response = await fetch(`/rules/${regionName} Region.json`);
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
    const response = await fetch('/rules/index.json');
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
