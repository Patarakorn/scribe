import { DEFAULT_FACT_EMOJI, DEFAULT_GOAL_EMOJI, type MemoryKind } from '@scribe/shared/memory';
import type { MemoryResponse } from '@scribe/shared/capture';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';

import { callCapture } from '@/lib/capture-api';
import { addLine, cleanLine, editLine, moveLine, putLine, removeLine, setLineEmoji, sortWrites, type MemoryLine } from '@/lib/goals-logic';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

// What Scribe knows about the person (PRD 6.11, 11): the facts they told it and the goals they
// are working toward. Two short cached lists. A change shows at once and goes back if it fails;
// a line that is removed is only switched off, so Undo can bring it back as it was.

const TABLES: Record<MemoryKind, 'memory_facts' | 'goals'> = { fact: 'memory_facts', goal: 'goals' };
const PLAIN: Record<MemoryKind, string> = { fact: DEFAULT_FACT_EMOJI, goal: DEFAULT_GOAL_EMOJI };

export const memoryKey = (kind: MemoryKind, userId: string | undefined) => ['memory', kind, userId] as const;

async function fetchLines(kind: MemoryKind): Promise<MemoryLine[]> {
  // A goal has a place in the person's own order (`sort`); facts are in the order they were added.
  const { data, error } =
    kind === 'goal'
      ? await supabase.from('goals').select('id,emoji,text,sort').eq('active', true).order('sort').order('created_at')
      : await supabase.from('memory_facts').select('id,emoji,text').eq('active', true).order('created_at');
  if (error) throw error;
  return (data as { id: string; emoji: string | null; text: string; sort?: number }[]).map((row) => ({ id: row.id, emoji: row.emoji ?? PLAIN[kind], text: row.text, ...(typeof row.sort === 'number' ? { sort: row.sort } : {}) }));
}

export function useFacts(userId: string | undefined) {
  return useQuery({ queryKey: memoryKey('fact', userId), enabled: Boolean(userId), queryFn: () => fetchLines('fact') });
}

export function useGoals(userId: string | undefined) {
  return useQuery({ queryKey: memoryKey('goal', userId), enabled: Boolean(userId), queryFn: () => fetchLines('goal') });
}

const NONE: MemoryLine[] = [];
const read = (kind: MemoryKind, userId: string) => queryClient.getQueryData<MemoryLine[]>(memoryKey(kind, userId)) ?? NONE;
const change = (kind: MemoryKind, userId: string, next: (lines: readonly MemoryLine[]) => MemoryLine[]) => queryClient.setQueryData<MemoryLine[]>(memoryKey(kind, userId), next(read(kind, userId)));
const reread = (kind: MemoryKind, userId: string) => queryClient.invalidateQueries({ queryKey: memoryKey(kind, userId) });

export type Undoable = { ok: boolean; undo: () => Promise<boolean> };

/**
 * Adds a fact or a goal. It shows at once with a plain emoji; Scribe's pick replaces it when it
 * arrives. A fact confirmed from an offer keeps the emoji it was offered with.
 */
export async function addMemory(userId: string, kind: MemoryKind, typed: string, offered?: { emoji: string }): Promise<Undoable & { id: string }> {
  const id = Crypto.randomUUID();
  const text = cleanLine(typed);
  const nothing = { ok: false, id, undo: async () => false };
  if (!text) return nothing;
  await queryClient.cancelQueries({ queryKey: memoryKey(kind, userId) });
  change(kind, userId, (lines) => addLine(lines, { id, text }, offered?.emoji ?? PLAIN[kind]));
  const sent = await callCapture<MemoryResponse>({ action: 'memory', kind, id, text, ...(offered ? { emoji: offered.emoji, source: 'correction' as const } : {}) });
  if (!sent.ok) {
    change(kind, userId, (lines) => lines.filter((line) => line.id !== id));
    return nothing;
  }
  change(kind, userId, (lines) => (lines.some((line) => line.id === id) ? putLine(lines, { id, emoji: sent.data.emoji, text: sent.data.text }) : [...lines]));
  return { ok: true, id, undo: async () => (await removeMemory(userId, kind, id)).ok };
}

/** Changes a line's words. An empty line is not saved: removing is its own action. */
export async function editMemory(userId: string, kind: MemoryKind, id: string, typed: string): Promise<boolean> {
  const text = cleanLine(typed);
  const before = read(kind, userId).find((line) => line.id === id);
  if (!before || !text || text === before.text) return true;
  await queryClient.cancelQueries({ queryKey: memoryKey(kind, userId) });
  change(kind, userId, (lines) => editLine(lines, id, text));
  const { error } = await supabase.from(TABLES[kind]).update({ text }).eq('id', id);
  if (error) change(kind, userId, (lines) => editLine(lines, id, before.text));
  return !error;
}

/** Changes the emoji beside a fact or a goal (M12). */
export async function setMemoryEmoji(userId: string, kind: MemoryKind, id: string, emoji: string): Promise<boolean> {
  const before = read(kind, userId).find((line) => line.id === id);
  if (!before || !emoji || emoji === before.emoji) return true;
  await queryClient.cancelQueries({ queryKey: memoryKey(kind, userId) });
  change(kind, userId, (lines) => setLineEmoji(lines, id, emoji));
  const { error } = await supabase.from(TABLES[kind]).update({ emoji }).eq('id', id);
  if (error) change(kind, userId, (lines) => setLineEmoji(lines, id, before.emoji));
  return !error;
}

/**
 * Moves a goal to another place in the list (M12). The order is kept in `goals.sort`; only the
 * goals whose number changes are written. If any write is refused the list is read again, so
 * what shows is what is stored.
 */
export async function moveGoal(userId: string, id: string, toIndex: number): Promise<boolean> {
  const before = read('goal', userId);
  const after = moveLine(before, id, toIndex);
  const writes = sortWrites(before, after);
  if (writes.length === 0) return true;
  await queryClient.cancelQueries({ queryKey: memoryKey('goal', userId) });
  change('goal', userId, () => after);
  const sent = await Promise.all(writes.map((row) => supabase.from('goals').update({ sort: row.sort }).eq('id', row.id)));
  const ok = sent.every((answer) => !answer.error);
  if (!ok) {
    change('goal', userId, () => [...before]);
    void reread('goal', userId);
  }
  return ok;
}

/** Removes a line: Scribe stops using it on the next request. `undo` puts it back where it was. */
export async function removeMemory(userId: string, kind: MemoryKind, id: string): Promise<Undoable> {
  await queryClient.cancelQueries({ queryKey: memoryKey(kind, userId) });
  const removed = removeLine(read(kind, userId), id);
  change(kind, userId, () => removed.lines);
  const { error } = await supabase.from(TABLES[kind]).update({ active: false }).eq('id', id);
  if (error) {
    change(kind, userId, (lines) => removed.undo(lines));
    return { ok: false, undo: async () => false };
  }
  const undo = async () => {
    change(kind, userId, (lines) => removed.undo(lines));
    const back = await supabase.from(TABLES[kind]).update({ active: true }).eq('id', id);
    if (back.error) change(kind, userId, (lines) => lines.filter((line) => line.id !== id));
    void reread(kind, userId);
    return !back.error;
  };
  return { ok: true, undo };
}
