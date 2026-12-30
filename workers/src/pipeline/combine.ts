// The `combine` job (PRD 10.4): `capture` made an empty guide that lists the saves it is made
// from, and this writes it from their words: one article, every source kept as a page under
// Original. There are two ways a guide comes to be.
//
//   * The person accepted an offer to combine saves. The sources stay in their Areas until the
//     guide is ready, and only then step back into Files.
//   * The person put the saves together themselves (M13): photos saved with one shared context,
//     which are combined the moment they are sent. They may still be on their way through the
//     pipeline, so the job waits for them; each photo's own note sits beside its page; and the
//     guide is filed by the full read when its photos were filed nowhere.
//
// If the guide cannot be written, it is removed, the offer (if there was one) is put back and the
// sources are saves of their own again, so nothing is lost and nothing is left half done.
//
// A guide that is already written can be added to (the shape M14 uses): `capture` lists the new
// saves and marks the guide `rewriting`. The guide is then written again with them and stays
// readable meanwhile; if that fails, the new saves are unlisted and the guide is as it was.
//
// Since M14 a source can be a PDF, a note or a recording as well as a photo. A long recording is
// given to the guide as its write-up, and a source whose words the person edited (M12) is given
// with those words (`sourceText`). A page can be saved out of its Area from the start (`joins`),
// so what is new to a guide is told by the pages it already lists, not by what is hidden; and a
// guide is also written again when a page was taken out of it (Undo).
//
// A recording that something is added to is not a guide: it stays a recording (`attach.ts`).
//
// After M14's first review:
//   * A source that is still being read when the wait is over is not given back by a guide that
//     is already written, or by a new one that has two sources read. It stays listed and out of
//     its Area and is taken in when it has been read (`pages.ts`). A new guide with only one
//     source read waits a good while longer before it gives up.
//   * A guide deleted while this ran can still come back (Undo). It is not left being written:
//     what it had not taken in is a save of its own, and a guide that was never written is
//     marked as one that could not be made, with its sources given back.
//
// item_id is the guide. Its sources are the saves it is the parent of in item_relations.
import { isImageType, type ItemType } from '@scribe/shared/items';
import { pagePicture, sourceText } from '@scribe/shared/mixed';
import { combinedRawText, combinedSourceLine, pageLabel } from '@scribe/shared/relate';
import type { Article } from '@scribe/shared/understand';

import { areaSummaries } from './area-summary';
import { COMBINE_LONG_WAIT_ROUNDS, COMBINE_LONG_WAIT_SECONDS, COMBINE_WAIT_ROUNDS, COMBINE_WAIT_SECONDS, runAttach } from './attach';
import { fileGone } from './filing';
import { beingRead, claimLate, LATE_PASSES, named } from './pages';
import type { Runner } from './run';
import { DELETED_MEANWHILE, embed, fileShown, type Job, settle, understand } from './stages';
import type { PipelineDeps } from './types';

export type CombineResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

type Source = {
  id: string;
  type: ItemType;
  status: string;
  title: string | null;
  raw_text: string | null;
  context_note: string | null;
  hidden_in_areas: boolean | null;
  original_path: string | null;
  original_mime: string | null;
  thumb_path: string | null;
  captured_at: string;
  text_edited: boolean | null;
  dek: string | null;
  article: unknown;
  view_data: unknown;
};
const SOURCE_COLUMNS = 'id,type,status,title,raw_text,context_note,hidden_in_areas,original_path,original_mime,thumb_path,captured_at,text_edited,dek,article,view_data';

export { COMBINE_LONG_WAIT_ROUNDS, COMBINE_LONG_WAIT_SECONDS, COMBINE_WAIT_ROUNDS, COMBINE_WAIT_SECONDS };

type CombineRunner = Pick<Runner, 'step' | 'isStageFailure'> & Partial<Pick<Runner, 'wait'>>;
const inline: CombineRunner = { step: (_name, run) => run(), wait: (_name, seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)) };
const MIN_SOURCES = 2;
/** A save the pipeline has finished with, one way or the other. */
const settledStatus = (status: string) => status === 'ready' || status === 'failed';

