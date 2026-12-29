// GENERATED from packages/shared/src/deck.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A deck: a slide-like PDF shown a page at a time, each with its picture and Scribe's notes
// (PRD 7.4). The ingest worker draws the pages and asks for the notes; what is shared here is
// how pages are counted, named and batched, and how a model's notes are checked.

/** A longer PDF opens as a deck of its first 120 pages. */
export const DECK_MAX_PAGES = 120;
/** Notes are written this many pages at a time. */
export const DECK_BATCH = 10;
/** Pages drawn in one step of the pipeline. */
export const DECK_RENDER_STEP = 20;
/** Batches of notes asked for side by side. */
export const DECK_NOTES_SIDE_BY_SIDE = 4;
/** The longer side of a page's picture, of its thumbnail, and of the picture the model reads, in pixels. */
export const DECK_PAGE_EDGE = 1600;
export const DECK_THUMB_EDGE = 240;
export const DECK_READ_EDGE = 1024;

/**
 * Slides are wide. A PDF counts as a deck when it has at least three pages and nine in ten of
 * them are clearly wider than they are tall (a portrait title page or appendix is allowed).
 */
export function isSlideShaped(sizes: readonly { width: number; height: number }[]): boolean {
  if (sizes.length < 3) return false;
  const wide = sizes.filter((size) => size.width >= size.height * 1.2).length;
  return wide / sizes.length >= 0.9;
}

/** The page numbers of each batch of notes, from 1, up to the cap. */
export function deckBatches(pageCount: number): number[][] {
  const pages = Math.max(0, Math.min(Math.floor(pageCount), DECK_MAX_PAGES));
  const out: number[][] = [];
  for (let from = 1; from <= pages; from += DECK_BATCH) {
    out.push(Array.from({ length: Math.min(DECK_BATCH, pages - from + 1) }, (_, index) => from + index));
  }
  return out;
}

/** Where a page's two pictures live in the derived bucket. */
export function pagePaths(userId: string, itemId: string, page: number): { image: string; thumb: string } {
  const number = String(page).padStart(3, '0');
  return { image: `${userId}/${itemId}/page-${number}.jpg`, thumb: `${userId}/${itemId}/page-${number}-s.jpg` };
}

export const DECK_NOTES_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['pages'],
  properties: {
    pages: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'title', 'notes', 'terms'],
        properties: { n: { type: 'integer' }, title: { type: 'string' }, notes: { type: 'string' }, terms: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
} as const;

export type DeckNote = { n: number; title: string; notes: string; terms: string[] };

const clean = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const linesOf = (text: string) => text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
const sentence = (line: string) => (/[.!?:;]$/.test(line) ? line : `${line}.`);

/**
 * One note for every page that was asked about, in page order. A page the model skipped, or
 * answered for twice, is not lost: it takes its title from its own first line and its note from
 * the rest of what the slide says.
 */
export function normalizeDeckNotes(raw: unknown, asked: readonly { n: number; text: string }[]): DeckNote[] {
  const answers = new Map<number, { title: string; notes: string; terms: string[] }>();
  const entries = typeof raw === 'object' && raw !== null && Array.isArray((raw as { pages?: unknown }).pages) ? (raw as { pages: unknown[] }).pages : [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { n, title, notes, terms } = entry as Record<string, unknown>;
    if (typeof n !== 'number' || answers.has(n)) continue;
    const note = clean(notes).slice(0, 1200);
    const lower = note.toLowerCase();
    const used = (Array.isArray(terms) ? terms : []).map(clean).filter((term, index, all) => term.length > 0 && term.length <= 60 && lower.includes(term.toLowerCase()) && all.indexOf(term) === index);
    answers.set(n, { title: clean(title).slice(0, 120), notes: note, terms: used.slice(0, 4) });
  }
  return asked.map((page) => {
    const [first, ...rest] = linesOf(page.text);
    const answer = answers.get(page.n);
    const title = answer?.title || first?.slice(0, 120) || `Slide ${page.n}`;
    const own = rest.map(sentence).join(' ').slice(0, 600);
    const notes = answer?.notes || own || (first ? sentence(first) : 'This slide has no text to read.');
    return { n: page.n, title, notes, terms: answer?.notes ? answer.terms : [] };
  });
}
