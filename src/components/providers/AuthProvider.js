/**
 * Auth Provider Component
 * Wraps app with authentication context and hydration
 */

'use client';

import { useEffect } from 'react';
import { useAuthStore } from '@/store';

export default function AuthProvider({ children }) {
  const { hydrate } = useAuthStore();

  useEffect(() => {
    // Hydrate extended user profile silently in the background; never block SSR
    // or navigation with a full-screen white loader overlay.
    hydrate();
  }, [hydrate]);

  return children;
}
