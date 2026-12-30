-- M15 Quick capture: the share card saves a picture with the phone's capture token. The card has
-- no session, so the server signs one upload address and keeps the thumbnail itself. After its
-- first review M15 adds one column (items.card_device_id: which phone's card made a save) and one
-- function for the server alone (release_capture: a count given back); no table and no policy.
-- This file pins those two and what the widening leans on, so a later change to any of it fails
-- here first:
--
--   * what the two buckets take (a signed address checks the declared type and the size against
--     the bucket, and nothing else does),
--   * that storage has no policy for a caller without a session, so the signed address is the
--     card's only way in,
--   * that a capture token is one hash, of one person, read by the server only,
--   * that the day's limit is counted, and a count given back, by the server alone,
--   * that the mark on a card's save is a plain column of the save, seen by its owner only.
--
-- Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000015a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm15a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000015b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm15b@scribe.test', '{}');

-- ---------------------------------------------------------------- what the buckets take
select is((select public from storage.buckets where id = 'originals'), false, 'originals is private');
select is((select file_size_limit from storage.buckets where id = 'originals'), 26214400::bigint, 'a shared picture can be 25 MB at most');
select ok((select allowed_mime_types @> array['image/jpeg'] from storage.buckets where id = 'originals'), 'originals takes the JPEG the card makes');
select is(
  (select count(*)::int from storage.buckets, unnest(allowed_mime_types) as t(mime) where id = 'originals' and mime not like 'image/%' and mime <> 'application/pdf'),
  0,
  'originals takes pictures and PDFs, nothing that a browser would run');
select is((select public from storage.buckets where id = 'derived'), false, 'derived is private');
select is((select file_size_limit from storage.buckets where id = 'derived'), 10485760::bigint, 'a thumbnail can be 10 MB at most');
select is(
  (select count(*)::int from storage.buckets, unnest(allowed_mime_types) as t(mime) where id = 'derived' and mime not like 'image/%'),
  0,
  'derived takes pictures only');

-- ---------------------------------------------------------------- no way in without a session
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and not (roles = '{authenticated}'::name[])),
  0,
  'every storage policy is for a signed-in person: none for a caller without a session');
select is(
  -- Those that let a caller in. M16 adds one restrictive policy (scribe_objects_app_only), which
  -- can only take away: 20_m16_mcp_test.sql pins it.
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'scribe_objects_%' and permissive = 'PERMISSIVE'),
  4,
  'the four policies of M0 are the only ones Scribe has on files that let a caller in');

-- The server keeps the thumbnail with its own key (which no policy holds back, so that it can is
-- no test). What is tested: it lies in its owner's folder, so the owner's app shows it and nobody else's does.
set local role service_role;
insert into storage.objects (bucket_id, name) values ('derived', '00000000-0000-4000-8000-00000000015a/00000000-0000-4000-8000-0000000015e1/thumb.jpg');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015a","role":"authenticated"}', true);
select is(
  (select count(*)::int from storage.objects where bucket_id = 'derived' and name = '00000000-0000-4000-8000-00000000015a/00000000-0000-4000-8000-0000000015e1/thumb.jpg'),
  1,
  'a thumbnail the server kept is seen by the person whose folder it is in');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015b","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects), 0, 'and by no other person');
select set_config('request.jwt.claims', '', true);
reset role;

set local role anon;
select is((select count(*)::int from storage.objects), 0, 'a caller without a session sees no files');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values ('originals', '00000000-0000-4000-8000-00000000015a/00000000-0000-4000-8000-0000000015e1/original.jpg') $$,
  '42501', null, 'a caller without a session cannot put a file anywhere by itself');
select throws_ok($$ select count(*) from public.devices $$, '42501', null, 'a caller without a session cannot read capture tokens');
select throws_ok($$ select count(*) from public.items $$, '42501', null, 'a caller without a session cannot read saves');
reset role;

-- ---------------------------------------------------------------- one token, one person
select col_is_unique('public', 'devices', 'capture_token_hash', 'a capture token is one row');
select is(
  (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'devices' and column_name not in ('id', 'user_id', 'capture_token_hash', 'last_used_at', 'created_at', 'push_token')),
  0,
  'a phone''s row holds the hash and nothing else of the token');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015a","role":"authenticated"}', true);
select lives_ok(
  $$ insert into public.devices (id, capture_token_hash) values ('00000000-0000-4000-8000-0000000015d1', repeat('5', 64)) $$,
  'a phone registers the hash of its capture token');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015b","role":"authenticated"}', true);
