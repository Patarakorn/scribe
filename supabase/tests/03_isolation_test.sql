-- Two users. Everything user A owns must be invisible and untouchable for user B,
-- and server-only tables must be read-only even for their owner.
begin;
create extension if not exists pgtap with schema extensions;

select plan(128);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@scribe.test'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@scribe.test');

create schema tests;
grant usage on schema tests to authenticated, anon;

create table tests.tables (name text primary key, client_writes boolean not null);
insert into tests.tables values
  ('areas', true), ('items', true), ('item_areas', true), ('actionables', true), ('places', true),
  ('recording_notes', true), ('reminders', true), ('reminder_areas', true), ('goals', true),
  ('item_goals', true), ('memory_facts', true), ('conversations', true), ('messages', true),
  ('corrections', true), ('devices', true),
  ('item_relations', false), ('item_chunks', false), ('recording_segments', false),
  ('usage_daily', false), ('job_log', false);

create table tests.snapshots (name text primary key, row_data jsonb not null);
grant select on tests.tables, tests.snapshots to authenticated, anon;

create function tests.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Another user: sees nothing, changes nothing, cannot forge a row for the owner.
create function tests.stranger_checks() returns setof text language plpgsql as $$
declare
  t record;
  n int;
begin
  for t in select name, (select row_data from tests.snapshots s where s.name = tables.name) as row_data
             from tests.tables order by name loop
    execute format('select count(*) from public.%I', t.name) into n;
    return next is(n, 0, t.name || ': another user sees no rows');

    begin
      execute format('with x as (update public.%I set user_id = user_id returning 1) select count(*) from x', t.name) into n;
      return next is(n, 0, t.name || ': another user updates no rows');
    exception when insufficient_privilege then
      return next pass(t.name || ': another user may not update at all');
    end;

    begin
      execute format('with x as (delete from public.%I returning 1) select count(*) from x', t.name) into n;
      return next is(n, 0, t.name || ': another user deletes no rows');
    exception when insufficient_privilege then
      return next pass(t.name || ': another user may not delete at all');
    end;

    begin
      execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', t.name, t.name)
        using t.row_data;
      return next fail(t.name || ': another user forged a row for the owner');
    exception
      when insufficient_privilege then
        return next pass(t.name || ': another user cannot insert a row owned by someone else');
      when generated_always then
        return next pass(t.name || ': another user cannot insert a row owned by someone else');
    end;
  end loop;
end $$;

create function tests.owner_checks() returns setof text language plpgsql as $$
declare
  t record;
  n int;
begin
  for t in select name from tests.tables order by name loop
    execute format('select count(*) from public.%I', t.name) into n;
    return next cmp_ok(n, '>=', 1, t.name || ': the owner sees their rows');
  end loop;
end $$;

-- ---------------------------------------------------------------- user A writes
select tests.as_user('00000000-0000-4000-8000-00000000000a');

