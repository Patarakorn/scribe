import { describe, expect, it, vi } from 'vitest';

import type { ChatSend, Chip } from '@scribe/shared/ask';

import type { AskOutcome } from '@/lib/ask-api';
import type { StreamChunk } from '@/lib/ask-logic';
import { createAskStore, type AskDeps } from '@/lib/ask-store';

type Call = { body: ChatSend; signal: AbortSignal; onChunk: (chunk: StreamChunk) => void; end: (outcome: AskOutcome) => void };

/** A store whose server is driven by the test: each question waits until the test ends it. */
function harness(over: Partial<AskDeps> = {}) {
  let ids = 0;
  const calls: Call[] = [];
  const deps: AskDeps = {
    uuid: () => `id-${++ids}`,
    timeZone: () => 'America/New_York',
    stream: (body, { signal, onChunk }) =>
      new Promise<AskOutcome>((resolve) => {
        const call: Call = { body, signal, onChunk, end: resolve };
        calls.push(call);
        signal.addEventListener('abort', () => resolve({ kind: 'stopped' }));
      }),
    where: async () => null,
    locate: async () => 0,
    load: async () => ({ messages: [], notRight: [] }),
    mark: async () => true,
    onAnswered: vi.fn(),
    onLimit: vi.fn(),
    onOpenFailed: vi.fn(),
    paceMs: 0,
    ...over,
  };
  const store = createAskStore(deps);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { store, deps, calls, settle };
}

const answer = (call: Call, text: string) => {
  call.onChunk({ type: 'start', messageId: 'answer-1' });
  call.onChunk({ type: 'text-start', id: 't1' });
  call.onChunk({ type: 'text-delta', id: 't1', delta: text });
};

const travel: Chip = { kind: 'area', id: '11111111-1111-4111-8111-111111111111', label: '✈️ Travel' };

describe('asking', () => {
  it('shows the question at once, streams the answer and ends ready', async () => {
    const { store, calls, deps, settle } = harness();
    store.setDraft('where should I eat in Tokyo');
    store.send('  where should I eat in Tokyo ');
    expect(store.getState()).toMatchObject({ status: 'submitted', draft: '' });
    expect(store.getState().messages.map((message) => message.role)).toEqual(['user']);
    await settle();

    expect(calls[0].body).toMatchObject({ action: 'send', message: { text: 'where should I eat in Tokyo' }, chips: [], timezone: 'America/New_York' });
    expect(calls[0].body).not.toHaveProperty('location');
    answer(calls[0], 'You saved four reels');
    expect(store.getState()).toMatchObject({ status: 'streaming' });
    expect(store.getState().messages[1]).toMatchObject({ id: 'answer-1', role: 'assistant' });

    calls[0].end({ kind: 'done' });
    await settle();
    expect(store.getState().status).toBe('ready');
    expect(deps.onAnswered).toHaveBeenCalledTimes(1);
  });

  it('does not send an empty question, or a second one while the first is being answered', async () => {
    const { store, calls, settle } = harness();
    store.send('   ');
    expect(store.getState().messages).toHaveLength(0);
    store.send('one');
    store.send('two');
    await settle();
    expect(calls).toHaveLength(1);
    expect(store.getState().messages).toHaveLength(1);
  });

  it('keeps what was written when the person stops the answer', async () => {
    const { store, calls, settle } = harness();
    store.send('my PM interview guide');
    await settle();
    answer(calls[0], 'Your interview prep');
    store.stop();
    await settle();
    const last = store.getState().messages.at(-1);
    expect(store.getState().status).toBe('ready');
    expect(last?.parts.map((part) => part.type)).toEqual(['text', 'data-stopped']);
  });

  it('marks a question stopped before anything came back', async () => {
    const { store, settle } = harness();
    store.send('anything');
    await settle();
    store.stop();
    await settle();
    expect(store.getState().messages.at(-1)).toMatchObject({ role: 'assistant', parts: [{ type: 'data-stopped' }] });
  });

  it('shows an error, and "Try again" asks the same question under the same id', async () => {
    const { store, calls, settle } = harness();
    store.send('my PM interview guide');
    await settle();
    answer(calls[0], 'Your');
    calls[0].end({ kind: 'failed' });
    await settle();
    expect(store.getState().status).toBe('error');
    expect(store.getState().messages).toHaveLength(2);

    store.retry();
    expect(store.getState()).toMatchObject({ status: 'submitted' });
    expect(store.getState().messages).toHaveLength(1);
    await settle();
    expect(calls[1].body.message).toEqual(calls[0].body.message);
    answer(calls[1], 'Your interview prep is in one place.');
    calls[1].end({ kind: 'done' });
    await settle();
    expect(store.getState().status).toBe('ready');
    expect(store.getState().messages).toHaveLength(2);
  });

  it('treats a stream that finished with nothing in it as a failure', async () => {
    const { store, calls, settle } = harness();
    store.send('anything');
    await settle();
    calls[0].end({ kind: 'done' });
    await settle();
    expect(store.getState().status).toBe('error');
  });

  it('puts the question back in the field when today’s questions are used up', async () => {
    const { store, calls, deps, settle } = harness();
    store.toggleChip(travel);
    store.send('one more');
    await settle();
    calls[0].end({ kind: 'limit' });
    await settle();
    expect(store.getState()).toMatchObject({ status: 'ready', messages: [], draft: 'one more', chips: [travel] });
    expect(deps.onLimit).toHaveBeenCalledTimes(1);
    store.retry();
    expect(store.getState().status).toBe('ready');
  });

  it('carries on in a new conversation when this one was deleted elsewhere', async () => {
    const { store, calls, settle } = harness();
    const before = store.getState().conversationId;
    store.send('still there?');
    await settle();
    calls[0].end({ kind: 'gone' });
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1].body.conversation_id).not.toBe(before);
    expect(calls[1].body.message).toEqual(calls[0].body.message);
    calls[1].end({ kind: 'gone' });
    await settle();
    expect(store.getState().status).toBe('error');
  });
});

