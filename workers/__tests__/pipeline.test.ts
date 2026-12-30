import { EMBEDDING_DIMENSIONS } from '@scribe/shared/models';
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runPipeline, SETTLE_AFTER_SECONDS } from '../src/pipeline/run';
import type { Ai, LinkStep, MediaResolver, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const CREATED = '2026-12-24T15:00:00.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };

const area = (n: number, name: string, emoji: string, over: Row = {}) => ({
  id: `a000000${n}-0000-4000-8000-000000000000`,
  user_id: USER,
  name,
  emoji,
  created_by: 'user',
  sort: n - 1,
  deleted_at: null,
  ...over,
});
const AREAS = [
  area(1, 'School', '🎓'),
  area(2, 'Sports', '🏀'),
  area(3, 'Fun', '🎈'),
  area(4, 'Travel', '✈️'),
  area(5, 'Career', '💼'),
  area(6, 'Building', '🛠️'),
];
const FUN = AREAS[2].id;
const BUILDING = AREAS[5].id;

const item = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'note',
  status: 'queued',
  error: null,
  raw_text: 'Ship the agent permissions feature. Start with read-only tools.',
  context_note: null,
  title: null,
  title_edited: false,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  source_url: null,
  triage: null,
  captured_at: CREATED,
  created_at: CREATED,
  deleted_at: null,
  ...over,
});

const screenshot = (width: number, height: number, over: Row = {}) =>
  item({
    type: 'screenshot',
    raw_text: null,
    original_path: `${USER}/${ITEM}/original.jpg`,
    original_mime: 'image/jpeg',
    original_name: 'Screenshot.jpg',
    original_width: width,
    original_height: height,
    ...over,
  });

function setup(seed: Record<string, Row[]> = {}, options: { now?: string; ai?: Ai; links?: MediaResolver } = {}) {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: AREAS,
      items: [item()],
      item_areas: [{ item_id: ITEM, area_id: BUILDING, user_id: USER, assigned_by: 'ai' }],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
      ...seed,
    },
    { [`originals/${USER}/${ITEM}/original.jpg`]: new Uint8Array([1, 2, 3]) },
  );
  const ai = options.ai ?? createFakeAi();
  const links = options.links ?? createFakeResolver({ samplePicture: async () => new Uint8Array([255, 216, 255, 1]) });
  const deps: PipelineDeps = { db: store.db, ai, links, now: () => options.now ?? '2026-12-24T15:00:30.000Z' };
  const waits: number[] = [];
  const steps: string[] = [];
  const runner = {
    step: <T>(name: string, fn: () => Promise<T>) => {
      steps.push(name);
      return fn();
    },
    wait: async (_name: string, seconds: number) => void waits.push(seconds),
  };
  const run = (which = job) => runPipeline(which, async () => deps, runner);
  const saved = () => store.table('items').find((row) => row.id === ITEM)!;
  return { ...store, ai, links, deps, run, saved, waits, steps };
}

