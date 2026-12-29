// M7 in `capture` (PRD 10.4, 11): accepting and undoing a combine or a link, adding a fact or a
// goal, tagging a hand-made reminder, and reading a correction for one fact to offer.
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, NOW, post, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const DOC = id(1);
const NOTES = id(2);
const PAGE = id(3);
const VIDEO = id(4);
const CHAT = id(5);
const CAREER = 'a0000001-0000-4000-8000-000000000000';
const FUN = 'a0000003-0000-4000-8000-000000000000';
const GOAL = '9a000001-0000-4000-8000-000000000000';

const saved = (itemId: string, over: Record<string, unknown> = {}) => ({
  id: itemId,
  user_id: USER_A,
  type: 'document',
  status: 'ready',
  title: `Save ${itemId.slice(-2)}`,
  dek: null,
  view: 'article',
  context_note: null,
  rewriting: false,
  hidden_in_areas: false,
  captured_at: '2026-12-01T15:00:00.000Z',
  created_at: '2026-12-01T15:00:00.000Z',
  deleted_at: null,
  ...over,
});
const relation = (n: number, parent: string, child: string, over: Record<string, unknown> = {}) => ({ id: `4e000000-0000-4000-8000-00000000000${n}`, user_id: USER_A, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'proposed', reason: 'Same topic', ...over });

function seeded(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.items.push(saved(DOC, { captured_at: '2026-11-20T15:00:00.000Z' }), saved(NOTES, { captured_at: '2026-11-28T15:00:00.000Z' }), saved(PAGE, { type: 'photo', captured_at: '2026-12-03T15:00:00.000Z' }), saved(VIDEO, { type: 'video' }), saved(CHAT, { type: 'chat' }));
  b.tables.item_areas.push({ item_id: DOC, area_id: CAREER, user_id: USER_A, assigned_by: 'ai' }, { item_id: PAGE, area_id: CAREER, user_id: USER_A, assigned_by: 'user' }, { item_id: NOTES, area_id: FUN, user_id: USER_A, assigned_by: 'ai' });
  b.tables.goals = [{ id: GOAL, user_id: USER_A, text: 'Land a product role by spring', emoji: '🎯', active: true, sort: 0 }];
  b.tables.item_goals.push({ item_id: NOTES, goal_id: GOAL, user_id: USER_A });
  b.tables.item_relations.push(relation(1, PAGE, DOC), relation(2, PAGE, NOTES), relation(3, VIDEO, CHAT, { kind: 'linked', reason: 'You asked about this' }));
  return b;
}
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));
const relations = (b: ReturnType<typeof backend>) => b.tables.item_relations.map((row) => [row.parent_item_id, row.child_item_id, row.kind, row.status]);
/** The model's answer to whatever is asked next. */
const answers = (b: ReturnType<typeof backend>, body: unknown) => void (b.state.triage = { body: () => body });

// ------------------------------------------------------------------ combine

Deno.test('relation: accepting a combine makes the guide, files it where its sources are, and queues one job', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.kind, body.status], ['combined', 'combining']);
  const guide = b.tables.items.find((row) => row.id === body.guide_id)!;
  assertEquals([guide.user_id, guide.type, guide.status, guide.view, guide.hidden_in_areas ?? false], [USER_A, 'document', 'queued', 'article', false]);
  assertEquals(guide.captured_at, NOW.toISOString());

  // The Areas and goals of every source, once each.
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === guide.id).map((row) => row.area_id).sort(), [CAREER, FUN]);
  assertEquals(b.tables.item_goals.filter((row) => row.item_id === guide.id).map((row) => row.goal_id), [GOAL]);
  // The proposal is answered, and the guide lists every source.
  assertEquals(relations(b).filter((row) => row[0] === PAGE), [[PAGE, DOC, 'combined', 'accepted'], [PAGE, NOTES, 'combined', 'accepted']]);
  assertEquals(relations(b).filter((row) => row[0] === guide.id).map((row) => row[1]).sort(), [DOC, NOTES, PAGE]);
  assert(b.tables.item_relations.filter((row) => row.parent_item_id === guide.id).every((row) => row.user_id === USER_A && row.status === 'accepted'));
  // Nothing is hidden yet: the sources leave their Areas when the guide is ready.
  assert(b.tables.items.filter((row) => [DOC, NOTES, PAGE].includes(row.id as string)).every((row) => row.hidden_in_areas === false));

  const jobs = b.tables.job_log.filter((row) => row.stage === 'combine');
  assertEquals(jobs.length, 1);
  assertEquals({ user_id: jobs[0].user_id, item_id: jobs[0].item_id, status: jobs[0].status }, { user_id: USER_A, item_id: guide.id, status: 'queued' });
  assertEquals(messages(b), [{ v: 1, kind: 'combine', job_id: jobs[0].id, item_id: guide.id, user_id: USER_A }]);
});

