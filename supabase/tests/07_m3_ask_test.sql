-- M3 Ask: search over a person's own saves (words and meaning, fused), saved places by distance,
-- a one-line summary on conversations, and counters for questions and web searches that only
-- the server can move. Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(54);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000003a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm3a@scribe.test'),
  ('00000000-0000-4000-8000-00000000003b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm3b@scribe.test');

-- A vector that points along one axis, so two texts are "the same meaning" when they share a number.
create function pg_temp.axis(n integer) returns extensions.vector
language sql immutable as $$
  select ('[' || array_to_string(array(select case when g = n then 1 else 0 end from generate_series(1, 1536) g), ',') || ']')::extensions.vector(1536)
$$;

insert into public.areas (id, user_id, name, emoji) values
  ('00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-00000000003a', 'M3 Travel', '✈️'),
  ('00000000-0000-4000-8000-0000000003a2', '00000000-0000-4000-8000-00000000003a', 'M3 Fun', '🎈'),
  ('00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-00000000003b', 'M3 Theirs', '🕵️');

insert into public.items (id, user_id, type, status, title, captured_at, deleted_at) values
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 'reel', 'ready', 'Six counters in Tokyo', '2026-12-12T17:00:00Z', null),
  ('00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-00000000003a', 'document', 'ready', 'Rail passes', '2026-12-06T17:00:00Z', null),
  ('00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-00000000003a', 'screenshot', 'ready', 'Hot pot night', '2026-12-18T17:00:00Z', null),
  ('00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-00000000003a', 'reel', 'ready', 'Deleted reel', '2026-12-12T17:00:00Z', '2026-12-13T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-00000000003a', 'reel', 'queued', 'Unread reel', '2026-12-12T17:00:00Z', null),
  ('00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-00000000003b', 'reel', 'ready', 'Their reel', '2026-12-12T17:00:00Z', null);

insert into public.item_areas (item_id, area_id, user_id) values
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-00000000003a'),
  ('00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-00000000003a'),
  ('00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-0000000003a2', '00000000-0000-4000-8000-00000000003a'),
  ('00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-00000000003a'),
  ('00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-00000000003a'),
  ('00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-00000000003b');

insert into public.item_chunks (item_id, user_id, ord, content, t_start_seconds, embedding) values
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 0, 'Where to eat in Tokyo: six counters worth the wait', 8, pg_temp.axis(1)),
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 1, 'Sushi Nami is a standing bar in Yurakucho', 14, pg_temp.axis(5)),
  ('00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-00000000003a', 0, 'Rail passes for Tokyo and beyond', null, pg_temp.axis(2)),
  ('00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-00000000003a', 0, 'The grocery list for hot pot night', null, pg_temp.axis(3)),
  ('00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-00000000003a', 0, 'Where to eat in Tokyo, deleted', null, pg_temp.axis(1)),
  ('00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-00000000003a', 0, 'Where to eat in Tokyo, not read yet', null, pg_temp.axis(1)),
  ('00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-00000000003b', 0, 'Where to eat in Tokyo, theirs', null, pg_temp.axis(1));

