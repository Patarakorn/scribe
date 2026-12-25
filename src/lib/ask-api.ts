import type { ChatSend, StarterChip } from '@scribe/shared/ask';
import { fetch as streamingFetch } from 'expo/fetch';

import { readEvents, type StreamChunk } from '@/lib/ask-logic';
import { isOnline } from '@/lib/connectivity';
import { supabase } from '@/lib/supabase';

// The phone's side of the `chat` Edge Function (PRD 6.2): one question goes up, and the answer
// comes back as a stream of small JSON lines. The provider key and the models stay on the server.

const FUNCTION_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/chat`;
const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
/** Run the function beside the database (see capture-api.ts). */
const FUNCTION_REGION = 'us-east-2';
/** How long the first byte of an answer may take. After it, the stream may run as long as it writes. */
const FIRST_BYTE_MS = 45_000;
const SUGGEST_MS = 15_000;

async function headers(): Promise<Record<string, string> | null> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data.session?.access_token;
  if (!token) return null;
  return { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, 'x-region': FUNCTION_REGION };
}

export type AskOutcome =
  /** The answer arrived whole. */
  | { kind: 'done' }
  /** The person stopped it. */
  | { kind: 'stopped' }
  /** Today's questions are used up. */
  | { kind: 'limit' }
  /** The conversation was deleted on another phone. */
  | { kind: 'gone' }
  | { kind: 'failed' };

/**
 * Sends one question and hands each line of the answer to `onChunk` as it arrives.
 * It never throws: every way it can end is an outcome.
 */
export async function streamAnswer(body: ChatSend, options: { signal: AbortSignal; onChunk: (chunk: StreamChunk) => void }): Promise<AskOutcome> {
  const { signal, onChunk } = options;
  if (!isOnline()) return { kind: 'failed' };
  const head = await headers();
  if (!head) return { kind: 'failed' };

  // One signal for both ways a request ends early: the person's stop, and a server that never answers.
  const abort = new AbortController();
  let timedOut = false;
  const onStop = () => abort.abort();
  signal.addEventListener('abort', onStop);
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, FIRST_BYTE_MS);

  try {
    if (signal.aborted) return { kind: 'stopped' };
    const response = await streamingFetch(FUNCTION_URL, {
      method: 'POST',
      headers: { ...head, Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      if (response.status === 429) return { kind: 'limit' };
      if (response.status === 409) return { kind: 'gone' };
      return { kind: 'failed' };
    }
    const reader = response.body?.getReader();
    if (!reader) return { kind: 'failed' };

    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    let failed = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const read = readEvents(done ? `${buffer}\n` : buffer);
      buffer = read.rest;
      for (const chunk of read.chunks) {
        if (chunk.type === 'error') failed = true;
        else if (chunk.type === 'finish') finished = true;
        else onChunk(chunk);
      }
      if (done || read.done) break;
    }
    if (failed) return { kind: 'failed' };
    if (signal.aborted) return { kind: 'stopped' };
    // A stream that closed without saying it was finished was cut on the way.
    return finished ? { kind: 'done' } : { kind: 'failed' };
  } catch {
    return signal.aborted && !timedOut ? { kind: 'stopped' } : { kind: 'failed' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onStop);
  }
}

/** Three things to ask, made from the most recent saves. Empty when there is nothing saved or the server cannot say. */
export async function fetchStarters(): Promise<StarterChip[]> {
  const head = await headers();
  if (!head) return [];
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SUGGEST_MS);
  try {
    const response = await fetch(FUNCTION_URL, { method: 'POST', headers: head, body: JSON.stringify({ action: 'suggest' }), signal: abort.signal });
    if (!response.ok) throw new Error('suggest failed');
    const payload = (await response.json()) as { chips?: unknown };
    const chips = Array.isArray(payload.chips) ? (payload.chips as StarterChip[]) : [];
    return chips.filter((chip) => chip && typeof chip.label === 'string' && typeof chip.question === 'string').slice(0, 3);
  } finally {
    clearTimeout(timer);
  }
}
