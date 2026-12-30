// M11, M12 and M13 in one tree: what each milestone's rule does where another's applies too.
// Edited words (M12) through a rewrite that a changed note started (M13); a guide (M13) whose
// words or whose sources' words were edited (M12); and the places (M11) of a guide and its pages.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runCombine } from '../src/pipeline/combine';
import { runReindex } from '../src/pipeline/reindex';
import { runRewrite } from '../src/pipeline/rewrite';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T16:00:00.000Z';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const ITEM = id(1);
const ONE = id(1);
const TWO = id(2);
const THREE = id(3);
const GUIDE = id(9);
const NOTE = 'friction log for my app Scribe';

const area = (n: number, name: string, emoji: string, over: Row = {}): Row => ({ id: `a000000${n}-0000-4000-8000-000000000000`, user_id: USER, name, emoji, created_by: 'user', sort: n, summary: null, summary_edited: false, deleted_at: null, ...over });
const FUN = area(3, 'Fun', '🎈');
const APP = area(4, 'App Notes', '📱', { summary: 'Friction logs and ideas for my app Scribe.', summary_edited: true });

const MINE = [
  { type: 'p', text: 'The quokka ferry leaves from pier nine at noon.' },
  { type: 'p', text: 'Bring a jumper.' },
];
const article = (over: Row = {}) => ({ kicker: 'Screenshot', headline: 'Hot pot night groceries', dek: 'My own summary line.', source_line: 'From a screenshot, saved Dec 29', hero: null, blocks: MINE, marks: [], pages: [], ...over });

const shot = (itemId: string, over: Row = {}): Row => ({
  id: itemId,
  user_id: USER,
  type: 'screenshot',
  status: 'ready',
  error: null,
  raw_text: 'Hot pot night\nSaturday at mine, 7 PM',
  context_note: null,
  note_changed: false,
  rewriting: false,
  hidden_in_areas: false,
  title: 'Hot pot night groceries',
  title_edited: false,
  text_edited: false,
  dek: 'Eight things to pick up before Saturday’s hot pot.',
  article: null,
  view: 'article',
  view_data: null,
  source_line: null,
  original_path: `${USER}/${itemId}/original.jpg`,
  original_mime: 'image/jpeg',
  original_name: 'Screenshot.jpg',
  original_width: 900,
  original_height: 1948,
  thumb_path: `${USER}/${itemId}/thumb.jpg`,
  source_url: null,
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});
/** A save whose summary line and paragraphs are the person's own. */
const edited = (over: Row = {}) => shot(ITEM, { text_edited: true, dek: 'My own summary line.', article: article(), rewriting: true, context_note: NOTE, ...over });
const filed = (itemId: string, areaId: unknown, by = 'ai'): Row => ({ item_id: itemId, area_id: areaId as string, user_id: USER, assigned_by: by });

function setup(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}, stage = 'rewrite') {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: [FUN, APP],
      goals: [],
      items: [edited()],
      item_areas: [filed(ITEM, FUN.id)],
      item_relations: [],
      item_chunks: [],
      actionables: [],
      places: [],
      item_goals: [],
      reminders: [],
      reminder_areas: [],
      memory_facts: [],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage, status: 'queued' }],
      ...seed,
    },
    { [`originals/${USER}/${ITEM}/original.jpg`]: new Uint8Array([1, 2, 3]) },
  );
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  const areasOf = (itemId: string) => store.table('item_areas').filter((entry) => entry.item_id === itemId).map((entry) => entry.area_id);
  const blocksOf = (itemId: string) => (row(itemId).article as { blocks: { type: string; text: string }[] }).blocks;
  const chunks = (itemId: string) => store.table('item_chunks').filter((entry) => entry.item_id === itemId).map((entry) => String(entry.content));
  return { store, deps, row, areasOf, blocksOf, chunks };
}
const job = (itemId = ITEM, jobId = JOB) => ({ job_id: jobId, item_id: itemId, user_id: USER });

// ------------------------------------------------------------------ edited words and a changed note

