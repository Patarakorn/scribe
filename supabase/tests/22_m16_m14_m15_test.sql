-- M16 on the tree that holds M14 and M15: what a connected app reads of what they added.
--
-- Neither added a table. M14 added a column to a table closed to apps (item_relations.t_seconds)
-- and no function. M15 added a column to items (card_device_id) and one function for the server
-- alone (release_capture). Both meet the restrictive policies M16's migrations put on every table
-- before them, because a policy is about rows, and new columns are in the same rows. No M16
-- migration after them was needed. This file pins what that means:
--
--   * M14: what is attached to a recording, and what is sent to join a save (`joins`), is out of
--     the Areas from the moment it is saved, so an app reads neither, nor their text or places;
--     the recording and the save they join are the app's to read. A page shown again (the sweeper,
--     an Undo) is read again, because the policy asks the mark and keeps no list. A save deleted
--     with its pages takes them all out of an app's reach. Which save is a page of which, and the
--     second a thing was attached at, stay closed.
--   * M15: a picture the share card made is queued until its file is there and read, and an app
--     reads it only once it is ready; one the worker failed is not read at all. The mark that
--     says which phone made it is a column of the save: an app that reads the save reads it.
--     That is accepted (docs/DEVIATIONS.md, M16, "Merged with M14 and M15"), and pinned here so
--     that a change to it is a choice.
--   * Neither added anything a signed-in caller can run: release_capture is the server's.
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-00000000022a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16m14m15@scribe.test');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method)
values ('c11e0000-0000-4000-8000-000000000022', 'dynamic', 'http://127.0.0.1:53682/callback', 'authorization_code,refresh_token', 'Reader', 'public', 'none');
insert into auth.sessions (id, user_id, oauth_client_id, scopes)
values ('5e550000-0000-4000-8000-0000000c022a', '00000000-0000-4000-8000-00000000022a', 'c11e0000-0000-4000-8000-000000000022', 'email');

create schema tests;
grant usage on schema tests to authenticated;

create function tests.as_person() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000022a","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tests.as_connected_app() returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-00000000022a","role":"authenticated","client_id":"c11e0000-0000-4000-8000-000000000022","scope":"email","session_id":"5e550000-0000-4000-8000-0000000c022a"}',
    true
  );
  perform set_config('role', 'authenticated', true);
end $$;
/** What the connected app reads of the saves, by title, in title order. */
create function tests.app_titles() returns text language sql as $$ select coalesce(string_agg(title, ', ' order by title), '') from public.items $$;
grant execute on function tests.app_titles() to authenticated;

-- The columns and the function this file is about. Should one be renamed, the lines below would pass for nothing.
select has_column('public', 'item_relations', 't_seconds', 'M14: the second a thing was attached to a recording at');
select has_column('public', 'items', 'card_device_id', 'M15: which phone''s share card made a save');
select has_function('public', 'release_capture', array['uuid', 'date'], 'M15: a count given back, for the server');

