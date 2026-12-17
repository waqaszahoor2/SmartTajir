// Auth context — cookie-session auth against the real backend ONLY.
//
// Real flow (API_INVENTORY.md §2.2):
//   POST /api/v1/auth/login {username, password} -> {csrf_token} + cookies,
//   then GET /api/v1/auth/me -> {id, username, status, roles}.
//   Logout: POST /api/v1/auth/logout (CSRF header). Session TTL is 12 h by
//   default with NO refresh/sliding expiry — after expiry the user must log
//   in again; a 401 from any API call surfaces here as sessionExpired and
//   the app shows the sign-in modal with a message.
//
// There is NO demo login. A failed or unreachable login never signs anyone
// in — it shows an error instead ("Cannot reach the server. Check your
// connection and try again." for a network failure, the backend's own error
// message for wrong credentials). The demo DATA (src/data/demo.ts) is still
// the read-only fallback for the screens, viewable only as a demo PREVIEW
// (see demoPreview below), which is explicitly not a session: it sets no
// auth state, stores nothing, and cannot perform authenticated actions.
//
// Demo preview: entered from the Welcome page ("Explore the demo store",
// "Live demo", feature cards, All-screens tiles). It lets a visitor look at
// the screens with demo data. It is not a sign-in: user stays null, and
// signing in, signing out, or leaving clears it.
//
// Inactivity: while a real session is active, activity (mouse, keyboard,
// touch, scroll) is tracked. After 2 hours without activity the user is
// signed out automatically and returned to /welcome with a notice. The
// last-activity timestamp lives in localStorage
// ("smart-tajir.last-activity.v1") so a tab left open in the background
// still times out correctly (re-checked on visibilitychange and on load).
// The timer is a single setTimeout re-armed on activity — no polling.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ApiUser } from '../types';
import { ApiError, authApi } from '../services/api';

/** 2 hours of inactivity signs the user out. */
export const INACTIVITY_LIMIT_MS = 7_200_000;
/** localStorage key for the last-activity timestamp. */
export const LAST_ACTIVITY_KEY = 'smart-tajir.last-activity.v1';
/** The last-activity timestamp is written at most this often. */
const ACTIVITY_WRITE_THROTTLE_MS = 30_000;
export const INACTIVITY_MESSAGE =
  'You were signed out after 2 hours of inactivity. Please sign in again.';

