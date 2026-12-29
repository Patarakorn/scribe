// The conversation on the Ask screen: its messages, the question being answered, the context
// chips and the draft. One store for the signed-in person, outside React, so an answer keeps
// arriving while a save is open on top of the thread. Everything it needs from the phone and
// the server is passed in, which is also how it is tested.
import type { ChatSend, Chip } from '@scribe/shared/ask';

import type { AskOutcome } from '@/lib/ask-api';
import { applyChunk, needsLocation, photoChip, stoppedMessage, toggleChip, type AskMessage, type AskStatus, type StreamChunk } from '@/lib/ask-logic';
import type { Loaded } from '@/lib/ask';
import type { Here } from '@/lib/location';

export type QuestionPhoto = { mime: 'image/jpeg' | 'image/png'; data: string };

export type AskState = {
  conversationId: string;
  /** The title this conversation had when it was opened from the drawer. */
  title: string | null;
  messages: AskMessage[];
  status: AskStatus;
  /** A past conversation is being read. */
  opening: boolean;
  chips: Chip[];
  /** The picture that goes with the next question, and with that one only. */
  photo: QuestionPhoto | null;
  draft: string;
  /** Goes up each time the composer should take focus. */
  focus: number;
  /** Answers marked "Not right?". */
  notRight: string[];
};

export type AskDeps = {
  uuid: () => string;
  timeZone: () => string;
  stream: (body: ChatSend, options: { signal: AbortSignal; onChunk: (chunk: StreamChunk) => void }) => Promise<AskOutcome>;
  /** Where the phone is, when Scribe may know. `fresh` waits for a new fix. */
  where: (fresh: boolean) => Promise<Here | null>;
  /** Locates saved places that have no coordinates yet. */
  locate: () => Promise<unknown>;
  load: (conversationId: string) => Promise<Loaded | null>;
  mark: (messageId: string, value: boolean) => Promise<boolean>;
  /** An answer ended, whole or stopped: the list of conversations has changed. */
  onAnswered: () => void;
  onLimit: () => void;
  onOpenFailed: () => void;
  /** How often the screen is told about new words, in ms. Zero in tests. */
  paceMs?: number;
};

type Request = { message: AskMessage; text: string; chips: Chip[]; photo: QuestionPhoto | null };
type Running = { controller: AbortController; request: Request };

const QUESTION_MAX = 4000;

