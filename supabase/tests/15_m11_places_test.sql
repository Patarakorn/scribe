-- M11 Places: rows of one real place share a merge_id, a place can be marked as edited or as
-- removed by its owner and by nobody else, and "near me" answers with each real place once and
-- never with a removed one. Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-0000000011aa', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm11a@scribe.test'),
  ('00000000-0000-4000-8000-0000000011bb', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm11b@scribe.test');

insert into public.items (id, user_id, type, status, title, captured_at) values
  ('00000000-0000-4000-8000-0000000011e1', '00000000-0000-4000-8000-0000000011aa', 'screenshot', 'ready', 'M11 first visit', '2026-12-20T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000011e2', '00000000-0000-4000-8000-0000000011aa', 'note', 'ready', 'M11 second visit', '2026-12-27T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000011e9', '00000000-0000-4000-8000-0000000011bb', 'note', 'ready', 'M11 theirs', '2026-12-22T17:00:00Z');

-- Two rows of one real place (the second save's row took the first's position), one place of its
-- own, one the person removed, and somebody else's.
insert into public.places (id, item_id, user_id, ord, name, neighborhood, city, lat, lng, geocode_status, merge_id) values
  ('00000000-0000-4000-8000-0000000011c1', '00000000-0000-4000-8000-0000000011e1', '00000000-0000-4000-8000-0000000011aa', 0, 'M11 Ember & Oak', 'Thonglor', 'Bangkok', 13.7301, 100.5812, 'found', '00000000-0000-4000-8000-0000000011f1'),
  ('00000000-0000-4000-8000-0000000011c2', '00000000-0000-4000-8000-0000000011e2', '00000000-0000-4000-8000-0000000011aa', 0, 'M11 Ember and Oak', 'Thonglor', 'Bangkok', 13.7301, 100.5812, 'found', '00000000-0000-4000-8000-0000000011f1'),
  ('00000000-0000-4000-8000-0000000011c9', '00000000-0000-4000-8000-0000000011e9', '00000000-0000-4000-8000-0000000011bb', 0, 'M11 Their place', 'Ari', 'Bangkok', 13.7790, 100.5440, 'found', '00000000-0000-4000-8000-0000000011f9');
insert into public.places (id, item_id, user_id, ord, name, neighborhood, city, lat, lng, geocode_status) values
  ('00000000-0000-4000-8000-0000000011c3', '00000000-0000-4000-8000-0000000011e1', '00000000-0000-4000-8000-0000000011aa', 1, 'M11 Noodle Bar', 'Ekkamai', 'Bangkok', 13.7200, 100.5850, 'found'),
  ('00000000-0000-4000-8000-0000000011c4', '00000000-0000-4000-8000-0000000011e2', '00000000-0000-4000-8000-0000000011aa', 1, 'M11 Stray', 'Thonglor', 'Bangkok', 13.7310, 100.5820, 'found');
update public.places set removed_at = '2026-12-28T10:00:00Z' where id = '00000000-0000-4000-8000-0000000011c4';

-- ---------------------------------------------------------------- shape
select has_column('public', 'places', 'merge_id', 'a place says which real place it is');
select col_type_is('public', 'places', 'merge_id', 'uuid', 'merge_id is a uuid');
select col_not_null('public', 'places', 'merge_id', 'every row is some real place');
select has_column('public', 'places', 'user_edited', 'a place says whether the person edited it');
select col_type_is('public', 'places', 'user_edited', 'boolean', 'user_edited is a boolean');
select col_not_null('public', 'places', 'user_edited', 'user_edited is always known');
select has_column('public', 'places', 'removed_at', 'a place says when the person removed it from the map');
select col_type_is('public', 'places', 'removed_at', 'timestamp with time zone', 'removed_at is a moment');
select col_is_null('public', 'places', 'removed_at', 'a place that was not removed has none');
select is(
  (select array[user_edited::text, (removed_at is null)::text, (merge_id is not null)::text, (merge_id <> id)::text] from public.places where id = '00000000-0000-4000-8000-0000000011c3'),
  array['false', 'true', 'true', 'true'],
  'a row written without them is not edited, not removed, and a real place of its own'
);
select isnt(
  (select merge_id from public.places where id = '00000000-0000-4000-8000-0000000011c3'),
  (select merge_id from public.places where id = '00000000-0000-4000-8000-0000000011c4'),
  'two rows written without a merge_id are two places'
);
select has_index('public', 'places', 'places_user_id_merge_id_idx', array['user_id', 'merge_id'], 'the rows of one real place are found by an index');
select is((select relrowsecurity from pg_class where oid = 'public.places'::regclass), true, 'places still have row-level security');
-- Counted among the policies that let a caller in. M16 adds restrictive ones for connected apps,
-- which can only take away (supabase/tests/20_m16_mcp_test.sql).
select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'places' and permissive = 'PERMISSIVE'),
  4,
  'with the four policies they had: no new way in'
);

