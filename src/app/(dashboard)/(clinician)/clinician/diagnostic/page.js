import { redirect } from 'next/navigation';

export default function LegacyDiagnosticRedirectPage() {
  redirect('/clinician/cases');
}
