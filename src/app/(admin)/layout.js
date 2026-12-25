import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import AdminSidebar from '@/components/admin/AdminSidebar';
import AdminHeader from '@/components/admin/AdminHeader';
import { getDashboardPathForRole } from '@/lib/role-routes';

export default async function AdminLayout({ children }) {
  const session = await auth();

  // Strict RBAC Protection
  if (!session?.user) {
    redirect('/admin');
  }
  if (session.user.role !== 'ADMIN') {
    redirect(getDashboardPathForRole(session.user.role));
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <AdminSidebar />
      <div className="lg:pl-64">
        <AdminHeader user={session.user} />
        <main className="mt-20 min-h-[calc(100vh-80px)] p-4 lg:p-8">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