Deno.test('relation: a second tap on Combine makes no second guide', async () => {
  const b = seeded();
  const first = await json(await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps));
  const again = await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).guide_id, first.guide_id);
  assertEquals(b.tables.items.filter((row) => row.type === 'document' && row.status === 'queued').length, 1);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
  assertEquals(b.sqsCalls().length, 1);
});

Deno.test('relation: a combine that cannot be queued leaves the proposal as it was', async () => {
  const b = seeded();
  b.state.sqsStatus = 500;
  const { result } = await withConsole(() => handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps));
  assertEquals(result.status, 503);
  assertEquals(relations(b).filter((row) => row[2] === 'combined'), [[PAGE, DOC, 'combined', 'proposed'], [PAGE, NOTES, 'combined', 'proposed']]);
  assertEquals(b.tables.items.filter((row) => row.deleted_at === null).length, 5, 'the guide that was started is gone');
});

Deno.test('relation: undoing a combine brings the sources back and offers it again', async () => {
  const b = seeded();
  const { guide_id } = await json(await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps));
  // The worker wrote the guide and hid its sources.
  Object.assign(b.tables.items.find((row) => row.id === guide_id)!, { status: 'ready' });
  for (const row of b.tables.items) if ([DOC, NOTES, PAGE].includes(row.id as string)) row.hidden_in_areas = true;
  b.tables.reminders.push({ id: 'r1', user_id: USER_A, source_item_id: guide_id, status: 'suggested', deleted_at: null }, { id: 'r2', user_id: USER_A, source_item_id: guide_id, status: 'open', deleted_at: null });

  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: guide_id }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { kind: 'combined', status: 'undone' });
  assertEquals(b.tables.items.find((row) => row.id === guide_id)!.deleted_at, NOW.toISOString());
  assert(b.tables.items.filter((row) => [DOC, NOTES, PAGE].includes(row.id as string)).every((row) => row.hidden_in_areas === false));
  assertEquals(relations(b).filter((row) => row[2] === 'combined'), [[PAGE, DOC, 'combined', 'proposed'], [PAGE, NOTES, 'combined', 'proposed']]);
  // The reminder Scribe suggested for the guide goes with it; one the person made stays.
  assertEquals(b.tables.reminders.map((row) => row.deleted_at), [NOW.toISOString(), null]);
  // Undone twice is still undone.
  assertEquals((await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: guide_id }), b.deps)).status, 404);
});

Deno.test('relation: nothing to accept is not found, and another person’s proposal cannot be touched', async () => {
  const b = seeded();
  assertEquals((await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: NOTES }), b.deps)).status, 404);
  assertEquals((await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }, TOKEN_B), b.deps)).status, 404);
  assertEquals((await handleCapture(post({ action: 'relation', op: 'accept', kind: 'linked', item_id: VIDEO, other_id: CHAT }, TOKEN_B), b.deps)).status, 404);
  assertEquals(relations(b).map((row) => row[3]), ['proposed', 'proposed', 'proposed']);
  assertEquals(b.tables.items.length, 5);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('relation: a source deleted since the proposal is left out, and one save alone is not combined', async () => {
  const b = seeded();
  Object.assign(b.tables.items.find((row) => row.id === DOC)!, { deleted_at: NOW.toISOString() });
  const body = await json(await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), b.deps));
  assertEquals(relations(b).filter((row) => row[0] === body.guide_id).map((row) => row[1]).sort(), [NOTES, PAGE]);

  const alone = seeded();
  for (const row of alone.tables.items) if (row.id === DOC || row.id === NOTES) row.deleted_at = NOW.toISOString();
  assertEquals((await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: PAGE }), alone.deps)).status, 409);
  assertEquals(alone.tables.job_log.length, 0);
});