describe('context', () => {
  it('sends the chips, and a photo with one question only', async () => {
    const { store, calls, settle } = harness();
    store.toggleChip(travel);
    store.setPhoto({ mime: 'image/jpeg', data: 'AAAA' });
    expect(store.getState().chips.map((chip) => chip.kind)).toEqual(['area', 'photo']);
    store.send('what is this?');
    expect(store.getState().chips).toEqual([travel]);
    expect(store.getState().photo).toBeNull();
    expect(store.getState().messages[0].parts.map((part) => part.type)).toEqual(['text', 'data-photo']);
    await settle();
    expect(calls[0].body.photo).toEqual({ mime: 'image/jpeg', data: 'AAAA' });
    expect(calls[0].body.chips.map((chip) => chip.kind)).toEqual(['area', 'photo']);
    calls[0].end({ kind: 'done' });
    await settle();

    store.send('and this?');
    await settle();
    expect(calls[1].body).not.toHaveProperty('photo');
    expect(calls[1].body.chips).toEqual([travel]);
  });

  it('drops the photo when its chip is removed', () => {
    const { store } = harness();
    store.setPhoto({ mime: 'image/jpeg', data: 'AAAA' });
    store.removeChip(0);
    expect(store.getState()).toMatchObject({ chips: [], photo: null });
  });

  it('sends where the phone is only when Scribe may know, and looks for a fresh fix for “near me”', async () => {
    const where = vi.fn(async (fresh: boolean) => (fresh ? { lat: 35.6738, lng: 139.7595, accuracy: 12, place: 'Yurakucho, Tokyo' } : null));
    const locate = vi.fn(async () => 2);
    const { store, calls, settle } = harness({ where, locate });
    store.send('my PM interview guide');
    await settle();
    expect(where).toHaveBeenLastCalledWith(false);
    expect(locate).not.toHaveBeenCalled();
    expect(calls[0].body).not.toHaveProperty('location');
    calls[0].end({ kind: 'done' });
    await settle();

    store.send('sushi near me');
    await settle();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenLastCalledWith(true);
    expect(calls[1].body.location).toEqual({ lat: 35.6738, lng: 139.7595, accuracy: 12, place: 'Yurakucho, Tokyo' });
    expect(calls[1].body.location_wanted).toBe(true);
  });

  it('says a nearby question wanted the location even when the phone could not give it', async () => {
    const { store, calls, settle } = harness({ where: async () => null, locate: async () => 0 });
    store.send('which of my saved places is closest to me');
    await settle();
    expect(calls[0].body).not.toHaveProperty('location');
    expect(calls[0].body.location_wanted).toBe(true);
    calls[0].end({ kind: 'done' });
    await settle();

    store.send('my PM interview guide');
    await settle();
    expect(calls[1].body).not.toHaveProperty('location_wanted');
  });

  it('sets the chip for “Ask about” and asks the field to take focus', () => {
    const { store } = harness();
    const focus = store.getState().focus;
    store.askAbout([travel]);
    expect(store.getState()).toMatchObject({ chips: [travel], focus: focus + 1 });
  });
});

