'use client';

import React, { useEffect, useRef } from 'react';
import { Toaster } from 'sonner';
import TRPCProvider from '@/_trpc/Provider';
import { auth } from '@/lib/firebase';
import { useAuthStore, setSessionHint } from '@/lib/auth-store';
import { onAuthStateChanged } from 'firebase/auth';

function useSyncServerSession(user: any) {
  // Track whether user was ever set to non-null.
  // Only call logout when transitioning from logged-in to logged-out (actual logout),
  // NOT on initial mount when user starts as null.
  const hadUserRef = useRef(false);
  const lastSyncRef = useRef<number>(0);

  useEffect(() => {
    if (!user) {
      if (hadUserRef.current) {
        // User was logged in and now logged out — sync server session
        hadUserRef.current = false;
        setSessionHint(false);
        fetch('/api/session/logout', {
          method: 'POST',
          credentials: 'include',
        }).catch(() => {});
      }
      return;
    }

    hadUserRef.current = true;

    const syncSession = async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/session/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ idToken }),
        });
        if (res.ok) {
          setSessionHint(true);
        } else {
          console.warn('[SessionSync] Failed to sync session:', res.status);
        }
        lastSyncRef.current = Date.now();
      } catch (error) {
        console.warn('[SessionSync] Error syncing session:', error);
      }
    };

    // Only sync if cookie might be expired (>12 hours since last sync)
    // The cookie itself lasts 14 days, so we don't need to sync on every page load
    const timeSinceLastSync = Date.now() - lastSyncRef.current;
    if (timeSinceLastSync > 12 * 60 * 60 * 1000 || lastSyncRef.current === 0) {
      // Fire-and-forget: don't block auth flow
      syncSession();
    }

    const syncInterval = setInterval(syncSession, 4 * 60 * 60 * 1000); // Refresh every 4 hours
    return () => clearInterval(syncInterval);
  }, [user]);
}

/**
 * Tracks the visual viewport height (accounts for virtual keyboard on mobile)
 * and sets a CSS custom property --visual-vh that dialogs/modals can use.
 */
function useVisualViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      document.documentElement.style.setProperty('--visual-vh', `${vv.height}px`);
    };

    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, []);
}

/**
 * Auto-reload when a new service worker activates after deploy.
 * Prevents blank screen caused by stale SW serving old assets.
 */
function useServiceWorkerUpdate() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.ready.then((registration) => {
      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing;
        if (!newWorker) return;

        newWorker.addEventListener('statechange', () => {
          // New SW activated + there was a previous SW → reload to get fresh assets.
          // Skip when the user is actively typing so mid-entry form data isn't lost;
          // they'll get the new assets on the next natural navigation.
          if (newWorker.state === 'activated' && navigator.serviceWorker.controller) {
            const active = document.activeElement as HTMLElement | null;
            const tag = active?.tagName;
            const isEditing =
              tag === 'INPUT' ||
              tag === 'TEXTAREA' ||
              tag === 'SELECT' ||
              active?.isContentEditable === true;
            if (!isEditing) window.location.reload();
          }
        });
      });
    });
  }, []);
}

function useHydrateSessionHint() {
  useEffect(() => {
    // Hydrate sessionHint from localStorage on client only (avoids SSR mismatch)
    try {
      const hint = localStorage.getItem('hasSession') === 'true';
      if (hint) {
        useAuthStore.setState({ sessionHint: true });
      }
    } catch {}
  }, []);
}

function AuthProvider({ children }: { children: React.ReactNode }) {
  const setUser = useAuthStore((state) => state.setUser);
  const user = useAuthStore((state) => state.user);

  useHydrateSessionHint();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        setUser(user);
      },
      (error) => {
        console.error('[AuthProvider] Auth state error:', error);
        setUser(null);
      }
    );
    return () => unsubscribe();
  }, [setUser]);

  useSyncServerSession(user);

  return <>{children}</>;
}

export default function ClientProviders({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = useAuthStore((state) => state.user);
  useVisualViewportHeight();
  useServiceWorkerUpdate();

  return (
    <AuthProvider>
      <TRPCProvider user={user}>
        {children}
      </TRPCProvider>
      <Toaster
        toastOptions={{
          classNames: {
            success: 'success-toast',
            error: 'error-toast',
          },
        }}
        theme="light"
        richColors={false}
      />
    </AuthProvider>
  );
}
