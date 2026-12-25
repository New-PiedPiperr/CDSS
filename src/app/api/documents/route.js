import { auth } from '@/auth';
import dbConnect from '@/lib/db/connect';
import { CaseFile, User, ROLES } from '@/models';
import { NextResponse } from 'next/server';
import {
  isAllowedFileUrl,
  isClinicianAssignedToPatient,
  isValidObjectId,
} from '@/lib/authz';

const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
const ALLOWED_CATEGORIES = new Set([
  'X-Ray',
  'MRI',
  'Lab Results',
  'Prescription',
  'Other',
]);

export async function POST(req) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { fileUrl, fileName, fileType, fileSize, category, patientId } = body;

    if (!fileUrl || !fileName || !fileType) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!isAllowedFileUrl(fileUrl)) {
      return NextResponse.json({ error: 'Invalid document URL' }, { status: 400 });
    }

    if (
      fileSize !== undefined &&
      (typeof fileSize !== 'number' ||
        !Number.isFinite(fileSize) ||
        fileSize < 0 ||
        fileSize > MAX_DOCUMENT_BYTES)
    ) {
      return NextResponse.json({ error: 'Invalid file size' }, { status: 400 });
    }

    await dbConnect();

    const role = session.user.role;
    let targetPatientId;
    if (role === ROLES.PATIENT) {
      targetPatientId = session.user.id;
    } else if (role === ROLES.CLINICIAN || role === ROLES.ADMIN) {
      targetPatientId = patientId;
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!isValidObjectId(targetPatientId)) {
      return NextResponse.json(
        { error: 'Valid Patient ID is required' },
        { status: 400 }
      );
    }

    if (role === ROLES.CLINICIAN) {
      const assigned = await isClinicianAssignedToPatient(
        session.user.id,
        targetPatientId
      );
      if (!assigned) {
        return NextResponse.json(
          { error: 'Forbidden: Patient is not assigned to you' },
          { status: 403 }
        );
      }
    }

    const patientData = await User.findById(targetPatientId)
      .select('firstName lastName')
      .lean();
    if (!patientData) {
      return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    }

    const safeFirst = (patientData.firstName || 'patient')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const safeLast = (patientData.lastName || 'user')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const caseFileId = `${safeFirst}_${safeLast}-${Date.now()}`;

    const newCaseFile = await CaseFile.create({
      patientId: targetPatientId,
      uploadedBy: session.user.id,
      caseFileId,
      fileName: String(fileName).slice(0, 255),
      fileUrl: String(fileUrl).trim(),
      fileType: String(fileType).slice(0, 100),
      fileSize,
      category: ALLOWED_CATEGORIES.has(category) ? category : 'Other',
    });

    return NextResponse.json({ success: true, caseFile: newCaseFile });
  } catch (error) {
    console.error('CaseFile creation error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(req) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const patientId = searchParams.get('patientId');

    await dbConnect();

    const role = session.user.role;
    let targetPatientId;
    if (role === ROLES.PATIENT) {
      targetPatientId = session.user.id;
    } else if (role === ROLES.CLINICIAN || role === ROLES.ADMIN) {
      targetPatientId = patientId;
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!isValidObjectId(targetPatientId)) {
      return NextResponse.json(
        { error: 'Valid Patient ID is required' },
        { status: 400 }
      );
    }

    if (role === ROLES.CLINICIAN) {
      const assigned = await isClinicianAssignedToPatient(
        session.user.id,
        targetPatientId
      );
      if (!assigned) {
        return NextResponse.json(
          { error: 'Forbidden: Patient is not assigned to you' },
          { status: 403 }
        );
      }
    }

    const documents = await CaseFile.find({
      patientId: targetPatientId,
      fileUrl: { $not: /^internal:\/\// },
    })
      .sort({ createdAt: -1 })
      .lean();

    return NextResponse.json({ success: true, documents });
  } catch (error) {
    console.error('Fetch documents error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Valid Document ID required' }, { status: 400 });
    }

    await dbConnect();

    const doc = await CaseFile.findById(id);
    if (!doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const role = session.user.role;
    let authorized = false;
    if (role === ROLES.ADMIN) {
      authorized = true;
    } else if (role === ROLES.PATIENT) {
      authorized = doc.patientId.toString() === session.user.id;
    } else if (role === ROLES.CLINICIAN) {
      authorized = await isClinicianAssignedToPatient(
        session.user.id,
        doc.patientId.toString()
      );
    }

    if (!authorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await CaseFile.findByIdAndDelete(id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete document error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
