// The ingest job inside the durable function: each stage is a checkpointed step, and nothing a
// person saved (or any key) is written into the execution history.
import { LocalDurableTestRunner } from '@aws/durable-execution-sdk-js-testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createIngestHandler } from '../src/ingest';
import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import type { MediaResolver, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const FUN = 'a0000003-0000-4000-8000-000000000000';
const config = { supabaseUrl: 'https://example.supabase.co', serviceKey: 'sb_secret_test_key_never_checkpointed' };
const ingest = { v: 1, kind: 'ingest', job_id: JOB, item_id: ITEM, user_id: USER };

function setup(over: Row = {}, itemAreas: Row[] = [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }], links: MediaResolver = createFakeResolver()) {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: [{ id: FUN, user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', deleted_at: null }],
      items: [
        {
          id: ITEM,
          user_id: USER,
          type: 'screenshot',
          status: 'queued',
          raw_text: null,
          context_note: null,
          title: null,
          title_edited: false,
          original_path: `${USER}/${ITEM}/original.jpg`,
          original_mime: 'image/jpeg',
          original_width: 900,
          original_height: 1948,
          triage: null,
          captured_at: '2026-12-24T15:00:00.000Z',
          created_at: '2026-12-24T15:00:00.000Z',
          deleted_at: null,
          ...over,
        },
      ],
      item_areas: itemAreas,
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
    },
    { [`originals/${USER}/${ITEM}/original.jpg`]: new Uint8Array([1, 2, 3]) },
  );
  const deps: PipelineDeps = { db: store.db, ai: createFakeAi(), links, now: () => '2026-12-24T15:00:05.000Z' };
  const loadPipeline = vi.fn(async () => deps);
  const loadConfig = vi.fn(async () => config);
  const handler = createIngestHandler({ loadConfig, loadPipeline, fetch: vi.fn(), now: () => '2026-12-24T15:00:05.000Z' });
  return { store, handler, loadPipeline, loadConfig };
}

beforeAll(() => LocalDurableTestRunner.setupTestEnvironment({ skipTime: true }));
afterAll(() => LocalDurableTestRunner.teardownTestEnvironment());

describe('ingest job in the durable function', () => {
  it('runs each stage as its own step and finishes ready', async () => {
    const t = setup();
    const runner = new LocalDurableTestRunner({ handlerFunction: t.handler });
    const execution = await runner.run({ payload: ingest });

    expect(execution.getStatus()).toBe('SUCCEEDED');
    expect(execution.getResult()).toEqual({ job_id: JOB, item_id: ITEM, status: 'ready' });
    for (const name of ['extract', 'understand', 'embed', 'finish', 'settle']) {
      expect(runner.getOperation(name).getStatus(), name).toBe('SUCCEEDED');
    }
    expect(t.store.table('items')[0].status).toBe('ready');
  });

  it('keeps what was saved, and every key, out of the execution history', async () => {
    const t = setup();
    const runner = new LocalDurableTestRunner({ handlerFunction: t.handler });
    const execution = await runner.run({ payload: ingest });
    const history = JSON.stringify(execution.getHistoryEvents()) + JSON.stringify(execution.getResult());
    expect(t.store.table('items')[0].raw_text).toContain('Napa cabbage');
    expect(history).not.toContain('Napa cabbage');
    expect(history).not.toContain('Hot pot night groceries');
    expect(history).not.toContain(config.serviceKey);
  });

  it('ends cleanly with the save marked failed when a stage cannot finish', async () => {
    const t = setup({ original_width: 1000, original_height: 2000 });
    const execution = await new LocalDurableTestRunner({ handlerFunction: t.handler }).run({ payload: ingest });
    expect(execution.getStatus()).toBe('SUCCEEDED');
    expect(execution.getResult()).toEqual({ job_id: JOB, item_id: ITEM, status: 'failed' });
    expect(t.store.table('items')[0]).toMatchObject({ status: 'failed', error: 'Something went wrong while reading this.' });
  });

  it('waits out the review card before filing a save nobody placed', async () => {
    const t = setup({}, []);
    const runner = new LocalDurableTestRunner({ handlerFunction: t.handler });
    const execution = await runner.run({ payload: ingest });
    expect(execution.getStatus()).toBe('SUCCEEDED');
    expect(runner.getOperation('settle-wait').getStatus()).toBe('SUCCEEDED');
    expect(runner.getOperation('settle-late').getStatus()).toBe('SUCCEEDED');
    expect(t.store.table('item_areas')).toEqual([{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }]);
  });

  it('waits for a link’s transcript with a durable timer, and keeps what was read out of the history', async () => {
    const fake = createFakeResolver();
    const link = { url: 'https://www.youtube.com/watch?v=t00lperm123', host: 'youtube.com', platform: 'youtube' as const, type: 'video' as const, videoId: 't00lperm123' };
    const whole = await fake.read(link);
    const links: MediaResolver = {
      read: async () => ({ status: 'waiting', media: { ...whole.media, segments: null }, pending: { kind: 'transcript', job_id: 'supadata-job-9', polls: 0, wait_seconds: 5 } }),
      resume: async (_link, _pending, known) => ({ status: 'done', media: { ...known, segments: whole.media.segments, basis: 'transcript', credits: 0 } }),
      picture: async () => null,
    };
    const t = setup({ type: 'video', original_path: null, original_mime: null, source_url: link.url, source_platform: 'youtube' }, undefined, links);
    const runner = new LocalDurableTestRunner({ handlerFunction: t.handler });
    const execution = await runner.run({ payload: ingest });

    expect(execution.getResult()).toEqual({ job_id: JOB, item_id: ITEM, status: 'ready' });
    for (const name of ['extract', 'extract-wait-0', 'extract-poll-0', 'understand']) expect(runner.getOperation(name).getStatus(), name).toBe('SUCCEEDED');
    const history = JSON.stringify(execution.getHistoryEvents()) + JSON.stringify(execution.getResult());
    expect(String(t.store.table('items')[0].raw_text)).toContain('Here is the loop.');
    expect(history).not.toContain('Here is the loop');
    expect(history).not.toContain('What an agent harness actually does');
    expect(history).not.toContain(config.serviceKey);
    // The reader's job id is how the wait finds its way back: it is an opaque id, not a secret.
    expect(history).toContain('supadata-job-9');
  });

  it('rejects an ingest job that names no owner, before loading anything', async () => {
    const t = setup();
    const execution = await new LocalDurableTestRunner({ handlerFunction: t.handler }).run({ payload: { v: 1, kind: 'ingest', job_id: JOB, item_id: ITEM } });
    expect(execution.getStatus()).toBe('FAILED');
    expect(t.loadPipeline).not.toHaveBeenCalled();
  });
});
