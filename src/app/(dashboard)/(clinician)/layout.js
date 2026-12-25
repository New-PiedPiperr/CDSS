import { TopNav } from '@/components/layout';
import { clinicianLinks } from '@/components/layout/navLink';
import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import Sidebar from '@/components/layout/Sidebar';
import { getDashboardPathForRole } from '@/lib/role-routes';

export default async function ClinicianLayout({ children }) {
  const session = await auth();
  if (!session || !session.user) redirect('/login');
  if (session.user.role !== 'CLINICIAN') {
    redirect(getDashboardPathForRole(session.user.role));
  }
  return (
    <>
      <Sidebar links={clinicianLinks} user={session?.user} />
      <div className="lg:pl-64">
        <TopNav title="Clinician's Dashboard" />

        <main className="p-4 lg:p-6">{children}</main>
      </div>
    </>
  );
}