export function readLastActivity(): number | null {
  try {
    const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function recordActivity(): void {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  } catch {
    // Storage unavailable (e.g. private mode) — in-memory timing still works.
  }
}

export type LogoutReason = 'manual' | 'inactivity';

interface AuthContextValue {
  /** The signed-in user, or null when not signed in (incl. demo preview). */
  user: ApiUser | null;
  /** True while the visitor is browsing the demo preview (not signed in). */
  demoPreview: boolean;
  /** Enter the demo preview (Welcome page only). Sets no auth state. */
  enterDemoPreview: () => void;
  /** Leave the demo preview. */
  exitDemoPreview: () => void;
  loading: boolean;
  /** Last login error message, if any. */
  loginError: string | null;
  /** Set when a 401 says the session expired; the UI shows sign-in again. */
  sessionExpired: boolean;
  /** Notice shown on /welcome after an inactivity sign-out, if any. */
  inactivityNotice: string | null;
  clearInactivityNotice: () => void;
  login: (username: string, password: string) => Promise<boolean>;
  setupOwner: (username: string, password: string) => Promise<boolean>;
  logout: (reason?: LogoutReason) => Promise<void>;
  /** Mark the session expired (called when an API call returns 401). */
  handleUnauthorized: (message?: string) => void;
  clearLoginError: () => void;
  /** Auth modal state (auth is a modal over the welcome page, not a route). */
  authModalOpen: boolean;
  authModalMode: 'in' | 'up';
  openAuthModal: (mode?: 'in' | 'up') => void;
  closeAuthModal: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [demoPreview, setDemoPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [inactivityNotice, setInactivityNotice] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'in' | 'up'>('in');

  // Restore the session on load: real session via GET /auth/me only.
  // If the session exists but the last recorded activity is over 2 hours
  // old, the session is treated as expired (inactivity sign-out).
  useEffect(() => {
    let cancelled = false;
    authApi
      .me()
      .then((me) => {
        if (cancelled) return;
        const last = readLastActivity();
        const now = Date.now();
        if (last !== null && now - last >= INACTIVITY_LIMIT_MS) {
          // Stale session — sign out server-side (best effort) and show
          // the inactivity notice on /welcome instead of signing in.
          authApi.logout().catch(() => undefined);
          setInactivityNotice(INACTIVITY_MESSAGE);
          setLoading(false);
          return;
        }
        if (last === null) recordActivity();
        setUser(me);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        // 401 = not logged in; network error = backend unreachable. Either
        // way the app opens unauthenticated — there is no demo sign-in.
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const enterDemoPreview = useCallback(() => {
    setDemoPreview(true);
  }, []);
  const exitDemoPreview = useCallback(() => {
    setDemoPreview(false);
  }, []);
  const clearInactivityNotice = useCallback(() => setInactivityNotice(null), []);

  const login = useCallback(async (username: string, password: string): Promise<boolean> => {
    setLoginError(null);
    setSessionExpired(false);
    const name = username.trim();
    if (!name || !password) {
      setLoginError('Enter a username and password.');
      return false;
    }
    try {
      await authApi.login(name, password);
      const me = await authApi.me();
      setUser(me);
      setDemoPreview(false);
      recordActivity();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        // Backend unreachable — never sign in on a network failure.
        setLoginError('Cannot reach the server. Check your connection and try again.');
      } else if (err instanceof ApiError && err.status === 429) {
        setLoginError('Too many failed attempts. Try again in 15 minutes.');
      } else if (err instanceof ApiError && err.message) {
        setLoginError(err.message);
      } else {
        setLoginError('Invalid username or password.');
      }
      return false;
    }
  }, []);

  const setupOwner = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setLoginError(null);
      const name = username.trim();
      if (!name || password.length < 12) {
        setLoginError('Owner password must be at least 12 characters.');
        return false;
      }
      try {
        await authApi.setupOwner(name, password);
        const me = await authApi.me();
        setUser(me);
        setDemoPreview(false);
        recordActivity();
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          setLoginError('Cannot reach the server. Check your connection and try again.');
        } else if (err instanceof ApiError && err.code === 'OWNER_ALREADY_CONFIGURED') {
          setLoginError('An owner already exists. Sign in instead.');
        } else if (err instanceof ApiError && err.message) {
          setLoginError(err.message);
        } else {
          setLoginError('Owner setup failed.');
        }
        return false;
      }
    },
    [],
  );

  const logout = useCallback(async (reason: LogoutReason = 'manual') => {
    try {
      await authApi.logout();
    } catch {
      // Logout failing (e.g. session already expired) still signs out locally.
    }
    setUser(null);
    setDemoPreview(false);
    setSessionExpired(false);
    if (reason === 'inactivity') setInactivityNotice(INACTIVITY_MESSAGE);
  }, []);

  const handleUnauthorized = useCallback((message?: string) => {
    setUser(null);
    setSessionExpired(true);
    setLoginError(message ?? 'Your session expired. Sign in again.');
    setAuthModalOpen(true);
    setAuthModalMode('in');
  }, []);

  const openAuthModal = useCallback((mode: 'in' | 'up' = 'in') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);
  const closeAuthModal = useCallback(() => setAuthModalOpen(false), []);
  const clearLoginError = useCallback(() => setLoginError(null), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        demoPreview,
        enterDemoPreview,
        exitDemoPreview,
        loading,
        loginError,
        sessionExpired,
        inactivityNotice,
        clearInactivityNotice,
        login,
        setupOwner,
        logout,
        handleUnauthorized,
        clearLoginError,
        authModalOpen,
        authModalMode,
        openAuthModal,
        closeAuthModal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Inactivity sign-out guard. Must be rendered inside the Router (it uses
 * useNavigate). Runs only while a real session is active: a single
 * setTimeout, re-armed on user activity and when the tab becomes visible
 * again. After 2 hours without activity it signs the user out and returns
 * them to /welcome with the inactivity notice. No polling, no timer while
 * signed out or on the Welcome page.
 */
export function InactivityGuard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const timeoutRef = useRef<number | null>(null);
  const lastWriteRef = useRef(0);

  const disarm = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const expireNow = useCallback(() => {
    void logout('inactivity').then(() => navigate('/welcome', { replace: true }));
  }, [logout, navigate]);

  const arm = useCallback(
    (delay: number) => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(expireNow, delay);
    },
    [expireNow],
  );

  // Activity: throttled localStorage write, re-arm the full 2-hour timeout.
  const onActivity = useCallback(() => {
    const now = Date.now();
    if (now - lastWriteRef.current >= ACTIVITY_WRITE_THROTTLE_MS) {
      lastWriteRef.current = now;
      recordActivity();
    }
    arm(INACTIVITY_LIMIT_MS);
  }, [arm]);

  useEffect(() => {
    if (!user) {
      disarm();
      return;
    }
    // Signed in: arm the timeout from the last recorded activity.
    const last = readLastActivity();
    const now = Date.now();
    if (last === null) {
      recordActivity();
      lastWriteRef.current = now;
      arm(INACTIVITY_LIMIT_MS);
    } else if (now - last >= INACTIVITY_LIMIT_MS) {
      // Backstop: the session-restore effect should have caught a stale
      // session, but expire it here too.
      expireNow();
      return;
    } else {
      arm(INACTIVITY_LIMIT_MS - (now - last));
    }
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll', 'pointerdown'] as const;
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const l = readLastActivity();
      const n = Date.now();
      if (l !== null && n - l >= INACTIVITY_LIMIT_MS) {
        expireNow();
      } else {
        arm(l !== null ? INACTIVITY_LIMIT_MS - (n - l) : INACTIVITY_LIMIT_MS);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      disarm();
    };
  }, [user, arm, disarm, expireNow, onActivity]);

  return null;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