/** The ids of the saves a guide lists, whether or not they still exist. */
async function sourceIds(job: Job, deps: PipelineDeps): Promise<string[]> {
  const rows = await deps.db.select<{ child_item_id: string }>('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'combined' }, { columns: 'child_item_id' });
  return rows.map((row) => row.child_item_id);
}

/** `gone`: deleted ones too, for a guide that was deleted and its pages with it. */
async function loadSources(job: Job, deps: PipelineDeps, ids: readonly string[], gone = false): Promise<Source[]> {
  if (ids.length === 0) return [];
  return (await deps.db.select<Source>('items', { id: [...ids], user_id: job.user_id, ...(gone ? {} : { deleted_at: null }) }, { columns: SOURCE_COLUMNS })).sort((a, b) => a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id));
}

/** The context the saves shared is only on the guide. A save that leaves the guide keeps it, above its own note. */
async function giveContext(job: Job, deps: PipelineDeps, ids: readonly string[]): Promise<void> {
  const [guide] = await deps.db.select<{ context_note: string | null }>('items', { id: job.item_id, user_id: job.user_id }, { columns: 'context_note', limit: 1 });
  const shared = guide?.context_note?.trim();
  if (!shared) return;
  for (const source of await loadSources(job, deps, ids)) {
    const own = source.context_note?.trim();
    if (own?.startsWith(shared)) continue;
    await deps.db.update('items', { id: source.id, user_id: job.user_id }, { context_note: own ? `${shared}\n\n${own}` : shared });
  }
}

/**
 * Saves that left the guide are in Areas again. A page is not filed while it is one (see `settle`),
 * so one that never was is filed now: where the guide is, or else by what triage made of it.
 */
async function fileAgain(job: Job, deps: PipelineDeps, ids: readonly string[]): Promise<void> {
  const where = await deps.db.select<{ area_id: string }>('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id' });
  for (const id of ids) {
    await fileShown({ ...job, item_id: id }, deps, where.map((link) => link.area_id));
    // One that was deleted with the guide comes back with it (Undo), and is then somewhere.
    await fileGone({ ...job, item_id: id }, deps, where.map((link) => link.area_id));
  }
}

/**
 * How many of the guide's sources are not settled, how many of those the pipeline is reading (one
 * whose file never arrived is not being read, and may never be), and how many it has read.
 */
async function pending(job: Job, deps: PipelineDeps): Promise<{ pending: number; reading: number; read: number }> {
  const sources = await loadSources(job, deps, await sourceIds(job, deps));
  return { pending: sources.filter((source) => !settledStatus(source.status)).length, reading: (await beingRead(job.user_id, deps, sources)).size, read: sources.filter((source) => source.status === 'ready').length };
}

/**
 * Puts the sources' words, the page list and the source line on the guide. A source that is gone,
 * could not be read or never arrived is unlisted and is a save of its own again; one that is still being read
 * stays listed, and is not written from yet (`waiting`). Returns how many sources the guide is
 * written from, and whether they are the pages it had (`changed`: one is new, or one it listed is
 * gone). `again` keeps the article that is there and only replaces what lists the sources; `had`
 * is the pages the guide listed when the job began. `gone`: the guide was deleted, and its pages
 * with it.
 */
