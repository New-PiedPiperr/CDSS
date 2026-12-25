import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import DiagnosisSession from '@/models/DiagnosisSession';
import { ROLES } from '@/models';
import { authorizeSessionAccess, isValidObjectId } from '@/lib/authz';
import {
  initializeGuidedTestEngine,
  getCurrentTest,
  recordTestResult,
  prepareForPersistence,
} from '@/lib/guided-test-engine';

/**
 * GET /api/diagnosis/[id]/guided-test
 */
export async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== ROLES.CLINICIAN && session.user.role !== ROLES.ADMIN) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id } = await params;
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid session id' }, { status: 400 });
    }

    await connectDB();

    const diagnosisSession = await DiagnosisSession.findById(id).lean();
    if (!diagnosisSession) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const access = authorizeSessionAccess(session.user, diagnosisSession, true);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    // Check if locked
    if (diagnosisSession.guidedTestResults?.isLocked) {
      return NextResponse.json({
        success: true,
        isLocked: true,
        guidedTestResults: diagnosisSession.guidedTestResults,
      });
    }

    // Initialize or Resume engine state
    let engineState = {
      assessmentId: id,
      therapistId: session.user.id,
      region: diagnosisSession.bodyRegion,
      completedTests: diagnosisSession.guidedTestResults?.tests || [],
      currentNodeId: diagnosisSession.guidedTestResults?.currentNodeId,
    };

    // If never started, initialize for clinician
    if (!engineState.currentNodeId) {
      const initialState = initializeGuidedTestEngine({
        assessmentId: id,
        therapistId: session.user.id,
        region: diagnosisSession.bodyRegion,
        recommendedTests: diagnosisSession.recommendedTests || [],
        suspectedCondition:
          diagnosisSession.assessmentTrace?.temporaryDiagnosis ||
          diagnosisSession.assessmentTrace?.primarySuspicion?.name ||
          null,
      });
      engineState = { ...engineState, ...initialState };

      if (session.user.role === ROLES.CLINICIAN) {
        const updateSet = {
          guidedTestResults: {
            currentNodeId: engineState.currentNodeId,
            therapistId: session.user.id,
            tests: [],
            isLocked: false,
          },
        };
        if (!diagnosisSession.clinicianId) {
          updateSet.clinicianId = session.user.id;
        }
        await DiagnosisSession.findByIdAndUpdate(id, { $set: updateSet });
      }
    } else {
      // Re-initialize graph for existing session
      const baseState = initializeGuidedTestEngine({
        assessmentId: id,
        therapistId: session.user.id,
        region: diagnosisSession.bodyRegion,
        recommendedTests: diagnosisSession.recommendedTests || [],
        suspectedCondition:
          diagnosisSession.assessmentTrace?.temporaryDiagnosis ||
          diagnosisSession.assessmentTrace?.primarySuspicion?.name ||
          null,
      });
      engineState.graph = baseState.graph;
    }

    const currentTest = getCurrentTest(engineState);

    return NextResponse.json({
      success: true,
      assessmentId: id,
      region: diagnosisSession.bodyRegion,
      currentTest,
      recommendedTests: diagnosisSession.recommendedTests || [],
      completedTestsCount: engineState.completedTests.length,
      isLocked: false,
    });
  } catch (error) {
    console.error('GET guided-test error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST /api/diagnosis/[id]/guided-test
 * Records a result and advances the flowchart
 */
export async function POST(request, { params }) {
  try {
    const authSession = await auth();
    if (!authSession?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (authSession.user.role !== ROLES.CLINICIAN) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id } = await params;
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid session id' }, { status: 400 });
    }

    const { testId, result, notes } = await request.json();

    await connectDB();
    const ds = await DiagnosisSession.findById(id);
    if (!ds) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const access = authorizeSessionAccess(authSession.user, ds, true);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    if (ds.guidedTestResults?.isLocked) {
      return NextResponse.json({ error: 'Locked' }, { status: 403 });
    }

    // Claim unassigned case when clinician starts guided testing
    if (!ds.clinicianId) {
      ds.clinicianId = authSession.user.id;
    }

    // Load engine state
    if (!['positive', 'negative', 'skipped'].includes(result)) {
      return NextResponse.json(
        { error: "result must be 'positive', 'negative' or 'skipped'" },
        { status: 400 }
      );
    }

    const baseState = initializeGuidedTestEngine({
      assessmentId: id,
      therapistId: authSession.user.id,
      region: ds.bodyRegion,
      recommendedTests: ds.recommendedTests || [],
      suspectedCondition:
        ds.assessmentTrace?.temporaryDiagnosis ||
        ds.assessmentTrace?.primarySuspicion?.name ||
        null,
    });

    const currentState = {
      ...baseState,
      completedTests: ds.guidedTestResults?.tests || [],
      currentNodeId: ds.guidedTestResults?.currentNodeId || baseState.currentNodeId,
    };

    // Reject a result for a test that is not the current step, instead of
    // silently saving unchanged state and reporting success.
    if (!currentState.currentNodeId || testId !== currentState.currentNodeId) {
      return NextResponse.json(
        { error: `Expected testId ${currentState.currentNodeId}, got ${testId}` },
        { status: 409 }
      );
    }

    // Advance engine
    const nextState = recordTestResult(currentState, testId, result, notes);

    // Performing guided tests on an unassigned case claims it.
    if (!ds.clinicianId) {
      ds.clinicianId = authSession.user.id;
      if (!['completed', 'archived'].includes(ds.status)) ds.status = 'assigned';
    }

    // Persist changes
    ds.guidedTestResults = ds.guidedTestResults || {
      therapistId: authSession.user.id,
      tests: [],
    };

    // Add the new test to the list
    ds.guidedTestResults.tests = nextState.completedTests;
    ds.guidedTestResults.currentNodeId = nextState.currentNodeId;

    if (nextState.isComplete) {
      const persistenceData = prepareForPersistence(nextState, authSession.user.id);
      ds.guidedTestResults.refinedDiagnosis = persistenceData.refinedDiagnosis;
      ds.guidedTestResults.completedAt = new Date();
      ds.guidedTestResults.isLocked = true;
      ds.status = 'completed';
    }

    await ds.save();

    revalidatePath('/clinician/dashboard');
    revalidatePath('/clinician/patients');
    revalidatePath('/clinician/cases');

    return NextResponse.json({
      success: true,
      nextState: {
        isComplete: nextState.isComplete,
        currentNodeId: nextState.currentNodeId,
      },
    });
  } catch (error) {
    console.error('POST guided-test error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PUT /api/diagnosis/[id]/guided-test
 * Manual completion (optional, mainly handled by POST terminal nodes)
 */
export async function PUT(request, { params }) {
  const authSession = await auth();
  if (!authSession?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (authSession.user.role !== ROLES.CLINICIAN) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: 'Invalid session id' }, { status: 400 });
  }

  await connectDB();
  const ds = await DiagnosisSession.findById(id).select('patientId clinicianId').lean();
  if (!ds) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const access = authorizeSessionAccess(authSession.user, ds, true);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  return NextResponse.json({ success: true, message: 'Flow managed by decision graph' });
}