select is((select count(*)::int from public.devices), 0, 'another person cannot see it');
select throws_ok(
  $$ insert into public.devices (capture_token_hash) values (repeat('5', 64)) $$,
  '23505', null, 'and cannot register the same token for themselves');

-- ---------------------------------------------------------------- the day's limit is the server's
select throws_ok(
  $$ select public.claim_capture('00000000-0000-4000-8000-00000000015b', current_date, 100) $$,
  '42501', null, 'a signed-in person cannot count a capture');
reset role;
set local role anon;
select throws_ok(
  $$ select public.claim_capture('00000000-0000-4000-8000-00000000015a', current_date, 100) $$,
  '42501', null, 'nor can a caller without a session');
reset role;

set local role service_role;
select is(public.claim_capture('00000000-0000-4000-8000-00000000015a', current_date, 1), true, 'the server counts a shared picture as a capture');
select is(public.claim_capture('00000000-0000-4000-8000-00000000015a', current_date, 1), false, 'and refuses the next one at the limit');
select is(
  (select user_id from public.devices where capture_token_hash = repeat('5', 64)),
  '00000000-0000-4000-8000-00000000015a'::uuid,
  'the server finds whose token a hash is');
reset role;

-- ---------------------------------------------------------------- a count given back (after the review)
-- A card's picture is counted before it is saved; when it turns out to be saved already, the count goes back.
select is((select prosecdef from pg_proc where oid = 'public.release_capture(uuid, date)'::regprocedure), false, 'release_capture runs as its caller');
select is(
  (select proconfig from pg_proc where oid = 'public.release_capture(uuid, date)'::regprocedure),
  array['search_path=""'],
  'and with an empty search path');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015a","role":"authenticated"}', true);
select throws_ok(
  $$ select public.release_capture('00000000-0000-4000-8000-00000000015a', current_date) $$,
  '42501', null, 'a signed-in person cannot give themselves a capture back');
select set_config('request.jwt.claims', '', true);
reset role;
set local role anon;
select throws_ok(
  $$ select public.release_capture('00000000-0000-4000-8000-00000000015a', current_date) $$,
  '42501', null, 'nor can a caller without a session');
reset role;

set local role service_role;
select lives_ok($$ select public.release_capture('00000000-0000-4000-8000-00000000015a', current_date) $$, 'the server gives a count back');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000015a' and day = current_date), 0, 'the day is one capture lighter');
select is(public.claim_capture('00000000-0000-4000-8000-00000000015a', current_date, 1), true, 'so the capture that was refused can be made');
select lives_ok(
  $$ select public.release_capture('00000000-0000-4000-8000-00000000015a', current_date), public.release_capture('00000000-0000-4000-8000-00000000015a', current_date) $$,
  'giving back more than was counted is no error');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000015a' and day = current_date), 0, 'and never goes below nothing');
select lives_ok($$ select public.release_capture('00000000-0000-4000-8000-00000000015b', current_date) $$, 'a day nothing was counted on is left alone');
select is((select count(*)::int from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000015b'), 0, 'and gets no row');
reset role;

-- ---------------------------------------------------------------- which phone's card made a save
select has_column('public', 'items', 'card_device_id', 'a save says which phone''s card made it');
select col_type_is('public', 'items', 'card_device_id', 'uuid', 'by that phone''s id');
select col_is_null('public', 'items', 'card_device_id', 'and says nothing when the app made it');
select col_hasnt_default('public', 'items', 'card_device_id', 'which is what a save made without it says');

set local role service_role;
insert into public.items (id, user_id, type, status, card_device_id)
values ('00000000-0000-4000-8000-0000000015e2', '00000000-0000-4000-8000-00000000015a', 'photo', 'queued', '00000000-0000-4000-8000-0000000015d1');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015a","role":"authenticated"}', true);
select is(
  (select card_device_id from public.items where id = '00000000-0000-4000-8000-0000000015e2'),
  '00000000-0000-4000-8000-0000000015d1'::uuid,
  'the mark is part of the save, which its owner reads');
-- Signing out removes the phone's row. The mark stays, so the sweep still knows the save was a card's.
delete from public.devices where id = '00000000-0000-4000-8000-0000000015d1';
select is(
  (select card_device_id from public.items where id = '00000000-0000-4000-8000-0000000015e2'),
  '00000000-0000-4000-8000-0000000015d1'::uuid,
  'and it outlives the phone''s row');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000015b","role":"authenticated"}', true);
select is((select count(*)::int from public.items where id = '00000000-0000-4000-8000-0000000015e2'), 0, 'another person sees neither the save nor its mark');
select set_config('request.jwt.claims', '', true);
reset role;

select * from finish();
rollback;
