/**
 * Deterministic preliminary analysis from the branching engine result.
 *
 * The rule engine, not the AI provider, owns the primary diagnosis: when
 * every document-red answer for a condition is confirmed (including a
 * rule-out condition such as rheumatoid arthritis after olecranon
 * bursitis), that condition is the primary result. The AI must not
 * replace it with a secondary condition, and a provider outage or rate
 * limit must not turn a diagnosed assessment into "unable to complete".
 */

function conditionName(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (value && typeof value.name === 'string') return value.name.trim() || null;
  return null;
}

function likelihoodFor(name, primarySuspicion, conditionAnalysis) {
  const candidates = [primarySuspicion, ...(conditionAnalysis || [])];
  const match = candidates.find((c) => conditionName(c) === name);
  const value = Number(match?.likelihood);
  return Number.isFinite(value) ? value : null;
}

export function buildDeterministicAnalysis({
  temporaryDiagnosis,
  primarySuspicion,
  conditionAnalysis,
  differentialDiagnoses,
  redFlags,
} = {}) {
  const diagnosedName = conditionName(temporaryDiagnosis);
  // No all-red diagnosis means no named condition, however high a
  // likelihood ranking is. All-No must not diagnose.
  if (!diagnosedName) return null;
  const primaryName = diagnosedName;

  const likelihood = likelihoodFor(primaryName, primarySuspicion, conditionAnalysis);
  const confidenceScore = Math.min(92, Math.max(50, Math.round(likelihood ?? 85)));

  const differentials = [
    ...(differentialDiagnoses || []),
    ...(conditionAnalysis || []),
  ]
    .map(conditionName)
    .filter((name) => name && name !== primaryName);

  return {
    temporalDiagnosis: `You may have ${primaryName}`,
    primaryDiagnosis: primaryName,
    confidenceScore,
    // Clinician-facing only. patientSafeAnalysis strips this before the
    // result is returned to the patient.
    riskLevel: (redFlags || []).length > 0 ? 'Urgent' : 'Moderate',
    reasoning: [
      'Your answers matched the assessment pattern for this condition.',
      'A clinician will confirm this with an in-person review.',
    ],
    differentialDiagnoses: [...new Set(differentials)].slice(0, 3),
    isProvisional: true,
    source: 'branching_engine_diagnosis',
  };
}

export function isUsableAiAnalysis(analysis) {
  if (!analysis || typeof analysis.temporalDiagnosis !== 'string') return false;
  const headline = analysis.temporalDiagnosis.toLowerCase();
  if (
    headline.includes('unable to generate') ||
    headline.includes('unable to complete') ||
    headline.includes('assessment inconclusive')
  ) {
    return false;
  }
  return Number(analysis.confidenceScore) > 0;
}

/**
 * Patient-safe view: no risk badge and no clinician red-flag detail.
 */
export function patientSafeAnalysis(analysis) {
  if (!analysis) return analysis;
  const { riskLevel, riskOverridden, ...safe } = analysis;
  return {
    ...safe,
    reasoning: (Array.isArray(safe.reasoning) ? safe.reasoning : [])
      .filter(
        (line) =>
          typeof line === 'string' &&
          !/red flag|risk level escalated/i.test(line)
      ),
  };
}

export function therapistFacingDeterministicAnalysis(analysis) {
  return {
    temporalDiagnosis: analysis.primaryDiagnosis || analysis.temporalDiagnosis,
    confidenceScore: analysis.confidenceScore,
    riskLevel: analysis.riskLevel || 'Moderate',
    reasoning: [
      `Branching assessment primary condition: ${analysis.primaryDiagnosis || analysis.temporalDiagnosis}.`,
      'Clinician confirmation required.',
    ],
    isProvisional: true,
  };
}

export function buildInconclusiveAnalysis({ redFlags } = {}) {
  return {
    temporalDiagnosis: 'No specific condition matched your answers',
    primaryDiagnosis: null,
    confidenceScore: 0,
    riskLevel: (redFlags || []).length > 0 ? 'Urgent' : 'Moderate',
    reasoning: [
      'Your answers did not match one condition pattern closely enough for a preliminary result.',
      'A clinician will review your responses in person.',
    ],
    differentialDiagnoses: [],
    isProvisional: true,
    source: 'branching_engine_inconclusive',
  };
}