describe('conversations', () => {
  it('starts a new one with the X, ending the answer that was arriving', async () => {
    const { store, calls, settle } = harness();
    const first = store.getState().conversationId;
    store.toggleChip(travel);
    store.send('where should I eat in Tokyo');
    await settle();
    answer(calls[0], 'You saved');
    store.clear();
    expect(calls[0].signal.aborted).toBe(true);
    await settle();
    expect(store.getState()).toMatchObject({ messages: [], status: 'ready', chips: [] });
    expect(store.getState().conversationId).not.toBe(first);
  });

  it('starts a new conversation without asking for the keyboard (M10)', () => {
    const { store } = harness();
    const focus = store.getState().focus;
    store.clear();
    expect(store.getState().focus).toBe(focus);
  });

  it('opens a past one with its messages and its “Not right?” marks', async () => {
    const messages = [
      { id: 'u1', role: 'user' as const, parts: [{ type: 'text', text: 'what was on my grocery list?' }] },
      { id: 'a1', role: 'assistant' as const, parts: [{ type: 'text', text: 'This is the list you screenshotted.' }] },
    ];
    const { store } = harness({ load: async () => ({ messages, notRight: ['a1'] }) });
    const opened = store.open({ id: 'c1', title: 'Hot pot groceries' });
    expect(store.getState()).toMatchObject({ opening: true, conversationId: 'c1', title: 'Hot pot groceries' });
    await opened;
    expect(store.getState()).toMatchObject({ opening: false, messages, notRight: ['a1'] });
  });

  it('goes back to an empty thread when a past one cannot be read', async () => {
    const { store, deps } = harness({ load: async () => null });
    await store.open({ id: 'c1', title: 'Hot pot groceries' });
    expect(store.getState()).toMatchObject({ opening: false, messages: [], title: null });
    expect(store.getState().conversationId).not.toBe('c1');
    expect(deps.onOpenFailed).toHaveBeenCalledTimes(1);
  });

  it('empties the screen when the conversation on it is deleted', async () => {
    const { store } = harness({ load: async () => ({ messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'q' }] }], notRight: [] }) });
    await store.open({ id: 'c1', title: null });
    store.forget('other');
    expect(store.getState().messages).toHaveLength(1);
    store.forget('c1');
    expect(store.getState().messages).toHaveLength(0);
  });

  it('marks an answer “Not right?” and takes the mark back if it could not be saved', async () => {
    const mark = vi.fn(async (_id: string, value: boolean) => value);
    const { store } = harness({ mark });
    await store.toggleNotRight('a1');
    expect(store.getState().notRight).toEqual(['a1']);
    // Taking it back is refused by this server: the mark stays.
    await store.toggleNotRight('a1');
    expect(store.getState().notRight).toEqual(['a1']);
  });
});