export function createAskStore(deps: AskDeps) {
  let state: AskState = { conversationId: deps.uuid(), title: null, messages: [], status: 'ready', opening: false, chips: [], photo: null, draft: '', focus: 0, notRight: [] };
  const listeners = new Set<() => void>();
  let running: Running | null = null;
  let lastRequest: Request | null = null;

  const set = (patch: Partial<AskState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const busy = () => state.status === 'submitted' || state.status === 'streaming';

  /** Ends whatever is being answered without a trace: the person has moved to another conversation. */
  const cancel = () => {
    const was = running;
    running = null;
    lastRequest = null;
    was?.controller.abort();
  };

  /** The thread up to and including this question. */
  const upTo = (messageId: string): AskMessage[] => {
    const at = state.messages.findIndex((message) => message.id === messageId);
    return at < 0 ? state.messages : state.messages.slice(0, at + 1);
  };

  async function run(request: Request, secondTry = false): Promise<void> {
    const controller = new AbortController();
    const mine: Running = { controller, request };
    running = mine;
    lastRequest = request;
    const conversationId = state.conversationId;
    const current = () => running === mine && state.conversationId === conversationId;

    const fallbackId = deps.uuid();
    let answer: AskMessage | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const show = () => {
      timer = null;
      if (!current() || !answer) return;
      set({ messages: [...upTo(request.message.id), answer], status: 'streaming' });
    };
    const pace = deps.paceMs ?? 40;

    const near = needsLocation(request.text);
    if (near) await deps.locate().catch(() => null);
    const here = await deps.where(near).catch(() => null);

    const outcome: AskOutcome = controller.signal.aborted
      ? { kind: 'stopped' }
      : await deps.stream(
          {
            action: 'send',
            conversation_id: conversationId,
            message: { id: request.message.id, text: request.text },
            chips: request.chips,
            timezone: deps.timeZone(),
            ...(here ? { location: here } : {}),
            ...(near ? { location_wanted: true } : {}),
            ...(request.photo ? { photo: request.photo } : {}),
          },
          {
            signal: controller.signal,
            onChunk: (chunk) => {
              const next = applyChunk(answer, chunk, fallbackId);
              if (next === answer) return;
              answer = next;
              if (pace <= 0) show();
              else timer ??= setTimeout(show, pace);
            },
          },
        );

    if (timer) clearTimeout(timer);
    if (!current()) return;
    running = null;
    const thread = upTo(request.message.id);

    if (outcome.kind === 'done') {
      set({ messages: answer ? [...thread, answer] : thread, status: answer ? 'ready' : 'error' });
      deps.onAnswered();
    } else if (outcome.kind === 'stopped') {
      set({ messages: [...thread, stoppedMessage(answer, fallbackId)], status: 'ready' });
      deps.onAnswered();
    } else if (outcome.kind === 'limit') {
      // Nothing was asked: the question goes back into the field, with what was attached to it.
      lastRequest = null;
      set({ messages: thread.slice(0, -1), status: 'ready', draft: state.draft || request.text, chips: request.chips, photo: request.photo });
      deps.onLimit();
    } else if (outcome.kind === 'gone' && !secondTry) {
      // The conversation was deleted somewhere else. What is on screen carries on as a new one.
      set({ conversationId: deps.uuid(), title: null });
      await run(request, true);
    } else {
      set({ messages: answer ? [...thread, answer] : thread, status: 'error' });
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    setDraft(draft: string) {
      if (draft !== state.draft) set({ draft });
    },

    /** Sends a question. The photo, when one is attached, goes with this question only. */
    send(text: string) {
      const clean = text.trim().slice(0, QUESTION_MAX);
      if (!clean || busy() || state.opening) return;
      const photo = state.photo;
      const message: AskMessage = { id: deps.uuid(), role: 'user', parts: [{ type: 'text', text: clean }, ...(photo ? [{ type: 'data-photo', data: {} }] : [])] };
      const request: Request = { message, text: clean, chips: state.chips, photo };
      set({ messages: [...state.messages, message], status: 'submitted', draft: '', photo: null, chips: state.chips.filter((chip) => chip.kind !== 'photo') });
      void run(request);
    },

    /** Stops the answer that is arriving. What was written stays. */
    stop() {
      running?.controller.abort();
    },

    /** "Try again" under an answer that failed: the same question, asked anew. */
    retry() {
      if (state.status !== 'error' || !lastRequest) return;
      const request = lastRequest;
      set({ messages: upTo(request.message.id), status: 'submitted' });
      void run(request);
    },

    /** New chat: a new, empty conversation, with nothing attached. The keyboard is left as it is. */
    clear() {
      cancel();
      set({ conversationId: deps.uuid(), title: null, messages: [], status: 'ready', opening: false, chips: [], photo: null, draft: '', notRight: [] });
    },

    /** Opens a past conversation from the drawer. */
    async open(row: { id: string; title: string | null }) {
      if (row.id === state.conversationId && state.messages.length > 0) return;
      cancel();
      set({ conversationId: row.id, title: row.title, messages: [], status: 'ready', opening: true, chips: [], photo: null, draft: '', notRight: [] });
      const loaded = await deps.load(row.id).catch(() => null);
      if (state.conversationId !== row.id) return;
      if (!loaded) {
        set({ conversationId: deps.uuid(), title: null, opening: false });
        deps.onOpenFailed();
        return;
      }
      set({ messages: loaded.messages, notRight: loaded.notRight, opening: false });
    },

    /** The conversation on screen was deleted from the drawer. */
    forget(conversationId: string) {
      if (conversationId !== state.conversationId) return;
      cancel();
      set({ conversationId: deps.uuid(), title: null, messages: [], status: 'ready', opening: false, notRight: [] });
    },

    toggleChip(chip: Chip) {
      const chips = toggleChip(state.chips, chip);
      set({ chips, photo: chips.some((entry) => entry.kind === 'photo') ? state.photo : null });
    },

    removeChip(index: number) {
      const chips = state.chips.filter((_, at) => at !== index);
      set({ chips, photo: chips.some((entry) => entry.kind === 'photo') ? state.photo : null });
    },

    /** Attaches a picture to the next question, or takes it off again. */
    setPhoto(photo: QuestionPhoto | null) {
      const rest = state.chips.filter((chip) => chip.kind !== 'photo');
      set({ photo, chips: photo ? [...rest, photoChip()] : rest });
    },

    /** "Ask about {Area}" and "Ask about this": the chip is set and the field takes focus. */
    askAbout(chips: Chip[]) {
      set({ chips, photo: null, focus: state.focus + 1 });
    },

    async toggleNotRight(messageId: string) {
      const value = !state.notRight.includes(messageId);
      const apply = (on: boolean) => set({ notRight: on ? [...state.notRight.filter((id) => id !== messageId), messageId] : state.notRight.filter((id) => id !== messageId) });
      apply(value);
      const ok = await deps.mark(messageId, value).catch(() => false);
      if (!ok) apply(!value);
      return ok;
    },
  };
}

export type AskStore = ReturnType<typeof createAskStore>;