describe('a changed note on a save whose words the person edited (M12 with M13)', () => {
  it('keeps the words and still files the save where the note points', async () => {
    const t = setup({ items: [edited({ note_changed: true })] });
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.blocksOf(ITEM)).toEqual(MINE);
    expect([t.row(ITEM).dek, (t.row(ITEM).article as { dek: string }).dek]).toEqual(['My own summary line.', 'My own summary line.']);
    expect(t.row(ITEM)).toMatchObject({ text_edited: true, note_changed: false, rewriting: false, status: 'ready' });
    expect(t.areasOf(ITEM)).toEqual([APP.id]);
  });

  it('chunks the edited words beside what was read, so Ask finds the save in its new Area by either', async () => {
    const t = setup({ items: [edited({ note_changed: true })] });
    await runRewrite(job(), async () => t.deps);
    const found = t.chunks(ITEM).join('\n');
    expect(found).toContain('quokka ferry');
    expect(found).toContain('Hot pot night');
  });

  it('makes the suggestion again for where the save is now, edited words or not', async () => {
    const t = setup({
      items: [edited({ note_changed: true })],
      reminders: [{ id: 'r-old', user_id: USER, title: 'Buy groceries', due_date: null, due_time: null, status: 'suggested', created_via: 'suggestion', source_item_id: ITEM, goal_id: null, deleted_at: null }],
    });
    await runRewrite(job(), async () => t.deps);
    // The note says the picture is a friction log: what the picture alone suggested goes.
    expect(t.store.table('reminders')).toEqual([]);
  });

  it('a save the person filed keeps both: its words and its place', async () => {
    const t = setup({ items: [edited({ note_changed: true })], item_areas: [filed(ITEM, FUN.id, 'user')] });
    await runRewrite(job(), async () => t.deps);
    expect(t.blocksOf(ITEM)).toEqual(MINE);
    expect(t.areasOf(ITEM)).toEqual([FUN.id]);
    expect(t.row(ITEM).note_changed).toBe(false);
  });

  it('a failed run leaves all three as they were: the words, the Area, and the mark that the note is still to be filed by', async () => {
    const t = setup({ items: [edited({ note_changed: true })] }, { understand: async () => Promise.reject(new Error('model unavailable')) });
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'failed' });
    expect(t.blocksOf(ITEM)).toEqual(MINE);
    expect(t.row(ITEM)).toMatchObject({ text_edited: true, note_changed: true, rewriting: false, status: 'ready' });
    expect(t.areasOf(ITEM)).toEqual([FUN.id]);
  });
});

describe('"Rewrite from the original" and where the save is filed (M12 with M13)', () => {
  it('lets the edited words go and leaves the save where it is: its note is the one it was filed with', async () => {
    const t = setup({}, {}, 'rewrite_original');
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.blocksOf(ITEM)).not.toEqual(MINE);
    expect(t.blocksOf(ITEM)[0].text).toBe(`With your note in mind: ${NOTE}`);
    expect(t.row(ITEM)).toMatchObject({ text_edited: false, rewriting: false, note_changed: false });
    expect(t.areasOf(ITEM)).toEqual([FUN.id]);
  });

  it('after a note change whose rewrite failed, it is the read that files by that note: the mark was still on', async () => {
    const t = setup({ items: [edited({ note_changed: true })] }, {}, 'rewrite_original');
    await runRewrite(job(), async () => t.deps);
    expect(t.row(ITEM)).toMatchObject({ text_edited: false, note_changed: false });
    expect(t.areasOf(ITEM)).toEqual([APP.id]);
  });
});