// ------------------------------------------------------------------ link

Deno.test('relation: accepting a link marks it and has the save written again with the chat', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'relation', op: 'accept', kind: 'linked', item_id: VIDEO, other_id: CHAT }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { kind: 'linked', status: 'linked' });
  assertEquals(relations(b).find((row) => row[2] === 'linked'), [VIDEO, CHAT, 'linked', 'accepted']);
  assertEquals(b.tables.items.find((row) => row.id === VIDEO)!.rewriting, true);
  assertEquals(b.tables.items.find((row) => row.id === CHAT)!.hidden_in_areas, false, 'both stay visible');
  const jobs = b.tables.job_log.filter((row) => row.stage === 'rewrite');
  assertEquals(jobs.map((row) => row.item_id), [VIDEO]);
  assertEquals(messages(b), [{ v: 1, kind: 'rewrite', job_id: jobs[0].id, item_id: VIDEO, user_id: USER_A }]);

  // A second tap changes nothing more.
  assertEquals((await handleCapture(post({ action: 'relation', op: 'accept', kind: 'linked', item_id: VIDEO, other_id: CHAT }), b.deps)).status, 200);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 1);
});

Deno.test('relation: undoing a link offers it again and writes the save without the chat', async () => {
  const b = seeded();
  await handleCapture(post({ action: 'relation', op: 'accept', kind: 'linked', item_id: VIDEO, other_id: CHAT }), b.deps);
  // The first rewrite finished.
  b.tables.items.find((row) => row.id === VIDEO)!.rewriting = false;
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'linked', item_id: VIDEO, other_id: CHAT }), b.deps);
  assertEquals(await json(response), { kind: 'linked', status: 'undone' });
  assertEquals(relations(b).find((row) => row[2] === 'linked'), [VIDEO, CHAT, 'linked', 'proposed']);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 2);
  assertEquals(b.tables.items.find((row) => row.id === VIDEO)!.rewriting, true);
});

// ------------------------------------------------------------------ facts and goals

Deno.test('memory: a new fact gets the emoji Scribe picks, and nothing is queued', async () => {
  const b = seeded();
  answers(b, { emoji: '🗾' });
  const response = await handleCapture(post({ action: 'memory', kind: 'fact', id: id(20), text: '  Planning a trip to Japan in January ' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: id(20), emoji: '🗾', text: 'Planning a trip to Japan in January' });
  assertEquals(b.tables.memory_facts, [{ id: id(20), user_id: USER_A, emoji: '🗾', text: 'Planning a trip to Japan in January', source: 'stated', active: true }]);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.openaiCalls().length, 1);
  assertStringIncludes(b.openaiCalls()[0].body, 'Planning a trip to Japan in January');
});

Deno.test('memory: a fact confirmed after a correction keeps its emoji and says where it came from', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'memory', kind: 'fact', id: id(20), text: 'Hosting lists go under Fun', emoji: '🍲', source: 'correction' }), b.deps);
  assertEquals((await json(response)).emoji, '🍲');
  assertEquals(b.tables.memory_facts[0].source, 'correction');
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('memory: a new goal is saved after the others and queues the job that tags what is already there', async () => {
  const b = seeded();
  answers(b, { emoji: '🍜' });
  const response = await handleCapture(post({ action: 'memory', kind: 'goal', id: id(21), text: 'Eat well in Tokyo without the lines' }), b.deps);
  assertEquals(await json(response), { id: id(21), emoji: '🍜', text: 'Eat well in Tokyo without the lines' });
  const goal = b.tables.goals.find((row) => row.id === id(21))!;
  assertEquals([goal.user_id, goal.emoji, goal.active, goal.sort], [USER_A, '🍜', true, 1]);
  const jobs = b.tables.job_log.filter((row) => row.stage === 'goal');
  assertEquals(jobs.map((row) => [row.user_id, row.goal_id, row.status]), [[USER_A, id(21), 'queued']]);
  assertEquals(messages(b), [{ v: 1, kind: 'goal', job_id: jobs[0].id, goal_id: id(21), user_id: USER_A }]);
});

