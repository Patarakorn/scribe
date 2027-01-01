-- M16 MCP server: what a token given to another app can do in the database.
--
-- Supabase Auth's OAuth server gives a connected app an ordinary session token for the person,
-- with one more claim, `client_id`, and a session of its own in `auth.sessions`. Without the
-- policies of M16 such a token could do everything the app can. With them it reads, in seven
-- tables, the rows the four tools of the `mcp` function show, and nothing else: no write
-- anywhere, no other table, no file. Once its session is gone it reads nothing at all.
--
-- Who is an app is decided by `private.caller()` from the claim and from the session, so a token
-- that lacks the claim is still an app's when its session was made for an OAuth client.
--
-- The first part reads the catalog, so a table or a function added later without the guard
-- fails here. Everything else is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(209);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000016a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16a@scribe.test'),
  ('00000000-0000-4000-8000-00000000016b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16b@scribe.test');

-- The app each person connected, as Auth keeps it, and their sessions: one of the Scribe app
-- (5e55…0000016a) and one Auth made for the connected app (5e55…000c016a).
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method)
values ('c11e0000-0000-4000-8000-000000000016', 'dynamic', 'http://127.0.0.1:53682/callback', 'authorization_code,refresh_token', 'Reader', 'public', 'none');
insert into auth.sessions (id, user_id, oauth_client_id, scopes)
values
  ('5e550000-0000-4000-8000-00000000016a', '00000000-0000-4000-8000-00000000016a', null, null),
  ('5e550000-0000-4000-8000-0000000c016a', '00000000-0000-4000-8000-00000000016a', 'c11e0000-0000-4000-8000-000000000016', 'email'),
  ('5e550000-0000-4000-8000-0000000c016b', '00000000-0000-4000-8000-00000000016b', 'c11e0000-0000-4000-8000-000000000016', 'email');

create schema tests;
grant usage on schema tests to authenticated, anon;

-- `readable`: a connected app may select some of the person's rows there.
-- `upd`: the column the update checks set, where the first one the role may update will not do.
create table tests.tables (name text primary key, readable boolean not null, upd text);
insert into tests.tables (name, readable) values
  ('items', true), ('item_areas', true), ('areas', true), ('places', true), ('actionables', true),
  ('reminders', true), ('item_chunks', true),
  ('profiles', false), ('conversations', false), ('messages', false), ('memory_facts', false), ('goals', false),
  ('item_goals', false), ('corrections', false), ('devices', false), ('job_log', false),
  ('usage_daily', false), ('recording_segments', false), ('recording_notes', false),
  ('item_relations', false), ('reminder_areas', false), ('item_revisions', false);
update tests.tables set upd = 'timezone' where name = 'profiles';
update tests.tables set upd = 'status' where name = 'item_relations';
grant select on tests.tables to authenticated, anon;

/** The app: a session of this person. No `session_id`, as in every other test file. */
create function tests.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

/** Another app the person connected: the token Auth gives it, with `client_id` and its own session. */
create function tests.as_connected_app(uid uuid) returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'client_id', 'c11e0000-0000-4000-8000-000000000016', 'scope', 'email',
      'session_id', '5e550000-0000-4000-8000-0000000c' || right(uid::text, 4))::text,
    true
  );
  perform set_config('role', 'authenticated', true);
end $$;

/** The same app after the person removed it: the token is still in date, its session is not there. */
create function tests.as_removed_app(uid uuid) returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'client_id', 'c11e0000-0000-4000-8000-000000000016', 'scope', 'email',
      'session_id', '5e550000-0000-4000-8000-00000000dead')::text,
    true
  );
  perform set_config('role', 'authenticated', true);
end $$;

/**
 * What a token with these claims meets, for person A: which kind of caller it is, how many saves
 * it reads, how many rows of three closed tables, how many Areas it can change, how many files.
 * `rest` is the claims after `sub` and `role`, as text, so a shape JSON would tidy away survives.
 */
create function tests.meets(rest text) returns text language plpgsql as $$
declare
  kind text;
  saves int;
  closed int;
  changed int;
  files int;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000016a","role":"authenticated"' || rest || '}', true);
  perform set_config('role', 'authenticated', true);
  kind := public.caller_kind();
  select count(*) into saves from public.items;
  select (select count(*) from public.conversations) + (select count(*) from public.memory_facts) + (select count(*) from public.profiles) into closed;
  with x as (update public.areas set name = name returning 1) select count(*) into changed from x;
  select count(*) into files from storage.objects;
  reset role;
  return format('%s: saves %s, closed %s, changed %s, files %s', kind, saves, closed, changed, files);
