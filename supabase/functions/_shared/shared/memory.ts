// GENERATED from packages/shared/src/memory.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Facts and goals (PRD 11). A fact is one line the person told Scribe about themselves; a goal is
// one thing they are working toward. Both are short, both are in the person's hands, and Scribe
// may offer a fact after a correction but never saves one without a tap. This file holds what an
// offer may be, what it must never be, and how the small model's answers are read.

export const FACT_MAX = 200;
/** A fact Scribe offers is shorter than one a person may type. */
export const FACT_OFFER_MAX = 160;
export const DEFAULT_FACT_EMOJI = '📝';
export const DEFAULT_GOAL_EMOJI = '🎯';

export type FactOffer = { text: string; emoji: string };
export type MemoryKind = 'fact' | 'goal';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// Scribe never infers these about a person (PRD 11): health, money, beliefs, who they love,
// where they stand with a government. A person may still type such a fact themselves.
const SENSITIVE = [
  /\b(diabet\w*|cancer|asthma|allerg\w*|adhd|autis\w*|depress\w*|antidepress\w*|anxi(ety|ous)|medicat\w*|medicine|prescri\w*|diagnos\w*|disorder|disease|illness|surgery|therap\w*|pregnan\w*|hiv|disabilit\w*|insulin|chronic|mental health|doctor|hospital|symptom\w*|blood pressure|cholesterol|sober|rehab|addict\w*)\b/i,
  /\b(salary|salaries|earns?|earned|income|debts?|loans?|mortgage|bankrupt\w*|net worth|paycheck|wages?|credit (card|score))\b|[$€£¥]\s?\d/i,
  /\b(votes?|voted|voting|democrats?|republicans?|liberal|conservative|politic\w*|socialist|communist)\b/i,
  /\b(catholic|christian\w*|muslim|islam\w*|jewish|judaism|hindu\w*|buddhis\w*|atheis\w*|religio\w*|church|mosque|synagogue|prays?|prayer)\b/i,
  /\b(gay|lesbian|bisexual|queer|transgender|trans|nonbinary|sexual\w*|lgbt\w*)\b/i,
  /\b(immigra\w*|visa|asylum|citizenship|green card|undocumented|deport\w*|refugee)\b/i,
  /\b(arrest\w*|convict\w*|felony|probation|parole|lawsuit)\b/i,
];

/** True when the words touch something Scribe must not infer about a person. */
export function isSensitive(text: string): boolean {
  return SENSITIVE.some((pattern) => pattern.test(text));
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// One emoji, told by its code points and not by a Unicode property class, which not every
// JavaScript engine this file runs on can compile.
function isEmoji(text: string): boolean {
  if (text.length === 0 || text.length > 16) return false;
  let pictures = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const joiner = code === 0x200d || code === 0xfe0f || (code >= 0xe0020 && code <= 0xe007f);
    const picture = (code >= 0x2190 && code <= 0x2bff) || (code >= 0x1f000 && code <= 0x1faff) || code === 0x3030 || code === 0x303d || code === 0x3297 || code === 0x3299;
    if (!joiner && !picture) return false;
    if (picture) pictures++;
  }
  return pictures > 0;
}

/** The emoji the model picked, or the plain one when its answer is not an emoji. */
export function normalizeEmoji(raw: unknown, fallback: string): string {
  const emoji = isRecord(raw) && typeof raw.emoji === 'string' ? raw.emoji.trim() : '';
  return isEmoji(emoji) ? emoji : fallback;
}

/**
 * The one fact Scribe may offer after a correction, or null. Nothing sensitive, nothing the
 * person already told Scribe, nothing long: a refusal here is silent, so the bar can be high.
 */
export function normalizeFactOffer(raw: unknown, known: readonly string[]): FactOffer | null {
  if (!isRecord(raw) || typeof raw.fact !== 'string') return null;
  const text = raw.fact.replace(/\s+/g, ' ').trim().replace(/\.$/, '').trim();
  if (!text || text.length > FACT_OFFER_MAX || isSensitive(text)) return null;
  const same = plain(text);
  if (!same || known.some((fact) => plain(fact) === same)) return null;
  return { text, emoji: normalizeEmoji(raw, DEFAULT_FACT_EMOJI) };
}

