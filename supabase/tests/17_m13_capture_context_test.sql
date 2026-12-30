-- M13: what an Area holds. areas.summary is the rolling description Scribe keeps and the person
-- may rewrite; areas.summary_edited says the person did, so Scribe leaves it alone. Both are the
-- owner's: a second person can neither read nor write them.
--
-- And a save is a page of at most one guide: item_relations.in_guide marks the rows that list a
-- guide's pages, a unique index allows one such row a save, and only the server can set it.
--
-- And items.note_changed marks a context note that is newer than the save's filing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000013a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm13a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000013b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm13b@scribe.test', '{}');

-- Two photos, an older save, and two guides. Rows of item_relations are written with the server key.
insert into public.items (id, user_id, type, status, title, captured_at) values
  ('00000000-0000-4000-8000-0000000013e1', '00000000-0000-4000-8000-00000000013a', 'screenshot', 'ready', 'M13 photo one', now()),
  ('00000000-0000-4000-8000-0000000013e2', '00000000-0000-4000-8000-00000000013a', 'screenshot', 'ready', 'M13 photo two', now()),
  ('00000000-0000-4000-8000-0000000013e3', '00000000-0000-4000-8000-00000000013a', 'note', 'ready', 'M13 older save', now()),
  ('00000000-0000-4000-8000-0000000013e8', '00000000-0000-4000-8000-00000000013a', 'document', 'ready', 'M13 guide one', now()),
  ('00000000-0000-4000-8000-0000000013e9', '00000000-0000-4000-8000-00000000013a', 'document', 'ready', 'M13 guide two', now());

-- ---------------------------------------------------------------- one guide a save
select col_type_is('public', 'items', 'note_changed', 'boolean', 'items.note_changed is a flag');
select col_not_null('public', 'items', 'note_changed', 'items.note_changed is always set');
select col_default_is('public', 'items', 'note_changed', 'false', 'a new save''s note is the one it is filed by');

select col_type_is('public', 'item_relations', 'in_guide', 'boolean', 'item_relations.in_guide is a flag');
select col_not_null('public', 'item_relations', 'in_guide', 'item_relations.in_guide is always set');
select col_default_is('public', 'item_relations', 'in_guide', 'false', 'a row is an offer or a link unless the server says it lists a guide''s page');
select index_is_unique('public', 'item_relations', 'item_relations_one_guide_idx', 'one row a save may list it as a guide''s page');
select is(
  has_column_privilege('authenticated', 'public.item_relations', 'in_guide', 'update') or has_column_privilege('authenticated', 'public.item_relations', 'in_guide', 'insert'),
  false,
  'a signed-in person can never set it');

select lives_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, in_guide) values
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e8', '00000000-0000-4000-8000-0000000013e1', 'combined', 'accepted', true),
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e8', '00000000-0000-4000-8000-0000000013e2', 'combined', 'accepted', true) $$,
  'a guide lists its two pages');
select throws_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, in_guide) values
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e9', '00000000-0000-4000-8000-0000000013e3', 'combined', 'accepted', true),
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e9', '00000000-0000-4000-8000-0000000013e2', 'combined', 'accepted', true) $$,
  '23505', null, 'a second guide cannot list a save the first one has');
select is(
  (select count(*)::int from public.item_relations where parent_item_id = '00000000-0000-4000-8000-0000000013e9'),
  0,
  'and nothing of that request is kept: not the save that was free either');
select lives_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, reason) values
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e1', '00000000-0000-4000-8000-0000000013e2', 'combined', 'accepted', 'Same topic'),
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e3', '00000000-0000-4000-8000-0000000013e2', 'combined', 'proposed', 'Same topic') $$,
  'an offer between saves, accepted or not, is not a guide''s row and stands beside it');
delete from public.item_relations where parent_item_id = '00000000-0000-4000-8000-0000000013e8';
select lives_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, in_guide) values
       ('00000000-0000-4000-8000-00000000013a', '00000000-0000-4000-8000-0000000013e9', '00000000-0000-4000-8000-0000000013e2', 'combined', 'accepted', true) $$,
  'once the first guide is undone, its page can join another');

