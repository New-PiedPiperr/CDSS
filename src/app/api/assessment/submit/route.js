import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import DiagnosisSession from '@/models/DiagnosisSession';
import CaseFile from '@/models/CaseFile';
import User from '@/models/User';
import { NextResponse } from 'next/server';
import {
  getAiPreliminaryAnalysis,
  convertToTherapistFacingAnalysis,
} from '../../../../lib/ai-agent';
import { extractRecommendedTests } from '@/lib/guided-test-engine';
import {
  buildDeterministicAnalysis,
  isUsableAiAnalysis,
  patientSafeAnalysis,
  therapistFacingDeterministicAnalysis,
} from '@/lib/deterministic-analysis';

/**
 * MAP NUMERIC AGE TO AN AGE-RANGE BUCKET
 * ======================================
 * The biodata snapshot schema requires `ageRange` (a discrete bucket), but the
 * client only collects a numeric `age`. Derive the bucket here so the snapshot
 * always satisfies the schema. Mirrors the `ageRange` enum in DiagnosisSession.
 */
function ageToRange(age) {
  const a = Number(age);
  if (!Number.isFinite(a)) return '21-30';
  if (a <= 12) return '0-12';
  if (a <= 14) return '13-14';
  if (a <= 20) return '15-20';
  if (a <= 30) return '21-30';
  if (a <= 40) return '31-40';
  if (a <= 50) return '41-50';
  if (a <= 60) return '51-60';
  return '60+';
}

/**
 * SANITIZE CONDITION-ANALYSIS ENTRIES
 * ===================================
 * The assessment engine may emit condition-analysis entries that are missing a
 * `name` (e.g. ruled-out or malformed records). The schema requires `name`, so
 * drop entries that lack one to keep the persisted trace valid and clean.
 */
function sanitizeConditionAnalysisEntry(entry) {
  if (entry && typeof entry.name === 'string' && entry.name.trim().length > 0) {
    return {
      name: entry.name,
      likelihood: typeof entry.likelihood === 'number' ? entry.likelihood : 50,
      // Engine emits `reasons` ({type, question, answer}); split them into
      // the schema's confirmation / rule-out buckets instead of dropping them.
      ruleOutReasons: Array.isArray(entry.ruleOutReasons)
        ? entry.ruleOutReasons
        : (entry.reasons || [])
            .filter((r) => r.type === 'decrease')
            .map((r) => ({ question: r.question, answer: toText(r.answer) })),
      confirmationReasons: Array.isArray(entry.confirmationReasons)
        ? entry.confirmationReasons
        : (entry.reasons || [])
            .filter((r) => r.type !== 'decrease')
            .map((r) => ({ question: r.question, answer: toText(r.answer) })),
    };
  }
  return null;
}

// Multiselect answers (e.g. wrist pain quality) arrive as arrays in some
// payloads; every persisted answer/response field is a String in the schema.
function toText(v) {
  if (Array.isArray(v)) return v.join(', ');
  return v == null ? v : String(v);
}

function sanitizeConditionAnalysis(list) {
  if (!Array.isArray(list)) return [];
  return list.map(sanitizeConditionAnalysisEntry).filter((e) => e !== null);
}

/**
 * ASSESSMENT SUBMISSION API
 * ==========================
 * Handles submission of branching assessment data with full traceability.
 *
 * TASK 5 & 6 IMPLEMENTATION:
 * - Receives structured symptom data from branching engine
 * - Triggers AI temporal diagnosis (non-ML)
 * - Stores full assessment trace for clinician review
 * - Marks assessment as pending_review (locks editing)
 *
 * TASK 7 HANDOFF:
 * - After submission, status is set to 'pending_review'
 * - Patient answers are locked from editing
 * - Assessment becomes visible in clinician dashboard
 */
