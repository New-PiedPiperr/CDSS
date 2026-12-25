import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import { Appointment, User, Notification, ROLES } from '@/models';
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

    const body = await req.json();
    const { patientId, date, time, type, location } = body;

    if (!isValidObjectId(patientId) || !date || !time) {
      return NextResponse.json(
        { error: 'Valid patientId, date, and time are required' },
        { status: 400 }
      );
    }

    const appointmentDate = new Date(`${date}T${time}`);
    if (Number.isNaN(appointmentDate.getTime())) {
      return NextResponse.json({ error: 'Invalid date or time format' }, { status: 400 });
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

    const appointment = await Appointment.create({
      patient: patientId,
      therapist: session.user.id,
      therapistName: clinicianName,
      date: appointmentDate,
      type: type || 'General Consultation',
      location: location || 'Virtual Session',
      status: 'Scheduled',
    });

    // Create notification for the patient
    await Notification.create({
      userId: patientId,
      title: 'New Appointment Scheduled',
      description: `You have a new ${type || 'General Consultation'} scheduled with Dr. ${clinicianName} on ${appointmentDate.toLocaleDateString()} at ${appointmentDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
      type: 'Appointments',
      link: '/patient/dashboard',
    });

    return NextResponse.json({ success: true, appointment });
  } catch (error) {
    console.error('Appointment creation error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