end $$;

/** True when a restrictive policy for signed-in callers lets only the person's own session use this command. */
create function tests.closed_to_apps(tbl regclass, cmd "char") returns boolean language sql stable as $$
  select exists (
    select 1
    from pg_policy p
    where p.polrelid = tbl
      and not p.polpermissive
      and p.polcmd in ('*', cmd)
      and p.polroles = array['authenticated'::regrole::oid]
      and coalesce(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) = '(( SELECT private.caller() AS caller) = ''person''::text)'
      and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), pg_get_expr(p.polqual, p.polrelid)) = '(( SELECT private.caller() AS caller) = ''person''::text)'
  )
$$;

/** True when a restrictive policy lets the person read everything, a connected app some rows, and a removed one none. */
create function tests.filtered_for_apps(tbl regclass) returns boolean language sql stable as $$
  select exists (
    select 1
    from pg_policy p
    where p.polrelid = tbl
      and not p.polpermissive
      and p.polcmd = 'r'
      and p.polroles = array['authenticated'::regrole::oid]
      and pg_get_expr(p.polqual, p.polrelid) ~ '^\s*CASE \( SELECT private\.caller\(\) AS caller\)\s+WHEN ''person''::text THEN true\s+WHEN ''app''::text THEN .+\s+ELSE false\s+END\s*$'
  )
$$;

-- ---------------------------------------------------------------- the catalog
select is_empty(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and not (tests.closed_to_apps(c.oid, 'a') and tests.closed_to_apps(c.oid, 'w') and tests.closed_to_apps(c.oid, 'd')) $$,
  'every table in public keeps a connected app from inserting, updating and deleting'
);
select set_eq(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and not tests.closed_to_apps(c.oid, 'r') $$,
  $$ select name from tests.tables where readable $$,
  'a connected app may read seven tables and no other'
);
select is_empty(
  $$ select c.relname::text
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and not tests.closed_to_apps(c.oid, 'r') and not tests.filtered_for_apps(c.oid) $$,
  'and in each of the seven a policy chooses the rows: all for the person, some for an app, none for a removed app'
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
       and (roles <> array['authenticated']::name[] or coalesce(qual, with_check) !~ '^\(?\s*(CASE )?\( SELECT private\.caller\(\) AS caller\)') $$,
  'every restrictive policy asks who the caller is, for signed-in callers'
);
select ok(
  tests.closed_to_apps('storage.objects', 'r') and tests.closed_to_apps('storage.objects', 'a') and tests.closed_to_apps('storage.objects', 'w') and tests.closed_to_apps('storage.objects', 'd'),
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
-- A connected app can call whatever a signed-in caller can. These run as their caller, read only
-- what the policies let an app read, and the one that writes (advance_reminder) finds no row it
-- may lock. A function added to this list has to be looked at the same way first.
select set_eq(
  $$ select p.oid::regprocedure::text
     from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
       and has_function_privilege('authenticated', p.oid, 'execute') $$,
  array[
    'hybrid_search(text,vector,integer,uuid[],text[],timestamp with time zone,timestamp with time zone,uuid[],double precision)',
    'nearby_places(double precision,double precision,double precision,integer)',
    'related_items(uuid,uuid,integer,double precision)',
    'advance_reminder(uuid,date,uuid)',
    'caller_kind()'
  ],
  'a signed-in caller, and so a connected app, can run five functions in public and no other'
);
select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
       and has_function_privilege('anon', p.oid, 'execute') $$,
  'a signed-out caller can run none'
);

-- Who is asking.
select has_column('auth', 'sessions', 'oauth_client_id', 'Auth marks the sessions it makes for OAuth clients');
select is((select prosecdef from pg_proc where oid = 'private.caller()'::regprocedure), true, 'private.caller() may read Auth''s sessions');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.caller()'::regprocedure), 'private.caller() has an empty search path');
select is((select provolatile from pg_proc where oid = 'private.caller()'::regprocedure), 's', 'private.caller() gives one answer per statement');
select ok(not has_schema_privilege('authenticated', 'private', 'usage') and not has_schema_privilege('anon', 'private', 'usage'), 'no caller of the Data API can name anything in private');
select ok(not has_function_privilege('anon', 'private.caller()', 'execute') and not has_function_privilege('anon', 'public.caller_kind()', 'execute'), 'a signed-out caller cannot ask who it is');
select is((select prosecdef from pg_proc where oid = 'public.caller_kind()'::regprocedure), false, 'caller_kind runs as its caller');
select ok(not has_table_privilege('authenticated', 'auth.sessions', 'select'), 'a signed-in caller cannot read Auth''s sessions');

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

