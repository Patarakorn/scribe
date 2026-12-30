// Runs the stages of an ingest job in order (the last one, relate, only proposes).
// How a stage is run is the caller's choice: the durable function
// wraps each one in a checkpointed step and waits with a durable timer; the local worker and
// the tests run them inline.
import { alert } from './alert';
import { areaSummaries } from './area-summary';
import { attachLate, releaseAttached, runAttach } from './attach';
import { runCombine } from './combine';
import { firstCovers } from './cover';
import { deckFallback, deckFinish, deckNotes, deckRender, notesRounds, renderRounds } from './deck';
import { leavePages, named, pageLate } from './pages';
import { relate } from './relate';
import { refileByNote } from './rewrite';
import { embed, extract, extractPoll, fail, FAILED, finish, type Job, leaveDeleted, settle, SETTLE_AFTER_SECONDS, type StageResult, understand } from './stages';
import type { PipelineDeps } from './types';

export { SETTLE_AFTER_SECONDS };
export type { Job };

export type Runner = {
  step<T>(name: string, run: () => Promise<T>): Promise<T>;
  wait(name: string, seconds: number): Promise<void>;
  /** True for the error a stage ends with once its retries are spent. Anything else is rethrown. */
  isStageFailure?(error: unknown): boolean;
};

export type PipelineResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

const inline: Runner = {
  step: (_name, run) => run(),
  wait: (_name, seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
};

class Stop extends Error {
  constructor(readonly outcome: { skipped: true } | { failed: string }) {
    super('pipeline stopped');
  }
}

/** Unwraps a stage result, or stops the pipeline for a skipped or failed save. */
function passed<T>(result: StageResult<T>): { ok: true } & T {
  if ('ok' in result) return result;
  throw new Stop(result);
}

export async function runPipeline(job: Job, getDeps: () => Promise<PipelineDeps>, runner: Runner = inline): Promise<PipelineResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));

  try {
    let read = passed(await stage('extract', (deps) => extract(job, deps)));
    // A link whose transcript is still being made: wait with a timer, then ask again. The link
    // reader gives up after its own limit, so this loop ends.
    for (let round = 0; read.pending; round++) {
      const pending = read.pending;
      await runner.wait(`extract-wait-${round}`, pending.wait_seconds);
      read = passed(await stage(`extract-poll-${round}`, (deps) => extractPoll(job, deps, pending)));
    }
    let understood = passed(await stage('understand', (deps) => understand(job, deps)));
    // A PDF of slides: its pages are drawn and their notes written before the save is ready.
    // If that cannot be done the save is still good: it opens as its article.
    if (understood.deck_pages > 0) {
      const pages = understood.deck_pages;
      try {
        for (let round = 0; round < renderRounds(pages); round++) passed(await stage(`deck-render-${round}`, (deps) => deckRender(job, deps, round)));
        for (let round = 0; round < notesRounds(pages); round++) passed(await stage(`deck-notes-${round}`, (deps) => deckNotes(job, deps, round)));
        passed(await stage('deck-finish', (deps) => deckFinish(job, deps)));
      } catch (error) {
        // A save that was removed meanwhile stops here; anything the runtime must handle itself goes up.
        if (error instanceof Stop ? 'skipped' in error.outcome : runner.isStageFailure && !runner.isStageFailure(error)) throw error;
        await stage('deck-fallback', (deps) => deckFallback(job, deps, pages));
      }
    }
    passed(await stage('embed', (deps) => embed(job, deps)));
    const finished = passed(await stage('finish', (deps) => finish(job, deps, understood.context, understood.unsettled)));
    if (finished.reread) {
      // A context note was added while the save was being read, or the person moved the save
      // away meanwhile. Read it once more, with the note and told where it is. No read follows
      // this one, so it settles the suggestion either way.
      understood = passed(await stage('understand-again', (deps) => understand(job, deps, { again: true, last: true })));
      passed(await stage('finish-again', (deps) => finish(job, deps, null)));
    }
    // A note that arrived after triage had filed the save, and before this read ended, files it
    // the way a note sent with the save does (M13).
    await stage('refile', (deps) => refileByNote(job, deps, understood));

    const first = await stage('settle', (deps) => settle(job, deps, understood, false));
    if (first.wait_seconds > 0) {
      await runner.wait('settle-wait', first.wait_seconds);
      await stage('settle-late', (deps) => settle(job, deps, understood, true));
    }
    // The save is ready and filed. Telling the person's phones about a suggested reminder is a
    // bonus, as is everything after it: nothing here can fail the save.
    try {
      await stage('alert', (deps) => alert(job, deps));
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    try {
      await stage('cover', (deps) => firstCovers(job, deps));
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    // The same goes for looking at what it could be combined with or linked to.
    try {
      await stage('relate', (deps) => relate(job, deps));
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    // And for telling each Area it landed in what it now holds (M13).
    try {
      await stage('area-summary', (deps) => areaSummaries(job, deps));
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    // A recording that was given attachments while it ran (M14): what was still being read when
    // its own read ended is taken in now. The recording is ready either way.
    try {
      if (await stage('attach-late', (deps) => attachLate(job, deps))) await runAttach(job, getDeps, runner, { log: false });
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    // A save that was added to another before it had been read (M14): that save was written
    // without it, and is written again now that this one can be read.
    try {
      const late = await stage('page-late', (deps) => pageLate(job, deps));
      if (late) await runCombine({ ...job, item_id: late }, getDeps, named(runner, 'page-'), { log: false });
    } catch (error) {
      if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    }
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (error instanceof Stop) {
      if ('skipped' in error.outcome) {
        // Deleted before or while it was read. If it comes back (Undo), it says it could not be read.
        await stage('deleted', (deps) => leaveDeleted(job, deps));
        return { item_id: job.item_id, status: 'skipped' };
      }
      const { failed } = error.outcome;
      await stage('fail', (deps) => fail(job, deps, failed, failed));
      await stage('fail-attached', (deps) => releaseAttached(job, deps));
      // One that could not be read is no page of anything: it is a save of its own, where it can be tried again.
      await stage('fail-page', (deps) => leavePages(job, deps));
      return { item_id: job.item_id, status: 'failed' };
    }
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    const detail = error instanceof Error ? error.message : 'unknown error';
    await stage('fail', (deps) => fail(job, deps, FAILED, detail));
    await stage('fail-attached', (deps) => releaseAttached(job, deps));
    await stage('fail-page', (deps) => leavePages(job, deps));
    return { item_id: job.item_id, status: 'failed' };
  }
}