-- ---------------------------------------------------------------- shape
select col_type_is('public', 'areas', 'summary', 'text', 'areas.summary is text');
select col_is_null('public', 'areas', 'summary', 'an Area need not have a summary');
select col_type_is('public', 'areas', 'summary_edited', 'boolean', 'areas.summary_edited is a flag');
select col_not_null('public', 'areas', 'summary_edited', 'areas.summary_edited is always set');
select col_default_is('public', 'areas', 'summary_edited', 'false', 'a summary is Scribe''s to keep until the person edits it');

-- ---------------------------------------------------------------- grants
select is(has_column_privilege('authenticated', 'public.areas', 'summary', 'select'), true, 'a signed-in person may read a summary');
select is(has_column_privilege('authenticated', 'public.areas', 'summary', 'update'), true, 'and write one');
select is(has_column_privilege('authenticated', 'public.areas', 'summary_edited', 'update'), true, 'and say they edited it');
select is(
  has_column_privilege('anon', 'public.areas', 'summary', 'select') or has_column_privilege('anon', 'public.areas', 'summary', 'update')
    or has_column_privilege('anon', 'public.areas', 'summary_edited', 'update'),
  false,
  'someone who is not signed in may do neither');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000013a","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.areas (id, name, emoji) values ('a1300000-0000-4000-8000-000000000001', 'App Notes', '📱') $$,
  'the owner makes an Area');
select is(
  (select array[summary is null, summary_edited] from public.areas where id = 'a1300000-0000-4000-8000-000000000001'),
  array[true, false],
  'a new Area has no summary, and none the person edited');

with u as (
  update public.areas set summary = 'Friction logs and ideas for my app Scribe.', summary_edited = true
   where id = 'a1300000-0000-4000-8000-000000000001' returning 1
)
select is((select count(*)::int from u), 1, 'the owner writes what goes in their Area');

select throws_ok(
  $$ update public.areas set summary = repeat('x', 281) where id = 'a1300000-0000-4000-8000-000000000001' $$,
  '23514', null, 'a summary is at most 280 characters');

with u as (
  update public.areas set summary = null, summary_edited = false
   where id = 'a1300000-0000-4000-8000-000000000001' returning 1
)
select is((select count(*)::int from u), 1, 'the owner hands the summary back to Scribe');

update public.areas set summary = 'Friction logs and ideas for my app Scribe.', summary_edited = true
 where id = 'a1300000-0000-4000-8000-000000000001';

-- The capture function writes a changed note and its mark with the person's own key.
with u as (
  update public.items set context_note = 'friction log for my app', note_changed = true
   where id = '00000000-0000-4000-8000-0000000013e3' returning 1
)
select is((select count(*)::int from u), 1, 'the owner''s changed note is marked in one statement');

-- ---------------------------------------------------------------- a second person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000013b","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.areas where id = 'a1300000-0000-4000-8000-000000000001'),
  0,
  'a second person cannot read the Area or its summary');
select is(
  (select count(*)::int from public.areas where summary is not null),
  0,
  'nor find it by its summary');

with u as (
  update public.areas set summary = 'Mine now', summary_edited = false
   where id = 'a1300000-0000-4000-8000-000000000001' returning 1
)
select is((select count(*)::int from u), 0, 'a second person cannot write it');

with u as (
  update public.items set note_changed = false
   where id = '00000000-0000-4000-8000-0000000013e3' returning 1
)
select is((select count(*)::int from u), 0, 'nor take the mark off another person''s save');

-- ---------------------------------------------------------------- the worker (server key)
reset role;
set local role service_role;
with u as (
  update public.areas set summary = 'Holds: friction logs'
   where id = 'a1300000-0000-4000-8000-000000000001' and summary_edited = false returning 1
)
select is((select count(*)::int from u), 0, 'the worker''s update, which asks for an unedited summary, leaves an edited one alone');
select is(
  (select summary from public.areas where id = 'a1300000-0000-4000-8000-000000000001'),
  'Friction logs and ideas for my app Scribe.',
  'and the person''s words are still there');

reset role;
select * from finish();
rollback;
