'use client';

import React, { useEffect, useRef } from 'react';
import { Toaster, toast } from 'sonner';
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
 * Tracks the visual viewport height + offset (accounts for virtual keyboard on
 * mobile) and exposes them as CSS custom properties:
 *   --visual-vh      → vv.height (visible area height)
 *   --visual-vh-top  → vv.offsetTop (top of visible area within layout viewport)
 * Dialogs center themselves at `--visual-vh-top + --visual-vh/2` so they sit in
 * the visible area above the keyboard.
 */
function useVisualViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      document.documentElement.style.setProperty('--visual-vh', `${vv.height}px`);
      document.documentElement.style.setProperty('--visual-vh-top', `${vv.offsetTop}px`);
      // Keyboard open if visual viewport is materially smaller than layout viewport.
      // 150px threshold absorbs URL-bar collapse without false positives.
      const kbOpen = vv.height < window.innerHeight - 150 ? '1' : '0';
      document.documentElement.style.setProperty('--keyboard-active', kbOpen);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
}

/**
 * Reload when a JS chunk fails to load. After deploy, iOS PWA may serve cached
 * HTML referencing chunk hashes that no longer exist on the server (404) →
 * blank screen on hydrate. A reload pulls fresh HTML + matching chunks.
 *
 * Guard with a session flag so we don't reload-loop if the chunk genuinely is
 * gone (e.g. server rolled back).
 */
function useChunkErrorRecovery() {
  useEffect(() => {
    const RELOAD_KEY = '__chunk_reload_at';
    const isChunkError = (msg: unknown) =>
      typeof msg === 'string' &&
      (msg.includes('Loading chunk') ||
        msg.includes('ChunkLoadError') ||
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes("error loading dynamically imported module"));

    const tryReload = () => {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
        if (Date.now() - last < 30_000) return; // already reloaded recently — bail
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      } catch {}
      window.location.reload();
    };

    const onError = (e: ErrorEvent) => {
      if (isChunkError(e.message) || isChunkError(String(e.error))) tryReload();
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason;
      const msg = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
      if (isChunkError(msg)) tryReload();
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
}

function notifyUpdateAvailable() {
  toast('Có bản cập nhật mới cho SoTienPlus', {
    id: 'sw-update-available', // reused id — never stacks a second toast
    description: 'Tải lại để dùng bản mới nhất.',
    duration: Infinity,
    action: {
      label: 'Tải lại ngay',
      onClick: () => window.location.reload(),
    },
  });
}

/**
 * Notify (don't auto-reload) when a new service worker activates after deploy, and poll for
 * updates whenever the PWA is brought back to the foreground. A background update isn't
 * urgent — silently reloading can interrupt whatever the user is doing (reading a dialog,
 * mid-scroll), so this surfaces a persistent toast with a "Tải lại ngay" button instead and
 * lets them choose when. (Contrast with useChunkErrorRecovery below, which reloads
 * immediately without asking — there the app has already crashed, so there's nothing left
 * to interrupt.)
 */
function useServiceWorkerUpdate() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    let registration: ServiceWorkerRegistration | null = null;
    let notified = false;
    const notifyOnce = () => {
      if (notified) return;
      notified = true;
      notifyUpdateAvailable();
    };

    const watchInstalling = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'activated' && navigator.serviceWorker.controller) {
          notifyOnce();
        }
      });
    };

    navigator.serviceWorker.ready.then((reg) => {
      registration = reg;
      reg.addEventListener('updatefound', () => watchInstalling(reg.installing));
      // An update was already waiting when the page loaded (PWA reopened after a deploy
      // that finished while the app was backgrounded).
      if (reg.waiting && navigator.serviceWorker.controller) {
        notifyOnce();
      }
    });

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      registration?.update().catch(() => {});
    };

    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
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
  useChunkErrorRecovery();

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
