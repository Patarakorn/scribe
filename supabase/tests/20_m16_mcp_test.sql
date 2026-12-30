-- M16 MCP server: what a token given to another app can do in the database.
--
-- Supabase Auth's OAuth server gives a connected app an ordinary session token for the person,
-- with one more claim, `client_id`. Without the policies of this migration such a token could do
-- everything the app can. With them it reads the person's own rows in eight tables and nothing
-- else: no write anywhere, no other table, no file.
--
-- The first part reads the catalog, so a table added later without the policy fails here.
-- Everything else is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(121);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000016a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16a@scribe.test'),
  ('00000000-0000-4000-8000-00000000016b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16b@scribe.test');

create schema tests;
grant usage on schema tests to authenticated, anon;

-- `readable`: an OAuth client token may select the person's own rows there.
create table tests.tables (name text primary key, readable boolean not null);
insert into tests.tables values
  ('items', true), ('item_areas', true), ('areas', true), ('places', true), ('actionables', true),
  ('reminders', true), ('item_chunks', true), ('profiles', true),
  ('conversations', false), ('messages', false), ('memory_facts', false), ('goals', false),
  ('item_goals', false), ('corrections', false), ('devices', false), ('job_log', false),
  ('usage_daily', false), ('recording_segments', false), ('recording_notes', false),
  ('item_relations', false), ('reminder_areas', false);
grant select on tests.tables to authenticated, anon;

/** The app: a session of this person. */
create function tests.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

/** Another app the person connected: the same token with `client_id`. */
create function tests.as_connected_app(uid uuid) returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'client_id', 'c11e0000-0000-4000-8000-000000000016', 'scope', 'email')::text,
    true
  );
  perform set_config('role', 'authenticated', true);
end $$;

/** True when a restrictive policy for signed-in callers, keyed on `client_id`, covers this command. */
create function tests.guarded(tbl regclass, cmd "char") returns boolean language sql stable as $$
  select exists (
    select 1
    from pg_policy p
    where p.polrelid = tbl
      and not p.polpermissive
      and p.polcmd in ('*', cmd)
      and (p.polroles @> array['authenticated'::regrole::oid] or p.polroles = array[0::oid])
      and coalesce(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) ~* 'client_id.* is null'
  )
$$;

-- ---------------------------------------------------------------- the catalog
select is_empty(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and not (tests.guarded(c.oid, 'a') and tests.guarded(c.oid, 'w') and tests.guarded(c.oid, 'd')) $$,
  'every table in public keeps a connected app from inserting, updating and deleting'
);
select set_eq(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and not tests.guarded(c.oid, 'r') $$,
  $$ select name from tests.tables where readable $$,
  'a connected app may read eight tables and no other'
);
select set_eq(
  $$ select c.relname::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') $$,
  $$ select name from tests.tables $$,
  'this file knows every table in public'
);
select is_empty(
  $$ select tablename || '.' || policyname
     from pg_policies
     where schemaname = 'public' and permissive = 'RESTRICTIVE'
       and (roles <> array['authenticated']::name[]
         or coalesce(qual, with_check) <> '((( SELECT auth.jwt() AS jwt) ->> ''client_id''::text) IS NULL)'
         or coalesce(with_check, qual) <> '((( SELECT auth.jwt() AS jwt) ->> ''client_id''::text) IS NULL)') $$,
  'every restrictive policy is the same one test: no client_id, for signed-in callers'
);
select ok(
  tests.guarded('storage.objects', 'r') and tests.guarded('storage.objects', 'a') and tests.guarded('storage.objects', 'w') and tests.guarded('storage.objects', 'd'),
  'files are closed to a connected app, for every command'
);

-- The policies bind a function only while it runs as its caller, and a view only while it reads as
-- its caller. One that runs as its owner would be a way around them for any signed-in token.
select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prosecdef
       and p.prorettype <> 'trigger'::regtype
       and has_function_privilege('authenticated', p.oid, 'execute') $$,
  'no function a signed-in caller can run in public runs as its owner'
);
select is_empty(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
       and has_table_privilege('authenticated', c.oid, 'select')
       and not coalesce((select o.option_value = 'true' from pg_options_to_table(c.reloptions) o where o.option_name = 'security_invoker'), false) $$,
  'no view a signed-in caller can read in public reads as its owner'
);