-- ---------------------------------------------------------------- nobody signed in
set local role anon;
select throws_ok($$ select merge_id from public.places $$, '42501', null, 'places need a signed-in person');
select throws_ok($$ update public.places set removed_at = now() $$, '42501', null, 'and cannot be removed by nobody');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000011aa","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.places where merge_id = '00000000-0000-4000-8000-0000000011f1'),
  2,
  'the owner reads both rows of a merged place'
);
with u as (
  update public.places set name = 'M11 The steak place', user_edited = true where merge_id = '00000000-0000-4000-8000-0000000011f1' returning 1
)
select is((select count(*)::int from u), 2, 'the owner renames a place for every save it came from');
with u as (
  update public.places set lat = 13.7400, lng = 100.5900, geocode_status = 'found', user_edited = true where merge_id = '00000000-0000-4000-8000-0000000011f1' returning 1
)
select is((select count(*)::int from u), 2, 'and moves its pin');
with u as (
  update public.places set removed_at = now() where id = '00000000-0000-4000-8000-0000000011c3' returning 1
)
select is((select count(*)::int from u), 1, 'the owner removes a place from the map');
with u as (
  update public.places set removed_at = null where id = '00000000-0000-4000-8000-0000000011c3' returning 1
)
select is((select count(*)::int from u), 1, 'and puts it back');

select is(
  (select array_agg(name order by distance_m) from public.nearby_places(13.7400, 100.5900)),
  array['M11 The steak place', 'M11 Noodle Bar'],
  'near me answers with a merged place once, and never with a removed one'
);
select is(
  (select array[count(*), max(total_count)] from public.nearby_places(13.7400, 100.5900)),
  array[2, 2]::bigint[],
  'and counts it once'
);
select is(
  (select item_id from public.nearby_places(13.7400, 100.5900) where name = 'M11 The steak place'),
  '00000000-0000-4000-8000-0000000011e2'::uuid,
  'under its most recent save'
);

-- ---------------------------------------------------------------- somebody else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000011bb","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.places where merge_id = '00000000-0000-4000-8000-0000000011f1'),
  0,
  'another person reads none of it, even knowing the merge_id'
);
with u as (
  update public.places set removed_at = now(), name = 'Taken', user_edited = true, merge_id = '00000000-0000-4000-8000-0000000011f9'
   where user_id = '00000000-0000-4000-8000-0000000011aa' returning 1
)
select is((select count(*)::int from u), 0, 'and can neither remove, rename nor join it to a place of their own');
select throws_ok(
  $$ insert into public.places (item_id, user_id, ord, name, merge_id)
     values ('00000000-0000-4000-8000-0000000011e1', '00000000-0000-4000-8000-0000000011aa', 9, 'Planted', '00000000-0000-4000-8000-0000000011f1') $$,
  '42501', null, 'nor write a row into it'
);

reset role;
select * from finish();
rollback;
