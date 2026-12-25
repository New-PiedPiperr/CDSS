import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import { Notification, User, ROLES } from '@/models';
import { NextResponse } from 'next/server';
import { isClinicianAssignedToPatient, isValidObjectId } from '@/lib/authz';

export async function POST(req) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== ROLES.CLINICIAN) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { patientId, specialty, reason, preferredDate, preferredTime } =
      await req.json();

    if (!isValidObjectId(patientId) || !specialty) {
      return NextResponse.json(
        { error: 'Valid patientId and specialty are required' },
        { status: 400 }
      );
    }

    await connectDB();

    const patient = await User.findById(patientId).select('role').lean();
    if (!patient || patient.role !== ROLES.PATIENT) {
      return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    }

    const assigned = await isClinicianAssignedToPatient(session.user.id, patientId);
    if (!assigned) {
      return NextResponse.json(
        { error: 'Forbidden: Patient is not assigned to you' },
        { status: 403 }
      );
    }

    const clinicianName =
      session.user.name ||
      `${session.user.firstName || ''} ${session.user.lastName || ''}`.trim() ||
      'Clinician';

    let description = `Dr. ${clinicianName} has authorized a referral to a ${specialty}.`;
    if (preferredDate) {
      description += ` Recommended for ${preferredDate}${preferredTime ? ` at ${preferredTime}` : ''}.`;
    }
    description += ` Reason: ${reason || 'Clinical follow-up'}.`;

    // Create notification for the patient
    await Notification.create({
      userId: patientId,
      title: 'New Referral Authorized',
      description,
      type: 'Assessments',
      link: '/patient/dashboard',
    });

    // In a real system, we might also create a Referral record or send an email to the specialist

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Referral error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
