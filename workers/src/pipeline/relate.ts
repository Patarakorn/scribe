// The relate stage (PRD 10.3, 10.4): once a save is read, look at the saves nearest to it and
// propose combining it with the ones about the same thing, or linking it with the AI chat that
// is about it. This only writes proposals. Nothing is merged until the person taps Combine or
// Link, and what they turned down is never offered again.
//
// Like every stage it names the owner in each read and write, and it can run twice: a proposal
// that is already there is not made again.
import { normalizeRelate, RELATE_CANDIDATES, RELATE_EXCERPT_CHARS, RELATE_MIN_SIMILARITY, type RelateSave } from '@scribe/shared/relate';
import { languageOf } from '@scribe/shared/language';

import { type Job, logStage } from './stages';
import type { PipelineDeps } from './types';

type SaveRow = RelateSave & { status: string; hidden_in_areas: boolean; article: { pages?: unknown[] } | null };
type RelationRow = { parent_item_id: string; child_item_id: string; kind: string; status: string };

const COLUMNS = 'id,type,title,dek,captured_at,status,hidden_in_areas,article';
/** A combined guide: it is made of other saves, so it is never offered for combining again. */
const isGuide = (save: SaveRow) => (save.article?.pages?.length ?? 0) > 0;
const brief = ({ id, type, title, dek, captured_at }: SaveRow): RelateSave => ({ id, type, title, dek, captured_at });
const oldestFirst = (a: RelateSave, b: RelateSave) => a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id);

const pair = (row: { parent_item_id: string; child_item_id: string }) => `${row.parent_item_id}>${row.child_item_id}`;

/**
 * Writes one offer to combine a group of saves, on the newest of them.
 *
 * Saves that arrive together are read at the same moment, and each one's stage sees a different
 * part of the group: the first two offer themselves to each other while the third is still being
 * read. So an open offer that shares a save with this group is folded into it, and after writing
 * the offers are read once more, in case another stage wrote its own in between. Both stages then
 * arrive at the same rows. A group that would put together two saves the person already declined
 * to combine is not offered.
 */
async function proposeCombine(deps: PipelineDeps, owner: { user_id: string }, chosen: RelateSave[], reason: string): Promise<number> {
  const members = new Map(chosen.map((entry) => [entry.id, entry]));
  let written = 0;
  for (let pass = 0; pass < 2; pass++) {
    const rows = await deps.db.select<RelationRow>('item_relations', { ...owner, kind: 'combined', status: ['proposed', 'declined'] }, { columns: 'parent_item_id,child_item_id,kind,status' });
    const open = rows.filter((row) => row.status === 'proposed');
    const ids = new Set(members.keys());
    for (let grew = true; grew; ) {
      grew = false;
      for (const row of open) {
        if (ids.has(row.parent_item_id) === ids.has(row.child_item_id)) continue;
        ids.add(row.parent_item_id).add(row.child_item_id);
        grew = true;
      }
    }
    const added = [...ids].filter((id) => !members.has(id));
    if (added.length > 0) {
      const found = await deps.db.select<SaveRow>('items', { id: added, ...owner, deleted_at: null, status: 'ready', hidden_in_areas: false }, { columns: COLUMNS });
      for (const row of found) if (!isGuide(row)) members.set(row.id, brief(row));
    }
    if (rows.some((row) => row.status === 'declined' && members.has(row.parent_item_id) && members.has(row.child_item_id))) return written;

    const group = [...members.values()].sort(oldestFirst);
    // The card sits on the newest save of the group, whichever of them was read last.
    const parent = group[group.length - 1];
    const wanted = group.slice(0, -1).map((child) => ({ ...owner, parent_item_id: parent.id, child_item_id: child.id, kind: 'combined', status: 'proposed', reason }));
    const have = open.filter((row) => members.has(row.parent_item_id) || members.has(row.child_item_id)).map(pair).sort();
    if (have.length === wanted.length && wanted.map(pair).sort().every((key, index) => key === have[index])) return written;

    const all = [...new Set([...ids, ...members.keys()])];
    await deps.db.remove('item_relations', { ...owner, kind: 'combined', status: 'proposed', parent_item_id: all, child_item_id: all });
    await deps.db.insert('item_relations', wanted, { onConflict: 'parent_item_id,child_item_id' });
    if (pass === 0) written = wanted.length;
  }
  return written;
}

