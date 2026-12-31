// GENERATED from packages/shared/src/triage.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Triage: the quick read at capture time (PRD 10.2). The model answers with short Area keys
// (a1, a2, ...) and never sees an id; normalizeTriage maps its answer back and drops anything
// it was not offered.
import { z } from 'zod';

import { findSimilarArea, isMediumAreaName } from './areas.ts';
import { isDay, isTime } from './dates.ts';
import { CAPTURE_TYPES } from './items.ts';

/** At or above this, Scribe files the save without asking. Below it, the card asks. */
export const AREA_CONFIDENT = 0.6;
export const MAX_AUTO_AREAS = 2;

/** `summary` is what the Area holds (M13), shown to the model beside its name. */
export type AreaRef = { id: string; name: string; emoji: string; summary?: string | null };

export const SuggestedReminder = z.object({
  title: z.string().min(1).max(200),
  due_date: z.string().nullable(),
  due_time: z.string().nullable(),
});
export type SuggestedReminder = z.infer<typeof SuggestedReminder>;

export const ProposedArea = z.object({ name: z.string().min(1).max(60), emoji: z.string().min(1).max(16) });
export type ProposedArea = z.infer<typeof ProposedArea>;

export const TriageResult = z.object({
  kind: z.enum(CAPTURE_TYPES).nullable(),
  areas: z.array(z.object({ area_id: z.uuid(), confidence: z.number().min(0).max(1) })).max(3),
  new_area: ProposedArea.nullable(),
  reminder: SuggestedReminder.nullable(),
});
export type TriageResult = z.infer<typeof TriageResult>;

const nullable = (type: string) => ({ type: [type, 'null'] });

export const REMINDER_JSON_SCHEMA = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['title', 'due_date', 'due_time'],
  properties: { title: { type: 'string' }, due_date: nullable('string'), due_time: nullable('string') },
} as const;

export const NEW_AREA_JSON_SCHEMA = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['name', 'emoji'],
  properties: { name: { type: 'string' }, emoji: { type: 'string' } },
} as const;

/** The shape the model must answer in (strict structured output: every key required, none extra). */
export const TRIAGE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'areas', 'new_area', 'reminder'],
  properties: {
    kind: { type: 'string', enum: [...CAPTURE_TYPES] },
    areas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'confidence'],
        properties: { key: { type: 'string' }, confidence: { type: 'number' } },
      },
    },
    new_area: NEW_AREA_JSON_SCHEMA,
    reminder: REMINDER_JSON_SCHEMA,
  },
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function normalizeReminder(raw: unknown): SuggestedReminder | null {
  if (!isRecord(raw)) return null;
  const title = text(raw.title, 200);
  if (!title) return null;
  return { title, due_date: isDay(raw.due_date) ? raw.due_date : null, due_time: isTime(raw.due_time) ? raw.due_time : null };
}

/**
 * The Area the model proposes, if it is one Scribe may make. `existing` is the Areas the person
 * has: a proposal that names one of those is kept whatever it is called, because the caller turns
 * it into a vote for that Area. Any other name that only says how the thing was saved
 * ("Screenshots") is no name for an Area (M13).
 */
export function normalizeNewArea(raw: unknown, existing: readonly { name: string }[] = []): ProposedArea | null {
  if (!isRecord(raw)) return null;
  const name = text(raw.name, 60);
  if (!name) return null;
  if (!findSimilarArea(name, existing) && isMediumAreaName(name)) return null;
  return { name, emoji: text(raw.emoji, 16) || '📁' };
}

/** "a3" -> the third Area offered. Anything else is not an Area the model was shown. */
export function areaForKey<T>(key: unknown, areas: readonly T[]): T | undefined {
  const match = typeof key === 'string' ? key.trim().match(/^a(\d+)$/i) : null;
  return match ? areas[Number(match[1]) - 1] : undefined;
}

export function normalizeTriage(raw: unknown, areas: readonly AreaRef[]): TriageResult | null {
  if (!isRecord(raw) || !Array.isArray(raw.areas)) return null;

  const best = new Map<string, number>();
  for (const entry of raw.areas) {
    if (!isRecord(entry)) continue;
    const area = areaForKey(entry.key, areas);
    const confidence = typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? Math.min(1, Math.max(0, entry.confidence)) : null;
    if (!area || confidence === null || best.has(area.id)) continue;
    best.set(area.id, confidence);
  }

  let proposal = normalizeNewArea(raw.new_area, areas);
  if (proposal) {
    // A proposal that nearly repeats an existing Area is a vote for that Area.
    const twin = findSimilarArea(proposal.name, areas);
    if (twin) {
      best.set(twin.id, Math.max(best.get(twin.id) ?? 0, AREA_CONFIDENT));
      proposal = null;
    }
  }

  const matches = [...best].map(([area_id, confidence]) => ({ area_id, confidence })).sort((a, b) => b.confidence - a.confidence).slice(0, 3);
  // A new Area is only on the table when nothing existing fits.
  if (matches.some((match) => match.confidence >= AREA_CONFIDENT)) proposal = null;

  const kind = (CAPTURE_TYPES as readonly string[]).includes(raw.kind as string) ? (raw.kind as TriageResult['kind']) : null;
  return { kind, areas: matches, new_area: proposal, reminder: normalizeReminder(raw.reminder) };
}

/** The Areas Scribe files a save in on its own: at most two, each a confident match. */
export function confidentAreaIds(result: TriageResult): string[] {
  return result.areas.filter((match) => match.confidence >= AREA_CONFIDENT).slice(0, MAX_AUTO_AREAS).map((match) => match.area_id);
}

/** True when the review card should ask "Where should it go?". */
export function isLowConfidence(result: TriageResult): boolean {
  return confidentAreaIds(result).length === 0;
}
