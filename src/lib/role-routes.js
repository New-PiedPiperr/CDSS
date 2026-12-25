/**
 * Edge-safe role-to-dashboard route mapping shared by Next.js proxy and layouts.
 */
export const ROLE_DASHBOARD_MAP = {
  ADMIN: '/admin/dashboard',
  CLINICIAN: '/clinician/dashboard',
  PATIENT: '/patient/dashboard',
};

export function getDashboardPathForRole(role) {
  if (!role || typeof role !== 'string') return '/login';
  return ROLE_DASHBOARD_MAP[role.toUpperCase()] || '/login';
}

export function isKnownRole(role) {
  return (
    typeof role === 'string' &&
    Object.prototype.hasOwnProperty.call(ROLE_DASHBOARD_MAP, role.toUpperCase())
  );
}
