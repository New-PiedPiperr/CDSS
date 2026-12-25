import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import DiagnosisSession from '@/models/DiagnosisSession';
import CaseFile from '@/models/CaseFile';
import User, { ROLES } from '@/models/User';
import { NextResponse } from 'next/server';
import { isAllowedFileUrl } from '@/lib/authz';
import {
  getAiPreliminaryAnalysis,
  convertToTherapistFacingAnalysis,
} from '../../../../lib/ai-agent';
import { extractRecommendedTests } from '@/lib/guided-test-engine';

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
      ruleOutReasons: Array.isArray(entry.ruleOutReasons) ? entry.ruleOutReasons : [],
      confirmationReasons: Array.isArray(entry.confirmationReasons)
        ? entry.confirmationReasons
        : [],
    };
  }
  return null;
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
    if (session.user.role !== ROLES.PATIENT) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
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
    } = await req.json();

    // Validate required fields
    if (!region || !Array.isArray(symptomData) || symptomData.length === 0) {
      return NextResponse.json(
        { error: 'Missing required fields: region and symptomData are required' },
        { status: 400 }
      );
    }

    const ALLOWED_REGIONS = new Set([
      'Ankle',
      'Cervical',
      'Elbow',
      'Hip',
      'Knee',
      'Lumbar',
      'Shoulder',
      'Wrist',
    ]);
    const normalizedRegionKey = String(region || '').trim();
    const regionName =
      normalizedRegionKey.charAt(0).toUpperCase() +
      normalizedRegionKey.slice(1).toLowerCase();
    if (!ALLOWED_REGIONS.has(regionName)) {
      return NextResponse.json(
        { error: `Unsupported body region: ${regionName}` },
        { status: 400 }
      );
    }

    const fs = await import('fs/promises');
    const path = await import('path');
    const rulesPath = path.join(
      process.cwd(),
      'public',
      'rules',
      `${regionName} Region.json`
    );
    const rulesContent = await fs.readFile(rulesPath, 'utf-8');
    const rulesJson = JSON.parse(rulesContent);
    const { initializeEngine } = await import('@/lib/branching-assessment-engine');
    const engineRef = initializeEngine(rulesJson, biodata);

    const nonSkippedSymptoms = symptomData.filter((sd) => {
      const resp = String(sd?.response ?? sd?.answer ?? '')
        .trim()
        .toLowerCase();
      return !sd?.isSkipped && resp !== 'skipped' && resp.length > 0;
    });

    if (nonSkippedSymptoms.length === 0) {
      return NextResponse.json(
        { error: 'Please answer at least one assessment question before submitting.' },
        { status: 400 }
      );
    }

    const skippedMandatory = symptomData.filter((sd) => {
      const resp = String(sd?.response ?? sd?.answer ?? '')
        .trim()
        .toLowerCase();
      if (!sd?.isSkipped && resp !== 'skipped') return false;
      const qDef = sd?.questionId ? engineRef.questionsMap.get(sd.questionId) : null;
      return Boolean(qDef?.mandatory);
    });

    if (skippedMandatory.length > 0) {
      return NextResponse.json(
        { error: 'Required safety screening questions cannot be skipped.' },
        { status: 400 }
      );
    }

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
    let aiAnalysisResult;
    try {
      const result = await getAiPreliminaryAnalysis({
        selectedRegion: region,
        symptomData: nonSkippedSymptoms.map((sd) => ({
          questionId: sd.questionId,
          question: sd.question,
          response: sd.response,
          questionCategory: sd.questionCategory,
        })),
        redFlags: redFlags || [],
        conditionAnalysis: conditionAnalysis || [],
        primarySuspicion: primarySuspicion || null,
        differentialDiagnoses: differentialDiagnoses || [],
        patientBiodata: biodata,
        conditionsRuledOut: conditionsRuledOut || [],
      });
      aiAnalysisResult = result.analysis;
    } catch (error) {
      console.error('AI temporal diagnosis error:', error);

      /**
       * FALLBACK ANALYSIS
       * ==================
       * If AI fails, create a safe fallback that still allows submission
       * but requires immediate clinician review.
       */
      aiAnalysisResult = {
        temporalDiagnosis: 'Unable to generate AI analysis - Clinician review required',
        confidenceScore: 0,
        riskLevel: redFlags?.length > 0 ? 'Urgent' : 'Moderate',
        reasoning: [
          'AI analysis could not be completed',
          'Manual clinician review is required',
          ...(redFlags?.map(
            (rf) => `Red flag detected: ${rf.redFlagText || rf.question}`
          ) || []),
        ],
        differentialDiagnoses: primarySuspicion
          ? [primarySuspicion.name]
          : conditionAnalysis?.slice(0, 3).map((c) => c.name) || [],
      };
    }

    // Convert to clinician-facing format
    let therapistFacingResult;
    try {
      therapistFacingResult = await convertToTherapistFacingAnalysis(aiAnalysisResult);
    } catch (error) {
      console.error('Conversion to therapist format failed:', error);
      therapistFacingResult = aiAnalysisResult;
    }

    /**
     * EXTRACT RECOMMENDED TESTS
     * ==========================
     * Determine physical tests to be performed by clinician based on AI analysis.
     * Captured at submission time to ensure immutability and traceability.
     */
    // Extract recommended tests strictly against allowed body regions
    let recommendedTests = [];
    try {
      // Pass target primary condition and top differentials strictly
      const structuredConditionNames = [
        primarySuspicion?.name || primarySuspicion,
        ...(conditionAnalysis || [])
          .filter((c) => c.active || c.likelihood > 50)
          .map((c) => c.name),
      ].filter(Boolean);

      const suspectedConditionsForTests =
        structuredConditionNames.length > 0
          ? Array.from(new Set(structuredConditionNames))
          : [therapistFacingResult.temporalDiagnosis].filter(Boolean);

      recommendedTests = extractRecommendedTests(rulesJson, suspectedConditionsForTests);
      console.log(
        `Extracted ${recommendedTests.length} recommended tests for ${region} (Conditions: ${suspectedConditionsForTests.join(', ')})`
      );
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
      totalQuestions: symptomData.length,
      questionsAnswered: symptomData,
      conditionAnalysis: sanitizeConditionAnalysis(conditionAnalysis),
      redFlags: redFlags || [],
      primarySuspicion: sanitizeConditionAnalysisEntry(primarySuspicion),
      differentialDiagnoses: sanitizeConditionAnalysis(differentialDiagnoses),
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
    const sanitizedMediaUrls = Array.isArray(mediaUrls)
      ? mediaUrls.filter((url) => isAllowedFileUrl(url))
      : [];

    const diagnosisSession = await DiagnosisSession.create({
      patientId: session.user.id,
      biodata: biodataSnapshot,
      bodyRegion: region,
      symptomData: symptomData,
      mediaUrls: sanitizedMediaUrls,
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
      patientFacingAnalysis: aiAnalysisResult,
      /* TASK 7: Handoff to Clinician - status set to pending_review */
      status: 'pending_review',
      submittedToTherapistAt: new Date(),
      assessmentType: 'MSK_BRANCHING_ENGINE_V1',
    });

    // Create CaseFile entry for Admin/Clinician dashboard
    const caseFileId = `${user.firstName?.toLowerCase() || 'patient'}_${user.lastName?.toLowerCase() || 'unknown'}-${diagnosisSession._id.toString().slice(-6)}`;

    await CaseFile.create({
      patientId: user._id,
      uploadedBy: user._id,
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
          riskLevel: aiAnalysisResult.riskLevel,
          reasoning: aiAnalysisResult.reasoning,
          isRuleEngineOnly: Boolean(aiAnalysisResult.isRuleEngineOnly),
          disclaimer:
            'This is a preliminary assessment. A clinician will review your case.',
        },
        redFlagsCount: redFlags?.length || 0,
        status: 'pending_review',
        caseFileId,
        // Clinician-guided testing is available via /clinician/cases/[id]/guided-test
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
