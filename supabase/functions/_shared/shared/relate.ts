// GENERATED from packages/shared/src/relate.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Combining and linking saves (PRD 10.4). After a save is read, a small model looks at the saves
// nearest to it and may propose one of two things: combine it with saves that are about the
// same thing into one guide, or link an AI chat to the save it is about. This file holds what
// that answer may turn into, and the words the proposal card, the pager and the source line use.
import { shortDate } from './dates.ts';
import type { ItemType } from './items.ts';

/** A save as the relate check sees it. */
/** `excerpt` is how the save's own text begins: a title and a summary line alone rarely show that a chat is about another save. */
export type RelateSave = { id: string; type: ItemType; title: string | null; dek: string | null; captured_at: string; excerpt?: string | null };
/** How much of a save's opening the relate check is shown. */
export const RELATE_EXCERPT_CHARS = 400;

export type RelatePlan = {
  /** The other saves to combine this one with. */
  combine: { ids: string[]; reason: string } | null;
  /** The one save to link this one to: a chat for a save, a save for a chat. */
  link: { id: string; reason: string } | null;
};

export const RELATION_KINDS = ['combined', 'linked'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/** How many nearby saves the model is shown. */
export const RELATE_CANDIDATES = 6;
/** How alike a save has to be before it is shown to the model at all. */
export const RELATE_MIN_SIMILARITY = 0.45;
/** The floor for "Related" at the foot of a save, which only has to be about the same subject. */
export const RELATED_MIN_SIMILARITY = 0.35;
export const REASON_MAX = 140;
export const DEFAULT_REASON = 'About the same thing';

export const RELATE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['combine', 'combine_reason', 'link', 'link_reason'],
  properties: {
    combine: { type: 'array', items: { type: 'string' } },
    combine_reason: { type: ['string', 'null'] },
    link: { type: ['string', 'null'] },
    link_reason: { type: ['string', 'null'] },
  },
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const reason = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, REASON_MAX).trim() : '') || DEFAULT_REASON;

function forKey<T>(key: unknown, candidates: readonly T[]): T | undefined {
  const match = typeof key === 'string' ? key.trim().match(/^s(\d+)$/i) : null;
  return match ? candidates[Number(match[1]) - 1] : undefined;
}

/**
 * What the model's answer may become. The model saw the candidates as s1, s2 and so on, so
 * anything else it names is dropped. A chat is never combined: it is linked, and a link is
 * always between one chat and one save that is not a chat.
 */
export function normalizeRelate(raw: unknown, save: RelateSave, candidates: readonly RelateSave[]): RelatePlan {
  if (!isRecord(raw)) return { combine: null, link: null };

  const ids: string[] = [];
  if (save.type !== 'chat' && Array.isArray(raw.combine)) {
    for (const key of raw.combine) {
      const other = forKey(key, candidates);
      if (other && other.type !== 'chat' && other.id !== save.id && !ids.includes(other.id)) ids.push(other.id);
    }
  }

  const other = forKey(raw.link, candidates);
  const linked = other && other.id !== save.id && (other.type === 'chat') !== (save.type === 'chat') ? other : null;

  return {
    combine: ids.length > 0 ? { ids, reason: reason(raw.combine_reason) } : null,
    link: linked ? { id: linked.id, reason: reason(raw.link_reason) } : null,
  };
}

// ------------------------------------------------------------------ the proposal card

export const combineTitle = (others: number) => `Combine with ${others} related ${others === 1 ? 'save' : 'saves'}?`;

/** On the save a chat is about: the chat is named by the day it was saved. */
export const linkTitle = (chatCapturedAt: string, timeZone: string) => `Link the AI chat from ${shortDate(new Date(chatCapturedAt), timeZone)}?`;

/** On the chat itself: the other save is named by its title. */
export function linkTitleFromChat(title: string | null): string {
  const clean = title?.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Link this chat to a related save?';
  const room = 80 - 'Link this chat to “”?'.length;
  return `Link this chat to “${clean.length > room ? `${clean.slice(0, room - 1).trimEnd()}…` : clean}”?`;
}

/** The row under Original that opens a linked chat. */
export const linkedChatLabel = (chatCapturedAt: string, timeZone: string) => `Linked AI chat, ${shortDate(new Date(chatCapturedAt), timeZone)}`;

/** The heading of the section a linked chat adds to an article. */
export const LINKED_CHAT_HEADING = 'From your AI chat';

// ------------------------------------------------------------------ a combined guide

const PAGE_LABEL_MAX = 56;
const PAGE_KINDS: Record<string, string> = { photo: 'Photo', screenshot: 'Screenshot', note: 'Note', chat: 'Chat', reel: 'Reel', video: 'Video', article: 'Article', recording: 'Recording' };

/** "PDF: Class notes, week 9": one source of a guide, as the pager names it. */
export function pageLabel(save: { type: string; original_mime: string | null; title: string | null }): string {
  const kind = save.type === 'document' ? (save.original_mime === 'application/pdf' ? 'PDF' : 'Doc') : (PAGE_KINDS[save.type] ?? 'Save');
  const title = save.title?.replace(/\s+/g, ' ').trim();
  if (!title) return kind;
  const label = `${kind}: ${title}`;
  return label.length > PAGE_LABEL_MAX ? `${label.slice(0, PAGE_LABEL_MAX - 1).trimEnd()}…` : label;
}

export const pagerLabel = (label: string, index: number, total: number) => `${label} · ${index + 1} of ${total}`;

/** "From 3 sources, saved Nov 20 to Dec 3". */
export function combinedSourceLine(capturedAt: readonly string[], timeZone: string): string {
  const days = [...capturedAt].sort();
  const first = shortDate(new Date(days[0]), timeZone);
  const last = shortDate(new Date(days[days.length - 1]), timeZone);
  return `From ${days.length} sources, saved ${first === last ? first : `${first} to ${last}`}`;
}

/** The text a guide is written from: every source's words, each under its label. */
export function combinedRawText(sources: readonly { label: string; text: string | null; /** What the person wrote about this one source (M13). */ note?: string | null }[]): string {
  return sources
    .map((source, index) => {
      const note = source.note?.replace(/\s+/g, ' ').trim();
      return `Source ${index + 1} of ${sources.length}. ${source.label}\n${note ? `The person’s note on this one: ${note}\n` : ''}${source.text?.trim() || '(nothing to read)'}`;
    })
    .join('\n\n');
}