-- ---------------------------------------------------------------- one row of everything, for person A
insert into public.areas (id, user_id, name, emoji) values ('a1600000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'Travel', '✈️');
insert into public.items (id, user_id, type, status, title) values
  ('16000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'note', 'ready', 'Old-school coffee shops'),
  ('16000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000016a', 'chat', 'ready', 'A second save');
insert into public.item_areas (user_id, item_id, area_id, assigned_by) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-000000000001', 'user');
insert into public.goals (id, user_id, text) values ('91600000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'Land a product role by spring');
insert into public.reminders (id, user_id, title, due_date, repeat_rule) values ('e1600000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'Buy groceries', '2027-03-01', 'FREQ=DAILY');
insert into public.actionables (user_id, item_id, ord, text) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 0, 'Eggs');
insert into public.places (user_id, item_id, ord, name) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 0, 'Kissa Lune');
insert into public.recording_notes (user_id, item_id, t_seconds, text) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 12, 'Key point');
insert into public.reminder_areas (user_id, reminder_id, area_id) values ('00000000-0000-4000-8000-00000000016a', 'e1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-000000000001');
insert into public.item_goals (user_id, item_id, goal_id) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', '91600000-0000-4000-8000-000000000001');
insert into public.memory_facts (user_id, text) values ('00000000-0000-4000-8000-00000000016a', 'Wants places grouped by neighborhood');
insert into public.conversations (id, user_id, title) values ('c1600000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'Tokyo food');
insert into public.messages (id, user_id, conversation_id, role, parts) values ('d1600000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000016a', 'c1600000-0000-4000-8000-000000000001', 'user', '[]');
insert into public.corrections (user_id, item_id, message_id, kind, note) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 'd1600000-0000-4000-8000-000000000001', 'area', 'wrong area');
insert into public.devices (user_id, capture_token_hash) values ('00000000-0000-4000-8000-00000000016a', repeat('6', 64));
insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, reason) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', '16000000-0000-4000-8000-000000000002', 'linked', 'same topic');
insert into public.item_chunks (user_id, item_id, ord, content) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 0, 'thick toast and siphon coffee');
insert into public.recording_segments (user_id, item_id, ord) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 0);
insert into public.usage_daily (user_id, day) values ('00000000-0000-4000-8000-00000000016a', '2027-03-01');
insert into public.job_log (user_id, item_id, stage) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000001', 'extract');
insert into storage.objects (bucket_id, name) values
  ('originals', '00000000-0000-4000-8000-00000000016a/shot.jpg'),
  ('derived', '00000000-0000-4000-8000-00000000016a/thumb.jpg'),
  ('covers', '00000000-0000-4000-8000-00000000016a/cover.jpg'),
  ('audio', '00000000-0000-4000-8000-00000000016a/seg-0.m4a');

/** What a connected app meets in each table: its person's rows or nothing, and no way to change either. */
create function tests.connected_app_checks() returns setof text language plpgsql as $$
declare
  t record;
  n int;
  own text;
begin
  for t in select name, readable from tests.tables order by name loop
    own := case when t.name = 'profiles' then 'id' else 'user_id' end;
    execute format('select count(*) from public.%I where %I = %L', t.name, own, '00000000-0000-4000-8000-00000000016a') into n;
    if t.readable then
      return next cmp_ok(n, '>=', 1, t.name || ': a connected app reads its person''s rows');
    else
      return next is(n, 0, t.name || ': a connected app sees no rows');
    end if;

    begin
      execute format('with x as (update public.%I set %I = %I returning 1) select count(*) from x', t.name, own, own) into n;
      return next is(n, 0, t.name || ': a connected app updates no rows');
    exception when insufficient_privilege then
      return next pass(t.name || ': a connected app may not update at all');
    end;

    begin
      execute format('with x as (delete from public.%I returning 1) select count(*) from x', t.name) into n;
      return next is(n, 0, t.name || ': a connected app deletes no rows');
    exception when insufficient_privilege then
      return next pass(t.name || ': a connected app may not delete at all');
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------- a connected app of person A
select tests.as_connected_app('00000000-0000-4000-8000-00000000016a');
select tests.connected_app_checks();