describe('ingest pipeline', () => {
  it('reads a note through to ready, in order', async () => {
    const t = setup();
    const result = await t.run();

    expect(result).toEqual({ item_id: ITEM, status: 'ready' });
    const saved = t.saved();
    expect(saved.status).toBe('ready');
    expect(saved.title).toBe('Ship the agent permissions feature');
    expect(saved.view).toBe('article');
    expect((saved.article as { headline: string }).headline).toBe(saved.title);
    expect(saved.source_line).toBe('From a note you typed, saved Dec 24');
    expect(saved.raw_text).toBe('Ship the agent permissions feature. Start with read-only tools.');

    const statuses = t.log.filter((entry) => entry.op === 'update' && entry.table === 'items' && entry.patch?.status).map((entry) => entry.patch!.status);
    expect(statuses).toEqual(['extracting', 'understanding', 'embedding', 'ready']);

    const chunks = t.table('item_chunks');
    expect(chunks.length).toBe(1);
    expect(chunks[0]).toMatchObject({ item_id: ITEM, user_id: USER, ord: 0 });
    expect(JSON.parse(chunks[0].embedding as string)).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it('logs every stage with its model and marks the job done', async () => {
    const t = setup();
    await t.run();
    const stages = t.table('job_log').filter((row) => row.item_id === ITEM);
    expect(stages.find((row) => row.id === JOB)).toMatchObject({ stage: 'ingest', status: 'done' });
    for (const stage of ['extract', 'understand', 'embed']) {
      const row = stages.find((entry) => entry.stage === stage)!;
      expect(row, stage).toMatchObject({ status: 'done', user_id: USER });
      expect(typeof row.duration_ms).toBe('number');
    }
    expect(stages.find((row) => row.stage === 'understand')!.model).toBeTruthy();
  });

  it('reads the grocery screenshot as a checkable list', async () => {
    const t = setup({ items: [screenshot(900, 1948)], item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }] });
    await t.run();
    const saved = t.saved();
    expect(saved.status).toBe('ready');
    expect(saved.raw_text).toContain('Napa cabbage');
    expect(saved.view).toBe('list');
    expect(saved.title).toBe('Hot pot night groceries');
    const rows = t.table('actionables');
    expect(rows.map((row) => row.ord)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(rows.every((row) => row.user_id === USER && row.item_id === ITEM)).toBe(true);
    // Triage already filed it; the pipeline leaves that alone.
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }]);
  });

  it('writes the same rows when the same save runs twice', async () => {
    const t = setup({ items: [screenshot(900, 1948)], item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }] });
    await t.run();
    const strip = (rows: Row[]) => rows.map(({ id: _id, ...rest }) => rest);
    const snapshot = () => JSON.stringify({ items: t.table('items'), actionables: strip(t.table('actionables')), chunks: strip(t.table('item_chunks')), item_areas: t.table('item_areas'), areas: t.table('areas'), reminders: strip(t.table('reminders')) });
    const first = snapshot();
    t.table('job_log').push({ id: 'job-2', user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' });
    await t.run({ ...job, job_id: 'job-2' });
    expect(snapshot()).toBe(first);
  });

  it('keeps a headline the user has edited', async () => {
    const t = setup({ items: [item({ title: 'My own title', title_edited: true })] });
    await t.run();
    expect(t.saved().title).toBe('My own title');
  });

  it('skips a save that was removed, without reading it', async () => {
    const ai = createFakeAi();
    const understand = vi.spyOn(ai, 'understand');
    const t = setup({ items: [item({ deleted_at: '2026-12-24T15:00:05.000Z' })] }, { ai });
    expect(await t.run()).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(understand).not.toHaveBeenCalled();
    // Since M14's review it is not left "queued": if Undo brings it back, it says it could not be read and offers "Try again".
    expect([t.saved().status, t.saved().deleted_at]).toEqual(['failed', '2026-12-24T15:00:05.000Z']);
    expect(t.table('item_chunks')).toEqual([]);
  });

  it('never touches a save that belongs to someone else', async () => {
    const t = setup({ items: [item({ user_id: OTHER })] });
    expect(await t.run()).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(t.saved().status).toBe('queued');
    // Every read and write of user data names the owner.
    for (const entry of t.log) {
      if (entry.filter && entry.table !== 'job_log' && entry.table !== 'profiles') expect(entry.filter.user_id, `${entry.op} ${entry.table}`).toBe(USER);
    }
  });

  it('marks the save failed with a short reason, then reads it on a retry', async () => {
    const t = setup({ items: [screenshot(1000, 2000)], item_areas: [] });
    const first = await t.run();
    expect(first.status).toBe('failed');
    expect(t.saved()).toMatchObject({ status: 'failed', error: 'Something went wrong while reading this.' });
    const row = t.table('job_log').find((entry) => entry.id === JOB)!;
    expect(row.status).toBe('failed');
    expect(String(row.error)).not.toContain('Office hours');

    // Retry: capture puts the save back in the queue with a new job.
    Object.assign(t.saved(), { status: 'queued', error: null });
    t.table('job_log').push({ id: 'job-2', user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' });
    const second = await t.run({ ...job, job_id: 'job-2' });
    expect(second.status).toBe('ready');
    expect(t.saved().raw_text).toContain('Office hours');
  });

  it('reads a shared AI chat link as a thread', async () => {
    const t = setup({ items: [item({ type: 'chat', raw_text: null, source_url: 'https://chatgpt.com/share/abc-123', source_platform: 'chatgpt' })] });
    expect((await t.run()).status).toBe('ready');
    expect(t.saved().view).toBe('thread');
    expect(String(t.saved().raw_text)).toMatch(/^You: /);
    expect(t.saved().source_line).toBe('From an AI chat, saved Dec 24');
  });

  it('fails when the original file never arrived', async () => {
    const t = setup({ items: [screenshot(900, 1948, { original_path: `${USER}/${ITEM}/missing.jpg` })] });
    expect((await t.run()).status).toBe('failed');
    expect(t.saved().status).toBe('failed');
  });

  it('turns a pasted chat into a thread with its turns', async () => {
    const raw_text = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.';
    const t = setup({ items: [item({ type: 'chat', raw_text })] });
    await t.run();
    expect(t.saved().view).toBe('thread');
    expect((t.saved().view_data as { turns: unknown[] }).turns).toEqual([
      { role: 'user', text: 'How should I scope agent permissions?' },
      { role: 'assistant', text: 'Start with read-only tools.' },
    ]);
  });
});

