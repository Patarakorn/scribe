-- M7 Goals and relations: the saves nearest to a save, the saves nearest to a goal (server
-- only), a reminder that takes the goal of the save it came from, search that leaves out the
-- sources of a combined guide, and the two tables the app now hears about as they change.
-- Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(31);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000007a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm7a@scribe.test'),
  ('00000000-0000-4000-8000-00000000007b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm7b@scribe.test');

-- A vector between two axes: `weight` of it points along `a`, the rest along `b`. Two texts
-- that share an axis are alike by as much as their weights on it.
create function pg_temp.mix(a integer, b integer, weight double precision) returns extensions.vector
language sql immutable as $$
  select ('[' || array_to_string(array(
    select case when g = a then weight when g = b then sqrt(1 - weight * weight) else 0 end from generate_series(1, 1536) g
  ), ',') || ']')::extensions.vector(1536)
$$;

insert into public.items (id, user_id, type, status, title, captured_at, deleted_at, hidden_in_areas) values
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007a', 'document', 'ready', 'M7 PM guide', '2026-11-20T17:00:00Z', null, false),
  ('00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-00000000007a', 'document', 'ready', 'M7 class notes', '2026-11-28T17:00:00Z', null, false),
  ('00000000-0000-4000-8000-0000000007e3', '00000000-0000-4000-8000-00000000007a', 'photo', 'ready', 'M7 handwritten page', '2026-12-03T17:00:00Z', null, false),
  ('00000000-0000-4000-8000-0000000007e4', '00000000-0000-4000-8000-00000000007a', 'note', 'ready', 'M7 hot pot', '2026-12-04T17:00:00Z', null, false),
  ('00000000-0000-4000-8000-0000000007e5', '00000000-0000-4000-8000-00000000007a', 'document', 'ready', 'M7 hidden source', '2026-12-05T17:00:00Z', null, true),
  ('00000000-0000-4000-8000-0000000007e6', '00000000-0000-4000-8000-00000000007a', 'document', 'ready', 'M7 deleted', '2026-12-05T17:00:00Z', '2026-12-06T00:00:00Z', false),
  ('00000000-0000-4000-8000-0000000007e7', '00000000-0000-4000-8000-00000000007a', 'document', 'queued', 'M7 unread', '2026-12-05T17:00:00Z', null, false),
  ('00000000-0000-4000-8000-0000000007e8', '00000000-0000-4000-8000-00000000007b', 'document', 'ready', 'M7 theirs', '2026-12-05T17:00:00Z', null, false);

insert into public.item_chunks (item_id, user_id, ord, content, embedding) values
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007a', 0, 'Product sense frameworks for the interview', pg_temp.mix(1, 2, 1)),
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007a', 1, 'An appendix about fonts', pg_temp.mix(9, 2, 1)),
  ('00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-00000000007a', 0, 'Class notes on product sense frameworks', pg_temp.mix(1, 2, 0.9)),
  ('00000000-0000-4000-8000-0000000007e3', '00000000-0000-4000-8000-00000000007a', 0, 'Handwritten frameworks, page two', pg_temp.mix(1, 3, 0.7)),
  ('00000000-0000-4000-8000-0000000007e4', '00000000-0000-4000-8000-00000000007a', 0, 'Napa cabbage and enoki for hot pot', pg_temp.mix(4, 5, 1)),
  ('00000000-0000-4000-8000-0000000007e4', '00000000-0000-4000-8000-00000000007a', 1, 'A line with nothing to embed', null),
  ('00000000-0000-4000-8000-0000000007e5', '00000000-0000-4000-8000-00000000007a', 0, 'Product sense frameworks, the hidden source', pg_temp.mix(1, 2, 1)),
  ('00000000-0000-4000-8000-0000000007e6', '00000000-0000-4000-8000-00000000007a', 0, 'Product sense frameworks, deleted', pg_temp.mix(1, 2, 1)),
  ('00000000-0000-4000-8000-0000000007e7', '00000000-0000-4000-8000-00000000007a', 0, 'Product sense frameworks, not read yet', pg_temp.mix(1, 2, 1)),
  ('00000000-0000-4000-8000-0000000007e8', '00000000-0000-4000-8000-00000000007b', 0, 'Product sense frameworks, theirs', pg_temp.mix(1, 2, 1));