insert into public.places (id, item_id, user_id, ord, name, neighborhood, lat, lng, geocode_status) values
  ('00000000-0000-4000-8000-0000000003c1', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 0, 'Sushi Nami', 'Yurakucho', 35.6751, 139.7633, 'found'),
  ('00000000-0000-4000-8000-0000000003c2', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 1, 'Tsukemen Roku', 'Shinjuku', 35.6909, 139.6983, 'found'),
  ('00000000-0000-4000-8000-0000000003c3', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-00000000003a', 2, 'Somewhere unplaced', null, null, null, 'pending'),
  ('00000000-0000-4000-8000-0000000003c4', '00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-00000000003a', 0, 'On a deleted save', 'Hibiya', 35.6739, 139.7596, 'found'),
  ('00000000-0000-4000-8000-0000000003c5', '00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-00000000003b', 0, 'Theirs', 'Hibiya', 35.6739, 139.7596, 'found');

-- ---------------------------------------------------------------- shape
select col_type_is('public', 'conversations', 'summary', 'text', 'conversations.summary is the drawer''s second line');
select col_is_null('public', 'conversations', 'summary', 'conversations.summary is optional');

select has_function('public', 'hybrid_search', 'hybrid_search exists');
select has_function('public', 'nearby_places', 'nearby_places exists');
select has_function('public', 'claim_chat_usage', array['uuid', 'date', 'text', 'integer'], 'claim_chat_usage exists');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hybrid_search', 'nearby_places', 'claim_chat_usage') and p.prosecdef),
  0,
  'none of the three is SECURITY DEFINER'
);
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hybrid_search', 'nearby_places', 'claim_chat_usage') and p.proconfig = array['search_path=""']),
  3,
  'all three pin an empty search_path'
);
select is(
  (select bool_or(has_function_privilege('anon', p.oid, 'execute')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hybrid_search', 'nearby_places', 'claim_chat_usage')),
  false,
  'none of the three can be called without signing in'
);
select is(
  (select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hybrid_search', 'nearby_places')),
  true,
  'a signed-in person can search and measure'
);
select is(
  has_function_privilege('authenticated', 'public.claim_chat_usage(uuid, date, text, integer)', 'execute'),
  false,
  'a signed-in person cannot call claim_chat_usage'
);
select ok(has_function_privilege('service_role', 'public.claim_chat_usage(uuid, date, text, integer)', 'execute'), 'the server role can');

-- ---------------------------------------------------------------- the server counts questions and web searches
set local role service_role;
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'chat_messages', 2), true, 'the first question of the day is allowed');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'chat_messages', 2), true, 'and the second');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'chat_messages', 2), false, 'the one past the limit is refused');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'web_searches', 1), true, 'web searches have their own count');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'web_searches', 1), false, 'and their own limit');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-24', 'captures', 100), false, 'no other counter can be moved this way');
select is(
  (select array[chat_messages, web_searches, captures] from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000003a' and day = '2026-12-24'),
  array[2, 1, 0],
  'a refused claim is not counted'
);
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003b', '2026-12-24', 'chat_messages', 2), true, 'each person has their own count');
select is(public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-25', 'chat_messages', 2), true, 'a new day starts again');
reset role;

-- ---------------------------------------------------------------- nobody
set local role anon;
select throws_ok($$ select * from public.hybrid_search('tokyo', pg_temp.axis(1)) $$, '42501', null, 'search needs a signed-in person');
select throws_ok($$ select * from public.nearby_places(35.6738, 139.7595) $$, '42501', null, 'so does distance');
reset role;

-- ---------------------------------------------------------------- the owner searches
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000003a","role":"authenticated"}', true);

select throws_ok(
  $$ select public.claim_chat_usage('00000000-0000-4000-8000-00000000003a', '2026-12-26', 'chat_messages', 1000) $$,
  '42501', null, 'a signed-in person cannot move their own question counter'
);
select is(
  (select array_agg(item_id order by score desc) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1))),
  array['00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003e2']::uuid[],
  'a match in words and meaning comes first, a match in words alone second; deleted, unread and other people''s saves never come back'
);
select is(
  (select snippet from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1)) limit 1),
  'Where to eat in Tokyo: six counters worth the wait',
  'the snippet is the best passage of the save'
);
select is(
  (select t_start_seconds from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1)) limit 1),
  8::numeric,
  'with the moment it starts at'
);
select is(
  (select array_agg(t_start_seconds) from public.hybrid_search('sushi nami', pg_temp.axis(9))),
  array[14::numeric],
  'another passage of the same save can be the best one'
);
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1)) where item_id = '00000000-0000-4000-8000-0000000003e1'),
  1,
  'a save comes back once, however many passages match'
);
select is(
  (select array_agg(item_id) from public.hybrid_search('zzzz', pg_temp.axis(3))),
  array['00000000-0000-4000-8000-0000000003e3']::uuid[],
  'a match in meaning alone is found'
);
select ok(
  (select similarity > 0.99 from public.hybrid_search('zzzz', pg_temp.axis(3))),
  'and says how close it is'
);
select is_empty($$ select * from public.hybrid_search('zzzz', pg_temp.axis(9)) $$, 'nothing close in words or meaning returns nothing');
select is(
  (select array_agg(item_id) from public.hybrid_search('tokyo', null)),
  array['00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003e2']::uuid[],
  'words still work without an embedding'
);
select is_empty($$ select * from public.hybrid_search('', pg_temp.axis(9)) $$, 'an empty question is not an error');
select is_empty($$ select * from public.hybrid_search('the of and', pg_temp.axis(9)) $$, 'nor is one made of small words');

