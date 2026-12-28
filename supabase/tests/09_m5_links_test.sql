-- M5 Links: a place keeps its moment in the video, a job keeps what its reading cost, and a
-- phone's capture token (kept only as a hash) belongs to one person. Everything here is limited
-- to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000005a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm5a@scribe.test'),
  ('00000000-0000-4000-8000-00000000005b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm5b@scribe.test');

insert into public.items (id, user_id, type, status, title, view, source_url, source_platform, source_author, duration_seconds, captured_at) values
  ('00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-00000000005a', 'reel', 'ready', 'M5 Six counters', 'map', 'https://www.instagram.com/reel/C8onigiri/', 'instagram', 'tokyo.eats', 34, '2026-12-27T17:00:00Z'),
  ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-00000000005a', 'video', 'ready', 'M5 Harness talk', 'transcript', 'https://www.youtube.com/watch?v=t00lperm123', 'youtube', 'Agent Lab', 848, '2026-12-27T17:05:00Z');

insert into public.item_chunks (item_id, user_id, ord, content, t_start_seconds) values
  ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-00000000005a', 0, 'Here is the loop.', 42),
  ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-00000000005a', 1, 'So, tools.', 134);

insert into public.job_log (id, user_id, item_id, stage, status, credits) values
  ('00000000-0000-4000-8000-0000000005f1', '00000000-0000-4000-8000-00000000005a', '00000000-0000-4000-8000-0000000005e2', 'extract', 'done', 3);

-- ---------------------------------------------------------------- columns
select has_column('public', 'places', 't_seconds', 'a place has its moment in the video');
select col_type_is('public', 'places', 't_seconds', 'integer', 'the moment is whole seconds');
select has_column('public', 'job_log', 'credits', 'a job records what its reading cost');
select col_type_is('public', 'job_log', 'credits', 'integer', 'credits are whole numbers');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000005a","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.places (item_id, user_id, ord, name, neighborhood, t_seconds) values ('00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-00000000005a', 0, 'Sushi Nami', 'Yurakucho', 8) $$,
  'a place is stored with its moment');
select throws_ok(
  $$ insert into public.places (item_id, user_id, ord, name, t_seconds) values ('00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-00000000005a', 1, 'Before the start', -1) $$,
  '23514', null, 'a moment cannot be before the start');
select is((select count(*)::int from public.item_chunks where item_id = '00000000-0000-4000-8000-0000000005e2' and t_start_seconds = 134), 1, 'the owner reads the timed parts of their transcript');
select throws_ok($$ update public.item_chunks set content = 'changed' $$, '42501', null, 'the app cannot rewrite a transcript');
select is((select credits from public.job_log where id = '00000000-0000-4000-8000-0000000005f1'), 3, 'the owner can see what a reading cost');
select throws_ok($$ update public.job_log set credits = 0 $$, '42501', null, 'the app cannot change what a job cost');

select lives_ok(
  $$ insert into public.devices (id, capture_token_hash) values ('00000000-0000-4000-8000-0000000005d1', repeat('a', 64)) $$,
  'a phone registers the hash of its capture token');
select is((select user_id from public.devices where id = '00000000-0000-4000-8000-0000000005d1'), '00000000-0000-4000-8000-00000000005a'::uuid, 'the token belongs to whoever registered it');
select throws_ok($$ insert into public.devices (capture_token_hash) values ('not-a-hash') $$, '23514', null, 'only a SHA-256 hash is stored, never a token');
select throws_ok($$ insert into public.devices (capture_token_hash) values (upper(repeat('b', 64))) $$, '23514', null, 'a hash is lower-case hex');
select throws_ok(
  $$ insert into public.devices (user_id, capture_token_hash) values ('00000000-0000-4000-8000-00000000005b', repeat('c', 64)) $$,
  '42501', null, 'a token cannot be registered for someone else');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000005b","role":"authenticated"}', true);

select is((select count(*)::int from public.devices), 0, 'another person sees no tokens');
select throws_ok($$ insert into public.devices (capture_token_hash) values (repeat('a', 64)) $$, '23505', null, 'the same token cannot be registered twice');
with x as (update public.devices set capture_token_hash = repeat('d', 64) returning 1)
select is((select count(*)::int from x), 0, 'another person cannot replace a token');
with x as (delete from public.devices returning 1)
select is((select count(*)::int from x), 0, 'another person cannot revoke a token');
select is((select count(*)::int from public.item_chunks), 0, 'another person reads no transcript');
select is((select count(*)::int from public.places), 0, 'another person sees no places');

-- ---------------------------------------------------------------- signing out
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000005a","role":"authenticated"}', true);
with x as (delete from public.devices where id = '00000000-0000-4000-8000-0000000005d1' returning 1)
select is((select count(*)::int from x), 1, 'the owner revokes their own token');

reset role;
select * from finish();
rollback;