-- What the four tools never show. A connected app must not read these at the Data API either.
insert into public.areas (id, user_id, name, emoji, deleted_at) values ('a1600000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000016a', 'Gone Area', '🗑️', now());
insert into public.items (id, user_id, type, status, title, raw_text, deleted_at, hidden_in_areas) values
  ('16000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000016a', 'note', 'ready', 'Deleted save', 'what the person deleted', now(), false),
  ('16000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-00000000016a', 'note', 'failed', 'Failed save', 'never became ready', null, false),
  ('16000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-00000000016a', 'note', 'ready', 'Source in a guide', 'folded into a guide', null, true),
  ('16000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-00000000016a', 'note', 'queued', 'Not ready yet', 'still being read', null, false);
insert into public.item_chunks (user_id, item_id, ord, content) values
  ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000003', 0, 'deleted siphon coffee'),
  ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000005', 0, 'hidden siphon coffee');
insert into public.places (user_id, item_id, ord, name, lat, lng, geocode_status) values
  ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000003', 0, 'Home', 13.7563, 100.5018, 'found');
insert into public.actionables (user_id, item_id, ord, text) values ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000004', 0, 'From a failed save');
insert into public.item_areas (user_id, item_id, area_id, assigned_by) values
  ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000003', 'a1600000-0000-4000-8000-000000000001', 'user'),
  ('00000000-0000-4000-8000-00000000016a', '16000000-0000-4000-8000-000000000002', 'a1600000-0000-4000-8000-000000000003', 'user');
insert into public.reminders (id, user_id, title, due_date, status, deleted_at) values
  ('e1600000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000016a', 'Done one', '2027-03-01', 'done', null),
  ('e1600000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000016a', 'Suggested one', '2027-03-01', 'suggested', null),
  ('e1600000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-00000000016a', 'Deleted one', '2027-03-01', 'open', now());