insert into public.goals (id, user_id, emoji, text, active, sort) values
  ('00000000-0000-4000-8000-0000000007d1', '00000000-0000-4000-8000-00000000007a', '🎯', 'M7 Land a product role', true, 1),
  ('00000000-0000-4000-8000-0000000007d2', '00000000-0000-4000-8000-00000000007a', '📚', 'M7 Read more', true, 0),
  ('00000000-0000-4000-8000-0000000007d3', '00000000-0000-4000-8000-00000000007a', '🧹', 'M7 A goal that was removed', false, 0),
  ('00000000-0000-4000-8000-0000000007d9', '00000000-0000-4000-8000-00000000007b', '🕵️', 'M7 Theirs', true, 0);

insert into public.item_goals (item_id, goal_id, user_id) values
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-0000000007d1', '00000000-0000-4000-8000-00000000007a'),
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-0000000007d2', '00000000-0000-4000-8000-00000000007a'),
  ('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-0000000007d3', '00000000-0000-4000-8000-00000000007a'),
  ('00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-0000000007d3', '00000000-0000-4000-8000-00000000007a');

insert into public.item_relations (id, user_id, parent_item_id, child_item_id, kind, status, reason) values
  ('00000000-0000-4000-8000-0000000007f1', '00000000-0000-4000-8000-00000000007a', '00000000-0000-4000-8000-0000000007e3', '00000000-0000-4000-8000-0000000007e1', 'combined', 'proposed', 'Same topic');

-- ---------------------------------------------------------------- shape
select has_column('public', 'job_log', 'goal_id', 'a job can belong to a goal');
select has_function('public', 'related_items', 'related_items exists');
select has_function('public', 'goal_matches', 'goal_matches exists');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname in ('related_items', 'goal_matches', 'hybrid_search', 'reminder_goal_from_source') and (p.prosecdef or p.proconfig is distinct from array['search_path=""'])),
  0,
  'none of the functions is SECURITY DEFINER, and each has an empty search path'
);
select bag_eq(
  $$ select tablename::text from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('item_relations', 'item_goals') $$,
  $$ values ('item_relations'), ('item_goals') $$,
  'the app hears about proposals and goal tags as they change'
);

-- ---------------------------------------------------------------- nobody signed in
set local role anon;
select throws_ok($$ select * from public.related_items('00000000-0000-4000-8000-0000000007e1') $$, '42501', null, 'related saves need a signed-in person');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000007a","role":"authenticated"}', true);

