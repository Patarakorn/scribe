-- M16 MCP server, after the security review: who a connected app is, and which rows it reads.
--
-- The first M16 migration told a connected app's token from the Scribe app's own by one claim,
-- `client_id`. The review found two things that rule let through:
--
--   * A token whose `client_id` is missing would be the person's own session to every policy,
--     whatever session it belongs to. Auth always writes the claim today. Nothing here should
--     depend on that staying true.
--   * A token of an app the person removed goes on being accepted by the Data API until it
--     expires, up to an hour later: the Data API checks a signature and a date and never asks
--     Auth whether the session is still there.
--
-- And one thing about what such a token reads: at the Data API it read rows the four tools never
-- show (deleted saves, saves that failed, sources folded into a guide, done reminders, the whole
-- profile row).
--
-- So:
--
--   1. `private.caller()` says who is asking, from the session as well as the claim:
--        'person'    the Scribe app's own session
--        'app'       a connected app whose session Auth still has
--        'app_gone'  a connected app whose session is gone (removed, signed out everywhere)
--      A token with the claim is an app's. A token without it is still an app's when its
--      `session_id` names a session that Auth made for an OAuth client. A token without the claim
--      and without such a session is the person's own, also when its session row no longer
--      exists (signed out on another device, a password reset), exactly as before.
--   2. Every restrictive policy of the first migration is replaced by one that asks
--      `private.caller()`. Writes, the closed tables and files: only 'person'.
--   3. Reading, for 'app' only, shows the rows the tools show and no others: saves that are
--      ready, not deleted and not hidden; what hangs off such a save; Areas that are not deleted;
--      open reminders. 'app_gone' reads nothing. `profiles` is closed to apps: the one thing a
--      tool wanted from it, the time zone, now comes back from `claim_mcp_call`.
--   4. `public.caller_kind()` gives the same answer to the Edge Functions (`chat`, `capture`,
--      `account`), which cannot see Auth's sessions themselves.
--
-- `(select private.caller())` is evaluated once per statement. For the Scribe app that is one
-- look-up by primary key in `auth.sessions`.
--
-- Rows can be hidden from an app this way. Columns cannot: a connected app that goes to the Data
-- API directly reads every column of the rows it may read. docs/DEVIATIONS.md, M16, says so.

-- ---------------------------------------------------------------- Auth has what this relies on
-- Fails the migration, before anything changes, on an Auth too old to mark OAuth sessions.
do $$
begin
  perform s.id, s.oauth_client_id from auth.sessions s limit 0;
exception when undefined_table or undefined_column then
  raise exception 'auth.sessions.oauth_client_id is missing: this Auth version does not mark the sessions of OAuth clients, and M16 needs it';
end $$;

-- ---------------------------------------------------------------- who is asking
-- SECURITY DEFINER because a signed-in caller may not read `auth.sessions`. It reads one row by
-- primary key and returns one of three words, nothing of the session itself. It lives in
-- `private`, which the Data API does not expose.
--
-- If Auth's table ever changes shape under it, the answer falls back to the claim alone (what
-- the first migration did) and a warning is logged: the Scribe app must not stop working
-- because Auth was upgraded. supabase/tests/20_m16_mcp_test.sql fails when the column is gone.
create function private.caller()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  claims jsonb := auth.jwt();
  claimed boolean := coalesce(jsonb_typeof(claims -> 'client_id'), 'null') <> 'null';
  session_text text := claims ->> 'session_id';
  for_client boolean;
begin
  if session_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    begin
      select s.oauth_client_id is not null into for_client from auth.sessions s where s.id = session_text::uuid;
    exception when undefined_table or undefined_column or insufficient_privilege then
      raise warning 'private.caller() cannot read auth.sessions (%); deciding from the client_id claim alone', sqlstate;
      return case when claimed then 'app' else 'person' end;
    end;
  end if;
  -- `for_client` is null when no such session exists.
  if claimed then
    return case when for_client is null then 'app_gone' else 'app' end;
  end if;
  return case when for_client then 'app' else 'person' end;
end $$;

comment on function private.caller() is
  'Who is asking: person (the Scribe app''s own session), app (a connected app with a live session) or app_gone. Used by every restrictive policy of M16.';

revoke execute on function private.caller() from public, anon, service_role;
grant execute on function private.caller() to authenticated;

-- The same answer for the Edge Functions, asked with the caller's own token. It runs as its
-- caller; the body is bound when the function is created, so the caller needs no right on the
-- `private` schema, only the right to run `private.caller()`.
create function public.caller_kind()
returns text
language sql
stable
security invoker
set search_path = ''
begin atomic
  select private.caller();
end;

comment on function public.caller_kind() is
  'Who the caller''s own token belongs to: person, app or app_gone. chat, capture and account refuse everything but person.';

revoke execute on function public.caller_kind() from public, anon, service_role;
grant execute on function public.caller_kind() to authenticated;

-- ---------------------------------------------------------------- the first migration's policies go
do $$
declare
  t text;
begin
  foreach t in array array['items', 'item_areas', 'areas', 'places', 'actionables', 'reminders', 'item_chunks', 'profiles'] loop
    execute format('drop policy %I on public.%I', t || '_insert_app_only', t);
    execute format('drop policy %I on public.%I', t || '_update_app_only', t);
    execute format('drop policy %I on public.%I', t || '_delete_app_only', t);
  end loop;
  foreach t in array array['conversations', 'messages', 'memory_facts', 'goals', 'item_goals', 'corrections', 'devices', 'job_log', 'usage_daily', 'recording_segments', 'recording_notes', 'item_relations', 'reminder_areas'] loop
    execute format('drop policy %I on public.%I', t || '_app_only', t);
  end loop;