describe('an edit stored while a changed note is being read (M12 with M13)', () => {
  it('the reindex job stands aside: the rewrite chunks the save when it is done', async () => {
    const t = setup({
      items: [edited({ note_changed: true })],
      item_chunks: [{ id: 'old', item_id: ITEM, user_id: USER, ord: 0, content: 'old', embedding: '[]' }],
      job_log: [
        { id: JOB, user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' },
        { id: 'job-2', user_id: USER, item_id: ITEM, stage: 'reindex', status: 'queued' },
      ],
    });
    expect(await runReindex(job(ITEM, 'job-2'), async () => t.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(t.chunks(ITEM)).toEqual(['old']);
    expect(t.row(ITEM)).toMatchObject({ note_changed: true, rewriting: true });
    await runRewrite(job(), async () => t.deps);
    expect(t.chunks(ITEM)).not.toContain('old');
    expect(t.areasOf(ITEM)).toEqual([APP.id]);
  });
});

// ------------------------------------------------------------------ guides and edited words

const page = (itemId: string, over: Row = {}) => shot(itemId, { hidden_in_areas: true, title: 'Composer stays one line', raw_text: 'The Ask field is one line tall.', dek: null, ...over });
const guideRow = (over: Row = {}) => shot(GUIDE, { type: 'document', status: 'queued', title: null, dek: null, raw_text: null, article: null, context_note: NOTE, original_path: null, original_mime: null, original_name: null, original_width: null, original_height: null, thumb_path: null, captured_at: '2026-12-29T15:59:00.000Z', created_at: '2026-12-29T15:59:00.000Z', ...over });
const listed = (child: string, n: number): Row => ({ id: `rel-${n}`, user_id: USER, parent_item_id: GUIDE, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true });

function together(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}) {
  return setup(
    {
      items: [page(ONE, { captured_at: '2026-12-29T15:00:00.001Z' }), page(TWO, { title: 'Drawer covers the list', raw_text: 'The drawer overlays the chat list.', captured_at: '2026-12-29T15:00:00.002Z' }), guideRow()],
      item_relations: [listed(ONE, 1), listed(TWO, 2)],
      item_areas: [filed(GUIDE, APP.id)],
      job_log: [{ id: JOB, user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' }],
      ...seed,
    },
    ai,
    'combine',
  );
}
const pagesOf = (row: Row) => (row.article as { pages: { item_id: string }[] }).pages.map((entry) => entry.item_id);
const words = (blocks: { text: string }[]) => blocks.map((block) => block.text).join('\n');

describe('a guide made from a save whose words were edited (M12 with M13)', () => {
  // Until M14 a guide was written only from what Scribe read in each source (`raw_text`), so the
  // paragraphs a person had edited on a source were not in it. M14 decided otherwise: the guide
  // is given what was read and, beside it, the person's own words for that source.
  const sources = () => [
    page(ONE, { captured_at: '2026-12-29T15:00:00.001Z', text_edited: true, dek: 'My own summary line.', article: article({ headline: 'Composer stays one line' }) }),
    page(TWO, { title: 'Drawer covers the list', raw_text: 'The drawer overlays the chat list.', captured_at: '2026-12-29T15:00:00.002Z' }),
    guideRow(),
  ];

  it('is written from what was read in the source and from the paragraphs the person edited there (M14)', async () => {
    const t = together({ items: sources() });
    expect(await runCombine(job(GUIDE), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect(String(guide.raw_text)).toContain('The Ask field is one line tall.\nThe person rewrote Scribe’s write-up of this one. Their words:\nMy own summary line.');
    expect(String(guide.raw_text)).toContain('quokka ferry');
    expect(words(t.blocksOf(GUIDE))).toContain('quokka ferry');
    // The guide's own words are Scribe's until the person edits them.
    expect(guide.text_edited).toBe(false);
  });

  it('the source keeps them: its page still shows the person’s words, marked as theirs', async () => {
    const t = together({ items: sources() });
    await runCombine(job(GUIDE), async () => t.deps);
    expect(t.blocksOf(ONE)).toEqual(MINE);
    expect(t.row(ONE)).toMatchObject({ text_edited: true, dek: 'My own summary line.', hidden_in_areas: true });
  });

  it('a corrected transcript line is different: it is part of what was read, so the guide has it', async () => {
    // M12 stores an edit to a transcript line in raw_text itself, with no mark.
    const t = together({ items: [page(ONE, { raw_text: 'The Ask field is two lines tall, corrected.' }), sources()[1], guideRow()] });
    await runCombine(job(GUIDE), async () => t.deps);
    expect(String(t.row(GUIDE).raw_text)).toContain('two lines tall, corrected.');
  });
});

describe('a guide whose own words were edited (M12 with M13)', () => {
  const written = async () => {
    const t = together();
    await runCombine(job(GUIDE), async () => t.deps);
    return t;
  };
  /** The person edits the guide, as the `edit` action stores it. */
  const edit = (t: Awaited<ReturnType<typeof written>>) => {
    const guide = t.row(GUIDE);
    Object.assign(guide, { text_edited: true, dek: 'My own summary line.', article: { ...(guide.article as object), dek: 'My own summary line.', blocks: MINE } });
  };
  /** A third photo is added to the guide, as `combine` with `into` leaves it for the worker. */
  const add = (t: Awaited<ReturnType<typeof written>>) => {
    t.store.table('items').push(page(THREE, { type: 'photo', hidden_in_areas: false, title: 'Whiteboard', raw_text: 'A third thing, added later.', captured_at: '2026-12-29T15:30:00.000Z' }));
    t.store.table('item_relations').push(listed(THREE, 3));
    Object.assign(t.row(GUIDE), { rewriting: true });
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' });
    return job(GUIDE, 'job-2');
  };

  it('a page added later keeps the person’s words (M12’s rule): the page is listed and read, the article is not written over', async () => {
    const t = await written();
    edit(t);
    expect(await runCombine(add(t), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect(t.blocksOf(GUIDE)).toEqual(MINE);
    expect(guide).toMatchObject({ text_edited: true, dek: 'My own summary line.', rewriting: false, status: 'ready' });
    expect(pagesOf(guide)).toEqual([ONE, TWO, THREE]);
    expect(String(guide.raw_text)).toContain('A third thing, added later.');
    // Ask finds the new page's words through the guide, though the article does not show them.
    expect(t.chunks(GUIDE).join('\n')).toContain('A third thing, added later.');
    expect(t.chunks(GUIDE).join('\n')).toContain('quokka ferry');
    expect(t.row(THREE).hidden_in_areas).toBe(true);
  });

  it('"Rewrite from the original" then writes it from every page, the added one too', async () => {
    const t = await written();
    edit(t);
    await runCombine(add(t), async () => t.deps);
    Object.assign(t.row(GUIDE), { rewriting: true });
    t.store.table('job_log').push({ id: 'job-3', user_id: USER, item_id: GUIDE, stage: 'rewrite_original', status: 'queued' });
    expect(await runRewrite(job(GUIDE, 'job-3'), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect(guide).toMatchObject({ text_edited: false, rewriting: false });
    expect(words(t.blocksOf(GUIDE))).toContain('A third thing, added later.');
    expect(words(t.blocksOf(GUIDE))).not.toContain('quokka ferry');
    // Its pages, its source line and its Area are the guide's own and stay.
    expect(pagesOf(guide)).toEqual([ONE, TWO, THREE]);
    expect(guide.source_line).toBe('From 3 sources, saved Dec 29');
    expect(t.areasOf(GUIDE)).toEqual([APP.id]);
  });

  it('a changed note on an edited guide keeps the words too, and files a guide Scribe filed by the note', async () => {
    const t = await written();
    edit(t);
    Object.assign(t.row(GUIDE), { rewriting: true, note_changed: true, context_note: 'Fun things for the weekend.' });
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'rewrite', status: 'queued' });
    await runRewrite(job(GUIDE, 'job-2'), async () => t.deps);
    expect(t.blocksOf(GUIDE)).toEqual(MINE);
    expect(t.row(GUIDE)).toMatchObject({ text_edited: true, note_changed: false });
    expect(pagesOf(t.row(GUIDE))).toEqual([ONE, TWO]);
  });
});

// ------------------------------------------------------------------ guides and places

const STEAK = { name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', city: 'Bangkok', address: null, note: 'Dry-aged ribeye. Book ahead.' };
const placeOf = (itemId: string, mergeId: string, over: Row = {}): Row => ({ id: `place-${itemId.slice(-2)}`, item_id: itemId, user_id: USER, ord: 0, ...STEAK, merge_id: mergeId, lat: 13.7325, lng: 100.5806, geocode_status: 'found', user_edited: false, removed_at: null, created_at: '2026-12-29T15:01:00.000Z', ...over });
const steakPages = () => [
  page(ONE, { title: 'Ember & Oak Steakhouse in Thonglor', raw_text: 'Ember & Oak Steakhouse\nThonglor, Bangkok\nDry-aged ribeye for two', captured_at: '2026-12-29T15:00:00.001Z' }),
  page(TWO, { title: 'Back at Ember and Oak', raw_text: 'Back at Ember and Oak\nSukhumvit 55, Thonglor\nThe ribeye again', captured_at: '2026-12-29T15:00:00.002Z' }),
  guideRow({ context_note: 'Places to eat in Bangkok' }),
];
const realPlaces = (rows: Row[]) => [...new Set(rows.filter((entry) => !entry.removed_at).map((entry) => entry.merge_id))];

describe('the places of a guide and of its pages (M11 with M13)', () => {
  it('are one real place: the guide’s row joins the place its photos already are', async () => {
    const t = together({ items: steakPages(), places: [placeOf(ONE, 'merge-1'), placeOf(TWO, 'merge-1', { created_at: '2026-12-29T15:01:01.000Z' })] });
    expect(await runCombine(job(GUIDE), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const places = t.store.table('places');
    expect(places.filter((entry) => entry.item_id === GUIDE).map((entry) => [entry.name, entry.merge_id])).toEqual([[STEAK.name, 'merge-1']]);
    expect(realPlaces(places)).toEqual(['merge-1']);
    // It takes the position the place already has, so the pin does not go back to "pending".
    expect(places.find((entry) => entry.item_id === GUIDE)).toMatchObject({ lat: 13.7325, lng: 100.5806, geocode_status: 'found' });
  });

  it('the map draws the guide’s pin only: its pages are out of the Areas, and their rows are not counted', async () => {
    const t = together({ items: steakPages(), places: [placeOf(ONE, 'merge-1'), placeOf(TWO, 'merge-1')] });
    await runCombine(job(GUIDE), async () => t.deps);
    const hidden = new Set(t.store.table('items').filter((entry) => entry.hidden_in_areas === true).map((entry) => entry.id));
    // What `shownPlaces` in the app keeps: the places of saves that show in Areas.
    const shown = t.store.table('places').filter((entry) => !hidden.has(entry.item_id));
    expect(shown.map((entry) => entry.item_id)).toEqual([GUIDE]);
  });

  it('are one real place also when the photos had not been matched to each other', async () => {
    // Read before M11, or matched by nothing: each page has a place of its own. The guide joins one of them, never makes a third.
    const t = together({ items: steakPages(), places: [placeOf(ONE, 'merge-1'), placeOf(TWO, 'merge-2', { created_at: '2026-12-29T15:01:01.000Z' })] });
    await runCombine(job(GUIDE), async () => t.deps);
    const places = t.store.table('places');
    expect(['merge-1', 'merge-2']).toContain(places.find((entry) => entry.item_id === GUIDE)?.merge_id);
    expect(realPlaces(places).sort()).toEqual(['merge-1', 'merge-2']);
    expect(places.filter((entry) => entry.item_id === GUIDE).length).toBe(1);
  });

  it('a page added later does not give the guide a second row for the place', async () => {
    const t = together({ items: steakPages(), places: [placeOf(ONE, 'merge-1'), placeOf(TWO, 'merge-1')] });
    await runCombine(job(GUIDE), async () => t.deps);
    t.store.table('items').push(page(THREE, { type: 'photo', hidden_in_areas: false, title: 'Ember & Oak again', raw_text: 'Ember & Oak Steakhouse\nThonglor\nThe bar menu', captured_at: '2026-12-29T15:30:00.000Z' }));
    t.store.table('places').push(placeOf(THREE, 'merge-1', { created_at: '2026-12-29T15:31:00.000Z' }));
    t.store.table('item_relations').push(listed(THREE, 3));
    Object.assign(t.row(GUIDE), { rewriting: true });
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' });
    expect(await runCombine(job(GUIDE, 'job-2'), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const places = t.store.table('places');
    expect(places.filter((entry) => entry.item_id === GUIDE).length).toBe(1);
    expect(realPlaces(places)).toEqual(['merge-1']);
  });

  it('a place the person renamed on the guide stays as they left it when a page is added', async () => {
    const t = together({ items: steakPages(), places: [placeOf(ONE, 'merge-1'), placeOf(TWO, 'merge-1')] });
    await runCombine(job(GUIDE), async () => t.deps);
    Object.assign(t.store.table('places').find((entry) => entry.item_id === GUIDE)!, { name: 'Our steak place', user_edited: true });
    t.store.table('items').push(page(THREE, { type: 'photo', hidden_in_areas: false, raw_text: 'Ember & Oak Steakhouse\nThonglor', captured_at: '2026-12-29T15:30:00.000Z' }));
    t.store.table('item_relations').push(listed(THREE, 3));
    Object.assign(t.row(GUIDE), { rewriting: true });
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' });
    await runCombine(job(GUIDE, 'job-2'), async () => t.deps);
    expect(t.store.table('places').filter((entry) => entry.item_id === GUIDE).map((entry) => [entry.name, entry.merge_id, entry.user_edited])).toEqual([['Our steak place', 'merge-1', true]]);
  });
});
