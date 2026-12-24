-- M2 library: cover states on Areas, "Rewriting…" and the calendar mark on saves, cover jobs in
-- the job log, and a cover counter that only the server can move and that stops at the limit.
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000002a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm2a@scribe.test'),
  ('00000000-0000-4000-8000-00000000002b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm2b@scribe.test');

-- ---------------------------------------------------------------- shape
select col_type_is('public', 'areas', 'cover_status', 'text', 'areas.cover_status is text');
select col_not_null('public', 'areas', 'cover_status', 'areas.cover_status is always set');
select col_default_is('public', 'areas', 'cover_status', 'none', 'a new Area has no cover yet');
select col_type_is('public', 'areas', 'cover_focus', 'text', 'areas.cover_focus says where the subject sits');
select col_type_is('public', 'areas', 'cover_job_id', 'uuid', 'areas.cover_job_id names the job that is painting');
select col_type_is('public', 'areas', 'cover_claimed_at', 'timestamp with time zone', 'areas.cover_claimed_at says when painting was asked for');
select col_type_is('public', 'items', 'rewriting', 'boolean', 'items.rewriting is a flag');
select col_not_null('public', 'items', 'rewriting', 'items.rewriting is always set');
select col_default_is('public', 'items', 'rewriting', 'false', 'a save is not being rewritten until asked');
select col_type_is('public', 'items', 'calendar_added_at', 'timestamp with time zone', 'items.calendar_added_at marks an event added to Calendar');
select col_type_is('public', 'job_log', 'area_id', 'uuid', 'job_log.area_id names the Area of a cover job');
select col_is_null('public', 'job_log', 'area_id', 'job_log.area_id is optional');
select has_index('public', 'job_log', 'job_log_area_id_idx', 'cover jobs can be found by Area');
select has_function('public', 'claim_cover_generation', array['uuid', 'date', 'integer'], 'claim_cover_generation exists');
select is(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'claim_cover_generation'),
  false,
  'claim_cover_generation is SECURITY INVOKER'
);
select is(
  (select p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'claim_cover_generation'),
  array['search_path=""'],
  'claim_cover_generation pins an empty search_path'
);
select is(
  has_function_privilege('authenticated', 'public.claim_cover_generation(uuid, date, integer)', 'execute')
    or has_function_privilege('anon', 'public.claim_cover_generation(uuid, date, integer)', 'execute'),
  false,
  'claim_cover_generation cannot be called by anon or authenticated'
);

-- ---------------------------------------------------------------- the server counts covers, up to the limit
set local role service_role;
select is(public.claim_cover_generation('00000000-0000-4000-8000-00000000002a', '2026-12-24', 2), true, 'the first cover of the day is allowed');
select is(public.claim_cover_generation('00000000-0000-4000-8000-00000000002a', '2026-12-24', 2), true, 'and the second');
select is(public.claim_cover_generation('00000000-0000-4000-8000-00000000002a', '2026-12-24', 2), false, 'the one past the limit is refused');
select is(
  (select cover_generations from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000002a' and day = '2026-12-24'),
  2,
  'a refused cover is not counted'
);
select is(public.claim_cover_generation('00000000-0000-4000-8000-00000000002a', '2026-12-25', 2), true, 'a new day starts again');
select is(public.claim_cover_generation('00000000-0000-4000-8000-00000000002b', '2026-12-24', 2), true, 'each person has their own count');
reset role;

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000002a","role":"authenticated"}', true);

select throws_ok(
  $$ select public.claim_cover_generation('00000000-0000-4000-8000-00000000002a', '2026-12-26', 1000) $$,
  '42501', null, 'a signed-in person cannot move their own cover counter'
);
select lives_ok(
  $$ insert into public.areas (id, name, emoji) values ('00000000-0000-4000-8000-0000000002a1', 'M2 Fun', '🎈') $$,
  'the owner creates an Area'
);
select is((select cover_status from public.areas where id = '00000000-0000-4000-8000-0000000002a1'), 'none', 'it starts with no cover');
select throws_ok(
  $$ update public.areas set cover_status = 'glowing' where id = '00000000-0000-4000-8000-0000000002a1' $$,
  '23514', null, 'cover_status only takes the four known states'
);
select lives_ok(
  $$ insert into public.items (id, type, status, context_note) values ('00000000-0000-4000-8000-0000000002e1', 'note', 'ready', 'Ana is vegetarian') $$,
  'the owner saves an item'
);
select lives_ok(
  $$ update public.items set calendar_added_at = now(), view = 'event' where id = '00000000-0000-4000-8000-0000000002e1' $$,
  'the owner marks an event as added to Calendar and picks how it is shown'
);
select lives_ok(
  $$ insert into public.actionables (id, item_id, text) values ('00000000-0000-4000-8000-0000000002c1', '00000000-0000-4000-8000-0000000002e1', 'Buy tofu') $$,
  'the owner adds an actionable'
);

-- ---------------------------------------------------------------- another person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000002b","role":"authenticated"}', true);

update public.areas set cover_status = 'painting', cover_path = 'x', name = 'Taken' where id = '00000000-0000-4000-8000-0000000002a1';
update public.items set rewriting = true, context_note = 'mine now', title = 'Taken' where id = '00000000-0000-4000-8000-0000000002e1';
update public.actionables set done = true, text = 'Taken' where id = '00000000-0000-4000-8000-0000000002c1';
delete from public.actionables where id = '00000000-0000-4000-8000-0000000002c1';

select is(
  (select count(*)::int from public.areas where id = '00000000-0000-4000-8000-0000000002a1')
    + (select count(*)::int from public.items where id = '00000000-0000-4000-8000-0000000002e1')
    + (select count(*)::int from public.actionables where id = '00000000-0000-4000-8000-0000000002c1'),
  0,
  'another person cannot read the Area, the save or its actionables'
);

reset role;
select is(
  (select cover_status || '/' || coalesce(cover_path, '-') || '/' || name from public.areas where id = '00000000-0000-4000-8000-0000000002a1'),
  'none/-/M2 Fun',
  'another person cannot start a cover, set one or rename the Area'
);
select is(
  (select rewriting::text || '/' || context_note || '/' || coalesce(title, '-') from public.items where id = '00000000-0000-4000-8000-0000000002e1'),
  'false/Ana is vegetarian/-',
  'another person cannot rewrite the save or change its note'
);
select is(
  (select done::text || '/' || text from public.actionables where id = '00000000-0000-4000-8000-0000000002c1'),
  'false/Buy tofu',
  'another person cannot tick, edit or remove an actionable'
);

select * from finish();
rollback;