export async function POST(req) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    /**
     * REQUEST BODY - BRANCHING ENGINE PAYLOAD
     * ========================================
     * region: Selected body region
     * biodata: Per-assessment biodata snapshot
     * symptomData: Array of question/answer pairs with effects
     * redFlags: Array of detected red flags
     * conditionAnalysis: Ranked conditions by likelihood
     * primarySuspicion: Primary suspected condition
     * differentialDiagnoses: Ranked differential diagnoses
     * assessmentMetadata: Timestamps and completion info
     */
    const {
      region,
      biodata,
      symptomData,
      redFlags,
      conditionAnalysis,
      primarySuspicion,
      differentialDiagnoses,
      assessmentMetadata,
      mediaUrls,
      conditionsRuledOut,
      temporaryDiagnosis,
      skippedClinicianTests,
    } = await req.json();

    // Validate required fields
    if (!region || !symptomData || symptomData.length === 0) {
      return NextResponse.json(
        { error: 'Missing required fields: region and symptomData are required' },
        { status: 400 }
      );
    }

    const cleanSymptomData = symptomData.map((sd) => ({
      ...sd,
      response: toText(sd.response ?? sd.answer),
    }));
    const cleanRedFlags = (redFlags || []).map((rf) => ({
      ...rf,
      answer: toText(rf.answer),
    }));
    const cleanRuledOut = (conditionsRuledOut || []).map((c) =>
      typeof c === 'string'
        ? { name: c }
        : {
            ...c,
            ruledOutReason: c.ruledOutReason
              ? { ...c.ruledOutReason, answer: toText(c.ruledOutReason.answer) }
              : c.ruledOutReason,
          }
    );

    await connectDB();

    // Fetch user for naming convention and validation
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    /**
     * AI TEMPORAL DIAGNOSIS
     * ======================
     * The AI must:
     * - Reason over the structured answers
     * - Apply clinical logic based on the rule context
     * - Produce a TEMPORAL diagnosis, not a final diagnosis
     *
     * IMPORTANT:
     * - This is NOT machine learning
     * - AI is used for reasoning and summarization only
     * - Diagnosis is always marked as provisional
     */
    // The branching engine owns a confirmed diagnosis. In particular, a
    // rule-out condition that confirms itself (RA after olecranon) is
    // primary and must not be replaced by AI free text. Using the
    // deterministic result also means a provider outage/rate limit
    // cannot fail an already-diagnosed assessment.
    const deterministicAnalysis = buildDeterministicAnalysis({
      temporaryDiagnosis,
      primarySuspicion,
      conditionAnalysis,
      differentialDiagnoses,
      redFlags: cleanRedFlags,
    });
    let aiAnalysisResult =
      temporaryDiagnosis && deterministicAnalysis ? deterministicAnalysis : null;

    if (!aiAnalysisResult) {
      try {
        const result = await getAiPreliminaryAnalysis({
          selectedRegion: region,
          symptomData: cleanSymptomData.map((sd) => ({
            questionId: sd.questionId,
            question: sd.question,
            response: sd.response,
            questionCategory: sd.questionCategory,
          })),
          redFlags: cleanRedFlags,
          conditionAnalysis: conditionAnalysis || [],
          primarySuspicion: primarySuspicion || null,
          differentialDiagnoses: differentialDiagnoses || [],
          patientBiodata: biodata,
          conditionsRuledOut: cleanRuledOut,
        });
        aiAnalysisResult = isUsableAiAnalysis(result.analysis)
          ? result.analysis
          : deterministicAnalysis || result.analysis;
      } catch (error) {
        console.error('AI temporal diagnosis error:', error);
        aiAnalysisResult = deterministicAnalysis || {
          temporalDiagnosis: 'Unable to generate AI analysis - Clinician review required',
          confidenceScore: 0,
          riskLevel: cleanRedFlags.length > 0 ? 'Urgent' : 'Moderate',
          reasoning: [
            'AI analysis could not be completed',
            'Manual clinician review is required',
          ],
          differentialDiagnoses: [],
        };
      }
    }

    let therapistFacingResult;
    if (aiAnalysisResult.source?.startsWith('branching_engine')) {
      therapistFacingResult = therapistFacingDeterministicAnalysis(aiAnalysisResult);
    } else {
      try {
        therapistFacingResult = await convertToTherapistFacingAnalysis(aiAnalysisResult);
      } catch (error) {
        console.error('Conversion to therapist format failed:', error);
        therapistFacingResult = aiAnalysisResult;
      }
    }

    /**
     * EXTRACT RECOMMENDED TESTS
     * ==========================
     * Determine physical tests to be performed by clinician based on AI analysis.
     * Captured at submission time to ensure immutability and traceability.
     */
    let recommendedTests = [];
    try {
      const fs = await import('fs/promises');
      const path = await import('path');
      // Engine region ids are like 'hip_region'; rule files are 'Hip Region.json'.
      const regionKey = String(region).toLowerCase().replace(/_region$/, '');
      const regionName = regionKey.charAt(0).toUpperCase() + regionKey.slice(1);
      const rulesPath = path.join(
        process.cwd(),
        'public',
        'rules',
        `${regionName} Region.json`
      );
      const rulesContent = await fs.readFile(rulesPath, 'utf-8');
      const rulesJson = JSON.parse(rulesContent);

      // Per-condition tests for hip/knee/wrist live in the casefile mapping.
      let casefileTests = [];
      try {
        const mapping = JSON.parse(
          await fs.readFile(
            path.join(process.cwd(), 'public', 'rules', 'clinical-tests-for-casefile.json'),
            'utf-8'
          )
        );
        casefileTests = mapping.conditionTests || [];
      } catch (mappingErr) {
        console.warn('Could not load clinical-tests-for-casefile.json:', mappingErr.message);
      }

      // Confirmed diagnosis first, then primary suspicion and differentials;
      // AI free text last, matched fuzzily against known conditions.
      const structuredConditionNames = [
        temporaryDiagnosis,
        primarySuspicion?.name || primarySuspicion,
        ...(conditionAnalysis || []).filter((c) => c.active || c.likelihood > 50).map((c) => c.name),
        therapistFacingResult.temporalDiagnosis,
      ].filter(Boolean);

      const suspectedConditionsForTests = Array.from(new Set(structuredConditionNames));

      recommendedTests = extractRecommendedTests(rulesJson, suspectedConditionsForTests, {
        region: regionKey,
        casefileTests,
      });
      console.log(`Extracted ${recommendedTests.length} recommended tests for ${region} (Conditions: ${suspectedConditionsForTests.join(', ')})`);
    } catch (err) {
      console.warn(`Could not load rules for ${region} to extract tests:`, err.message);
    }

    /**
     * BIODATA SNAPSHOT PERSISTENCE
     * =============================
     * Preserves patient information at the exact time of assessment.
     */
    const biodataSnapshot = biodata
      ? {
          fullName: biodata.fullName,
          sex: biodata.sex,
          age: biodata.age != null ? Number(biodata.age) : null,
          ageRange: biodata.ageRange || ageToRange(biodata.age),
          occupation: biodata.occupation,
          education: biodata.education,
          height: biodata.height != null ? Number(biodata.height) : null,
          weight: biodata.weight != null ? Number(biodata.weight) : null,
          notes: biodata.notes || null,
          confirmedAt: biodata.confirmedAt || new Date(),
        }
      : null;

    /**
     * ASSESSMENT TRACE
     * =================
     * Full traceability record for clinician review.
     *
     * TASK 6: Stores the following per assessment:
     * - Biodata snapshot
     * - Selected region
     * - Full question and answer log
     * - Rule-out decisions
     * - AI temporal diagnosis output
     * - Timestamped events
     */
    const assessmentTrace = {
      region,
      startedAt: assessmentMetadata?.startedAt || new Date(),
      completedAt: assessmentMetadata?.completedAt || new Date(),
      totalQuestions: cleanSymptomData.length,
      questionsAnswered: cleanSymptomData,
      conditionAnalysis: sanitizeConditionAnalysis(conditionAnalysis),
      redFlags: cleanRedFlags,
      primarySuspicion: sanitizeConditionAnalysisEntry(primarySuspicion),
      differentialDiagnoses: sanitizeConditionAnalysis(differentialDiagnoses),
      temporaryDiagnosis: temporaryDiagnosis || null,
conditionsRuledOut: cleanRuledOut,
      skippedClinicianTests: (skippedClinicianTests || []).map((t) => ({
        id: t.id,
        question: t.question,
        condition: t.condition,
        category: t.category,
      })),
    };

    /**
     * PERSIST DIAGNOSIS SESSION
     * ==========================
     * Creates the assessment record with all traceability data.
     *
     * TASK 7: Status is set to 'pending_review'
     * - Locks patient answers from editing
     * - Makes assessment visible in clinician dashboard
     */
    const diagnosisSession = await DiagnosisSession.create({
      patientId: session.user.id,
      biodata: biodataSnapshot,
      bodyRegion: region,
      symptomData: cleanSymptomData,
      mediaUrls: mediaUrls || [],
      assessmentTrace,
      recommendedTests, // Storing pre-determined tests for clinician guidance
      aiAnalysis: {
        temporalDiagnosis: therapistFacingResult.temporalDiagnosis,
        confidenceScore: therapistFacingResult.confidenceScore,
        riskLevel: therapistFacingResult.riskLevel,
        // Normalize to [String] — AI may return rich objects (SOAP-style) instead of strings
        reasoning: (Array.isArray(therapistFacingResult.reasoning)
          ? therapistFacingResult.reasoning
          : [therapistFacingResult.reasoning]
        )
          .filter(Boolean)
          .map((r) => (typeof r === 'string' ? r : JSON.stringify(r))),
        differentialDiagnoses: (aiAnalysisResult.differentialDiagnoses || []).map((d) =>
          typeof d === 'string' ? d : d?.name || JSON.stringify(d)
        ),
        isProvisional: true, // ALWAYS provisional - medical disclaimer requirement
        disclaimer:
          'This is a preliminary AI-generated assessment and not a final diagnosis. ' +
          'A qualified clinician will review your case and provide clinical confirmation.',
      },
      patientFacingAnalysis: patientSafeAnalysis(aiAnalysisResult),
      /* TASK 7: Handoff to Clinician - status set to pending_review */
      status: 'pending_review',
      submittedToTherapistAt: new Date(),
      assessmentType: 'MSK_BRANCHING_ENGINE_V1',
    });

    // Create CaseFile entry for Admin/Clinician dashboard
    const caseFileId = `${user.firstName?.toLowerCase() || 'patient'}_${user.lastName?.toLowerCase() || 'unknown'}-${diagnosisSession._id.toString().slice(-6)}`;

    await CaseFile.create({
      patientId: user._id,
      sessionId: diagnosisSession._id,
      caseFileId,
      fileName: `${region} Assessment - ${new Date().toLocaleDateString()}`,
      fileUrl: 'internal://assessment-session',
      fileType: 'application/json',
      category: 'Other',
    });

    /**
     * RESPONSE INCLUDES:
     * - sessionId for tracking
     * - Patient-facing AI analysis for display
     * - Red flags count for emphasis
     * - Status confirmation
     */
    return NextResponse.json(
      {
        success: true,
        sessionId: diagnosisSession._id,
        aiAnalysis: {
          temporalDiagnosis: aiAnalysisResult.temporalDiagnosis,
          confidenceScore: aiAnalysisResult.confidenceScore,
          reasoning: patientSafeAnalysis(aiAnalysisResult).reasoning,
          disclaimer:
            'This is a preliminary assessment. A clinician will review your case.',
        },
        redFlagsCount: cleanRedFlags.length,
        status: 'pending_review',
        caseFileId,
        /**
         * TODO: CLINICIAN-GUIDED TESTING
         * ===============================
         * After this point, the clinician dashboard will show the case.
         * Implementation of clinician-side logic is pending.
         */
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Assessment Submission Error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
