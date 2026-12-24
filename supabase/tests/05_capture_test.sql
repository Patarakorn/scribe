-- M1 capture: what triage proposed is kept on the save, Area names cannot repeat, and the
-- capture counter can only be moved by the server.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@scribe.test'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@scribe.test');

-- ---------------------------------------------------------------- shape
select col_type_is('public', 'items', 'triage', 'jsonb', 'items.triage holds what triage proposed');
select col_is_null('public', 'items', 'triage', 'items.triage is optional');
select col_type_is('public', 'items', 'original_width', 'integer', 'items.original_width is a pixel count');
select col_type_is('public', 'items', 'original_height', 'integer', 'items.original_height is a pixel count');
select has_index('public', 'areas', 'areas_user_id_live_name_key', 'a person''s live Area names are unique');
select has_index('public', 'job_log', 'job_log_stage_status_created_at_idx', 'queued jobs can be found by stage and status');
select has_function('public', 'bump_usage', array['uuid', 'date', 'integer'], 'bump_usage exists');
select is(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'bump_usage'),
  false,
  'bump_usage is SECURITY INVOKER'
);
select is(
  (select p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'bump_usage'),
  array['search_path=""'],
  'bump_usage pins an empty search_path'
);
select is(
  has_function_privilege('authenticated', 'public.bump_usage(uuid, date, integer)', 'execute')
    or has_function_privilege('anon', 'public.bump_usage(uuid, date, integer)', 'execute'),
  false,
  'bump_usage cannot be called by anon or authenticated'
);
select ok(has_function_privilege('service_role', 'public.bump_usage(uuid, date, integer)', 'execute'), 'the server role can call bump_usage');

-- ---------------------------------------------------------------- the server counts captures
set local role service_role;
select lives_ok($$ select public.bump_usage('00000000-0000-4000-8000-00000000000a', '2026-12-24', 1) $$, 'the server records a capture');
select lives_ok($$ select public.bump_usage('00000000-0000-4000-8000-00000000000a', '2026-12-24', 5) $$, 'and adds to the same day');
select is(
  (select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000000a' and day = '2026-12-24'),
  6,
  'captures add up per person per day'
);
reset role;

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

select throws_ok(
  $$ select public.bump_usage('00000000-0000-4000-8000-00000000000a', '2026-12-24', -6) $$,
  '42501', null, 'a signed-in person cannot move their own counter'
);
select lives_ok(
  $$ insert into public.items (id, type, triage, original_width, original_height)
     values ('00000000-0000-4000-8000-0000000000e1', 'screenshot', '{"areas": [], "new_area": null, "reminder": null, "kind": "screenshot"}', 1170, 2532) $$,
  'the owner saves an item with its triage result and size'
);
select throws_ok(
  $$ insert into public.items (type, triage) values ('note', '[1, 2]') $$,
  '23514', null, 'triage must be an object'
);
select lives_ok($$ insert into public.areas (id, name, emoji) values ('00000000-0000-4000-8000-0000000000a1', 'Hosting', '🍲') $$, 'the owner creates an Area');
select throws_ok(
  $$ insert into public.areas (name) values ('  hosting ') $$,
  '23505', null, 'the same name again, in other letter case or spacing, is refused'
);
update public.areas set deleted_at = now() where id = '00000000-0000-4000-8000-0000000000a1';
select lives_ok($$ insert into public.areas (name) values ('Hosting') $$, 'a removed Area frees its name');

-- ---------------------------------------------------------------- another person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select lives_ok($$ insert into public.areas (name) values ('Hosting') $$, 'another person may use the same Area name');
select is(
  (select count(*)::int from public.items where triage is not null),
  0,
  'another person cannot read the triage result'
);

select * from finish();
rollback;
