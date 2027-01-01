import type { ConversationRow, EditCard, ReminderWhen } from '@scribe/shared/ask';
import { useQuery } from '@tanstack/react-query';

import { fetchStarters } from '@/lib/ask-api';
import { callCapture } from '@/lib/capture-api';
import { undoOutcome, type UndoOutcome } from '@/lib/edit-card-logic';
import { saveKey } from '@/lib/library';
import type { AskMessage, AskPart } from '@/lib/ask-logic';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

// What Ask keeps on the server besides the answers themselves (PRD 6.3 and 6.5): the list of
// conversations, "Not right?", and the reminder a card shows. A change shows at once and goes
// back if the server refuses it.

type Answer = { error: unknown };
const fine = (...answers: Answer[]) => answers.every((answer) => !answer.error);

// ------------------------------------------------------------------ starter chips

/** `madeFrom` is `startersKey` of the library: null until a save has been read, and new when the newest one changes. */
export function useStarters(userId: string | undefined, madeFrom: string | null) {
  return useQuery({ queryKey: ['starters', userId, madeFrom], enabled: Boolean(userId) && madeFrom !== null, queryFn: fetchStarters, staleTime: 10 * 60_000 });
}

// ------------------------------------------------------------------ conversations

const LIST_LIMIT = 200;
export const conversationsKey = (userId: string | undefined) => ['conversations', userId] as const;

async function fetchConversations(): Promise<ConversationRow[]> {
  const { data, error } = await supabase.from('conversations').select('id,title,summary,updated_at').is('deleted_at', null).order('updated_at', { ascending: false }).limit(LIST_LIMIT);
  if (error) throw error;
  return data as ConversationRow[];
}

export function useConversations(userId: string | undefined) {
  return useQuery({ queryKey: conversationsKey(userId), enabled: Boolean(userId), queryFn: fetchConversations });
}

export const refreshConversations = (userId: string) => queryClient.invalidateQueries({ queryKey: conversationsKey(userId) });

export type Loaded = { messages: AskMessage[]; notRight: string[] };

/** One conversation's messages, oldest first. Null when they could not be read. */
export async function loadMessages(conversationId: string): Promise<Loaded | null> {
  const { data, error } = await supabase.from('messages').select('id,role,parts,not_right').eq('conversation_id', conversationId).order('created_at').limit(400);
  if (error) return null;
  const rows = data as { id: string; role: 'user' | 'assistant'; parts: AskPart[] | null; not_right: boolean }[];
  return {
    messages: rows.map((row) => ({ id: row.id, role: row.role, parts: Array.isArray(row.parts) ? row.parts : [] })),
    notRight: rows.filter((row) => row.not_right).map((row) => row.id),
  };
}

/** Takes a conversation off the list. `undo` puts it back. */
export async function deleteConversation(userId: string, id: string): Promise<{ ok: boolean; undo: () => Promise<boolean> }> {
  const key = conversationsKey(userId);
  const before = queryClient.getQueryData<ConversationRow[]>(key);
  if (before) queryClient.setQueryData<ConversationRow[]>(key, before.filter((row) => row.id !== id));
  const sent = await supabase.from('conversations').update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (sent.error) {
    if (before) queryClient.setQueryData(key, before);
    return { ok: false, undo: async () => false };
  }
  const undo = async () => {
    const back = await supabase.from('conversations').update({ deleted_at: null }).eq('id', id);
    void refreshConversations(userId);
    return !back.error;
  };
  return { ok: true, undo };
}

// ------------------------------------------------------------------ "Not right?"

/**
 * Records that an answer was wrong, or takes that back. Scribe learns from these later (M7);
 * here the answer is only marked.
 */
export async function markNotRight(messageId: string, value: boolean): Promise<boolean> {
  const marked = await supabase.from('messages').update({ not_right: value }).eq('id', messageId);
  if (marked.error) return false;
  const noted = value
    ? await supabase.from('corrections').insert({ message_id: messageId, kind: 'answer' })
    : await supabase.from('corrections').delete().eq('message_id', messageId).eq('kind', 'answer');
  return fine(noted);
}

/** Keeps what the person said was off with the mark on that answer. */
export async function noteWhatWasOff(messageId: string, note: string): Promise<boolean> {
  return fine(await supabase.from('corrections').update({ after: { note } }).eq('message_id', messageId).eq('kind', 'answer'));
}

// ------------------------------------------------------------------ the reminder on a card

export type LiveReminder = { id: string; title: string; due_date: string | null; due_time: string | null; status: string; deleted_at: string | null };
const reminderKey = (id: string) => ['reminder', id] as const;

/** The reminder as it is now. The card in the stored answer is only how it was when it was made. */
export function useReminder(id: string) {
  return useQuery({
    queryKey: reminderKey(id),
    queryFn: async (): Promise<LiveReminder | null> => {
      const { data, error } = await supabase.from('reminders').select('id,title,due_date,due_time,status,deleted_at').eq('id', id).maybeSingle();
      if (error) throw error;
      return (data as LiveReminder | null) ?? null;
    },
  });
}

async function changeReminder(id: string, patch: Partial<Omit<LiveReminder, 'id'>> & { completed_at?: string | null }, seed: LiveReminder): Promise<boolean> {
  const key = reminderKey(id);
  const before = queryClient.getQueryData<LiveReminder | null>(key) ?? seed;
  const { completed_at: _completed, ...shown } = patch;
  queryClient.setQueryData<LiveReminder | null>(key, { ...before, ...shown });
  const sent = await supabase.from('reminders').update(patch).eq('id', id);
  if (sent.error) queryClient.setQueryData(key, before);
  return !sent.error;
}

export const setReminderWhen = (seed: LiveReminder, when: ReminderWhen) => changeReminder(seed.id, { due_date: when.due_date, due_time: when.due_time }, seed);
export const setReminderTitle = (seed: LiveReminder, title: string) => changeReminder(seed.id, { title }, seed);
export const setReminderDone = (seed: LiveReminder, done: boolean) =>
  changeReminder(seed.id, { status: done ? 'done' : 'open', completed_at: done ? new Date().toISOString() : null }, seed);
/** Undo on the card takes the reminder away; Restore brings it back. */
export const setReminderRemoved = (seed: LiveReminder, removed: boolean) => changeReminder(seed.id, { deleted_at: removed ? new Date().toISOString() : null }, seed);

// ------------------------------------------------------------------ the save Ask edited (M18)

const revisionKey = (id: string) => ['item-revision', id] as const;

/** Whether an edit Ask made was undone since: the revision row, read as it is now. Null when it cannot be read. */
export function useRevision(id: string) {
  return useQuery({
    queryKey: revisionKey(id),
    queryFn: async (): Promise<{ undone_at: string | null } | null> => {
      const { data, error } = await supabase.from('item_revisions').select('undone_at').eq('id', id).maybeSingle();
      if (error) throw error;
      return (data as { undone_at: string | null } | null) ?? null;
    },
  });
}

/**
 * Undo on the Edited card: the capture function puts back the words the save had before the edit,
 * unless it changed since. The card reads "Undone" at once when it did; the open save reads its
 * row again (Realtime does the same, this is for a feed that is behind).
 */
export async function undoEdit(card: EditCard): Promise<UndoOutcome> {
  const outcome = undoOutcome(await callCapture<{ id: string; status: 'undone' }>({ action: 'revision_undo', revision_id: card.revision_id }));
  if (outcome === 'undone') queryClient.setQueryData(revisionKey(card.revision_id), { undone_at: new Date().toISOString() });
  void queryClient.invalidateQueries({ queryKey: saveKey(card.item_id) });
  return outcome;
}
