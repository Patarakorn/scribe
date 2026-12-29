import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { askedToLeave, forgetLeaving, readLeaving, requestKeep, requestLeave, wipeLocal, writeLeaving } from '@/lib/account';
import { DELETE_FAILED, leavingPhase, shouldKeepOnSignIn, UNDO_MS, UNDO_RETRY_MS, undoLeft, type Leaving } from '@/lib/account-logic';
import { NO_CONNECTION, signInErrorMessage } from '@/lib/auth-logic';
import { testLaunchSession } from '@/lib/e2e-sign-in';
import { clearCache } from '@/lib/query';
import { forgetShareAccess, revokeShareAccess } from '@/lib/share';
import { supabase } from '@/lib/supabase';

type Auth = {
  /** True until the stored session has been read at launch. */
  loading: boolean;
  session: Session | null;
  /** Resolves to the message to show, or null when sign-in worked. */
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  /**
   * Set while an account is leaving and can still come back (Profile · Account): the app shows
   * sign-in with the Undo. The session is only hidden until then, so Undo has it to come back to.
   */
  leaving: Leaving | null;
  /** Delete account and data. Resolves to the message to show, or null once the account is leaving. */
  leave: () => Promise<string | null>;
  /** Undo. `retry` when the server could not be told and there is still time; `gone` when there is not. */
  undoLeave: () => Promise<'kept' | 'retry' | 'gone'>;
};

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // The same note for the timers and the calls, which outlive a render.
  const left = useRef<{ marker: Leaving | null; timer: ReturnType<typeof setTimeout> | null; undoing: boolean }>({ marker: null, timer: null, undoing: false });

  /** The Undo is over: the session leaves the phone, and so does everything Scribe kept on it. */
  const finishLeaving = async () => {
    const state = left.current;
    // An Undo is on its way to the server: what happens next is decided when it answers.
    if (state.undoing || !state.marker) return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    wipeLocal();
    state.marker = null;
    setLeaving(null);
  };

  const beginLeaving = (marker: Leaving, ms: number) => {
    const state = left.current;
    if (state.timer) clearTimeout(state.timer);
    state.marker = marker;
    state.timer = setTimeout(() => void finishLeaving(), ms);
    setLeaving(marker);
  };

  useEffect(() => {
    let live = true;
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        // The app was closed while an account was leaving. Still inside the Undo: it is offered
        // for what is left of it. Past it: the phone is cleared now.
        const marker = readLeaving();
        if (marker) {
          const mine = data.session?.user.id === marker.userId;
          if (mine && leavingPhase(marker, Date.now()) === 'undo') {
            if (live) beginLeaving(marker, undoLeft(marker, Date.now()));
            return data.session;
          }
          if (mine) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
          wipeLocal();
          if (mine) return null;
        }
        // Screen tests name their account at launch; in every other build this is the stored session or nothing.
        return data.session ?? testLaunchSession();
      })
      .then((stored) => live && setSession(stored))
      .catch(() => undefined)
      .finally(() => live && setLoading(false));

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      // Nothing from one account may be shown to the next, and the share card saves for nobody.
      if (!next) {
        clearCache();
        forgetShareAccess();
      }
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, as the app starts
  }, []);

  // Tokens refresh only while the app is in front.
  useEffect(() => {
    const sync = (state: string | null | undefined) => {
      if (state === 'active') supabase.auth.startAutoRefresh();
      else supabase.auth.stopAutoRefresh();
    };
    sync(AppState.currentState);
    const subscription = AppState.addEventListener('change', sync);
    return () => subscription.remove();
  }, []);

  const signIn: Auth['signIn'] = async (email, password) => {
    try {
      // Signing in while the Undo is still up settles the leaving first: nothing of one account is left for the next.
      await finishLeaving();
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return signInErrorMessage(error);
      // An account that asked to leave and is signed in to again before it was removed is kept.
      if (data.user) void keepIfLeaving(data.user.id);
      return null;
    } catch {
      return NO_CONNECTION;
    }
  };

  const keepIfLeaving = async (userId: string) => {
    try {
      if (!shouldKeepOnSignIn(await askedToLeave(userId))) return;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await requestKeep()) return;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } catch {
      // Could not be read: the account is as the server has it.
    }
  };

  const leave: Auth['leave'] = async () => {
    if (!session || left.current.marker) return null;
    const requestedAt = await requestLeave();
    if (!requestedAt) return DELETE_FAILED;
    const marker: Leaving = { userId: session.user.id, requestedAt, startedAt: Date.now() };
    writeLeaving(marker);
    beginLeaving(marker, UNDO_MS);
    return null;
  };

  const undoLeave: Auth['undoLeave'] = async () => {
    const state = left.current;
    const marker = state.marker;
    if (!marker) return 'gone';
    if (state.undoing) return 'retry';
    state.undoing = true;
    const kept = await requestKeep();
    state.undoing = false;
    if (kept) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      state.marker = null;
      forgetLeaving();
      setLeaving(null);
      return 'kept';
    }
    // The server waits longer than the toast, so one more try is offered while there is time for it.
    if (Date.now() - marker.startedAt < UNDO_MS + UNDO_RETRY_MS) {
      beginLeaving(marker, Math.max(undoLeft(marker, Date.now()), UNDO_RETRY_MS));
      return 'retry';
    }
    await finishLeaving();
    return 'gone';
  };

  const signOut: Auth['signOut'] = async () => {
    // The share card's token goes first, while the session can still tell the server to forget it.
    await revokeShareAccess();
    // `local` ends the session on this phone even when the server cannot be reached.
    await supabase.auth.signOut({ scope: 'local' });
  };

  return <AuthContext value={{ loading, session: leaving ? null : session, signIn, signOut, leaving, leave, undoLeave }}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error('useAuth must be used inside AuthProvider');
  return auth;
}
