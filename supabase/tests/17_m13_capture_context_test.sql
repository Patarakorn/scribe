-- M13: what an Area holds. areas.summary is the rolling description Scribe keeps and the person
-- may rewrite; areas.summary_edited says the person did, so Scribe leaves it alone. Both are the
-- owner's: a second person can neither read nor write them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000013a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm13a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000013b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm13b@scribe.test', '{}');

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