select is(
  (select array_agg(item_id order by similarity desc) from public.related_items('00000000-0000-4000-8000-0000000007e1')),
  array['00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-0000000007e3']::uuid[],
  'the nearest saves come first; hidden, deleted, unread and unrelated saves are left out'
);
select is(
  (select round(similarity::numeric, 2) from public.related_items('00000000-0000-4000-8000-0000000007e1') limit 1),
  0.90,
  'a save is as near as its nearest passage'
);
select is(
  (select array_agg(item_id) from public.related_items('00000000-0000-4000-8000-0000000007e1', null, 6, 0.8)),
  array['00000000-0000-4000-8000-0000000007e2']::uuid[],
  'the floor decides how alike is alike enough'
);
select is(
  (select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e1', null, 1)),
  1,
  'no more than was asked for'
);
select is((select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e4')), 0, 'a save with nothing like it has no related saves');
select is(
  (select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e8', '00000000-0000-4000-8000-00000000007b')),
  0,
  'naming another person does not show their saves'
);
select throws_ok(
  $$ select * from public.goal_matches('00000000-0000-4000-8000-00000000007a', pg_temp.mix(1, 2, 1)) $$,
  '42501', null, 'the app cannot ask which saves match a goal');

select is(
  (select array_agg(item_id) from public.hybrid_search('product sense frameworks', pg_temp.mix(1, 2, 1))),
  (select array_agg(item_id) from public.hybrid_search('product sense frameworks', pg_temp.mix(1, 2, 1)) where item_id <> '00000000-0000-4000-8000-0000000007e5'),
  'search leaves out a save that went into a guide'
);
select ok(
  (select count(*) from public.hybrid_search('product sense frameworks', pg_temp.mix(1, 2, 1))) >= 3,
  'search still finds the saves that are shown'
);

-- A reminder made from a save takes the first goal of that save.
select lives_ok(
  $$ insert into public.reminders (id, title, source_item_id, created_via) values ('00000000-0000-4000-8000-0000000007c1', 'M7 Review the guide', '00000000-0000-4000-8000-0000000007e1', 'actionable') $$,
  'the owner makes a reminder from a save');
select is(
  (select goal_id from public.reminders where id = '00000000-0000-4000-8000-0000000007c1'),
  '00000000-0000-4000-8000-0000000007d2'::uuid,
  'it takes the save''s first goal, in the order the goals are listed');
insert into public.reminders (id, title, source_item_id, goal_id) values ('00000000-0000-4000-8000-0000000007c2', 'M7 With a goal already', '00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-0000000007d1');
select is(
  (select goal_id from public.reminders where id = '00000000-0000-4000-8000-0000000007c2'),
  '00000000-0000-4000-8000-0000000007d1'::uuid,
  'a goal that was given is kept');
insert into public.reminders (id, title, source_item_id) values ('00000000-0000-4000-8000-0000000007c3', 'M7 From a save with a removed goal', '00000000-0000-4000-8000-0000000007e2');
select is((select goal_id from public.reminders where id = '00000000-0000-4000-8000-0000000007c3'), null, 'a removed goal is not taken');
insert into public.reminders (id, title) values ('00000000-0000-4000-8000-0000000007c4', 'M7 Typed by hand');
select is((select goal_id from public.reminders where id = '00000000-0000-4000-8000-0000000007c4'), null, 'a reminder with no save has no goal');

-- A proposal: the app answers it, and nothing more.
select lives_ok(
  $$ update public.item_relations set status = 'declined' where id = '00000000-0000-4000-8000-0000000007f1' $$,
  'the owner says "Not now" to a proposal');
select throws_ok(
  $$ update public.item_relations set reason = 'Changed' where id = '00000000-0000-4000-8000-0000000007f1' $$,
  '42501', null, 'the app cannot rewrite a proposal');
select throws_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind) values ('00000000-0000-4000-8000-00000000007a', '00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-0000000007e1', 'combined') $$,
  '42501', null, 'the app cannot make a proposal');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000007b","role":"authenticated"}', true);

select is((select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e1')), 0, 'another person gets nothing for a save that is not theirs');
select is(
  (select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007a')),
  0,
  'even when they name the owner');
select is((select count(*)::int from public.item_relations), 0, 'another person sees no proposals');
select is((select count(*)::int from public.item_goals), 0, 'another person sees no goal tags');
with x as (update public.item_relations set status = 'accepted' returning 1)
select is((select count(*)::int from x), 0, 'another person cannot answer a proposal');

-- ---------------------------------------------------------------- the server
-- The server's key carries no person: auth.uid() is null, so the owner is the one it names.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select is(
  (select array_agg(item_id order by similarity desc) from public.related_items('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007a')),
  array['00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-0000000007e3']::uuid[],
  'the worker asks for one person by id');
select is(
  (select count(*)::int from public.related_items('00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-00000000007b')),
  0,
  'and gets nothing when the save is not that person''s');
select is(
  (select array_agg(item_id order by similarity desc, item_id) from public.goal_matches('00000000-0000-4000-8000-00000000007a', pg_temp.mix(1, 2, 1))),
  array['00000000-0000-4000-8000-0000000007e1', '00000000-0000-4000-8000-0000000007e2', '00000000-0000-4000-8000-0000000007e3']::uuid[],
  'the saves nearest to a goal: one person''s, shown, read and not deleted');

reset role;
select * from finish();
rollback;
