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
// item_id is the guide. Its sources are the saves it is the parent of in item_relations.
import { isImageType, type ItemType } from '@scribe/shared/items';
import { pagePicture, sourceText } from '@scribe/shared/mixed';
import { combinedRawText, combinedSourceLine, pageLabel } from '@scribe/shared/relate';
import type { Article } from '@scribe/shared/understand';

import { areaSummaries } from './area-summary';
import { COMBINE_WAIT_ROUNDS, COMBINE_WAIT_SECONDS, runAttach } from './attach';
import type { Runner } from './run';
import { embed, fileShown, type Job, loadItem, settle, understand } from './stages';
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

export { COMBINE_WAIT_ROUNDS, COMBINE_WAIT_SECONDS };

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

async function loadSources(job: Job, deps: PipelineDeps, ids: readonly string[]): Promise<Source[]> {
  if (ids.length === 0) return [];
  return (await deps.db.select<Source>('items', { id: [...ids], user_id: job.user_id, deleted_at: null }, { columns: SOURCE_COLUMNS })).sort((a, b) => a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id));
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
  for (const id of ids) await fileShown({ ...job, item_id: id }, deps, where.map((link) => link.area_id));
}

/** How many of the guide's sources the pipeline is still reading. */
async function pending(job: Job, deps: PipelineDeps): Promise<number> {
  return (await loadSources(job, deps, await sourceIds(job, deps))).filter((source) => !settledStatus(source.status)).length;
}

/**
 * Puts the sources' words, the page list and the source line on the guide. A source that is gone,
 * could not be read or never arrived is unlisted and is a save of its own again. Returns how many
 * sources the guide is written from, and whether they are the pages it had (`changed`: one is
 * new, or one it listed is gone). `again` keeps the article that is there and only replaces what
 * lists the sources; `had` is the pages the guide listed when the job began.
 */
