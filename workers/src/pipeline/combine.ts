// The `combine` job (PRD 10.4): the person accepted an offer to combine saves, and `capture`
// made an empty guide that lists them. This writes the guide from their words: one article,
// every source kept as a page under Original. The sources stay in their Areas until the guide
// is ready, and only then step back into Files. If the guide cannot be written, it is removed
// and the offer is put back, so nothing is lost and nothing is left half done.
//
// item_id is the guide. Its sources are the saves it is the parent of in item_relations.
import { BUCKET_DERIVED, BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { isImageType, type ItemType } from '@scribe/shared/items';
import { combinedRawText, combinedSourceLine, pageLabel } from '@scribe/shared/relate';
import type { Article } from '@scribe/shared/understand';

import type { Runner } from './run';
import { embed, type Job, loadItem, understand } from './stages';
import type { PipelineDeps } from './types';

export type CombineResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

type Source = { id: string; type: ItemType; title: string | null; raw_text: string | null; original_path: string | null; original_mime: string | null; thumb_path: string | null; captured_at: string };

const inline: Pick<Runner, 'step'> = { step: (_name, run) => run() };
const MIN_SOURCES = 2;

/** The ids of the saves a guide lists, whether or not they still exist. */
async function sourceIds(job: Job, deps: PipelineDeps): Promise<string[]> {
  const rows = await deps.db.select<{ child_item_id: string }>('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'combined' }, { columns: 'child_item_id' });
  return rows.map((row) => row.child_item_id);
}

/** Puts the sources' words, the page list and the source line on the guide. Returns how many sources there are. */
async function gather(job: Job, deps: PipelineDeps): Promise<number> {
  const ids = await sourceIds(job, deps);
  if (ids.length < MIN_SOURCES) return ids.length;
  const sources = (
    await deps.db.select<Source>('items', { id: ids, user_id: job.user_id, deleted_at: null }, { columns: 'id,type,title,raw_text,original_path,original_mime,thumb_path,captured_at' })
  ).sort((a, b) => a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id));
  if (sources.length < MIN_SOURCES) return sources.length;

  const profiles = await deps.db.select<{ timezone: string | null }>('profiles', { id: job.user_id }, { columns: 'timezone', limit: 1 });
  const line = combinedSourceLine(sources.map((source) => source.captured_at), profiles[0]?.timezone ?? 'UTC');
  // A source that is a picture is shown as itself; a link is shown by its thumbnail; the rest by name.
  const pages: Article['pages'] = sources.map((source) => {
    const picture = isImageType(source.type) && source.original_path;
    return {
      label: pageLabel(source),
      path: picture ? source.original_path : source.thumb_path,
      bucket: picture ? BUCKET_ORIGINALS : source.thumb_path ? BUCKET_DERIVED : null,
      item_id: source.id,
    };
  });
  const first = sources.find((source) => isImageType(source.type) && source.original_path);
  await deps.db.update(
    'items',
    { id: job.item_id, user_id: job.user_id },
    {
      raw_text: combinedRawText(sources.map((source, index) => ({ label: pages[index].label, text: source.raw_text }))),
      source_line: line,
      // The list of pages is what tells `understand` this is a guide. It fills in the rest.
      article: { kicker: null, headline: 'Guide', dek: null, source_line: line, hero: first ? { path: first.original_path, caption: null, focus: first.type === 'screenshot' ? 'top' : 'center' } : null, blocks: [], marks: [], pages },
    },
  );
  return sources.length;
}

export async function runCombine(job: Job, getDeps: () => Promise<PipelineDeps>, runner: Pick<Runner, 'step' | 'isStageFailure'> = inline): Promise<CombineResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owner = { user_id: job.user_id };
  const skipped: CombineResult = { item_id: job.item_id, status: 'skipped' };

  /** Removes the guide and puts the offer back as it was. Safe to run twice. */
  const undo = (detail: string) =>
    stage('combine-failed', async (deps) => {
      const ids = await sourceIds(job, deps);
      await deps.db.update('items', { id: job.item_id, ...owner, deleted_at: null }, { deleted_at: deps.now() });
      if (ids.length > 0) {
        await deps.db.update('items', { id: ids, ...owner }, { hidden_in_areas: false });
        await deps.db.update('item_relations', { ...owner, kind: 'combined', status: 'accepted', parent_item_id: ids, child_item_id: ids }, { status: 'proposed' });
      }
      await deps.db.remove('item_relations', { ...owner, parent_item_id: job.item_id });
      await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
  const failed = async (detail: string): Promise<CombineResult> => {
    await undo(detail);
    return { item_id: job.item_id, status: 'failed' };
  };

  try {
    const sources = await stage('combine-start', async (deps) => {
      const guide = await loadItem(job, deps);
      // Gone, or written already by an earlier delivery of this job.
      if (!guide || guide.status === 'ready') return null;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      return gather(job, deps);
    });
    if (sources === null) return skipped;
    if (sources < MIN_SOURCES) return await failed('fewer than two sources are left');

    const understood = await stage('combine-understand', (deps) => understand(job, deps));
    if ('skipped' in understood) return skipped;
    if ('failed' in understood) return await failed(understood.failed);
    const embedded = await stage('combine-embed', (deps) => embed(job, deps));
    if ('skipped' in embedded) return skipped;
    if ('failed' in embedded) return await failed(embedded.failed);

    await stage('combine-done', async (deps) => {
      // Ready first, hidden second: there is no moment when neither the guide nor its sources are listed.
      await deps.db.update('items', { id: job.item_id, ...owner }, { status: 'ready', error: null });
      await deps.db.update('items', { id: await sourceIds(job, deps), ...owner }, { hidden_in_areas: true });
      await deps.db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: deps.now() });
    });
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    return failed(error instanceof Error ? error.message : 'unknown error');
  }
}
