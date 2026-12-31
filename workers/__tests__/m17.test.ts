// M17 in the worker: the language chosen in Profile reaches every model call that writes words
// the person reads, and the real model is told it in its instructions.
import { languageRule } from '@scribe/shared/language';
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { createOpenAiAi } from '../src/pipeline/ai-openai';
import { areaSummaries } from '../src/pipeline/area-summary';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-31T16:00:00.000Z';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66af01';
const FUN: Row = { id: 'a0000003-0000-4000-8000-000000000000', user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', sort: 1, summary: null, summary_edited: false, deleted_at: null };

const note = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'note',
  status: 'queued',
  error: null,
  raw_text: 'Hot pot at mine on Saturday at 7. Buy tofu, napa cabbage and enoki.',
  context_note: null,
  rewriting: false,
  hidden_in_areas: false,
  title: null,
  title_edited: false,
  dek: null,
  article: null,
  view: null,
  view_data: null,
  source_line: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  thumb_path: null,
  source_url: null,
  triage: null,
  captured_at: NOW,
  created_at: NOW,
  deleted_at: null,
  ...over,
});

function setup(settings: Row, ai: Partial<Ai> = {}, items: Row[] = [note()]) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings }],
    areas: [FUN],
    goals: [],
    items,
    item_areas: [{ item_id: ITEM, area_id: FUN.id, user_id: USER, assigned_by: 'ai' }],
    item_relations: [],
    item_chunks: [],
    actionables: [],
    places: [],
    item_goals: [],
    reminders: [],
    reminder_areas: [],
    memory_facts: [],
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
  });
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  return { store, deps };
}
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };

describe('the language chosen in Profile', () => {
  it('reaches the read of a save', async () => {
    const base = createFakeAi();
    let told: unknown = 'not asked';
    const t = setup({ language: 'th' }, { understand: async (input) => ((told = (input as { language?: unknown }).language), base.understand(input)) });
    await runPipeline(job, async () => t.deps, runner);
    expect(told).toBe('th');
  });

  it('is the source’s own when none was chosen', async () => {
    const base = createFakeAi();
    let told: unknown = 'not asked';
    const t = setup({ suggestions_on: true }, { understand: async (input) => ((told = (input as { language?: unknown }).language), base.understand(input)) });
    await runPipeline(job, async () => t.deps, runner);
    expect(told).toBe('auto');
  });

  it('reaches what an Area is said to hold', async () => {
    const base = createFakeAi();
    let told: unknown = 'not asked';
    const t = setup({ language: 'ja' }, { summarizeArea: async (input) => ((told = (input as { language?: unknown }).language), base.summarizeArea(input)) }, [note({ status: 'ready', title: 'Hot pot night' })]);
    await areaSummaries(job, t.deps);
    expect(told).toBe('ja');
  });
});

describe('the real model', () => {
  const answer = (json: unknown) =>
    new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(json) }] }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });

  it('is told the language in its instructions', async () => {
    const sent: string[] = [];
    const fetchSpy = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return answer({ summary: 'x' });
    }) as unknown as typeof fetch;
    const ai = createOpenAiAi('sk-test', fetchSpy);
    await ai.summarizeArea({ area: { name: 'Fun', emoji: '🎈' }, summary: null, save: { title: 'Hot pot', dek: null }, language: 'th' });
    await ai.triage({ type: 'recording', text: 'Hot pot', areas: [], goals: [], today: '2026-12-31', language: 'th' });
    await ai.chapter({ text: '[0:00] hello', title: null, part: 1, parts: 1, max: 2, language: 'th' });
    for (const body of sent) expect(JSON.parse(body).input[0].content).toContain(languageRule('th'));
  });
});
