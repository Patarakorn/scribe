// The deck stages (PRD 7.4): a PDF of slides is drawn a page at a time and each page gets
// Scribe's notes. They run after understand has chosen the deck view and before the save is
// marked ready, so a deck is never opened half made.
//
//   deck-render-N   draws twenty pages: the page itself and a small one for the thumbnail strip
//   deck-notes-N    writes notes for up to forty pages, ten to a model call, four calls side by side
//   deck-finish     checks that every page has its picture and its note
//   deck-fallback   if any of that could not be done, the save opens as its article instead
//
// They keep the rules of stages.ts: every read and write names the owner, a step can run twice
// and leave the same rows and files, and a step returns counts only. What a slide says goes to
// the database and to storage, never into a step's result.
import { BUCKET_DERIVED, BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { DECK_MAX_PAGES, DECK_NOTES_SIDE_BY_SIDE, DECK_PAGE_EDGE, DECK_READ_EDGE, DECK_RENDER_STEP, DECK_THUMB_EDGE, deckBatches, isSlideShaped, normalizeDeckNotes, pagePaths } from '@scribe/shared/deck';
import { DeckData, type DeckPage } from '@scribe/shared/understand';

import type { PdfDoc } from '../pdf/pages';
import { languageFor } from './language';
import { type Job, loadItem, logStage, type StageResult } from './stages';
import { type PipelineDeps, PermanentError, type Usage } from './types';

/** The longer side of the save's own thumbnail, which is its first slide. */
const THUMB_EDGE = 640;

/** How many steps it takes to draw, and to write notes for, a deck of this many pages. */
export const renderRounds = (pages: number) => Math.ceil(Math.min(pages, DECK_MAX_PAGES) / DECK_RENDER_STEP);
export const notesRounds = (pages: number) => Math.ceil(deckBatches(pages).length / DECK_NOTES_SIDE_BY_SIDE);

/**
 * A PDF's pages, if they are slides: how many a deck would show, and the words the file holds on
 * each. Null for an ordinary document, where pages cannot be drawn, and for a file PDFium cannot
 * open (the model may still be able to read it).
 */
export async function readSlides(deps: PipelineDeps, file: Uint8Array | string): Promise<{ count: number; texts: string[] } | null> {
  if (!deps.pdf) return null;
  let doc: PdfDoc | undefined;
  try {
    doc = await deps.pdf.open(typeof file === 'string' ? await deps.db.download(BUCKET_ORIGINALS, file) : file);
    const opened = doc;
    const all = Array.from({ length: opened.pageCount }, (_, index) => index + 1);
    if (!isSlideShaped(all.map((page) => opened.size(page)))) return null;
    const pages = all.slice(0, DECK_MAX_PAGES);
    return { count: pages.length, texts: pages.map((page) => opened.text(page)) };
  } catch {
    return null;
  } finally {
    doc?.close();
  }
}

type Deck = { item: NonNullable<Awaited<ReturnType<typeof loadItem>>>; data: DeckData };

/** The save and its deck, or why there is nothing to do. */
async function loadDeck(job: Job, deps: PipelineDeps): Promise<Deck | { skipped: true }> {
  const item = await loadItem(job, deps);
  if (!item) return { skipped: true };
  const data = DeckData.safeParse(item.view_data);
  if (item.view !== 'deck' || !data.success) throw new PermanentError('This save is not a deck.');
  return { item, data: data.data };
}

async function openOriginal(deps: PipelineDeps, item: Deck['item']): Promise<PdfDoc> {
  if (!deps.pdf || !item.original_path) throw new PermanentError('The file for this save is missing.');
  return deps.pdf.open(await deps.db.download(BUCKET_ORIGINALS, item.original_path));
}

/**
 * Writes pages into the deck. The row is read again first, so a step that ran next to another
 * (or twice) adds to what is there and never puts an older copy back.
 */
async function keepPages(job: Job, deps: PipelineDeps, change: (page: DeckPage | undefined, n: number) => DeckPage | undefined, numbers: readonly number[]): Promise<void> {
  const fresh = await loadDeck(job, deps);
  if ('skipped' in fresh) return;
  const pages = new Map(fresh.data.pages.map((page) => [page.n, page]));
  for (const n of numbers) {
    const next = change(pages.get(n), n);
    if (next) pages.set(n, next);
  }
  // Written in one order of keys, so running a step again leaves the row byte for byte as it was.
  const ordered = [...pages.values()]
    .sort((a, b) => a.n - b.n)
    .map((page): DeckPage => ({ n: page.n, image_path: page.image_path, thumb_path: page.thumb_path, title: page.title, notes: page.notes, terms: page.terms ?? [], width: page.width, height: page.height }));
  await deps.db.update('items', { id: job.item_id, user_id: job.user_id }, { view_data: { ...fresh.data, pages: ordered } });
}

export function deckRender(job: Job, deps: PipelineDeps, round: number): Promise<StageResult<{ pages: number }>> {
  return guarded(async () => {
    const deck = await loadDeck(job, deps);
    if ('skipped' in deck) return deck;
    const started = Date.parse(deps.now());
    const from = round * DECK_RENDER_STEP + 1;
    const to = Math.min(deck.data.page_count, from + DECK_RENDER_STEP - 1);
    const sizes = new Map<number, { width: number; height: number }>();
    const patch: { thumb_path?: string } = {};
    const doc = await openOriginal(deps, deck.item);
    try {
      // One page is held at a time: it is drawn, stored and let go before the next.
      for (let n = from; n <= to; n++) {
        const paths = pagePaths(job.user_id, job.item_id, n);
        const page = await doc.render(n, DECK_PAGE_EDGE);
        await deps.db.upload(BUCKET_DERIVED, paths.image, page.bytes, 'image/jpeg');
        const small = await doc.render(n, DECK_THUMB_EDGE);
        await deps.db.upload(BUCKET_DERIVED, paths.thumb, small.bytes, 'image/jpeg');
        sizes.set(n, { width: page.width, height: page.height });
        if (n === 1 && !deck.item.thumb_path) {
          // The first slide stands for the save in lists and in the gallery.
          const cover = await doc.render(1, THUMB_EDGE);
          patch.thumb_path = `${job.user_id}/${job.item_id}/thumb.jpg`;
          await deps.db.upload(BUCKET_DERIVED, patch.thumb_path, cover.bytes, 'image/jpeg');
        }
      }
    } finally {
      doc.close();
    }
    await keepPages(
      job,
      deps,
      (page, n) => {
        const paths = pagePaths(job.user_id, job.item_id, n);
        return { title: '', notes: '', ...page, n, image_path: paths.image, thumb_path: paths.thumb, ...sizes.get(n) };
      },
      [...sizes.keys()],
    );
    if (patch.thumb_path) await deps.db.update('items', { id: job.item_id, user_id: job.user_id }, patch);
    await logStage(job, deps, 'deck-render', started, null);
    return { ok: true, pages: sizes.size };
  });
}

export function deckNotes(job: Job, deps: PipelineDeps, round: number): Promise<StageResult<{ pages: number }>> {
  return guarded(async () => {
    const deck = await loadDeck(job, deps);
    if ('skipped' in deck) return deck;
    const started = Date.parse(deps.now());
    const batches = deckBatches(deck.data.page_count).slice(round * DECK_NOTES_SIDE_BY_SIDE, (round + 1) * DECK_NOTES_SIDE_BY_SIDE);

    // The pages are read from the file here, one after another, and the model calls then run
    // side by side. The model is shown a smaller picture than the phone is: enough to read a slide.
    const asked: { n: number; text: string; image: Uint8Array | null }[][] = [];
    const doc = await openOriginal(deps, deck.item);
    try {
      for (const batch of batches) {
        const pages = [];
        for (const n of batch) pages.push({ n, text: doc.text(n), image: (await doc.render(n, DECK_READ_EDGE)).bytes });
        asked.push(pages);
      }
    } finally {
      doc.close();
    }

    const language = await languageFor(deps, job.user_id);
    const answers = await Promise.all(asked.map((pages) => deps.ai.deckNotes({ title: deck.item.title, pageCount: deck.data.page_count, pages, language })));
    const notes = new Map(answers.flatMap((answer, index) => normalizeDeckNotes(answer.raw, asked[index])).map((note) => [note.n, note]));
    await keepPages(
      job,
      deps,
      (page, n) => {
        const note = notes.get(n);
        // A page with no picture yet is not a page: its render step has not run.
        return page && note ? { ...page, title: note.title, notes: note.notes, terms: note.terms } : page;
      },
      [...notes.keys()],
    );
    const usage = answers.reduce<Usage>((sum, answer) => ({ model: answer.usage.model, input_tokens: sum.input_tokens + answer.usage.input_tokens, output_tokens: sum.output_tokens + answer.usage.output_tokens }), { model: '', input_tokens: 0, output_tokens: 0 });
    await logStage(job, deps, 'deck-notes', started, answers.length > 0 ? usage : null);
    return { ok: true, pages: notes.size };
  });
}

/** The deck is whole, or this throws and the save falls back to its article. */
export function deckFinish(job: Job, deps: PipelineDeps): Promise<StageResult<{ pages: number }>> {
  return guarded(async () => {
    const deck = await loadDeck(job, deps);
    if ('skipped' in deck) return deck;
    const { page_count, pages } = deck.data;
    const whole = pages.length === page_count && pages.every((page, index) => page.n === index + 1 && page.image_path && page.notes.trim() && page.title.trim());
    if (!whole) throw new Error(`deck has ${pages.filter((page) => page.notes.trim()).length} of ${page_count} pages with notes`);
    return { ok: true, pages: page_count };
  });
}

/** The deck could not be made: the save opens as its article, and the pictures drawn for it are removed. */
export async function deckFallback(job: Job, deps: PipelineDeps, pages: number): Promise<void> {
  const changed = await deps.db.update('items', { id: job.item_id, user_id: job.user_id, view: 'deck' }, { view: 'article', view_data: null });
  if (changed === 0) return;
  const paths = Array.from({ length: Math.min(pages, DECK_MAX_PAGES) }, (_, index) => pagePaths(job.user_id, job.item_id, index + 1)).flatMap((entry) => [entry.image, entry.thumb]);
  for (let at = 0; at < paths.length; at += 100) await deps.db.discard(BUCKET_DERIVED, paths.slice(at, at + 100));
  await deps.db.insert('job_log', { user_id: job.user_id, item_id: job.item_id, stage: 'deck-fallback', status: 'done', finished_at: deps.now() });
}

async function guarded<T>(body: () => Promise<StageResult<T>>): Promise<StageResult<T>> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof PermanentError) return { failed: error.message };
    throw error;
  }
}