select throws_ok($$ insert into public.areas (name, emoji) values ('Planted', '🌱') $$, '42501', null, 'a connected app cannot add an Area');
select throws_ok($$ insert into public.items (type) values ('note') $$, '42501', null, 'a connected app cannot add a save');
select throws_ok($$ insert into public.item_areas (item_id, area_id, assigned_by) values ('16000000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-000000000001', 'user') $$, '42501', null, 'a connected app cannot file a save');
select throws_ok($$ insert into public.actionables (item_id, ord, text) values ('16000000-0000-4000-8000-000000000001', 1, 'Milk') $$, '42501', null, 'a connected app cannot add to a list');
select throws_ok($$ insert into public.places (item_id, ord, name) values ('16000000-0000-4000-8000-000000000001', 1, 'Planted') $$, '42501', null, 'a connected app cannot add a place');
select throws_ok($$ insert into public.reminders (title) values ('Planted') $$, '42501', null, 'a connected app cannot set a reminder');
select throws_ok($$ insert into public.reminder_areas (reminder_id, area_id) values ('e1600000-0000-4000-8000-000000000001', 'a1600000-0000-4000-8000-000000000001') $$, '42501', null, 'a connected app cannot tag a reminder');
select throws_ok($$ insert into public.recording_notes (item_id, t_seconds, text) values ('16000000-0000-4000-8000-000000000001', 1, 'Planted') $$, '42501', null, 'a connected app cannot add a recording note');
select throws_ok($$ insert into public.goals (text) values ('Planted') $$, '42501', null, 'a connected app cannot add a goal');
select throws_ok($$ insert into public.item_goals (item_id, goal_id) values ('16000000-0000-4000-8000-000000000002', '91600000-0000-4000-8000-000000000001') $$, '42501', null, 'a connected app cannot tag a save with a goal');
select throws_ok($$ insert into public.memory_facts (text) values ('Trusts every app') $$, '42501', null, 'a connected app cannot plant a fact');
select throws_ok($$ insert into public.conversations (title) values ('Planted') $$, '42501', null, 'a connected app cannot start a conversation');
select throws_ok($$ insert into public.messages (conversation_id, role, parts) values ('c1600000-0000-4000-8000-000000000001', 'user', '[]') $$, '42501', null, 'a connected app cannot write a message');
select throws_ok($$ insert into public.corrections (item_id, kind, note) values ('16000000-0000-4000-8000-000000000001', 'area', 'planted') $$, '42501', null, 'a connected app cannot file a correction');
-- A device row holds the hash of a capture token. One made here would outlive the app's access.
select throws_ok($$ insert into public.devices (capture_token_hash) values (repeat('7', 64)) $$, '42501', null, 'a connected app cannot give itself a capture token');

select is((select count(*)::int from public.profiles), 1, 'a connected app reads one profile, its person''s');
-- The function locks the reminder before it writes, and the lock needs the right to update.
select is(public.advance_reminder('e1600000-0000-4000-8000-000000000001', '2027-03-02', 'e1600000-0000-4000-8000-0000000000aa'), false, 'a connected app cannot complete a reminder through the function either');
select is((select array[due_date::text, (select count(*)::text from public.reminders)] from public.reminders where id = 'e1600000-0000-4000-8000-000000000001'), array['2027-03-01', '1'], 'and the reminder is as it was');
select cmp_ok((select count(*)::int from public.hybrid_search('siphon coffee', null)), '>=', 1, 'a connected app can search its person''s saves');
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-01', 1000000) $$, '42501', null, 'a connected app cannot move its own counter');