-- 01: a lecture, ready. 02: a photo attached to it at 0:42; 03: its slides, attached at 0:05;
-- 04: a note added to it afterwards. All three are out of the Areas, as `joins` leaves them.
-- 05: a note sent to join the lecture whose request to combine has not arrived yet (hidden from
-- the start, a page of nothing). 06: a photo the share card saved whose file has not arrived;
-- 07: one whose file was not a picture; 08: one that was read. 09: a save deleted with its page
-- 10, as M14's Delete does.
insert into public.items (id, user_id, type, status, title, raw_text, context_note, view_data, hidden_in_areas, card_device_id, deleted_at, captured_at) values
  ('22000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000022a', 'recording', 'ready', 'Lecture', 'transcript words',  null,
   '{"attached":[{"item_id":"22000000-0000-4000-8000-000000000003","label":"Slides","t":5,"path":"x/original.pdf","bucket":"originals","note":null},{"item_id":"22000000-0000-4000-8000-000000000002","label":"Photo","t":42,"path":"x/original.jpg","bucket":"originals","note":"the board"}],"slides":{"item_id":"22000000-0000-4000-8000-000000000003","key":"k","spans":[{"n":1,"t":0}]}}',
   false, null, null, '2026-12-01 10:00+00'),
  ('22000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000022a', 'photo',     'ready',  'Board photo', 'okapi board words', 'the board', null, true,  null, null, '2026-12-01 10:01+00'),
  ('22000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000022a', 'document',  'ready',  'Slides', 'okapi slide words', null, null, true,  null, null, '2026-12-01 10:02+00'),
  ('22000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-00000000022a', 'note',      'ready',  'Added later', 'okapi later words', null, null, true,  null, null, '2026-12-01 10:03+00'),
  ('22000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-00000000022a', 'note',      'ready',  'On its way to join', 'okapi joining words', null, null, true, null, null, '2026-12-01 10:04+00'),
  ('22000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-00000000022a', 'photo',     'queued', 'Card picture, waiting', null, null, null, false, 'de000022-0000-4000-8000-000000000001', null, '2026-12-02 10:00+00'),
  ('22000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-00000000022a', 'photo',     'failed', 'Card picture, not a picture', null, null, null, false, 'de000022-0000-4000-8000-000000000001', null, '2026-12-02 10:01+00'),
  ('22000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-00000000022a', 'photo',     'ready',  'Card picture, read', 'okapi card words', null, null, false, 'de000022-0000-4000-8000-000000000001', null, '2026-12-02 10:02+00'),
  ('22000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-00000000022a', 'document',  'ready',  'Deleted with its page', 'okapi deleted words', null, null, false, null, now(), '2026-12-03 10:00+00'),
  ('22000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-00000000022a', 'photo',     'ready',  'Its page', 'okapi page words', null, null, true, null, now(), '2026-12-03 10:01+00');
insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, reason, in_guide, t_seconds) values
  ('00000000-0000-4000-8000-00000000022a', '22000000-0000-4000-8000-000000000001', '22000000-0000-4000-8000-000000000002', 'combined', 'accepted', 'attached', true, 42),
  ('00000000-0000-4000-8000-00000000022a', '22000000-0000-4000-8000-000000000001', '22000000-0000-4000-8000-000000000003', 'combined', 'accepted', 'attached', true, 5),
  ('00000000-0000-4000-8000-00000000022a', '22000000-0000-4000-8000-000000000001', '22000000-0000-4000-8000-000000000004', 'combined', 'accepted', 'attached', true, null),
  ('00000000-0000-4000-8000-00000000022a', '22000000-0000-4000-8000-000000000009', '22000000-0000-4000-8000-000000000010', 'combined', 'accepted', 'added', true, null);
insert into public.item_chunks (user_id, item_id, ord, content)
select '00000000-0000-4000-8000-00000000022a', id, 0, raw_text from public.items where user_id = '00000000-0000-4000-8000-00000000022a' and raw_text is not null;
insert into public.places (user_id, item_id, ord, name, lat, lng, geocode_status)
select '00000000-0000-4000-8000-00000000022a', id, 0, title || ' place', 13.73, 100.58, 'found' from public.items where user_id = '00000000-0000-4000-8000-00000000022a';

-- ---------------------------------------------------------------- the person, for comparison
select tests.as_person();
select is((select count(*)::int from public.items), 10, 'the person reads every save of theirs, hidden, queued, failed and deleted ones too');
select is((select count(*)::int from public.item_relations), 4, 'and which save is a page of which');
select is((select t_seconds from public.item_relations where child_item_id = '22000000-0000-4000-8000-000000000002'), 42::numeric, 'and the second a thing was attached at');

-- ---------------------------------------------------------------- a connected app
reset role;
select tests.as_connected_app();
select is(public.caller_kind(), 'app', 'the caller below is a connected app');

select is(
  tests.app_titles(),
  'Card picture, read, Lecture',
  'an app reads the lecture and the card''s picture that was read: no attachment, nothing on its way to join, no picture still waiting or failed, nothing deleted'
);
select is((select count(*)::int from public.items where id in ('22000000-0000-4000-8000-000000000002', '22000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000004')), 0, 'an attachment is not read by its id');
select is((select count(*)::int from public.item_chunks where content like 'okapi%'), 1, 'of the words, only the card picture''s are searchable for an app');
select is((select count(*)::int from public.places), 2, 'and only the places of the two saves it may read');
select is((select count(*)::int from public.item_relations), 0, 'which save is a page of which, and when it was attached, are closed');
select is((select count(*)::int from public.hybrid_search('okapi', null)), 1, 'the database''s search finds one save for an app');
select is((select (view_data -> 'attached' -> 1 ->> 'label') from public.items where id = '22000000-0000-4000-8000-000000000001'), 'Photo', 'the lecture''s view, with what was attached by label, is a column of a row it reads (rows can be hidden from an app, columns cannot)');
select is(
  (select card_device_id::text from public.items where id = '22000000-0000-4000-8000-000000000008'),
  'de000022-0000-4000-8000-000000000001',
  'and so is the mark of the phone whose card made a save it reads: accepted, not hidden'
);