async function gather(job: Job, deps: PipelineDeps, again: boolean, had: Had = null): Promise<{ sources: number; changed: boolean }> {
  const ids = await sourceIds(job, deps);
  const found = await loadSources(job, deps, ids);
  const sources = found.filter((source) => source.status === 'ready');
  const left = ids.filter((id) => !sources.some((source) => source.id === id));
  if (left.length > 0) {
    await deps.db.remove('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'combined', child_item_id: left });
    await deps.db.update('items', { id: left, user_id: job.user_id }, { hidden_in_areas: false });
    if (!again) await giveContext(job, deps, left);
    await fileAgain(job, deps, left);
  }
  const changed = sources.some((source) => isNew(source, had)) || (had ?? []).some((id) => !sources.some((source) => source.id === id));
  if (sources.length < MIN_SOURCES) return { sources: sources.length, changed };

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
  const guide = again ? await loadItem(job, deps) : null;
  const kept = guide?.article && typeof guide.article === 'object' ? (guide.article as Record<string, unknown>) : null;
  await deps.db.update(
    'items',
    { id: job.item_id, user_id: job.user_id },
    {
      raw_text: combinedRawText(sources.map((source, index) => ({ label: pages[index].label, text: sourceText(source), note: pages[index].note }))),
      source_line: line,
      // The list of pages is what tells `understand` this is a guide. It fills in the rest.
      article: kept ? { ...kept, source_line: line, hero: kept.hero ?? hero, pages } : { kicker: null, headline: 'Guide', dek: null, source_line: line, hero, blocks: [], marks: [], pages },
    },
  );
  return { sources: sources.length, changed };
}

/**
 * The pages a written guide listed when the job began, or null when that cannot be told (a new
 * guide, or one written before pages carried the save they are).
 */
type Had = readonly string[] | null;

/** New to the guide: not one of the pages it had. Where that cannot be told, a save still shown in its Area. */
const isNew = (source: Pick<Source, 'id' | 'hidden_in_areas'>, had: Had) => (had ? !had.includes(source.id) : source.hidden_in_areas !== true);

export async function runCombine(job: Job, getDeps: () => Promise<PipelineDeps>, runner: CombineRunner = inline): Promise<CombineResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owner = { user_id: job.user_id };
  const skipped: CombineResult = { item_id: job.item_id, status: 'skipped' };
  let again = false;
  let had: Had = null;

  /** Removes the guide and puts the offer back as it was. Safe to run twice. */
  const undo = (detail: string) =>
    stage('combine-failed', async (deps) => {
      const ids = await sourceIds(job, deps);
      await deps.db.update('items', { id: job.item_id, ...owner, deleted_at: null }, { deleted_at: deps.now() });
      if (ids.length > 0) {
        await deps.db.update('items', { id: ids, ...owner }, { hidden_in_areas: false });
        await deps.db.update('item_relations', { ...owner, kind: 'combined', status: 'accepted', parent_item_id: ids, child_item_id: ids }, { status: 'proposed' });
        await giveContext(job, deps, ids);
        await fileAgain(job, deps, ids);
      }
      await deps.db.remove('item_relations', { ...owner, parent_item_id: job.item_id });
      await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
  /** Adding to a written guide failed: the saves that were being added are unlisted, and the guide is as it was. */
  const undoAdd = (detail: string) =>
    stage('combine-failed', async (deps) => {
      const added = (await loadSources(job, deps, await sourceIds(job, deps))).filter((source) => isNew(source, had)).map((source) => source.id);
      if (added.length > 0) {
        await deps.db.remove('item_relations', { ...owner, parent_item_id: job.item_id, kind: 'combined', child_item_id: added });
        // One saved out of its Area from the start (M14) is shown again, and filed if it never was.
        await deps.db.update('items', { id: added, ...owner }, { hidden_in_areas: false });
        await fileAgain(job, deps, added);
      }
      // The pages, the words and the source line of the sources it had.
      await gather(job, deps, true, had);
      await deps.db.update('items', { id: job.item_id, ...owner }, { rewriting: false });
      await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
  const failed = async (detail: string): Promise<CombineResult> => {
    await (again ? undoAdd(detail) : undo(detail));
    return { item_id: job.item_id, status: 'failed' };
  };

  try {
    const start = await stage('combine-start', async (deps) => {
      const [guide] = await deps.db.select<{ type: string; status: string; rewriting: boolean | null; article: { pages?: Article['pages'] } | null }>('items', { id: job.item_id, ...owner, deleted_at: null }, { columns: 'type,status,rewriting,article', limit: 1 });
      // Gone, or written already by an earlier delivery of this job and not being added to.
      if (!guide || (guide.status === 'ready' && guide.rewriting !== true)) return null;
      // A recording that something was added to stays a recording. One not read yet takes its attachments in when it is.
      if (guide.type === 'recording') return guide.status === 'ready' ? { recording: true as const } : null;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      const listed = guide.article?.pages ?? [];
      return { again: guide.status === 'ready', had: guide.status === 'ready' && listed.length > 0 && listed.every((page) => page.item_id) ? listed.map((page) => page.item_id!) : null };
    });
    if (start === null) return skipped;
    if ('recording' in start) return await runAttach(job, getDeps, runner, { log: true });
    again = start.again;
    had = start.had;

    // Photos combined as they are saved may still be on their way through the pipeline.
    for (let round = 0; round < COMBINE_WAIT_ROUNDS; round++) {
      if ((await stage(`combine-pending-${round}`, (deps) => pending(job, deps))) === 0) break;
      if (!runner.wait) break;
      await runner.wait(`combine-wait-${round}`, COMBINE_WAIT_SECONDS);
    }

    const gathered = await stage('combine-gather', (deps) => gather(job, deps, again, had));
    if (gathered.sources < MIN_SOURCES) return await failed('fewer than two sources are left');
    if (again && !gathered.changed) return await failed('nothing new could be added');

    const understood = await stage('combine-understand', (deps) => understand(job, deps, again ? { again: true } : {}));
    if ('skipped' in understood) return skipped;
    if ('failed' in understood) return await failed(understood.failed);
    const embedded = await stage('combine-embed', (deps) => embed(job, deps, again ? { quiet: true } : {}));
    if ('skipped' in embedded) return skipped;
    if ('failed' in embedded) return await failed(embedded.failed);

    await stage('combine-done', async (deps) => {
      const pages = await sourceIds(job, deps);
      // A new guide: ready first, hidden second, so there is no moment when neither the guide nor
      // its sources are listed. One that was added to is listed already: its new page leaves the
      // Area first, so that "no longer being written" means all of it is done (M14).
      if (again) await deps.db.update('items', { id: pages, ...owner }, { hidden_in_areas: true });
      await deps.db.update('items', { id: job.item_id, ...owner }, { status: 'ready', error: null, ...(again ? { rewriting: false } : {}) });
      if (!again) await deps.db.update('items', { id: pages, ...owner }, { hidden_in_areas: true });
      await deps.db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: deps.now() });
    });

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