describe('suggested reminder', () => {
  const groceries = { items: [screenshot(900, 1948)], item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }] };

  it('adds one when triage found none', async () => {
    const t = setup(groceries);
    await t.run();
    expect(t.table('reminders')).toHaveLength(1);
    expect(t.table('reminders')[0]).toMatchObject({ user_id: USER, title: 'Buy groceries', status: 'suggested', created_via: 'suggestion', source_item_id: ITEM });
  });

  it('leaves the one from triage alone, whatever became of it', async () => {
    const t = setup({ ...groceries, reminders: [{ id: 'r1', user_id: USER, source_item_id: ITEM, title: 'Buy groceries', status: 'open' }] });
    await t.run();
    expect(t.table('reminders')).toHaveLength(1);
    expect(t.table('reminders')[0].status).toBe('open');
  });

  it('adds none when suggestions are switched off', async () => {
    const t = setup({ ...groceries, profiles: [{ id: USER, timezone: 'UTC', settings: { suggestions_on: false } }] });
    await t.run();
    expect(t.table('reminders')).toEqual([]);
  });
});

describe('when nothing fits', () => {
  const hotpot = 'Hot pot Saturday: two broths, one mild and one spicy. Borrow a second induction burner.';
  const unfiled = (over: Row = {}) => ({
    items: [item({ raw_text: hotpot, triage: { kind: 'note', areas: [], new_area: { name: 'Hosting', emoji: '🍲' }, reminder: null }, ...over })],
    item_areas: [],
  });

  it('waits for the review card, then creates the proposed Area and files the save there', async () => {
    const t = setup(unfiled(), { now: '2026-12-24T15:00:04.000Z' });
    await t.run();
    expect(t.waits).toEqual([SETTLE_AFTER_SECONDS - 4]);
    const created = t.table('areas').find((row) => row.name === 'Hosting')!;
    // After the six Areas the person has (0 to 5), not among them.
    expect(created).toMatchObject({ user_id: USER, emoji: '🍲', created_by: 'ai', cover_style: 'painting', sort: 6 });
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: created.id, user_id: USER, assigned_by: 'ai' }]);
    expect(t.saved().status).toBe('ready');
  });

  it('does not wait when the save is already old enough', async () => {
    const t = setup(unfiled(), { now: '2026-12-24T15:05:00.000Z' });
    await t.run();
    expect(t.waits).toEqual([]);
    expect(t.table('item_areas')).toHaveLength(1);
  });

  it('never creates an Area whose name nearly repeats an existing one', async () => {
    const t = setup({ ...unfiled(), areas: [...AREAS, area(7, 'hosting', '🍽️')] });
    await t.run();
    expect(t.table('areas')).toHaveLength(7);
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: area(7, '', '').id, user_id: USER, assigned_by: 'ai' }]);
  });

  it('leaves the save where the person put it', async () => {
    const t = setup({ ...unfiled(), item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'user' }] });
    await t.run();
    expect(t.table('areas')).toHaveLength(6);
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'user' }]);
  });

  it('files an unfiled save in the Area the full read points to', async () => {
    const t = setup({ items: [screenshot(900, 1948)], item_areas: [] }, { now: '2026-12-24T15:05:00.000Z' });
    await t.run();
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }]);
    expect(t.table('areas')).toHaveLength(6);
  });

  it('moves the save out of an Area it created when an existing one fits, and removes the empty Area', async () => {
    const auto = area(8, 'Hosting', '🍲', { created_by: 'ai' });
    const t = setup({
      items: [screenshot(900, 1948)],
      areas: [...AREAS, auto],
      item_areas: [{ item_id: ITEM, area_id: auto.id, user_id: USER, assigned_by: 'ai' }],
    });
    await t.run();
    expect(t.table('item_areas')).toEqual([{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }]);
    expect(t.table('areas').find((row) => row.id === auto.id)!.deleted_at).toBe('2026-12-24T15:00:30.000Z');
  });

  it('keeps a created Area that holds other saves', async () => {
    const auto = area(8, 'Hosting', '🍲', { created_by: 'ai' });
    const t = setup({
      items: [screenshot(900, 1948)],
      areas: [...AREAS, auto],
      item_areas: [
        { item_id: ITEM, area_id: auto.id, user_id: USER, assigned_by: 'ai' },
        { item_id: 'another-save', area_id: auto.id, user_id: USER, assigned_by: 'ai' },
      ],
    });
    await t.run();
    expect(t.table('item_areas').find((row) => row.item_id === ITEM)!.area_id).toBe(auto.id);
    expect(t.table('areas').find((row) => row.id === auto.id)!.deleted_at).toBeNull();
  });
});