-- ---------------------------------------------------------------- who is asking: every shape of token
-- With the claim, and a session Auth still has.
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'the claim and a live session: a connected app');
-- With the claim, and no session behind it.
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":"5e550000-0000-4000-8000-00000000dead"'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'the claim and a session that is gone: reads nothing');
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016"'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'the claim and no session named: reads nothing');
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":"not-a-session"'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'the claim and a session id that is not one: reads nothing');
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":16'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'the claim and a number for a session: reads nothing');
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":null'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'the claim and null for a session: reads nothing');
-- Without the claim: the session decides.
select is(tests.meets(',"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'no claim, but a session made for an OAuth client: a connected app all the same');
select is(tests.meets(',"session_id":"5E550000-0000-4000-8000-0000000C016A"'), 'app: saves 2, closed 0, changed 0, files 0', 'and the same in capitals');
select is(tests.meets(',"session_id":"5e550000-0000-4000-8000-00000000016a"'), 'person: saves 6, closed 3, changed 2, files 4', 'no claim and the Scribe app''s own session: the person');
select is(tests.meets(',"session_id":"5e550000-0000-4000-8000-00000000dead"'), 'person: saves 6, closed 3, changed 2, files 4', 'no claim and a session that is gone: still the person, as before');
select is(tests.meets(''), 'person: saves 6, closed 3, changed 2, files 4', 'no claim and no session named: the person, as before');
select is(tests.meets(',"session_id":"not-a-session"'), 'person: saves 6, closed 3, changed 2, files 4', 'no claim and a session id that is not one: the person');
select is(tests.meets(',"user_metadata":{"client_id":"c11e0000-0000-4000-8000-000000000016"},"session_id":"5e550000-0000-4000-8000-00000000016a"'), 'person: saves 6, closed 3, changed 2, files 4', 'a client_id the person wrote into their own metadata is not the claim');
-- A claim that says null is no claim.
select is(tests.meets(',"client_id":null,"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'a null claim and an OAuth session: a connected app');
select is(tests.meets(',"client_id":null,"session_id":"5e550000-0000-4000-8000-00000000016a"'), 'person: saves 6, closed 3, changed 2, files 4', 'a null claim and the Scribe app''s own session: the person');
select is(tests.meets(',"client_id":"x","client_id":null,"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'the claim written twice, null last, and an OAuth session: a connected app');
-- Anything else in the claim is a claim.
select is(tests.meets(',"client_id":"","session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'an empty claim: a connected app');
select is(tests.meets(',"client_id":0,"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'a claim of 0: a connected app');
select is(tests.meets(',"client_id":false,"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'a claim of false: a connected app');
select is(tests.meets(',"client_id":[],"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'a claim of []: a connected app');
select is(tests.meets(',"client_id":{},"session_id":"5e550000-0000-4000-8000-0000000c016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'a claim of {}: a connected app');
select is(tests.meets(',"client_id":"","session_id":"5e550000-0000-4000-8000-00000000dead"'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'an empty claim and no session: reads nothing');
select is(tests.meets(',"client_id":0'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'a claim of 0 and no session: reads nothing');
select is(tests.meets(',"client_id":false,"session_id":"5e550000-0000-4000-8000-00000000dead"'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'a claim of false and no session: reads nothing');
select is(tests.meets(',"client_id":[]'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'a claim of [] and no session: reads nothing');
select is(tests.meets(',"client_id":{}'), 'app_gone: saves 0, closed 0, changed 0, files 0', 'a claim of {} and no session: reads nothing');
-- A claim on the Scribe app's own session cannot happen. If it did, it would only take away.
select is(tests.meets(',"client_id":"c11e0000-0000-4000-8000-000000000016","session_id":"5e550000-0000-4000-8000-00000000016a"'), 'app: saves 2, closed 0, changed 0, files 0', 'the claim on a session of the Scribe app: read-only, like any app');
-- Removing the app deletes its session. The token it still holds then reads nothing.
delete from auth.sessions where id = '5e550000-0000-4000-8000-0000000c016b';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000016b","role":"authenticated","client_id":"c11e0000-0000-4000-8000-000000000016","session_id":"5e550000-0000-4000-8000-0000000c016b"}', true);
select is(private.caller(), 'app_gone', 'once Auth deletes the session, the app''s token is a removed app''s');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000016b","role":"authenticated","session_id":"5e550000-0000-4000-8000-0000000c016b"}', true);
select is(private.caller(), 'person', 'a token with no claim and no session left cannot be told from the person''s own after a sign-out');
insert into auth.sessions (id, user_id, oauth_client_id, scopes) values ('5e550000-0000-4000-8000-0000000c016b', '00000000-0000-4000-8000-00000000016b', 'c11e0000-0000-4000-8000-000000000016', 'email');

/**
 * Every table, as a connected app of this person: it reads some rows or none, and no update and
 * no delete touches a row. Each statement is first run as the person's own session, in a block
 * that is then undone, so that a line here cannot pass because the statement would change
 * nothing for anybody: the last two lines say in which tables it changes rows for the person.
 * A table the signed-in role holds no right to update or delete says so, as its own reason.
 */
create function tests.connected_app_changes_nothing(person uuid) returns setof text language plpgsql as $$
declare
  t record;
  tbl regclass;
  col name;
  own text;
  n int;
  theirs int;
  updates text[] := '{}';
  deletes text[] := '{}';
begin
  for t in select name, readable, upd from tests.tables order by name loop
    tbl := format('public.%I', t.name)::regclass;
    own := case when t.name = 'profiles' then 'id' else 'user_id' end;

    perform tests.as_connected_app(person);
    execute format('select count(*) from public.%I where %I = %L', t.name, own, person) into n;
    if t.readable then
      return next cmp_ok(n, '>=', 1, t.name || ': a connected app reads rows of its person');
    else
      return next is(n, 0, t.name || ': a connected app sees no rows');
    end if;

    select a.attname into col
    from pg_attribute a
    where a.attrelid = tbl and a.attnum > 0 and not a.attisdropped and has_column_privilege('authenticated', tbl, a.attnum, 'update')
    order by (a.attname = t.upd) desc, a.attnum
    limit 1;
    if col is null then
      return next ok(not has_any_column_privilege('authenticated', tbl, 'update'), t.name || ': no signed-in caller holds the right to update it');
    else
      perform tests.as_user(person);
      begin
        execute format('with x as (update public.%I set %I = %I returning 1) select count(*) from x', t.name, col, col) into theirs;
        raise exception using errcode = 'TR016', message = theirs::text;
      exception when sqlstate 'TR016' then
        theirs := sqlerrm::int;
      end;
      if theirs > 0 then updates := updates || t.name; end if;
      perform tests.as_connected_app(person);
      execute format('with x as (update public.%I set %I = %I returning 1) select count(*) from x', t.name, col, col) into n;
      return next is(n, 0, format('%s: a connected app updates no rows (set %s)', t.name, col));
    end if;

    if not has_table_privilege('authenticated', tbl, 'delete') then
      return next pass(t.name || ': no signed-in caller holds the right to delete from it');
    else
      perform tests.as_user(person);
      begin
        execute format('with x as (delete from public.%I returning 1) select count(*) from x', t.name) into theirs;
        raise exception using errcode = 'TR016', message = theirs::text;
      exception when sqlstate 'TR016' then
        theirs := sqlerrm::int;
      end;
      if theirs > 0 then deletes := deletes || t.name; end if;
      perform tests.as_connected_app(person);
      execute format('with x as (delete from public.%I returning 1) select count(*) from x', t.name) into n;
      return next is(n, 0, t.name || ': a connected app deletes no rows');
    end if;
  end loop;

  return next is(updates, array['actionables', 'areas', 'conversations', 'corrections', 'devices', 'goals', 'item_areas', 'item_goals', 'item_relations', 'items', 'memory_facts', 'messages', 'places', 'profiles', 'recording_notes', 'reminder_areas', 'reminders'], 'the same updates change rows in these tables when the person''s own session runs them');
  return next is(deletes, array['actionables', 'areas', 'conversations', 'corrections', 'devices', 'goals', 'item_areas', 'item_goals', 'items', 'memory_facts', 'messages', 'places', 'recording_notes', 'reminder_areas', 'reminders'], 'and the same deletes remove rows in these');
end $$;

-- ---------------------------------------------------------------- a connected app of person A
select tests.connected_app_changes_nothing('00000000-0000-4000-8000-00000000016a');
select tests.as_connected_app('00000000-0000-4000-8000-00000000016a');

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


-- The lines the review found passing for the wrong reason, on columns the role may update.
with x as (update public.profiles set timezone = 'Pacific/Kiritimati' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot move the person''s time zone');
with x as (update public.profiles set settings = settings || '{"keep_audio": false}' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot change the person''s settings');
with x as (update public.profiles set display_name = 'Planted' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot rename the person');
with x as (update public.item_relations set status = 'accepted' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot accept a link between saves');
with x as (update public.reminders set status = 'done' returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot tick a reminder off');
with x as (update public.items set deleted_at = now() returning 1)
select is((select count(*)::int from x), 0, 'a connected app cannot put a save in the bin');
with x as (update public.items set deleted_at = null where id = '16000000-0000-4000-8000-000000000003' returning 1)
select is((select count(*)::int from x), 0, 'or take one out of it');

-- What it reads: the rows the tools show, and no other.
select set_eq($$ select title from public.items $$, array['Old-school coffee shops', 'A second save'], 'a connected app reads the saves that are ready, not deleted and not folded into a guide');
select set_eq($$ select name from public.areas $$, array['Travel'], 'the Areas that are not deleted');
select set_eq($$ select title from public.reminders $$, array['Buy groceries'], 'the reminders that are open and not deleted');
select set_eq($$ select content from public.item_chunks $$, array['thick toast and siphon coffee'], 'the searchable text of a save it may read, and of no other');
select set_eq($$ select name from public.places $$, array['Kissa Lune'], 'the places of a save it may read');
select set_eq($$ select text from public.actionables $$, array['Eggs'], 'the list of a save it may read');
select set_eq(
  $$ select item_id::text || ' in ' || area_id::text from public.item_areas $$,
  array['16000000-0000-4000-8000-000000000001 in a1600000-0000-4000-8000-000000000001'],
  'and where a save is filed, when it may read both the save and the Area'
);
select is((select count(*)::int from public.profiles), 0, 'a connected app does not read the person''s profile');
select is((select count(*)::int from public.items where id = '16000000-0000-4000-8000-000000000003'), 0, 'a deleted save is not there for it by id either');
select set_eq($$ select item_id::text from public.hybrid_search('siphon coffee', null) $$, array['16000000-0000-4000-8000-000000000001'], 'a connected app can search, and finds what it may read');
select is((select count(*)::int from public.nearby_places(13.75, 100.5, 50000, 50)), 0, 'looking for places nearby finds none of a deleted save');
-- The function locks the reminder before it writes, and the lock needs the right to update.
select is(public.advance_reminder('e1600000-0000-4000-8000-000000000001', '2027-03-02', 'e1600000-0000-4000-8000-0000000000aa'), false, 'a connected app cannot complete a reminder through the function');
select is((select due_date::text from public.reminders where id = 'e1600000-0000-4000-8000-000000000001'), '2027-03-01', 'and the reminder is where it was');
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', now(), 1000000) $$, '42501', null, 'a connected app cannot move its own counter');
select is(public.caller_kind(), 'app', 'and it is told what it is');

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
        + (select count(*) from public.actionables) + (select count(*) from public.reminders) + (select count(*) from public.item_chunks) + (select count(*) from public.profiles))::int,
  0,
  'another person''s connected app reads none of these rows'
);
select is((select count(*)::int from public.hybrid_search('siphon coffee', null)), 0, 'and finds nothing of theirs by searching');
select is((select count(*)::int from public.nearby_places(13.75, 100.5, 50000, 50)), 0, 'or by looking nearby');

-- ---------------------------------------------------------------- an app the person removed
-- Its token is in date for up to an hour more. Auth has deleted its session.
select tests.as_removed_app('00000000-0000-4000-8000-00000000016a');
select is(
  (select (select count(*) from public.items) + (select count(*) from public.item_areas) + (select count(*) from public.areas) + (select count(*) from public.places)
        + (select count(*) from public.actionables) + (select count(*) from public.reminders) + (select count(*) from public.item_chunks) + (select count(*) from public.profiles)
        + (select count(*) from public.conversations) + (select count(*) from public.memory_facts) + (select count(*) from public.goals) + (select count(*) from public.devices)
        + (select count(*) from storage.objects))::int,
  0,
  'a removed app reads nothing: no save, no Area, no reminder, no file'
);
select is((select count(*)::int from public.hybrid_search('siphon coffee', null)), 0, 'a removed app finds nothing by searching');
select throws_ok($$ insert into public.areas (name, emoji) values ('Planted', '🌱') $$, '42501', null, 'a removed app cannot add an Area');
with x as (update public.areas set name = name returning 1)
select is((select count(*)::int from x), 0, 'a removed app changes nothing');
select is(public.caller_kind(), 'app_gone', 'and it is told what it is');

-- ---------------------------------------------------------------- an app's session without the claim
-- What the review forged: the app's real session, no `client_id`. The session gives it away.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000016a","role":"authenticated","session_id":"5e550000-0000-4000-8000-0000000c016a"}', true);
select throws_ok($$ insert into public.areas (name, emoji) values ('Planted', '🌱') $$, '42501', null, 'an app''s session without the claim cannot add an Area');
with x as (update public.areas set name = 'Renamed' returning 1)
select is((select count(*)::int from x), 0, 'or rename one');
select is((select count(*)::int from public.memory_facts), 0, 'or read what Scribe remembers');
select throws_ok($$ insert into public.devices (capture_token_hash) values (repeat('8', 64)) $$, '42501', null, 'or give itself a capture token');
select is((select count(*)::int from storage.objects), 0, 'or see a file');
select is(public.caller_kind(), 'app', 'the functions are told it is an app');

-- ---------------------------------------------------------------- the app itself is as it was
select tests.as_user('00000000-0000-4000-8000-00000000016a');
select lives_ok($$ insert into public.areas (id, name, emoji) values ('a1600000-0000-4000-8000-000000000002', 'Fun', '🎈') $$, 'the app still adds an Area');
with x as (update public.areas set name = 'Play' where id = 'a1600000-0000-4000-8000-000000000002' returning 1)
select is((select count(*)::int from x), 1, 'the app still renames it');
with x as (delete from public.areas where id = 'a1600000-0000-4000-8000-000000000002' returning 1)
select is((select count(*)::int from x), 1, 'the app still deletes it');
select is((select count(*)::int from public.items), 6, 'the app still reads every save, deleted and unfinished ones too');
select is((select count(*)::int from public.reminders), 4, 'and every reminder');
select is((select count(*)::int from public.areas), 2, 'and a deleted Area');
select is((select count(*)::int from public.item_chunks), 3, 'and all the searchable text');
select is((select array_agg(id::text) from public.profiles), array['00000000-0000-4000-8000-00000000016a'], 'the app still reads its person''s profile');
with x as (update public.profiles set timezone = 'Asia/Bangkok' returning 1)
select is((select count(*)::int from x), 1, 'and sets the time zone');
select is((select count(*)::int from public.conversations), 1, 'the app still reads its conversations');
select is((select count(*)::int from public.devices), 1, 'the app still reads its devices');
select is((select count(*)::int from storage.objects), 4, 'the app still sees its four files');
select is(public.caller_kind(), 'person', 'the functions are told it is the person');
select throws_ok($$ select private.caller() $$, '42501', null, 'the app cannot reach into private');
select throws_ok($$ select count(*) from auth.sessions $$, '42501', null, 'or read Auth''s sessions');
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', now(), 1000000) $$, '42501', null, 'the app cannot move the counter either');

reset role;
set local role anon;
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', now(), 1000000) $$, '42501', null, 'a signed-out caller cannot move the counter');
select throws_ok($$ select public.caller_kind() $$, '42501', null, 'or ask who it is');

-- ---------------------------------------------------------------- the day's limit, counted by the server
reset role;
select has_column('public', 'usage_daily', 'mcp_calls', 'a day keeps how many times other apps asked');
select col_not_null('public', 'usage_daily', 'mcp_calls', 'the count is never null');
select col_default_is('public', 'usage_daily', 'mcp_calls', '0', 'the count starts at nothing');
select has_function('public', 'claim_mcp_call', array['uuid', 'timestamp with time zone', 'integer'], 'calls from other apps are claimed by the moment they come');
select hasnt_function('public', 'claim_mcp_call', array['uuid', 'date', 'integer'], 'and no longer by a day the caller names');
select is((select prosecdef from pg_proc where oid = 'public.claim_mcp_call(uuid, timestamptz, integer)'::regprocedure), false, 'claim_mcp_call runs as its caller');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'public.claim_mcp_call(uuid, timestamptz, integer)'::regprocedure), 'claim_mcp_call has an empty search path');
select throws_ok($$ update public.usage_daily set mcp_calls = -1 where user_id = '00000000-0000-4000-8000-00000000016a' $$, '23514', null, 'the count cannot go below nothing');

-- Person A is in Bangkok (set above, by the app): 18:30 in London on the 2nd is the 3rd for them.
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-02 18:30:00+00', 2), '{"counted": true, "time_zone": "Asia/Bangkok"}'::jsonb, 'the first call of a day is taken, and the person''s time zone comes back');
select is((select array_agg(day::text) from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016a' and mcp_calls > 0), array['2027-03-03'], 'it is counted on the person''s own day');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-02 23:59:00+00', 2) ->> 'counted', 'true', 'the last one under the limit is taken');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-03 01:00:00+00', 2), '{"counted": false, "time_zone": "Asia/Bangkok"}'::jsonb, 'the one over the limit is refused');
select is((select mcp_calls from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016a' and day = '2027-03-03'), 2, 'a refused claim counts nothing');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016a', '2027-03-03 17:00:00+00', 2) ->> 'counted', 'true', 'the next day starts at their midnight');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016b', '2027-03-02 18:30:00+00', 2), '{"counted": true, "time_zone": "UTC"}'::jsonb, 'one person''s limit is not another''s');
select is((select array_agg(day::text) from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016b'), array['2027-03-02'], 'and their day is their own');
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016b', '2027-03-09 12:00:00+00', 0) ->> 'counted', 'false', 'a limit of nothing lets nothing through');
select is((select count(*)::int from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016b' and day = '2027-03-09'), 0, 'and writes no row');
update public.profiles set timezone = 'Mars/Olympus_Mons' where id = '00000000-0000-4000-8000-00000000016b';
select is(public.claim_mcp_call('00000000-0000-4000-8000-00000000016b', '2027-03-10 12:00:00+00', 2), '{"counted": true, "time_zone": "UTC"}'::jsonb, 'a time zone nobody knows counts as UTC and does not stop the call');
select throws_ok($$ select public.claim_mcp_call('00000000-0000-4000-8000-0000000016ff', '2027-03-10 12:00:00+00', 2) $$, '23503', null, 'nobody is counted who does not exist');
select is(
  (select array[captures, chat_messages] from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000016a' and day = '2027-03-03'),
  array[0, 0],
  'claiming a call from another app leaves the other counters alone'
);

select * from finish();
rollback;
