import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import {
  User,
  PatientProfile,
  DiagnosisSession,
  Appointment,
  TreatmentPlan,
  CaseFile,
  ROLES,
} from '@/models';

/**
 * GET /api/patient/export
 * Returns a structured JSON export of the authenticated patient's records.
 */
export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== ROLES.PATIENT) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const patientId = session.user.id;
    await connectDB();

    const [account, profile, assessments, appointments, treatmentPlans, documents] =
      await Promise.all([
        User.findById(patientId).select('-password -__v').lean(),
        PatientProfile.findOne({ userId: patientId }).select('-__v').lean(),
        DiagnosisSession.find({ patientId })
          .select('-__v')
          .sort({ createdAt: -1 })
          .lean(),
        Appointment.find({ patient: patientId }).select('-__v').sort({ date: -1 }).lean(),
        TreatmentPlan.find({ patient: patientId })
          .select('-__v')
          .sort({ createdAt: -1 })
          .lean(),
        CaseFile.find({ patientId, fileUrl: { $not: /^internal:\/\// } })
          .select('caseFileId fileName fileType fileSize category uploadedAt')
          .sort({ uploadedAt: -1 })
          .lean(),
      ]);

    const exportPayload = {
      exportedAt: new Date().toISOString(),
      platform: 'CDSS Platform',
      account,
      profile,
      assessments,
      appointments,
      treatmentPlans,
      documents,
    };

    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="cdss-patient-data-${new Date().toISOString().slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Patient data export error:', error);
    return NextResponse.json({ error: 'Failed to export patient data' }, { status: 500 });
  }
}