describe('context note', () => {
  it('reads the save again when the note arrives while it is being read', async () => {
    const ai = createFakeAi();
    const understand = vi.spyOn(ai, 'understand');
    const t = setup({}, { ai });
    const embed = ai.embed.bind(ai);
    ai.embed = async (texts) => {
      t.saved().context_note = 'For the Q1 launch plan';
      return embed(texts);
    };
    await t.run();
    expect(understand).toHaveBeenCalledTimes(2);
    expect(understand.mock.calls[1][0].contextNote).toBe('For the Q1 launch plan');
    expect(t.saved().status).toBe('ready');
  });

  it('reads it once when the note does not change', async () => {
    const ai = createFakeAi();
    const understand = vi.spyOn(ai, 'understand');
    const t = setup({ items: [item({ context_note: 'For the Q1 launch plan' })] }, { ai });
    await t.run();
    expect(understand).toHaveBeenCalledTimes(1);
  });
});

// ------------------------------------------------------------------ M5: links

const linkItem = (type: string, url: string, platform: string, over: Row = {}) =>
  item({ type, raw_text: null, source_url: url, source_platform: platform, source_author: null, duration_seconds: null, thumb_path: null, ...over });
const YOUTUBE = 'https://www.youtube.com/watch?v=t00lperm123';
const REEL = 'https://www.instagram.com/reel/C8onigiri/';

