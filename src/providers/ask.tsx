import * as Crypto from 'expo-crypto';
import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

import { loadMessages, markNotRight, refreshConversations, useConversations } from '@/lib/ask';
import { streamAnswer } from '@/lib/ask-api';
import { pillTitle, threadView, type Turn } from '@/lib/ask-logic';
import { createAskStore, type AskState, type AskStore } from '@/lib/ask-store';
import { whereAmI } from '@/lib/location';
import { locatePendingPlaces } from '@/lib/place-resolver';
import { useAuth } from '@/providers/auth';
import { useToast } from '@/providers/toast';

type AskApi = {
  store: AskStore;
  state: AskState;
  turns: Turn[];
  /** The words in the pill between the two top buttons; null while the thread is empty. */
  title: string | null;
  busy: boolean;
  userId: string | undefined;
};

const AskContext = createContext<AskApi | null>(null);

/** What the store's callbacks need of the latest render: the store is made once and outlives it. */
const live: { userId: string | undefined; toast: ReturnType<typeof useToast> | null } = { userId: undefined, toast: null };

/** The conversation's short title is written after the first answer, so the list is read again a little later. */
const TITLE_CHECKS_MS = [0, 2500, 7000];

/**
 * The conversation on the Ask screen. It lives above the tabs, so an answer keeps arriving while
 * another tab is open, and "Ask about…" on an Area or a save can set its context from there.
 */
export function AskProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const toast = useToast();

  useEffect(() => {
    live.userId = userId;
    live.toast = toast;
  }, [userId, toast]);

  const [store] = useState(() =>
    createAskStore({
      uuid: () => Crypto.randomUUID(),
      timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      stream: streamAnswer,
      where: whereAmI,
      locate: locatePendingPlaces,
      load: loadMessages,
      mark: markNotRight,
      onAnswered: () => {
        const id = live.userId;
        if (!id) return;
        for (const wait of TITLE_CHECKS_MS) setTimeout(() => void refreshConversations(id), wait);
      },
      onLimit: () => live.toast?.show({ text: 'That’s today’s limit for questions.', sub: 'It resets at midnight.' }),
      onOpenFailed: () => live.toast?.show({ text: 'Couldn’t open that conversation. Try again.' }),
    }),
  );
  // Another person signing in on this phone starts with an empty thread.
  useEffect(() => () => store.clear(), [store, userId]);

  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const listed = useConversations(userId).data?.find((row) => row.id === state.conversationId)?.title;
  const turns = threadView(state.messages, state.status);
  const busy = state.status === 'submitted' || state.status === 'streaming';

  return <AskContext value={{ store, state, turns, title: pillTitle(listed ?? state.title, state.messages), busy, userId }}>{children}</AskContext>;
}

export function useAsk(): AskApi {
  const value = use(AskContext);
  if (!value) throw new Error('useAsk must be used inside AskProvider');
  return value;
}