-- ---------------------------------------------------------------- each filter narrows
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), area_ids => array['00000000-0000-4000-8000-0000000003a2']::uuid[])),
  0,
  'an Area filter leaves out saves in other Areas'
);
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), area_ids => array['00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-0000000003a2']::uuid[])),
  2,
  'several Areas are any of them'
);
select is(
  (select array_agg(item_id) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), types => array['document'])),
  array['00000000-0000-4000-8000-0000000003e2']::uuid[],
  'a type filter keeps that type'
);
select is(
  (select array_agg(item_id) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), saved_after => '2026-12-10T00:00:00Z')),
  array['00000000-0000-4000-8000-0000000003e1']::uuid[],
  'saved_after keeps newer saves'
);
select is(
  (select array_agg(item_id) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), saved_before => '2026-12-10T00:00:00Z')),
  array['00000000-0000-4000-8000-0000000003e2']::uuid[],
  'saved_before keeps older saves'
);
select is(
  (select array_agg(item_id) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), item_ids => array['00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003e6']::uuid[])),
  array['00000000-0000-4000-8000-0000000003e2']::uuid[],
  'a save filter keeps that save, and cannot reach another person''s'
);
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), area_ids => array[]::uuid[])),
  0,
  'an empty filter matches nothing'
);
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), match_count => 1)),
  1,
  'match_count caps the saves returned'
);
select is(
  (select count(*)::int from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1), match_count => 100000)),
  2,
  'a huge match_count is cut down, not an error'
);

-- ---------------------------------------------------------------- the owner measures distance
select is(
  (select array_agg(name order by distance_m) from public.nearby_places(35.6738, 139.7595)),
  array['Sushi Nami', 'Tsukemen Roku'],
  'places come back nearest first, without unplaced ones, deleted saves or other people''s'
);
select ok(
  (select distance_m between 300 and 450 from public.nearby_places(35.6738, 139.7595) where name = 'Sushi Nami'),
  'Hibiya to Yurakucho is a few hundred metres'
);
select ok(
  (select distance_m between 5500 and 6200 from public.nearby_places(35.6738, 139.7595) where name = 'Tsukemen Roku'),
  'and Shinjuku is about six kilometres'
);
select is(
  (select array_agg(name) from public.nearby_places(35.6738, 139.7595, radius_m => 1000)),
  array['Sushi Nami'],
  'the radius is respected'
);
select is(
  (select array[count(*), max(total_count)] from public.nearby_places(35.6738, 139.7595, match_count => 1)),
  array[1, 2]::bigint[],
  'match_count caps the rows, and total_count still says how many there are'
);
select is(
  (select array[place_lat, place_lng] from public.nearby_places(35.6738, 139.7595, match_count => 1)),
  array[35.6751, 139.7633]::double precision[],
  'each row carries where the place is'
);
select is_empty($$ select * from public.nearby_places(40.7128, -74.0060) $$, 'nothing saved near New York');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000003b","role":"authenticated"}', true);
select is(
  (select array_agg(item_id) from public.hybrid_search('where to eat in Tokyo', pg_temp.axis(1))),
  array['00000000-0000-4000-8000-0000000003e6']::uuid[],
  'another person finds only their own save'
);
select is(
  (select array_agg(name) from public.nearby_places(35.6738, 139.7595)),
  array['Theirs'],
  'and only their own place'
);
reset role;

-- ---------------------------------------------------------------- the drawer's order
insert into public.conversations (id, user_id, title, updated_at) values
  ('00000000-0000-4000-8000-0000000003d1', '00000000-0000-4000-8000-00000000003a', 'Eating in Tokyo', '2026-12-01T09:00:00Z');
update public.conversations set deleted_at = now() where id = '00000000-0000-4000-8000-0000000003d1';
update public.conversations set deleted_at = null where id = '00000000-0000-4000-8000-0000000003d1';
select is(
  (select updated_at from public.conversations where id = '00000000-0000-4000-8000-0000000003d1'),
  '2026-12-01T09:00:00Z'::timestamptz,
  'deleting a conversation and taking that back leaves it where it was in the list'
);
update public.conversations set summary = 'Six places from four reels' where id = '00000000-0000-4000-8000-0000000003d1';
select isnt(
  (select updated_at from public.conversations where id = '00000000-0000-4000-8000-0000000003d1'),
  '2026-12-01T09:00:00Z'::timestamptz,
  'any other change still moves it to the top'
);

select * from finish();
rollback;
