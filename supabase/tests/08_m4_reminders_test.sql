-- M4 Reminders: completing a repeating reminder keeps the finished occurrence and moves the
-- reminder on, in one step, and only for its owner. Everything here is limited to the two people
-- this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000004a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm4a@scribe.test'),
  ('00000000-0000-4000-8000-00000000004b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm4b@scribe.test');

insert into public.areas (id, user_id, name, emoji) values
  ('00000000-0000-4000-8000-0000000004a1', '00000000-0000-4000-8000-00000000004a', 'M4 Sports', '🏀'),
  ('00000000-0000-4000-8000-0000000004a2', '00000000-0000-4000-8000-00000000004a', 'M4 Fun', '🎈');

insert into public.items (id, user_id, type, status, title, captured_at) values
  ('00000000-0000-4000-8000-0000000004e1', '00000000-0000-4000-8000-00000000004a', 'reel', 'ready', 'Push day with two dumbbells', '2026-12-09T17:00:00Z');

insert into public.reminders (id, user_id, title, due_date, due_time, repeat_rule, flagged, status, source_item_id, created_via, snoozed_until, deleted_at) values
  -- weekly, Monday and Thursday; Dec 21, 2026 is a Monday
  ('00000000-0000-4000-8000-0000000004d1', '00000000-0000-4000-8000-00000000004a', 'M4 Push day', '2026-12-21', '07:00', 'FREQ=WEEKLY;BYDAY=MO,TH', true, 'open', '00000000-0000-4000-8000-0000000004e1', 'manual', '2026-12-21T13:00:00Z', null),
  ('00000000-0000-4000-8000-0000000004d2', '00000000-0000-4000-8000-00000000004a', 'M4 One-off', '2026-12-21', null, null, false, 'open', null, 'manual', null, null),
  ('00000000-0000-4000-8000-0000000004d3', '00000000-0000-4000-8000-00000000004a', 'M4 Deleted repeat', '2026-12-21', null, 'FREQ=DAILY', false, 'open', null, 'manual', null, '2026-12-20T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000004d4', '00000000-0000-4000-8000-00000000004a', 'M4 Finished repeat', '2026-12-21', null, 'FREQ=DAILY', false, 'done', null, 'manual', null, null);

insert into public.reminder_areas (reminder_id, area_id, user_id) values
  ('00000000-0000-4000-8000-0000000004d1', '00000000-0000-4000-8000-0000000004a1', '00000000-0000-4000-8000-00000000004a'),
  ('00000000-0000-4000-8000-0000000004d1', '00000000-0000-4000-8000-0000000004a2', '00000000-0000-4000-8000-00000000004a');

-- ---------------------------------------------------------------- shape
select has_function('public', 'advance_reminder', array['uuid', 'date', 'uuid'], 'advance_reminder exists');
select isnt_definer('public', 'advance_reminder', array['uuid', 'date', 'uuid'], 'it runs as the caller, so row-level security decides whose reminder it may touch');

set local role anon;
select throws_ok(
  $$ select public.advance_reminder('00000000-0000-4000-8000-0000000004d1', '2026-12-24', '00000000-0000-4000-8000-0000000004c1') $$,
  '42501', null, 'it needs a signed-in person');
reset role;

-- ---------------------------------------------------------------- someone else
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000004b","role":"authenticated"}', true);
select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004d1', '2026-12-24', '00000000-0000-4000-8000-0000000004c9'),
  false, 'another person cannot advance the reminder');
reset role;
select is((select due_date from public.reminders where id = '00000000-0000-4000-8000-0000000004d1'), '2026-12-21'::date, 'and it has not moved');
select is((select count(*)::int from public.reminders where id = '00000000-0000-4000-8000-0000000004c9'), 0, 'and nothing was added');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000004a","role":"authenticated"}', true);

select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004d1', '2026-12-24', '00000000-0000-4000-8000-0000000004c1'),
  true, 'the owner advances a repeating reminder');
select is((select due_date from public.reminders where id = '00000000-0000-4000-8000-0000000004d1'), '2026-12-24'::date, 'it moves to the next day');
select is((select snoozed_until from public.reminders where id = '00000000-0000-4000-8000-0000000004d1'), null, 'a snooze does not carry over');
select results_eq(
  $$ select status, repeat_rule, due_time::text from public.reminders where id = '00000000-0000-4000-8000-0000000004d1' $$,
  $$ values ('open', 'FREQ=WEEKLY;BYDAY=MO,TH', '07:00:00') $$,
  'and stays open with its repeat and its time');

select results_eq(
  $$ select title, status, due_date, due_time::text, repeat_rule, flagged, source_item_id, created_via
     from public.reminders where id = '00000000-0000-4000-8000-0000000004c1' $$,
  $$ values ('M4 Push day', 'done', '2026-12-21'::date, '07:00:00', null::text, true, '00000000-0000-4000-8000-0000000004e1'::uuid, 'manual') $$,
  'the finished occurrence is kept as it was, done, with no repeat of its own');
select isnt((select completed_at from public.reminders where id = '00000000-0000-4000-8000-0000000004c1'), null, 'with the time it was finished');
select is((select user_id from public.reminders where id = '00000000-0000-4000-8000-0000000004c1'), '00000000-0000-4000-8000-00000000004a'::uuid, 'and belongs to the same person');
select results_eq(
  $$ select area_id from public.reminder_areas where reminder_id = '00000000-0000-4000-8000-0000000004c1' order by area_id $$,
  $$ values ('00000000-0000-4000-8000-0000000004a1'::uuid), ('00000000-0000-4000-8000-0000000004a2'::uuid) $$,
  'in the same Areas');

-- The same call again (the answer to the first was lost): nothing more happens.
select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004d1', '2026-12-24', '00000000-0000-4000-8000-0000000004c1'),
  true, 'sending the same completion again is accepted');
select is((select due_date from public.reminders where id = '00000000-0000-4000-8000-0000000004d1'), '2026-12-24'::date, 'and does not move it a second time');
select is((select count(*)::int from public.reminders where title = 'M4 Push day' and status = 'done'), 1, 'or keep a second copy');

-- ---------------------------------------------------------------- what it refuses
select throws_ok(
  $$ select public.advance_reminder('00000000-0000-4000-8000-0000000004d2', '2026-12-22', '00000000-0000-4000-8000-0000000004c2') $$,
  '22023', null, 'a reminder with no repeat cannot be advanced');
select throws_ok(
  $$ select public.advance_reminder('00000000-0000-4000-8000-0000000004d1', '2026-12-24', '00000000-0000-4000-8000-0000000004c3') $$,
  '22023', null, 'the next day must be after the one it has');
select throws_ok(
  $$ select public.advance_reminder('00000000-0000-4000-8000-0000000004d1', null, '00000000-0000-4000-8000-0000000004c3') $$,
  '22023', null, 'and must be given');
select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004d3', '2026-12-22', '00000000-0000-4000-8000-0000000004c4'),
  false, 'a deleted reminder is not advanced');
select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004d4', '2026-12-22', '00000000-0000-4000-8000-0000000004c5'),
  false, 'nor one that is already done');
select is(
  public.advance_reminder('00000000-0000-4000-8000-0000000004ff', '2026-12-22', '00000000-0000-4000-8000-0000000004c6'),
  false, 'nor one that does not exist');
reset role;

select is(
  (select count(*)::int from public.reminders where user_id = '00000000-0000-4000-8000-00000000004a' and id::text like '00000000-0000-4000-8000-0000000004c%'),
  1, 'only the one finished occurrence was written');

select * from finish();
rollback;
