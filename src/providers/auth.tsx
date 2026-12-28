import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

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
};

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    let live = true;
    supabase.auth
      .getSession()
      // Screen tests name their account at launch; in every other build this is the stored session or nothing.
      .then(({ data }) => data.session ?? testLaunchSession())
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
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      return error ? signInErrorMessage(error) : null;
    } catch {
      return NO_CONNECTION;
    }
  };

  const signOut: Auth['signOut'] = async () => {
    // The share card's token goes first, while the session can still tell the server to forget it.
    await revokeShareAccess();
    // `local` ends the session on this phone even when the server cannot be reached.
    await supabase.auth.signOut({ scope: 'local' });
  };

  return <AuthContext value={{ loading, session, signIn, signOut }}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error('useAuth must be used inside AuthProvider');
  return auth;
}