async function gather(job: Job, deps: PipelineDeps, again: boolean, had: Had = null, gone = false): Promise<{ sources: number; changed: boolean; waiting: number }> {
  const ids = await sourceIds(job, deps);
  const found = await loadSources(job, deps, ids, gone);
  const sources = found.filter((source) => source.status === 'ready');
  const reading = await beingRead(job.user_id, deps, found);
  const waiting = found.filter((source) => reading.has(source.id));
  const left = ids.filter((id) => !sources.some((source) => source.id === id) && !waiting.some((source) => source.id === id));
  if (left.length > 0) {
    await deps.db.remove('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'combined', child_item_id: left });
    await deps.db.update('items', { id: left, user_id: job.user_id }, { hidden_in_areas: false });
    if (!again) await giveContext(job, deps, left);
    await fileAgain(job, deps, left);
  }
  const changed = sources.some((source) => isNew(source, had)) || (had ?? []).some((id) => !sources.some((source) => source.id === id));
  if (sources.length < MIN_SOURCES) return { sources: sources.length, changed, waiting: waiting.length };

  const profiles = await deps.db.select<{ timezone: string | null }>('profiles', { id: job.user_id }, { columns: 'timezone', limit: 1 });
  const line = combinedSourceLine(sources.map((source) => source.captured_at), profiles[0]?.timezone ?? 'UTC');
  // A source that is a picture is shown as itself; a link by its thumbnail; slides by the first one; the rest by name.
  const pages: Article['pages'] = sources.map((source) => ({
    label: pageLabel(source),
    ...pagePicture(source),
    item_id: source.id,
    // What the person wrote about this one source when they saved it.
    note: source.context_note?.trim() || null,
  }));
  const first = sources.find((source) => isImageType(source.type) && source.original_path);
  const hero = first ? { path: first.original_path, caption: null, focus: first.type === 'screenshot' ? 'top' : 'center' } : null;
  const [guide] = again ? await deps.db.select<{ article: unknown }>('items', { id: job.item_id, user_id: job.user_id }, { columns: 'article', limit: 1 }) : [];
  const kept = guide?.article && typeof guide.article === 'object' ? (guide.article as Record<string, unknown>) : null;
  // The picture at the top is one of the pages. If that page was taken out, it is not shown there any more.
  const top = (kept?.hero as { path?: string | null } | null | undefined)?.path;
  const keptHero = top && !sources.some((source) => source.original_path === top || source.thumb_path === top) ? null : kept?.hero;
  await deps.db.update(
    'items',
    { id: job.item_id, user_id: job.user_id },
    {
      raw_text: combinedRawText(sources.map((source, index) => ({ label: pages[index].label, text: sourceText(source), note: pages[index].note }))),
      source_line: line,
      // The list of pages is what tells `understand` this is a guide. It fills in the rest.
      article: kept ? { ...kept, source_line: line, hero: keptHero ?? hero, pages } : { kicker: null, headline: 'Guide', dek: null, source_line: line, hero, blocks: [], marks: [], pages },
    },
  );
  return { sources: sources.length, changed, waiting: waiting.length };
}

/**
 * The pages a written guide listed when the job began, or null when that cannot be told (a new
 * guide, or one written before pages carried the save they are).
 */
type Had = readonly string[] | null;

/** New to the guide: not one of the pages it had. Where that cannot be told, a save still shown in its Area. */
const isNew = (source: Pick<Source, 'id' | 'hidden_in_areas'>, had: Had) => (had ? !had.includes(source.id) : source.hidden_in_areas !== true);

/** `log`: whether the job has a row of its own in job_log (it has none when a page's own read starts it). */
export async function runCombine(job: Job, getDeps: () => Promise<PipelineDeps>, runner: CombineRunner = inline, options: { log: boolean } = { log: true }): Promise<CombineResult> {
  let result = await combineOnce(job, getDeps, runner, options);
  // A source that was read while the guide was being written is taken in now, not left for later.
  // (A recording does the same for itself, in `runAttach`.)
  for (let pass = 1; result.status === 'ready' && !result.recording && pass <= LATE_PASSES; pass++) {
    const again = named(runner, `late-${pass}-`);
    if (!(await again.step('combine-late', async () => claimLate(job, await getDeps())))) break;
    result = await combineOnce(job, getDeps, again, { log: false });
  }
  return { item_id: result.item_id, status: result.status };
}

async function combineOnce(job: Job, getDeps: () => Promise<PipelineDeps>, runner: CombineRunner, options: { log: boolean }): Promise<CombineResult & { recording?: true }> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owner = { user_id: job.user_id };
  const skipped: CombineResult = { item_id: job.item_id, status: 'skipped' };
  const log = async (deps: PipelineDeps, patch: Record<string, unknown>) => {
    if (options.log) await deps.db.update('job_log', { id: job.job_id }, patch);
  };
  let again = false;
  let had: Had = null;

  /**
   * Removes the guide and puts the offer back as it was. Safe to run twice. `gone`: the guide was
   * deleted already, and can come back (Undo): it then says that it could not be made.
   */
  const undo = (detail: string, gone = false) =>
    stage(gone ? 'combine-deleted' : 'combine-failed', async (deps) => {
      const ids = await sourceIds(job, deps);
      if (gone) await deps.db.update('items', { id: job.item_id, ...owner }, { status: 'failed', error: detail.slice(0, 500), rewriting: false });
      else await deps.db.update('items', { id: job.item_id, ...owner, deleted_at: null }, { deleted_at: deps.now() });
      if (ids.length > 0) {
        await deps.db.update('items', { id: ids, ...owner }, { hidden_in_areas: false });
        await deps.db.update('item_relations', { ...owner, kind: 'combined', status: 'accepted', parent_item_id: ids, child_item_id: ids }, { status: 'proposed' });
        await giveContext(job, deps, ids);
        await fileAgain(job, deps, ids);
      }
      await deps.db.remove('item_relations', { ...owner, parent_item_id: job.item_id });
      await log(deps, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
  /**
   * Adding to a written guide failed: the saves that were being added are unlisted, and the guide
   * is as it was. `gone`: the guide was deleted meanwhile, and its pages with it.
   */
  const undoAdd = (detail: string, gone = false) =>
    stage(gone ? 'combine-deleted' : 'combine-failed', async (deps) => {
      const added = (await loadSources(job, deps, await sourceIds(job, deps), gone)).filter((source) => isNew(source, had)).map((source) => source.id);
      if (added.length > 0) {
        await deps.db.remove('item_relations', { ...owner, parent_item_id: job.item_id, kind: 'combined', child_item_id: added });
        // One saved out of its Area from the start (M14) is shown again, and filed if it never was.
        await deps.db.update('items', { id: added, ...owner }, { hidden_in_areas: false });
        await fileAgain(job, deps, added);
      }
      // The pages, the words and the source line of the sources it had.
      await gather(job, deps, true, had, gone);
      await deps.db.update('items', { id: job.item_id, ...owner }, { rewriting: false });
      await log(deps, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
  const failed = async (detail: string): Promise<CombineResult> => {
    await (again ? undoAdd(detail) : undo(detail));
    return { item_id: job.item_id, status: 'failed' };
  };
  /** The guide was deleted before it was written: nothing is left locked or hidden behind it. */
  const deleted = async (): Promise<CombineResult> => {
    await (again ? undoAdd(DELETED_MEANWHILE, true) : undo(DELETED_MEANWHILE, true));
    return skipped;
  };
  const done = (name: string) =>
    stage(name, async (deps) => {
      // Only what the guide was written from: a page still being read is where it was until it is taken in.
      const pages = (await loadSources(job, deps, await sourceIds(job, deps), true)).filter((source) => source.status === 'ready').map((source) => source.id);
      // A new guide: ready first, hidden second, so there is no moment when neither the guide nor
      // its sources are listed. One that was added to is listed already: its new page leaves the
      // Area first, so that "no longer being written" means all of it is done (M14).
      if (again && pages.length > 0) await deps.db.update('items', { id: pages, ...owner }, { hidden_in_areas: true });
      await deps.db.update('items', { id: job.item_id, ...owner }, { status: 'ready', error: null, ...(again ? { rewriting: false } : {}) });
      if (!again && pages.length > 0) await deps.db.update('items', { id: pages, ...owner }, { hidden_in_areas: true });
      await log(deps, { status: 'done', finished_at: deps.now() });
    });

  try {
    const start = await stage('combine-start', async (deps) => {
      const [guide] = await deps.db.select<{ type: string; status: string; rewriting: boolean | null; deleted_at: string | null; article: { pages?: Article['pages'] } | null }>('items', { id: job.item_id, ...owner }, { columns: 'type,status,rewriting,deleted_at,article', limit: 1 });
      // Gone for good, or written already by an earlier delivery of this job and not being added to.
      if (!guide || (guide.status === 'ready' && guide.rewriting !== true)) return null;
      // A recording that something was added to stays a recording. One not read yet takes its attachments in when it is.
      if (guide.type === 'recording') return guide.status === 'ready' ? { recording: true as const } : null;
      // One that failed has given its sources back already (a second delivery after it was deleted).
      if (guide.status === 'failed') return null;
      if (guide.deleted_at === null) await log(deps, { status: 'running' });
      const listed = guide.article?.pages ?? [];
      return { again: guide.status === 'ready', had: guide.status === 'ready' && listed.length > 0 && listed.every((page) => page.item_id) ? listed.map((page) => page.item_id!) : null, deleted: guide.deleted_at !== null };
    });
    if (start === null) return skipped;
    if ('recording' in start) return { ...(await runAttach(job, getDeps, runner, options)), recording: true };
    again = start.again;
    had = start.had;
    if (start.deleted) return await deleted();

    // Photos combined as they are saved may still be on their way through the pipeline.
    let state = { pending: 0, reading: 0, read: 0 };
    for (let round = 0; round < COMBINE_WAIT_ROUNDS; round++) {
      state = await stage(`combine-pending-${round}`, (deps) => pending(job, deps));
      if (state.pending === 0 || !runner.wait) break;
      await runner.wait(`combine-wait-${round}`, COMBINE_WAIT_SECONDS);
    }
    // A new guide cannot be written from one source. While the other is still being read (a long
    // recording, a large set of slides), it is waited for a good while longer.
    for (let round = 0; !again && runner.wait && state.reading > 0 && state.read < MIN_SOURCES && round < COMBINE_LONG_WAIT_ROUNDS; round++) {
      await runner.wait(`combine-long-wait-${round}`, COMBINE_LONG_WAIT_SECONDS);
      state = await stage(`combine-long-pending-${round}`, (deps) => pending(job, deps));
    }

    const gathered = await stage('combine-gather', (deps) => gather(job, deps, again, had));
    if (gathered.sources < MIN_SOURCES) return await failed('fewer than two sources are left');
    if (again && !gathered.changed) {
      // Nothing to write yet, and something still being read: it is taken in when it has been.
      if (gathered.waiting === 0) return await failed('nothing new could be added');
      await done('combine-waiting');
      return { item_id: job.item_id, status: 'ready' };
    }

    const understood = await stage('combine-understand', (deps) => understand(job, deps, again ? { again: true } : {}));
    if ('skipped' in understood) return await deleted();
    if ('failed' in understood) return await failed(understood.failed);
    const embedded = await stage('combine-embed', (deps) => embed(job, deps, again ? { quiet: true } : {}));
    if ('skipped' in embedded) {
      // Deleted after it was written: if it comes back it is the guide that was written. Only search is behind.
      await done('combine-done-deleted');
      return skipped;
    }
    if ('failed' in embedded) return await failed(embedded.failed);

    await done('combine-done');

    // The guide is written. Filing one whose sources were filed nowhere, and telling its Areas
    // what they now hold, cannot take it back.
    try {
      if (!again) {
        const first = await stage('combine-settle', (deps) => settle(job, deps, understood, false));
        if (first.wait_seconds > 0) {
          await runner.wait?.('combine-settle-wait', first.wait_seconds);
          await stage('combine-settle-late', (deps) => settle(job, deps, understood, true));
        }
      }
      await stage('area-summary', (deps) => areaSummaries(job, deps));
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    return failed(error instanceof Error ? error.message : 'unknown error');
  }
}