Deno.test('memory: sent twice it is saved once, and it still saves when the model cannot be reached', async () => {
  const b = seeded();
  answers(b, { emoji: '🍜' });
  await handleCapture(post({ action: 'memory', kind: 'goal', id: id(21), text: 'Eat well in Tokyo' }), b.deps);
  const again = await handleCapture(post({ action: 'memory', kind: 'goal', id: id(21), text: 'Eat well in Tokyo' }), b.deps);
  assertEquals(again.status, 200);
  assertEquals(b.tables.goals.filter((row) => row.id === id(21)).length, 1);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'goal').length, 1);

  const down = seeded();
  down.state.triage = { status: 500 };
  const { result } = await withConsole(() => handleCapture(post({ action: 'memory', kind: 'fact', id: id(22), text: 'Likes short answers' }), down.deps));
  assertEquals(result.status, 200);
  assertEquals((await json(result)).emoji, '📝');
  assertEquals(down.tables.memory_facts.length, 1);
});

// ------------------------------------------------------------------ tagging a reminder

Deno.test('tag_reminder: a hand-made reminder is given the goal it helps', async () => {
  const b = seeded();
  b.tables.reminders.push({ id: id(30), user_id: USER_A, title: 'Reply to the recruiter', status: 'open', goal_id: null, deleted_at: null });
  answers(b, { goal: 'g1' });
  const response = await handleCapture(post({ action: 'tag_reminder', id: id(30) }), b.deps);
  assertEquals(await json(response), { id: id(30), goal_id: GOAL });
  assertEquals(b.tables.reminders[0].goal_id, GOAL);
  assertStringIncludes(b.openaiCalls()[0].body, 'Reply to the recruiter');
  assertFalse(b.openaiCalls()[0].body.includes(GOAL), 'the model sees a key, never an id');
});

Deno.test('tag_reminder: no goals, a goal already set or someone else’s reminder asks the model nothing', async () => {
  const none = seeded();
  none.tables.goals = [];
  none.tables.reminders.push({ id: id(30), user_id: USER_A, title: 'Reply to the recruiter', status: 'open', goal_id: null, deleted_at: null });
  assertEquals(await json(await handleCapture(post({ action: 'tag_reminder', id: id(30) }), none.deps)), { id: id(30), goal_id: null });
  assertEquals(none.openaiCalls().length, 0);

  const set = seeded();
  set.tables.reminders.push({ id: id(30), user_id: USER_A, title: 'Reply to the recruiter', status: 'open', goal_id: GOAL, deleted_at: null });
  assertEquals((await json(await handleCapture(post({ action: 'tag_reminder', id: id(30) }), set.deps))).goal_id, GOAL);
  assertEquals(set.openaiCalls().length, 0);

  const theirs = seeded();
  theirs.tables.reminders.push({ id: id(30), user_id: USER_B, title: 'Secret plan', status: 'open', goal_id: null, deleted_at: null });
  assertEquals((await handleCapture(post({ action: 'tag_reminder', id: id(30) }), theirs.deps)).status, 404);
  assertEquals(theirs.openaiCalls().length, 0);
});

// ------------------------------------------------------------------ a fact from a correction

Deno.test('correction: what was off about an answer can become one fact to offer, and nothing is saved', async () => {
  const b = seeded();
  b.tables.memory_facts.push({ id: 'f1', user_id: USER_A, text: 'Planning a trip to Japan in January', emoji: '🗾', active: true, source: 'stated' });
  answers(b, { fact: 'Wants places grouped by neighborhood', emoji: '📍' });
  const response = await handleCapture(post({ action: 'correction', kind: 'answer', note: 'I wanted them grouped by neighborhood', context: 'Six places in Tokyo' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { offer: { text: 'Wants places grouped by neighborhood', emoji: '📍' } });
  assertEquals(b.tables.memory_facts.length, 1, 'only a tap on Remember saves it');
  assertStringIncludes(b.openaiCalls()[0].body, 'Planning a trip to Japan in January');
});

Deno.test('correction: nothing sensitive is ever offered, whatever the model says', async () => {
  const b = seeded();
  answers(b, { fact: 'Has diabetes and skips dessert', emoji: '🍰' });
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'answer', note: 'No desserts please' }), b.deps)), { offer: null });
  // What the person typed is about their health: the model is not even asked.
  const typed = seeded();
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'answer', note: 'I have diabetes so skip the desserts' }), typed.deps)), { offer: null });
  assertEquals(typed.openaiCalls().length, 0);
});