export async function relate(job: Job, deps: PipelineDeps): Promise<{ proposed: number }> {
  const nothing = { proposed: 0 };
  const started = Date.parse(deps.now());
  const owner = { user_id: job.user_id };
  const [save] = await deps.db.select<SaveRow>('items', { id: job.item_id, ...owner, deleted_at: null }, { columns: COLUMNS, limit: 1 });
  if (!save || save.status !== 'ready' || save.hidden_in_areas || isGuide(save)) return nothing;

  const near = await deps.db.rpc<{ item_id: string }[] | null>('related_items', {
    p_item_id: job.item_id,
    p_user_id: job.user_id,
    p_match_count: RELATE_CANDIDATES,
    p_min_similarity: RELATE_MIN_SIMILARITY,
  });
  const order = (near ?? []).map((row) => row.item_id).filter((id) => id !== job.item_id);
  if (order.length === 0) return nothing;

  const [found, asParent, asChild, profiles] = await Promise.all([
    deps.db.select<SaveRow>('items', { id: order, ...owner, deleted_at: null, status: 'ready', hidden_in_areas: false }, { columns: COLUMNS }),
    deps.db.select<RelationRow>('item_relations', { ...owner, parent_item_id: job.item_id }, { columns: 'parent_item_id,child_item_id,kind,status' }),
    deps.db.select<RelationRow>('item_relations', { ...owner, child_item_id: job.item_id }, { columns: 'parent_item_id,child_item_id,kind,status' }),
    deps.db.select<{ timezone: string | null; settings: { language?: unknown } | null }>('profiles', { id: job.user_id }, { columns: 'timezone,settings', limit: 1 }),
  ]);
  // Anything already proposed, accepted or turned down between this save and another is settled.
  const mine = [...asParent, ...asChild];
  const settled = new Set(mine.flatMap((row) => [row.parent_item_id, row.child_item_id]));
  const candidates = order.flatMap((id) => found.filter((row) => row.id === id && !isGuide(row) && !settled.has(row.id)));
  if (candidates.length === 0) return nothing;

  // How each save begins, from its first passage: a title and a summary line alone rarely show that a chat is about another save.
  const openings = await deps.db.select<{ item_id: string; content: string | null }>('item_chunks', { ...owner, item_id: [save.id, ...candidates.map((row) => row.id)], ord: 0 }, { columns: 'item_id,content' });
  const withOpening = (row: SaveRow): RelateSave => ({ ...brief(row), excerpt: openings.find((chunk) => chunk.item_id === row.id)?.content?.replace(/\s+/g, ' ').trim().slice(0, RELATE_EXCERPT_CHARS) || null });

  const answer = await deps.ai.relate({ save: withOpening(save), candidates: candidates.map(withOpening), timeZone: profiles[0]?.timezone ?? 'UTC', language: languageOf(profiles[0]?.settings) });
  const plan = normalizeRelate(answer.raw, save, candidates);
  let proposed = 0;

  if (plan.combine) proposed += await proposeCombine(deps, owner, [save, ...candidates.filter((row) => plan.combine!.ids.includes(row.id))].map(brief), plan.combine.reason);

  if (plan.link) {
    // The save that is not a chat is the one that gains a section, so the card hangs on it.
    const chat = save.type === 'chat' ? save.id : plan.link.id;
    const other = save.type === 'chat' ? plan.link.id : save.id;
    await deps.db.insert('item_relations', { ...owner, parent_item_id: other, child_item_id: chat, kind: 'linked', status: 'proposed', reason: plan.link.reason }, { onConflict: 'parent_item_id,child_item_id' });
    proposed += 1;
  }

  await logStage(job, deps, 'relate', started, answer.usage);
  return { proposed };
}