end $$;
drop policy scribe_objects_app_only on storage.objects;

-- ---------------------------------------------------------------- read some rows, and nothing else
-- items: what the tools show. Ready, not deleted, not a source folded into a guide.
create policy items_select_connected_app on public.items as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then (status = 'ready' and deleted_at is null and not hidden_in_areas) else false end);
create policy items_insert_app_only on public.items as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy items_update_app_only on public.items as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy items_delete_app_only on public.items as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- item_areas: the filing of a save an app may read, in an Area it may read. The inner selects
-- run as the caller, so the two policies above and below decide what they find.
create policy item_areas_select_connected_app on public.item_areas as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then (exists (select 1 from public.items i where i.id = item_id) and exists (select 1 from public.areas a where a.id = area_id)) else false end);
create policy item_areas_insert_app_only on public.item_areas as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy item_areas_update_app_only on public.item_areas as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy item_areas_delete_app_only on public.item_areas as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- areas: not deleted.
create policy areas_select_connected_app on public.areas as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then (deleted_at is null) else false end);
create policy areas_insert_app_only on public.areas as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy areas_update_app_only on public.areas as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy areas_delete_app_only on public.areas as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- places: of a save an app may read.
create policy places_select_connected_app on public.places as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then exists (select 1 from public.items i where i.id = item_id) else false end);
create policy places_insert_app_only on public.places as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy places_update_app_only on public.places as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy places_delete_app_only on public.places as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- actionables: of a save an app may read.
create policy actionables_select_connected_app on public.actionables as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then exists (select 1 from public.items i where i.id = item_id) else false end);
create policy actionables_insert_app_only on public.actionables as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy actionables_update_app_only on public.actionables as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy actionables_delete_app_only on public.actionables as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- reminders: open and not deleted.
create policy reminders_select_connected_app on public.reminders as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then (status = 'open' and deleted_at is null) else false end);
create policy reminders_insert_app_only on public.reminders as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy reminders_update_app_only on public.reminders as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy reminders_delete_app_only on public.reminders as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- item_chunks: the searchable text of a save an app may read.
create policy item_chunks_select_connected_app on public.item_chunks as restrictive for select to authenticated
  using (case (select private.caller()) when 'person' then true when 'app' then exists (select 1 from public.items i where i.id = item_id) else false end);
create policy item_chunks_insert_app_only on public.item_chunks as restrictive for insert to authenticated
  with check ((select private.caller()) = 'person');
create policy item_chunks_update_app_only on public.item_chunks as restrictive for update to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy item_chunks_delete_app_only on public.item_chunks as restrictive for delete to authenticated
  using ((select private.caller()) = 'person');

-- ---------------------------------------------------------------- closed
-- profiles joins this list: no tool reads it any more.
create policy profiles_app_only on public.profiles as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy conversations_app_only on public.conversations as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy messages_app_only on public.messages as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy memory_facts_app_only on public.memory_facts as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy goals_app_only on public.goals as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy item_goals_app_only on public.item_goals as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy corrections_app_only on public.corrections as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy devices_app_only on public.devices as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy job_log_app_only on public.job_log as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy usage_daily_app_only on public.usage_daily as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy recording_segments_app_only on public.recording_segments as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy recording_notes_app_only on public.recording_notes as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy item_relations_app_only on public.item_relations as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
create policy reminder_areas_app_only on public.reminder_areas as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');

-- ---------------------------------------------------------------- files
create policy scribe_objects_app_only on storage.objects as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');

-- ---------------------------------------------------------------- the day's limit, and the person's day
-- The function used to be handed the day, which the `mcp` function worked out from the time
-- zone it read in `profiles` with the app's token. An app no longer reads `profiles`. So this
-- takes the moment instead, finds the person's day itself, and says which time zone that was.
drop function public.claim_mcp_call(uuid, date, integer);

-- `counted`: true when the call was counted, false when the day's limit was already reached.
-- `time_zone`: the person's, or UTC when the profile holds one this database does not know.
-- SECURITY INVOKER, and only service_role may call it, as before.
create function public.claim_mcp_call(p_user_id uuid, p_now timestamptz, p_limit integer)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  zone text;
  today date;
  counted boolean;
begin
  select p.timezone into zone from public.profiles p where p.id = p_user_id;
  begin
    today := (p_now at time zone coalesce(zone, 'UTC'))::date;
  exception when invalid_parameter_value then
    zone := null;
  end;
  if zone is null then
    zone := 'UTC';
    today := (p_now at time zone 'UTC')::date;
  end if;

  with claimed as (
    insert into public.usage_daily as u (user_id, day, mcp_calls)
    select p_user_id, today, 1
    where p_limit > 0
    on conflict (user_id, day)
    do update set mcp_calls = u.mcp_calls + 1
      where u.mcp_calls < p_limit
    returning 1
  )
  select exists (select 1 from claimed) into counted;

  return jsonb_build_object('counted', counted, 'time_zone', zone);
end $$;

comment on function public.claim_mcp_call(uuid, timestamptz, integer) is
  'Counts one tool call from a connected app against the person''s day, and returns their time zone. counted is false when the limit is reached. Server only.';

revoke execute on function public.claim_mcp_call(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_mcp_call(uuid, timestamptz, integer) to service_role;
