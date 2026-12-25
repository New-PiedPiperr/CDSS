import { DiagnosisSession, PatientProfile, User, ROLES } from '@/models';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export function isValidObjectId(id) {
  return typeof id === 'string' && OBJECT_ID_REGEX.test(id);
}

/**
 * Validate external attachment/document URLs persisted in metadata records.
 */
export function isAllowedFileUrl(fileUrl) {
  if (typeof fileUrl !== 'string' || !fileUrl.trim()) return false;
  try {
    const parsed = new URL(fileUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * True if the clinician is assigned to the patient via PatientProfile or any DiagnosisSession.
 */
export async function isClinicianAssignedToPatient(clinicianId, patientId) {
  if (!isValidObjectId(clinicianId) || !isValidObjectId(patientId)) {
    return false;
  }

  const [profileMatch, sessionMatch] = await Promise.all([
    PatientProfile.exists({ userId: patientId, assignedClinician: clinicianId }),
    DiagnosisSession.exists({ patientId, clinicianId }),
  ]);

  return Boolean(profileMatch || sessionMatch);
}

/**
 * Authorize access to a DiagnosisSession record (PHI).
 */
export function authorizeSessionAccess(
  authedUser,
  record,
  allowUnassignedForClinician = false
) {
  if (!authedUser) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  const role = authedUser.role;
  if (role === ROLES.ADMIN) return { ok: true };

  if (role === ROLES.PATIENT) {
    const recordPatientId =
      record.patientId?._id?.toString() || record.patientId?.toString();
    if (recordPatientId === authedUser.id) return { ok: true };
    return { ok: false, status: 403, error: 'Forbidden' };
  }

  if (role === ROLES.CLINICIAN) {
    const assignedTo =
      record.clinicianId?._id?.toString() || record.clinicianId?.toString() || null;
    if (assignedTo === authedUser.id) return { ok: true };
    if (allowUnassignedForClinician && assignedTo === null) return { ok: true };
    return { ok: false, status: 403, error: 'Forbidden' };
  }

  return { ok: false, status: 403, error: 'Forbidden' };
}

/**
 * Authorize messaging / presence access between the authenticated viewer and another user.
 * - Self: allowed
 * - ADMIN: allowed for any valid user
 * - CLINICIAN: allowed for assigned patients or admins
 * - PATIENT: allowed for assigned clinician or admins
 */
export async function canUsersInteract(viewer, targetUserId) {
  if (!viewer?.id || !isValidObjectId(targetUserId)) {
    return false;
  }

  if (viewer.id === targetUserId) {
    return true;
  }

  if (viewer.role === ROLES.ADMIN) {
    const exists = await User.exists({ _id: targetUserId });
    return Boolean(exists);
  }

  const targetUser = await User.findById(targetUserId).select('role').lean();
  if (!targetUser) {
    return false;
  }

  if (targetUser.role === ROLES.ADMIN) {
    return true;
  }

  if (viewer.role === ROLES.CLINICIAN && targetUser.role === ROLES.PATIENT) {
    return isClinicianAssignedToPatient(viewer.id, targetUserId);
  }

  if (viewer.role === ROLES.PATIENT && targetUser.role === ROLES.CLINICIAN) {
    return isClinicianAssignedToPatient(targetUserId, viewer.id);
  }

  return false;
}