Deno.test('correction: a move is offered as a fact only once the same move was made twice', async () => {
  const b = seeded();
  const move = { user_id: USER_A, item_id: PAGE, kind: 'area', before: { areas: ['Fun'] }, after: { areas: ['Career'] }, created_at: '2026-12-24T14:00:00.000Z' };
  b.tables.corrections.push({ id: 'c1', ...move });
  answers(b, { fact: 'Interview prep goes under Career', emoji: '💼' });
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'area', item_id: PAGE }), b.deps)), { offer: null });
  assertEquals(b.openaiCalls().length, 0);

  b.tables.corrections.push({ id: 'c2', ...move, item_id: DOC, created_at: '2026-12-24T14:30:00.000Z' });
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'area', item_id: DOC }), b.deps)), { offer: { text: 'Interview prep goes under Career', emoji: '💼' } });
  assertEquals(b.openaiCalls().length, 1);
});

Deno.test('correction: the Area a save was in already is not what the offer is about', async () => {
  const b = seeded();
  const add = (n: number, item_id: string, to: string) => ({ id: `a${n}`, user_id: USER_A, item_id, kind: 'area', before: { areas: ['Career'] }, after: { areas: ['Career', to] }, created_at: `2026-12-24T14:0${n}:00.000Z` });
  // Both saves stayed in Career and went to different second Areas: nothing was done twice.
  b.tables.corrections.push(add(1, PAGE, 'School'), add(2, DOC, 'Fun'));
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'area', item_id: DOC }), b.deps)), { offer: null });
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('correction: a view is offered the same way, and a fact already known is not offered again', async () => {
  const b = seeded();
  const shown = (n: number, item_id: string) => ({ id: `v${n}`, user_id: USER_A, item_id, kind: 'view', before: { view: 'article' }, after: { view: 'list' }, created_at: `2026-12-24T14:0${n}:00.000Z` });
  b.tables.corrections.push(shown(1, PAGE), shown(2, DOC));
  answers(b, { fact: 'Likes documents shown as a list', emoji: '👀' });
  assertEquals((await json(await handleCapture(post({ action: 'correction', kind: 'view', item_id: DOC }), b.deps))).offer?.text, 'Likes documents shown as a list');

  b.tables.memory_facts.push({ id: 'f1', user_id: USER_A, text: 'Likes documents shown as a list', emoji: '👀', active: true, source: 'correction' });
  assertEquals(await json(await handleCapture(post({ action: 'correction', kind: 'view', item_id: DOC }), b.deps)), { offer: null });
});

Deno.test('correction: a model that cannot be reached offers nothing and says so only in the log', async () => {
  const b = seeded();
  b.state.triage = { status: 500 };
  const { result, output } = await withConsole(() => handleCapture(post({ action: 'correction', kind: 'answer', note: 'I wanted them grouped by neighborhood' }), b.deps));
  assertEquals(result.status, 200);
  assertEquals(await json(result), { offer: null });
  assertFalse(output.includes('neighborhood'), 'what the person typed is never logged');
});

// ------------------------------------------------------------------ triage

Deno.test('create: triage is told what the person said about themselves', async () => {
  const b = seeded();
  b.tables.memory_facts.push({ id: 'f1', user_id: USER_A, text: 'Hosting lists go under Fun', emoji: '🍲', active: true, source: 'stated' }, { id: 'f2', user_id: USER_A, text: 'A fact that was removed', emoji: '📝', active: false, source: 'stated' });
  const response = await handleCapture(
    post({ action: 'create', id: id(40), captured_at: '2026-12-24T14:59:58.000Z', timezone: 'America/New_York', type: 'note', text: 'Hot pot night: napa cabbage, enoki.' }),
    b.deps,
  );
  assertEquals(response.status, 200);
  const prompt = b.openaiCalls()[0].body;
  assertStringIncludes(prompt, 'Hosting lists go under Fun');
  assertFalse(prompt.includes('A fact that was removed'));
});