/** The toast: one tap on Remember keeps it. */
export const factOfferText = (offer: FactOffer) => `Remember this? ${offer.emoji} ${offer.text}`;

export const FACT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fact', 'emoji'],
  properties: { fact: { type: ['string', 'null'] }, emoji: { type: ['string', 'null'] } },
} as const;

export const EMOJI_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['emoji'],
  properties: { emoji: { type: 'string' } },
} as const;

export const GOAL_MATCH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['saves', 'reminders'],
  properties: { saves: { type: 'array', items: { type: 'string' } }, reminders: { type: 'array', items: { type: 'string' } } },
} as const;

export const GOAL_KEY_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['goal'],
  properties: { goal: { type: ['string', 'null'] } },
} as const;

function keyed<T extends { id: string }>(keys: unknown, letter: string, rows: readonly T[]): string[] {
  const ids: string[] = [];
  if (!Array.isArray(keys)) return ids;
  const pattern = new RegExp(`^${letter}(\\d+)$`, 'i');
  for (const key of keys) {
    const match = typeof key === 'string' ? key.trim().match(pattern) : null;
    const row = match ? rows[Number(match[1]) - 1] : undefined;
    if (row && !ids.includes(row.id)) ids.push(row.id);
  }
  return ids;
}

/** The saves (s1, s2) and reminders (r1, r2) the model says a goal is about. */
export function normalizeGoalMatch(raw: unknown, saves: readonly { id: string }[], reminders: readonly { id: string }[]): { item_ids: string[]; reminder_ids: string[] } {
  if (!isRecord(raw)) return { item_ids: [], reminder_ids: [] };
  return { item_ids: keyed(raw.saves, 's', saves), reminder_ids: keyed(raw.reminders, 'r', reminders) };
}

/** The one goal (g1, g2) the model says a reminder helps, or null. */
export function normalizeGoalKey(raw: unknown, goals: readonly { id: string }[]): string | null {
  if (!isRecord(raw)) return null;
  return keyed([raw.goal], 'g', goals)[0] ?? null;
}

export type CorrectionKind = 'answer' | 'area' | 'view';
type CorrectionRow = { kind: string; before?: unknown; after?: unknown };

const areasOf = (value: unknown): string[] => (isRecord(value) && Array.isArray(value.areas) ? value.areas.filter((name): name is string => typeof name === 'string').map((name) => name.toLowerCase()) : []);
const viewOf = (value: unknown): string | null => (isRecord(value) && typeof value.view === 'string' ? value.view : null);

/**
 * The Areas a move put a save into: those it is in after and was not in before. An Area the save
 * was in all along says nothing about the move, and neither does one it was taken out of.
 */
export function addedAreas(before: unknown, after: unknown): string[] {
  const had = areasOf(before);
  const names = isRecord(after) && Array.isArray(after.areas) ? after.areas.filter((name): name is string => typeof name === 'string') : [];
  return names.filter((name) => !had.includes(name.toLowerCase()));
}

/** Of the Areas this move added, those that saves were added to at least twice (this move is among `recent`). */
export function repeatedAreas(now: { before?: unknown; after: unknown }, recent: readonly CorrectionRow[]): string[] {
  const wanted = Array.isArray(now.after) ? now.after.filter((name): name is string => typeof name === 'string') : addedAreas(now.before, now.after);
  const added = recent.filter((row) => row.kind === 'area').map((row) => addedAreas(row.before, row.after).map((name) => name.toLowerCase()));
  return wanted.filter((name) => added.filter((names) => names.includes(name.toLowerCase())).length >= 2);
}

/**
 * Whether a correction is worth reading for a fact. What the person typed under "What was off?"
 * always is. A move or a "Show as…" change is a preference only once the same one was made
 * twice (the one just made is among `recent`): once is a fix for one save.
 */
export function repeatsCorrection(now: { kind: CorrectionKind; before?: unknown; after: unknown }, recent: readonly CorrectionRow[]): boolean {
  if (now.kind === 'answer') return true;
  if (now.kind === 'area') return repeatedAreas(now, recent).length > 0;
  const view = typeof now.after === 'string' ? now.after : viewOf(now.after);
  return view !== null && recent.filter((row) => row.kind === 'view' && viewOf(row.after) === view).length >= 2;
}
