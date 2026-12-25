import { redirect } from 'next/navigation';

export default function LegacyDiagnosticExecutionRedirectPage() {
  redirect('/clinician/cases');
}