select lives_ok($$ insert into public.areas (id, name, emoji) values ('a0000000-0000-4000-8000-000000000001', 'Travel', '✈️') $$, 'owner inserts an area');
select lives_ok($$ insert into public.items (id, type) values ('10000000-0000-4000-8000-000000000001', 'note'), ('10000000-0000-4000-8000-000000000002', 'chat') $$, 'owner inserts items');
select lives_ok($$ insert into public.item_areas (item_id, area_id, assigned_by) values ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'user') $$, 'owner files an item in an area');
select lives_ok($$ insert into public.goals (id, text) values ('90000000-0000-4000-8000-000000000001', 'Land a product role by spring') $$, 'owner inserts a goal');
select lives_ok($$ insert into public.reminders (id, title, source_item_id, goal_id) values ('e0000000-0000-4000-8000-000000000001', 'Buy groceries', '10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001') $$, 'owner inserts a reminder');
select lives_ok($$ insert into public.actionables (item_id, ord, text, reminder_id) values ('10000000-0000-4000-8000-000000000001', 0, 'Eggs', 'e0000000-0000-4000-8000-000000000001') $$, 'owner inserts an actionable');
select lives_ok($$ insert into public.places (item_id, ord, name) values ('10000000-0000-4000-8000-000000000001', 0, 'Kissa Lune') $$, 'owner inserts a place');
select lives_ok($$ insert into public.recording_notes (item_id, t_seconds, text) values ('10000000-0000-4000-8000-000000000001', 12, 'Key point') $$, 'owner inserts a recording note');
select lives_ok($$ insert into public.reminder_areas (reminder_id, area_id) values ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001') $$, 'owner tags a reminder with an area');
select lives_ok($$ insert into public.item_goals (item_id, goal_id) values ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001') $$, 'owner tags an item with a goal');
select lives_ok($$ insert into public.memory_facts (text) values ('Wants places grouped by neighborhood') $$, 'owner inserts a fact');
select lives_ok($$ insert into public.conversations (id, title) values ('c0000000-0000-4000-8000-000000000001', 'Tokyo food') $$, 'owner inserts a conversation');
select lives_ok($$ insert into public.messages (id, conversation_id, role, parts) values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'user', '[]') $$, 'owner inserts a message');
select lives_ok($$ insert into public.corrections (item_id, message_id, kind, note) values ('10000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'area', 'wrong area') $$, 'owner inserts a correction');
select lives_ok($$ insert into public.devices (capture_token_hash) values (repeat('a', 64)) $$, 'owner inserts a device');

select throws_ok($$ insert into public.usage_daily (user_id, day) values ('00000000-0000-4000-8000-00000000000a', current_date) $$, '42501', null, 'usage_daily is not writable by its owner');
select throws_ok($$ insert into public.job_log (user_id, stage) values ('00000000-0000-4000-8000-00000000000a', 'ping') $$, '42501', null, 'job_log is not writable by its owner');
select throws_ok($$ insert into public.item_chunks (user_id, item_id, ord, content) values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 0, 'x') $$, '42501', null, 'item_chunks is not writable by its owner');
select throws_ok($$ insert into public.recording_segments (user_id, item_id, ord) values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 0) $$, '42501', null, 'recording_segments is not writable by its owner');
select throws_ok($$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind) values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'linked') $$, '42501', null, 'item_relations cannot be created by its owner');
select throws_ok($$ update public.areas set user_id = '00000000-0000-4000-8000-00000000000b' $$, '42501', null, 'an owner cannot hand a row to another user');

-- ---------------------------------------------------------------- the server writes
reset role;
insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, reason)
values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'linked', 'same topic');
insert into public.item_chunks (user_id, item_id, ord, content)
values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 0, 'thick toast and siphon coffee');
insert into public.recording_segments (user_id, item_id, ord)
values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 0);
insert into public.usage_daily (user_id, day) values ('00000000-0000-4000-8000-00000000000a', current_date);
insert into public.job_log (user_id, item_id, stage) values ('00000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 'extract');

do $$
declare t record;
begin
  for t in select name from tests.tables loop
    -- Only user A's rows: a developer's local database may hold other people's saves too.
    execute format('insert into tests.snapshots select %L, to_jsonb(x) from public.%I x where x.user_id = %L limit 1', t.name, t.name, '00000000-0000-4000-8000-00000000000a');
  end loop;
end $$;

select is((select count(*)::int from tests.snapshots), 20, 'every table has a row owned by user A');
select is((select fts @@ to_tsquery('english', 'coffee') from public.item_chunks where user_id = '00000000-0000-4000-8000-00000000000a' limit 1), true, 'item_chunks.fts is generated from content');

-- ---------------------------------------------------------------- user B tries
select tests.as_user('00000000-0000-4000-8000-00000000000b');
select tests.stranger_checks();

select throws_ok($$ insert into public.item_areas (item_id, area_id, assigned_by) values ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-0000000000ff', 'user') $$, '23503', null, 'a user cannot file a row under another user''s item');
select throws_ok($$ insert into public.actionables (item_id, ord, text) values ('10000000-0000-4000-8000-000000000001', 9, 'junk') $$, '23503', null, 'a user cannot attach an actionable to another user''s item');
select throws_ok($$ insert into public.messages (conversation_id, role, parts) values ('c0000000-0000-4000-8000-000000000001', 'user', '[]') $$, '23503', null, 'a user cannot write into another user''s conversation');

-- ---------------------------------------------------------------- user A still sees everything
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.owner_checks();

-- ---------------------------------------------------------------- signed out
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.items $$, '42501', null, 'a signed-out caller cannot read items');
select throws_ok($$ select count(*) from public.profiles $$, '42501', null, 'a signed-out caller cannot read profiles');

reset role;
select * from finish();
rollback;
