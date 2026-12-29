-- M8 Heavy views: a place keeps the city it is in, the app hears about places as they are found,
-- a save can open as a follow-along or a deck, and none of it is readable or writable by anyone
-- but its owner. Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000008a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm8a@scribe.test'),
  ('00000000-0000-4000-8000-00000000008b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm8b@scribe.test');

insert into public.items (id, user_id, type, status, title, view, view_data, captured_at) values
  ('00000000-0000-4000-8000-0000000008e1', '00000000-0000-4000-8000-00000000008a', 'reel', 'ready', 'M8 six counters', 'map', null, '2026-12-20T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000008e2', '00000000-0000-4000-8000-00000000008a', 'reel', 'ready', 'M8 push day', 'follow_along',
    '{"kind":"workout","total_minutes":25,"ingredients":[],"sections":[{"title":"Press","steps":[{"name":"Incline dumbbell press","detail":null,"sets":4,"reps":"8","rest_seconds":60,"duration_seconds":null,"t_seconds":5}]}]}', '2026-12-21T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000008e3', '00000000-0000-4000-8000-00000000008a', 'document', 'ready', 'M8 lecture', 'deck',
    '{"page_count":1,"key_points":["Two curves."],"pages":[{"n":1,"image_path":"00000000-0000-4000-8000-00000000008a/00000000-0000-4000-8000-0000000008e3/page-001.jpg","title":"Island biogeography","notes":"The title slide."}]}', '2026-12-22T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000008e9', '00000000-0000-4000-8000-00000000008b', 'reel', 'ready', 'M8 theirs', 'map', null, '2026-12-22T17:00:00Z');

insert into public.places (id, item_id, user_id, ord, name, neighborhood, city, lat, lng, geocode_status) values
  ('00000000-0000-4000-8000-0000000008c1', '00000000-0000-4000-8000-0000000008e1', '00000000-0000-4000-8000-00000000008a', 0, 'M8 Sushi Nami', 'Yurakucho', 'Tokyo', 35.6751, 139.7634, 'found'),
  ('00000000-0000-4000-8000-0000000008c2', '00000000-0000-4000-8000-0000000008e1', '00000000-0000-4000-8000-00000000008a', 1, 'M8 Kissa Lune', 'Jimbocho', 'Tokyo', null, null, 'pending'),
  ('00000000-0000-4000-8000-0000000008c9', '00000000-0000-4000-8000-0000000008e9', '00000000-0000-4000-8000-00000000008b', 0, 'M8 Their place', 'Gion', 'Kyoto', 35.0037, 135.7751, 'found');

-- ---------------------------------------------------------------- shape
select has_column('public', 'places', 'city', 'a place has a city');
select col_type_is('public', 'places', 'city', 'text', 'the city is text');
select col_is_null('public', 'places', 'city', 'a place may have no city: older saves and sources that name none');
select is(
  (select count(*)::int from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'places'),
  1,
  'the app hears about places as they are written and located'
);
select is((select relrowsecurity from pg_class where oid = 'public.places'::regclass), true, 'places still have row-level security');
select is(
  (select count(*)::int from public.items where id in ('00000000-0000-4000-8000-0000000008e2', '00000000-0000-4000-8000-0000000008e3') and view in ('follow_along', 'deck')),
  2,
  'a save can open as a follow-along or as a deck'
);

-- ---------------------------------------------------------------- nobody signed in
set local role anon;
select throws_ok($$ select * from public.places $$, '42501', null, 'places need a signed-in person');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000008a","role":"authenticated"}', true);

select is(
  (select array_agg(name order by ord) from public.places),
  array['M8 Sushi Nami', 'M8 Kissa Lune'],
  'the owner reads every place of their own saves, and only those'
);
select is((select city from public.places where id = '00000000-0000-4000-8000-0000000008c1'), 'Tokyo', 'with its city');
select is(
  (select array_agg(p.name order by p.ord) from public.places p join public.items i on i.id = p.item_id where i.deleted_at is null and p.lat is not null),
  array['M8 Sushi Nami'],
  'the places with a pin, each with its save: what the Places map reads'
);
select lives_ok(
  $$ update public.places set lat = 35.696, lng = 139.758, geocode_status = 'approximate' where id = '00000000-0000-4000-8000-0000000008c2' $$,
  'the phone writes back where it found a place');
select is((select geocode_status from public.places where id = '00000000-0000-4000-8000-0000000008c2'), 'approximate', 'and the place keeps it');
select lives_ok(
  $$ update public.items set view_data = jsonb_set(view_data, '{ingredients}', '[{"text":"2 salmon fillets","done":true}]') where id = '00000000-0000-4000-8000-0000000008e2' $$,
  'the owner ticks an ingredient: the tick is kept in the save''s view');
select is(
  (select view_data -> 'ingredients' -> 0 ->> 'done' from public.items where id = '00000000-0000-4000-8000-0000000008e2'),
  'true',
  'and reads it back');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000008b","role":"authenticated"}', true);

select is((select array_agg(name) from public.places), array['M8 Their place'], 'a second person sees only their own places');
select is((select count(*)::int from public.items where id in ('00000000-0000-4000-8000-0000000008e2', '00000000-0000-4000-8000-0000000008e3')), 0, 'and neither the follow-along nor the deck');
update public.places set city = 'Elsewhere', lat = 0, lng = 0 where id = '00000000-0000-4000-8000-0000000008c1';
delete from public.places where id = '00000000-0000-4000-8000-0000000008c1';
update public.items set view_data = null where id = '00000000-0000-4000-8000-0000000008e3';
select throws_ok(
  $$ insert into public.places (item_id, user_id, name, city) values ('00000000-0000-4000-8000-0000000008e1', '00000000-0000-4000-8000-00000000008a', 'M8 Planted', 'Tokyo') $$,
  '42501', null, 'and cannot add a place to someone else''s save');
select throws_ok(
  $$ insert into public.places (item_id, name, city) values ('00000000-0000-4000-8000-0000000008e1', 'M8 Planted as mine', 'Tokyo') $$,
  '23503', null, 'not even as their own place on that save');

reset role;
select is(
  (select city || ' ' || lat::text from public.places where id = '00000000-0000-4000-8000-0000000008c1'),
  'Tokyo 35.6751',
  'the first person''s place is unchanged and still there');
select isnt(
  (select view_data from public.items where id = '00000000-0000-4000-8000-0000000008e3'),
  null,
  'and so is their deck');

select * from finish();
rollback;
