// Captures wait here until the server has them (PRD 6.2, offline). The list is kept on the phone,
// so a capture survives the app being closed, and every step can be sent twice without harm.
import { CAPTURE_TYPES, isLinkType } from '@scribe/shared/items';

import type { CaptureInput } from '@/lib/capture-logic';

export type OutboxEntry = CaptureInput & {
  /** Context typed on the card before the capture was sent. Saved once the server has the capture. */
  note?: string;
  /** The server has the save. */
  created: boolean;
  /** The original and its thumbnail are in storage. */
  uploaded: boolean;
  /** The server has been told the files are there, so reading can start. */
  confirmed: boolean;
  /** Tries that ended in a server error since the last success. */
  attempts: number;
  /** No connection when it was last tried: shown as "Saved on this iPhone". */
  waiting: boolean;
};

export type OutboxStep = 'create' | 'upload' | 'confirm';
export type StepOutcome = 'ok' | 'offline' | 'retry' | 'reject';

export function newEntry(input: CaptureInput, online: boolean): OutboxEntry {
  return { ...input, created: false, uploaded: false, confirmed: false, attempts: 0, waiting: !online };
}

/** What can be sent now. Creating and uploading run side by side; confirming needs both. */
export function stepsFor(entry: OutboxEntry): OutboxStep[] {
  if (!entry.file) return entry.created ? [] : ['create'];
  const steps: OutboxStep[] = [];
  if (!entry.created) steps.push('create');
  if (!entry.uploaded) steps.push('upload');
  if (steps.length === 0 && !entry.confirmed) steps.push('confirm');
  return steps;
}

export function isComplete(entry: OutboxEntry): boolean {
  return stepsFor(entry).length === 0;
}

const DONE: Record<OutboxStep, 'created' | 'uploaded' | 'confirmed'> = { create: 'created', upload: 'uploaded', confirm: 'confirmed' };

/** The entry after a step ended. Null means the server refused it for good and it is dropped. */
export function markStep(entry: OutboxEntry, step: OutboxStep, outcome: StepOutcome): OutboxEntry | null {
  if (outcome === 'ok') return { ...entry, [DONE[step]]: true, waiting: false, attempts: 0 };
  if (outcome === 'offline') return { ...entry, waiting: true };
  if (outcome === 'retry') return { ...entry, waiting: false, attempts: entry.attempts + 1 };
  return null;
}

/**
 * The server already had this capture (the share card made it, or a first try got through unheard),
 * so it answered with where the save is filed now and took nothing from this request. The Areas
 * chosen since are returned to be filed; null when there is nothing to change.
 */
export function areasStillToFile(entry: Pick<OutboxEntry, 'areaIds'>, answer: { area_ids: readonly string[]; duplicate?: true }): string[] | null {
  const chosen = entry.areaIds ?? [];
  if (!answer.duplicate || chosen.length === 0) return null;
  const filed = new Set(answer.area_ids);
  const same = chosen.length === filed.size && chosen.every((id) => filed.has(id));
  return same ? null : [...chosen];
}

/** `status` is the HTTP status, or null when there was no answer at all. */
export function classifyFailure(status: number | null): Exclude<StepOutcome, 'ok'> {
  if (status === null) return 'offline';
  if (status === 401 || status === 408 || status === 425 || status === 429 || status >= 500) return 'retry';
  return 'reject';
}

export function retryDelay(attempts: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(1, attempts));
}

export function waitingCount(entries: readonly OutboxEntry[]): number {
  return entries.filter((entry) => entry.waiting).length;
}

export function reconnectMessage(count: number): string | null {
  if (count <= 0) return null;
  return `Back online. Sending ${count} ${count === 1 ? 'save' : 'saves'}`;
}

export function serializeOutbox(entries: readonly OutboxEntry[]): string {
  return JSON.stringify(entries);
}

function isEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  const flags = ['created', 'uploaded', 'confirmed', 'waiting'].every((key) => typeof entry[key] === 'boolean');
  const file = entry.file as Record<string, unknown> | undefined;
  return (
    flags &&
    typeof entry.id === 'string' &&
    typeof entry.capturedAt === 'string' &&
    typeof entry.timezone === 'string' &&
    typeof entry.attempts === 'number' &&
    (CAPTURE_TYPES as readonly unknown[]).includes(entry.type) &&
    (entry.url === undefined || typeof entry.url === 'string') &&
    // A reel, video or page is nothing without its address.
    (!isLinkType(entry.type as string) || typeof entry.url === 'string') &&
    (file === undefined || (typeof file === 'object' && file !== null && typeof file.uri === 'string' && typeof file.name === 'string'))
  );
}

/** Reads the stored list. Anything it cannot understand is left out; a damaged store is an empty outbox. */
export function parseOutbox(stored: string | null | undefined): OutboxEntry[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}
