import NextAuth from 'next-auth';
import { authConfig } from './auth.config';
import { getDashboardPathForRole, isKnownRole } from './lib/role-routes';

const { auth } = NextAuth(authConfig);

export const proxy = auth((req) => {
  const { nextUrl } = req;
  const isLoggedIn = !!req.auth;

  // Logging for verification
  if (isLoggedIn) {
    const cookieHeader = req.headers.get('cookie') || '';
    if (cookieHeader.length > 2000) {
      console.warn(
        `[Proxy] LARGE COOKIE DETECTED for ${nextUrl.pathname}: ${cookieHeader.length} bytes`
      );
    }
  }

  const isApiAuthRoute = nextUrl.pathname.startsWith('/api/auth');
  const isPublicRoute = [
    '/',
    '/login',
    '/register',
    '/verify',
    '/forgot-password',
    '/privacy',
    '/terms',
    '/guide',
    '/admin',
    '/maintenance',
  ].includes(nextUrl.pathname);
  const isAuthRoute = ['/login', '/register', '/admin'].includes(nextUrl.pathname);

  if (isApiAuthRoute) {
    return null;
  }

  if (isAuthRoute) {
    if (isLoggedIn) {
      const role = req.auth?.user?.role?.toUpperCase();
      if (isKnownRole(role)) {
        return Response.redirect(new URL(getDashboardPathForRole(role), nextUrl));
      }
    }
    return null;
  }

  if (!isLoggedIn && !isPublicRoute) {
    const callbackUrl = nextUrl.pathname;
    if (nextUrl.pathname.startsWith('/admin')) {
      return Response.redirect(new URL(`/admin?callbackUrl=${callbackUrl}`, nextUrl));
    }
    return Response.redirect(new URL(`/login?callbackUrl=${callbackUrl}`, nextUrl));
  }

  // Strict role-based isolation across portal roots
  if (isLoggedIn) {
    const role = req.auth?.user?.role?.toUpperCase();

    if (nextUrl.pathname.startsWith('/admin') && role !== 'ADMIN') {
      return Response.redirect(new URL(getDashboardPathForRole(role), nextUrl));
    }

    if (nextUrl.pathname.startsWith('/clinician') && role !== 'CLINICIAN') {
      return Response.redirect(new URL(getDashboardPathForRole(role), nextUrl));
    }

    if (nextUrl.pathname.startsWith('/patient') && role !== 'PATIENT') {
      return Response.redirect(new URL(getDashboardPathForRole(role), nextUrl));
    }
  }

  return null;
});

export default proxy;

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