describe('links', () => {
  it('reads a long video into a transcript with chapters, timed for search', async () => {
    const t = setup({ items: [linkItem('video', YOUTUBE, 'youtube')] });
    expect(await t.run()).toEqual({ item_id: ITEM, status: 'ready' });
    const saved = t.saved();
    expect(saved).toMatchObject({
      status: 'ready',
      view: 'transcript',
      title: 'What an agent harness actually does',
      source_author: 'Agent Lab',
      duration_seconds: 848,
      thumb_path: `${USER}/${ITEM}/thumb.jpg`,
      source_line: 'From a YouTube video by Agent Lab, saved Dec 24',
    });
    expect((saved.view_data as { chapters: unknown[] }).chapters).toHaveLength(5);
    expect(String(saved.raw_text)).toContain('Transcript:\n[0:00] Thanks for coming.');
    expect(String(saved.raw_text)).not.toContain('[[');
    expect((saved.article as { source_line: string; marks: unknown[] }).source_line).toBe(saved.source_line);
    expect((saved.article as { marks: unknown[] }).marks.length).toBeGreaterThanOrEqual(4);
    expect(t.files[`derived/${USER}/${ITEM}/thumb.jpg`]).toEqual(new Uint8Array([255, 216, 255, 1]));

    const chunks = t.table('item_chunks');
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks.every((chunk) => typeof chunk.t_start_seconds === 'number')).toBe(true);
    expect(String(chunks[0].content)).toContain('What an agent harness actually does');
    // No overlap: together the chunks hold each spoken line once.
    expect(chunks.map((chunk) => String(chunk.content)).join(' ').split('Here is the loop.').length).toBe(2);

    const read = t.table('job_log').find((row) => row.stage === 'extract')!;
    expect(read).toMatchObject({ status: 'done', credits: 1, model: 'link-reader' });
  });

  it('reads a reel of places into a map, each place with its moment', async () => {
    const t = setup({ items: [linkItem('reel', REEL, 'instagram')], item_areas: [] });
    expect((await t.run()).status).toBe('ready');
    expect(t.saved()).toMatchObject({ view: 'map', view_data: null, source_author: 'tokyo.eats', duration_seconds: 34, source_line: 'From an Instagram reel by @tokyo.eats, saved Dec 24' });
    const places = t.table('places');
    expect(places.map((place) => [place.ord, place.name, place.t_seconds])).toEqual([
      [0, 'Sushi Nami', 8],
      [1, 'Tsukemen Roku', 14],
      [2, 'Yakitori Sumi', 19],
      [3, 'Curry Hatch', 23],
      [4, 'Kissa Lune', 27],
      [5, 'Onigiri Tomo', 31],
    ]);
    expect(places.every((place) => place.user_id === USER && place.item_id === ITEM)).toBe(true);
    expect(t.table('item_areas').map((row) => row.area_id)).toEqual([AREAS[3].id]);
  });

  it('reads a web page into an article', async () => {
    const t = setup({ items: [linkItem('article', 'https://learninglab.example/spaced-repetition', 'web')] });
    expect((await t.run()).status).toBe('ready');
    expect(t.saved()).toMatchObject({ view: 'article', title: 'Spaced repetition, explained', duration_seconds: null, source_line: 'From a web page, saved Dec 24' });
    expect(t.table('item_chunks').every((chunk) => (chunk.t_start_seconds ?? null) === null)).toBe(true);
  });

  it('fails with a message for the person when the link cannot be read', async () => {
    const t = setup({ items: [linkItem('article', 'https://unreadable.example/page', 'web')] });
    expect((await t.run()).status).toBe('failed');
    expect(t.saved()).toMatchObject({ status: 'failed', error: 'Couldn’t read this link.' });
  });

  it('fails a link save whose address is not a web link, without fetching anything', async () => {
    const read = vi.fn();
    const t = setup({ items: [linkItem('article', 'http://localhost:54321/rest/v1/', 'web')] }, { links: { read, resume: read, picture: read } });
    expect((await t.run()).status).toBe('failed');
    expect(t.saved().error).toBe('Couldn’t read this link.');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps a headline the person edited and reads a retried save only once', async () => {
    const links = createFakeResolver();
    const read = vi.spyOn(links, 'read');
    const t = setup({ items: [linkItem('video', YOUTUBE, 'youtube', { title: 'My harness notes', title_edited: true })] }, { links });
    await t.run();
    expect(t.saved().title).toBe('My harness notes');
    // A later stage failed and the person tapped Retry: the text read from the link is kept.
    Object.assign(t.saved(), { status: 'queued' });
    t.table('job_log').push({ id: 'job-2', user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' });
    await t.run({ ...job, job_id: 'job-2' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(t.saved().status).toBe('ready');
  });

  it('waits for a reader that is still working, keeping what it has so far out of sight', async () => {
    const fake = createFakeResolver();
    const whole = (await fake.read({ url: YOUTUBE, host: 'youtube.com', platform: 'youtube', type: 'video', videoId: 't00lperm123' })) as LinkStep;
    const partial = { ...whole.media, segments: null, credits: 29 };
    const seen: (string | null)[] = [];
    let resumes = 0;
    const links: MediaResolver = {
      read: vi.fn(async () => ({ status: 'waiting' as const, media: partial, pending: { kind: 'transcript' as const, job_id: 'job-9', polls: 0, wait_seconds: 3 } })),
      resume: vi.fn(async (_link, pending, known) => {
        seen.push(known.title);
        resumes += 1;
        if (resumes === 1) return { status: 'waiting' as const, media: { ...known, credits: 0 }, pending: { ...pending, polls: 1, wait_seconds: 5 } };
        return { status: 'done' as const, media: { ...known, segments: whole.media.segments, basis: 'transcript' as const, credits: 0 } };
      }),
      picture: fake.picture,
    };
    const t = setup({ items: [linkItem('video', YOUTUBE, 'youtube')] }, { links });
    expect((await t.run()).status).toBe('ready');
    expect(t.steps.slice(0, 4)).toEqual(['extract', 'extract-poll-0', 'extract-poll-1', 'understand']);
    expect(t.waits.slice(0, 2)).toEqual([3, 5]);
    // What was known before the wait (the title, who posted it) came back from the row, not from memory.
    expect(seen).toEqual(['What an agent harness actually does', 'What an agent harness actually does']);
    expect(t.saved()).toMatchObject({ view: 'transcript', source_author: 'Agent Lab', duration_seconds: 848 });
    expect(String(t.saved().raw_text)).toContain('[0:42] Here is the loop.');
    expect(String(t.saved().raw_text)).not.toContain('[[');
    expect(t.table('job_log').filter((row) => row.stage === 'extract').map((row) => row.credits)).toEqual([29, 0, 0]);
  });

  it('starts the read again when a wait was cut short and only part of the text was kept', async () => {
    const links = createFakeResolver();
    const read = vi.spyOn(links, 'read');
    const t = setup({ items: [linkItem('video', YOUTUBE, 'youtube', { raw_text: 'Title: What an agent harness actually does\n\n[[reading]]' })] }, { links });
    expect((await t.run()).status).toBe('ready');
    expect(read).toHaveBeenCalledTimes(1);
    expect(String(t.saved().raw_text)).toContain('[0:42] Here is the loop.');
  });

  it('never writes outside the owner’s rows or folder', async () => {
    const t = setup({ items: [linkItem('reel', REEL, 'instagram'), linkItem('reel', REEL, 'instagram', { id: 'other-item', user_id: OTHER })] });
    await t.run();
    expect(t.table('items').find((row) => row.id === 'other-item')).toMatchObject({ status: 'queued', title: null, raw_text: null });
    expect(Object.keys(t.files).filter((path) => path.startsWith('derived/')).every((path) => path.startsWith(`derived/${USER}/${ITEM}/`))).toBe(true);
    for (const entry of t.log.filter((row) => ['items', 'places', 'item_chunks', 'actionables'].includes(row.table) && row.filter)) expect(entry.filter!.user_id, `${entry.op} ${entry.table}`).toBe(USER);
  });
});
