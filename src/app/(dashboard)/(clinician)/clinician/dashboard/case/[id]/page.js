import { redirect } from 'next/navigation';

export default async function LegacyDashboardCaseRedirectPage({ params }) {
  const { id } = await params;
  redirect(id ? `/clinician/cases/${id}` : '/clinician/cases');
}