-- Writes: an app can neither mark a save as its own phone's, nor move an attachment's second, nor give itself a count back.
select results_eq($$ with changed as (update public.items set card_device_id = null where id = '22000000-0000-4000-8000-000000000008' returning 1) select count(*)::int from changed $$, array[0], 'an app cannot clear the mark on a card''s save');
select results_eq($$ with changed as (update public.items set hidden_in_areas = false where id = '22000000-0000-4000-8000-000000000002' returning 1) select count(*)::int from changed $$, array[0], 'nor show an attachment in the Areas');
select throws_ok($$ update public.item_relations set t_seconds = 1 $$, '42501', null, 'nor move the second a thing was attached at (the column is the server''s alone)');
select throws_ok($$ select public.release_capture('00000000-0000-4000-8000-00000000022a', current_date) $$, '42501', null, 'nor give the person''s day a capture back');
select throws_ok(
  $$ insert into public.items (id, user_id, type, status, card_device_id) values ('22000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-00000000022a', 'photo', 'queued', 'de000022-0000-4000-8000-000000000001') $$,
  '42501', null, 'nor save a picture as if a card had');

-- ---------------------------------------------------------------- the same rows, as they change
reset role;
-- The worker reads the card's waiting picture; the sweeper shows the note that never joined
-- anything (M14: hidden behind nothing for an hour).
update public.items set status = 'ready', raw_text = 'okapi arrived words' where id = '22000000-0000-4000-8000-000000000006';
update public.items set hidden_in_areas = false where id = '22000000-0000-4000-8000-000000000005';
select tests.as_connected_app();
select is(
  tests.app_titles(),
  'Card picture, read, Card picture, waiting, Lecture, On its way to join',
  'once read, the card''s picture is an app''s to read, and so is a save the sweeper showed again'
);
-- The person brings the deleted save back with Undo, and its page with it: the page is still a page.
reset role;
update public.items set deleted_at = null where id in ('22000000-0000-4000-8000-000000000009', '22000000-0000-4000-8000-000000000010');
select tests.as_connected_app();
select is((select count(*)::int from public.items where id = '22000000-0000-4000-8000-000000000009'), 1, 'a save brought back with its pages is read again');
select is((select count(*)::int from public.items where id = '22000000-0000-4000-8000-000000000010'), 0, 'and its page is still not read by itself');
-- The person takes the photo out of the lecture (Undo of an add): it is a save of its own.
reset role;
update public.items set hidden_in_areas = false where id = '22000000-0000-4000-8000-000000000002';
select tests.as_connected_app();
select is((select count(*)::int from public.items where id = '22000000-0000-4000-8000-000000000002'), 1, 'a photo taken out of the recording is read as a save of its own');

-- ---------------------------------------------------------------- the same app, gone
reset role;
delete from auth.sessions where id = '5e550000-0000-4000-8000-0000000c022a';
select tests.as_connected_app();
select is(public.caller_kind(), 'app_gone', 'the app is removed');
select is(tests.app_titles(), '', 'and reads no save, the card''s pictures included');

-- ---------------------------------------------------------------- nothing new to run
reset role;
select is(has_function_privilege('authenticated', 'public.release_capture(uuid, date)', 'execute'), false, 'a signed-in caller cannot run release_capture');
select is(has_function_privilege('anon', 'public.release_capture(uuid, date)', 'execute'), false, 'nor can a caller without a session');
select is(has_function_privilege('service_role', 'public.release_capture(uuid, date)', 'execute'), true, 'the server can');
select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('items', 'item_relations') and permissive = 'RESTRICTIVE'),
  5,
  'items keeps its four restrictive policies and item_relations its one'
);

select * from finish();
rollback;
