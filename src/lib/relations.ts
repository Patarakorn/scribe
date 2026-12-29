import { RELATE_CANDIDATES, RELATED_MIN_SIMILARITY } from '@scribe/shared/relate';
import type { RelationResponse } from '@scribe/shared/capture';
import { useQuery } from '@tanstack/react-query';

import { callCapture } from '@/lib/capture-api';
import { changeLibrary, readLibrary, refetchLibrary, saveKey } from '@/lib/library';
import { queryClient } from '@/lib/query';
import { proposalRows, setRelationStatus, type Proposal } from '@/lib/relations-logic';
import { supabase } from '@/lib/supabase';

// Combine and link (PRD 10.4). Every answer to a proposal shows at once and goes back if the
// server refuses it. The guide of a combination is written by the pipeline, so Combine answers
// with the guide's id and the screen waits for it to be ready.

type Answered = { ok: true; guideId: string | null } | { ok: false };

/** Combine or Link on the card. */
export async function acceptProposal(userId: string, proposal: Proposal): Promise<Answered> {
  const rows = proposalRows(readLibrary(userId), proposal).map((row) => row.id);
  changeLibrary(userId, (library) => setRelationStatus(library, rows, 'accepted'));
  const sent = await callCapture<RelationResponse>(
    proposal.kind === 'combined' ? { action: 'relation', op: 'accept', kind: 'combined', item_id: proposal.itemId } : { action: 'relation', op: 'accept', kind: 'linked', item_id: proposal.itemId, other_id: proposal.otherIds[0] },
  );
  if (!sent.ok) {
    changeLibrary(userId, (library) => setRelationStatus(library, rows, 'proposed'));
    return { ok: false };
  }
  // The guide and the rows that list its sources come with the live feed; reading again covers a feed that is down.
  void refetchLibrary(userId);
  if (proposal.kind === 'linked') void queryClient.invalidateQueries({ queryKey: saveKey(proposal.itemId) });
  return { ok: true, guideId: 'guide_id' in sent.data ? sent.data.guide_id : null };
}

/** Not now: the proposal is never made again. */
export async function declineProposal(userId: string, proposal: Proposal): Promise<boolean> {
  const rows = proposalRows(readLibrary(userId), proposal).map((row) => row.id);
  if (rows.length === 0) return true;
  changeLibrary(userId, (library) => setRelationStatus(library, rows, 'declined'));
  const { error } = await supabase.from('item_relations').update({ status: 'declined' }).in('id', rows);
  if (error) changeLibrary(userId, (library) => setRelationStatus(library, rows, 'proposed'));
  return !error;
}

/** Undo on "Combined into one save": the guide goes, its sources come back, and the offer stands again. */
export async function undoCombine(userId: string, guideId: string): Promise<boolean> {
  const sent = await callCapture<RelationResponse>({ action: 'relation', op: 'undo', kind: 'combined', item_id: guideId });
  await refetchLibrary(userId);
  return sent.ok;
}

/** Undo on "Linked": the offer stands again and the save is written without the chat. */
export async function undoLink(userId: string, itemId: string, chatId: string): Promise<boolean> {
  const sent = await callCapture<RelationResponse>({ action: 'relation', op: 'undo', kind: 'linked', item_id: itemId, other_id: chatId });
  await refetchLibrary(userId);
  void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
  return sent.ok;
}

/**
 * The saves nearest to this one by what they say, nearest first: what Related shows. Null while
 * it is not known (or cannot be asked), and then Related falls back to the save's Area.
 */
export function useRelatedIds(itemId: string | undefined) {
  return useQuery({
    queryKey: ['related', itemId],
    enabled: Boolean(itemId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.rpc('related_items', { p_item_id: itemId!, p_match_count: RELATE_CANDIDATES, p_min_similarity: RELATED_MIN_SIMILARITY });
      if (error) throw error;
      return (data as { item_id: string }[]).map((row) => row.item_id);
    },
  });
}