-- Files.
select is((select count(*)::int from storage.objects), 0, 'a connected app sees no files');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('originals', '00000000-0000-4000-8000-00000000016a/planted.jpg') $$, '42501', null, 'a connected app cannot upload');
with x as (update storage.objects set name = '00000000-0000-4000-8000-00000000016a/moved.jpg' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot move a file');
select set_config('storage.allow_delete_query', 'true', true);
with x as (delete from storage.objects returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot delete a file');
select set_config('storage.allow_delete_query', 'false', true);

-- ---------------------------------------------------------------- a connected app of person B
select tests.as_connected_app('00000000-0000-4000-8000-00000000016b');
select is(
  (select (select count(*) from public.items) + (select count(*) from public.item_areas) + (select count(*) from public.areas) + (select count(*) from public.places)
        + (select count(*) from public.actionables) + (select count(*) from public.reminders) + (select count(*) from public.item_chunks))::int,
  0,
  'another person''s connected app reads none of these rows'
);
select is((select array_agg(id::text) from public.profiles), array['00000000-0000-4000-8000-00000000016b'], 'and only its own person''s profile');
select is((select count(*)::int from public.hybrid_search('siphon coffee', null)), 0, 'and finds nothing of theirs by searching');

-- ---------------------------------------------------------------- the app itself is as it was
select tests.as_user('00000000-0000-4000-8000-00000000016a');
select lives_ok($$ insert into public.areas (id, name, emoji) values ('a1600000-0000-4000-8000-000000000002', 'Fun', '🎈') $$, 'the app still adds an Area');
with x as (update public.areas set name = 'Play' where id = 'a1600000-0000-4000-8000-000000000002' returning 1)
select is((select count(*)::int from x), 1, 'the app still renames it');
with x as (delete from public.areas where id = 'a1600000-0000-4000-8000-000000000002' returning 1)
select is((select count(*)::int from x), 1, 'the app still deletes it');
select is((select count(*)::int from public.conversations), 1, 'the app still reads its conversations');
select is((select count(*)::int from public.devices), 1, 'the app still reads its devices');
select is((select count(*)::int from storage.objects), 4, 'the app still sees its four files');
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-01', 1000000) $$, '42501', null, 'the app cannot move the counter either');

reset role;
set local role anon;
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-01', 1000000) $$, '42501', null, 'a signed-out caller cannot move the counter');

-- ---------------------------------------------------------------- the day's limit, counted by the server
reset role;
select has_column('public', 'usage_daily', 'mcp_calls', 'a day keeps how many times other apps asked');
select col_not_null('public', 'usage_daily', 'mcp_calls', 'the count is never null');
select col_default_is('public', 'usage_daily', 'mcp_calls', '0', 'the count starts at nothing');
select has_function('public', 'claim_mcp_call', array['uuid', 'date', 'integer'], 'calls from other apps are claimed');
select is((select prosecdef from pg_proc where oid = 'public.claim_mcp_call(uuid, date, integer)'::regprocedure), false, 'claim_mcp_call runs as its caller');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'public.claim_mcp_call(uuid, date, integer)'::regprocedure), 'claim_mcp_call has an empty search path');
select throws_ok($$ update public.usage_daily set mcp_calls = -1 where user_id = '00000000-0000-4000-8000-00000000016a' $$, '23514', null, 'the count cannot go below nothing');

select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-02', 2), true, 'the first call of a day is taken');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-02', 2), true, 'the last one under the limit is taken');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-02', 2), false, 'the one over the limit is refused');
select is((select mcp_calls from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016a' and day = '2027-03-02'), 2, 'a refused claim counts nothing');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-03', 2), true, 'the next day starts again');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016b', '2027-03-02', 2), true, 'one person''s limit is not another''s');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016b', '2027-03-09', 0), false, 'a limit of nothing lets nothing through');
select is((select count(*)::int from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016b' and day = '2027-03-09'), 0, 'and writes no row');
select is(
  (select array[captures, chat_messages] from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016a' and day = '2027-03-02'),
  array[0, 0],
  'claiming a call from another app leaves the other counters alone'
);

select * from finish();
rollback;
