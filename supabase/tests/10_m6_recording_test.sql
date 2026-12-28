-- M6 Recording: a save can be "recording", a segment keeps its overlap and the gap before it,
-- the app reads its segments but never writes them, typed notes are the owner's alone, and the
-- day's recorded seconds are counted by the server only. Everything here is limited to the two
-- people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000006a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm6a@scribe.test'),
  ('00000000-0000-4000-8000-00000000006b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm6b@scribe.test');

-- ---------------------------------------------------------------- columns
select has_column('public', 'items', 'recovered_seconds', 'a recording keeps how far it was recovered');
select has_column('public', 'items', 'audio_deleted_at', 'a recording keeps when its audio was deleted');
select has_column('public', 'recording_segments', 'overlap_seconds', 'a segment keeps how much of it repeats the one before');
select has_column('public', 'recording_segments', 'gap_seconds', 'a segment keeps the interruption before it');
select has_column('public', 'recording_segments', 'attempts', 'a segment counts its tries');
select has_column('public', 'recording_segments', 'error', 'a segment keeps why it failed');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000006a","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.items (id, user_id, type, status, title, captured_at) values ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-00000000006a', 'recording', 'recording', 'M6 Lecture', '2026-12-28T15:00:00Z') $$,
  'a save can be a recording in progress');
select throws_ok(
  $$ insert into public.items (user_id, type, status, captured_at) values ('00000000-0000-4000-8000-00000000006a', 'recording', 'listening', '2026-12-28T15:00:00Z') $$,
  '23514', null, 'any other new status is still refused');
select throws_ok(
  $$ update public.items set recovered_seconds = -5 where id = '00000000-0000-4000-8000-0000000006e1' $$,
  '23514', null, 'a recovered length cannot be negative');

select throws_ok(
  $$ insert into public.recording_segments (item_id, user_id, ord, audio_path) values ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-00000000006a', 0, 'x') $$,
  '42501', null, 'the app cannot write a segment');

select lives_ok(
  $$ insert into public.recording_notes (id, item_id, t_seconds, text) values ('00000000-0000-4000-8000-0000000006c1', '00000000-0000-4000-8000-0000000006e1', 75, 'Ask about the midterm') $$,
  'the owner types a note into their recording');
select is((select user_id from public.recording_notes where id = '00000000-0000-4000-8000-0000000006c1'), '00000000-0000-4000-8000-00000000006a'::uuid, 'the note belongs to whoever typed it');
select throws_ok(
  $$ insert into public.recording_notes (item_id, t_seconds, text) values ('00000000-0000-4000-8000-0000000006e1', -1, 'Before the start') $$,
  '23514', null, 'a note cannot be before the start');
select throws_ok(
  $$ insert into public.recording_notes (item_id, t_seconds, text) values ('00000000-0000-4000-8000-0000000006e1', 5, '   ') $$,
  '23514', null, 'a note cannot be empty');

-- ---------------------------------------------------------------- the server writes segments
reset role;
select lives_ok(
  $$ insert into public.recording_segments (item_id, user_id, ord, t_start_seconds, t_end_seconds, overlap_seconds, gap_seconds, audio_path, status)
     values ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-00000000006a', 0, 0, 61.03, 0, 0, '00000000-0000-4000-8000-00000000006a/00000000-0000-4000-8000-0000000006e1/seg-0000.m4a', 'done'),
            ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-00000000006a', 1, 60, 121.05, 1.03, 0, '00000000-0000-4000-8000-00000000006a/00000000-0000-4000-8000-0000000006e1/seg-0001.m4a', 'queued') $$,
  'the server stores segments with their overlap');
select throws_ok(
  $$ insert into public.recording_segments (item_id, user_id, ord, overlap_seconds) values ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-00000000006a', 2, -1) $$,
  '23514', null, 'an overlap cannot be negative');
select is((select attempts from public.recording_segments where item_id = '00000000-0000-4000-8000-0000000006e1' and ord = 0), 0, 'a new segment has not been tried');

select lives_ok(
  $$ select public.bump_recording('00000000-0000-4000-8000-00000000006a', '2026-12-28', 61) $$,
  'the server counts recorded seconds');
select public.bump_recording('00000000-0000-4000-8000-00000000006a', '2026-12-28', 60);
select is((select recording_seconds from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000006a' and day = '2026-12-28'), 121, 'the seconds of a day add up');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000006a","role":"authenticated"}', true);

select is((select count(*)::int from public.recording_segments where item_id = '00000000-0000-4000-8000-0000000006e1'), 2, 'the owner reads their segments');
select throws_ok($$ update public.recording_segments set text = 'changed' $$, '42501', null, 'the app cannot rewrite a segment');
select throws_ok($$ delete from public.recording_segments $$, '42501', null, 'the app cannot delete a segment');
select throws_ok(
  $$ select public.bump_recording('00000000-0000-4000-8000-00000000006a', '2026-12-28', 100000) $$,
  '42501', null, 'the app cannot count seconds itself');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000006b","role":"authenticated"}', true);

select is((select count(*)::int from public.recording_segments), 0, 'another person sees no segments');
select is((select count(*)::int from public.recording_notes), 0, 'another person sees no notes');
select throws_ok(
  $$ insert into public.recording_notes (item_id, t_seconds, text) values ('00000000-0000-4000-8000-0000000006e1', 10, 'Not mine') $$,
  '23503', null, 'another person cannot add a note to this recording');
with x as (update public.items set status = 'ready' where id = '00000000-0000-4000-8000-0000000006e1' returning 1)
select is((select count(*)::int from x), 0, 'another person cannot close this recording');

reset role;
select * from finish();
rollback;
