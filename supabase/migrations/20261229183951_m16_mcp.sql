-- M16 MCP server: what a token given to another app may do, and the day's limit for such apps.
--
-- The `mcp` Edge Function lets a person connect another app (an AI assistant) to their library.
-- The person signs in through Supabase Auth's OAuth server, and the app receives an access token.
-- That token is an ordinary session token of the person (role `authenticated`, the same `sub`)
-- with one more claim, `client_id`: Auth has no narrower kind. Every policy so far says
-- "auth.uid() = user_id", so without this migration such a token could do, straight at the Data
-- API and at Storage, everything the Scribe app can: change and delete saves, read conversations
-- and memory, download and delete files, and add a `devices` row whose capture token would go on
-- working after the person removed the app.
--
-- So "read-only" is made true here, in the database, and does not depend on the function:
--
--   * On the eight tables the function's four tools read (items, item_areas, areas, places,
--     actionables, reminders, item_chunks, profiles) a token with `client_id` may select the
--     person's own rows, as the existing policies allow, and may not insert, update or delete.
--   * On every other table in `public`, and on storage.objects, such a token sees and changes
--     nothing.
--
-- These are RESTRICTIVE policies: they are ANDed with the existing ones and can only take away.
-- The Scribe app's own sessions carry no `client_id`, pass the test, and are exactly as before.
-- `(select auth.jwt())` is evaluated once per statement, not once per row.
--
-- A table added later needs its own policy of this kind. supabase/tests/20_m16_mcp_test.sql
-- reads the catalog and fails when one is missing, so a new table cannot be left open by
-- forgetting. The existing functions the app may call (hybrid_search, nearby_places,
-- related_items, advance_reminder) run as their caller, so these policies bind them too.
--
--   * usage_daily.mcp_calls and claim_mcp_call: the function counts each tool call against a
--     day's limit, in one statement, as claim_capture does. Only the server role may call it.

-- ---------------------------------------------------------------- read, and nothing else
-- items
create policy items_insert_app_only on public.items as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy items_update_app_only on public.items as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy items_delete_app_only on public.items as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- item_areas
create policy item_areas_insert_app_only on public.item_areas as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_areas_update_app_only on public.item_areas as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_areas_delete_app_only on public.item_areas as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- areas
create policy areas_insert_app_only on public.areas as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy areas_update_app_only on public.areas as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy areas_delete_app_only on public.areas as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- places
create policy places_insert_app_only on public.places as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy places_update_app_only on public.places as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy places_delete_app_only on public.places as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- actionables
create policy actionables_insert_app_only on public.actionables as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy actionables_update_app_only on public.actionables as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy actionables_delete_app_only on public.actionables as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- reminders
create policy reminders_insert_app_only on public.reminders as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy reminders_update_app_only on public.reminders as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy reminders_delete_app_only on public.reminders as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- item_chunks
create policy item_chunks_insert_app_only on public.item_chunks as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_chunks_update_app_only on public.item_chunks as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_chunks_delete_app_only on public.item_chunks as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- profiles
create policy profiles_insert_app_only on public.profiles as restrictive for insert to authenticated
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy profiles_update_app_only on public.profiles as restrictive for update to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy profiles_delete_app_only on public.profiles as restrictive for delete to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null);

-- ---------------------------------------------------------------- closed
create policy conversations_app_only on public.conversations as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy messages_app_only on public.messages as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy memory_facts_app_only on public.memory_facts as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy goals_app_only on public.goals as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_goals_app_only on public.item_goals as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy corrections_app_only on public.corrections as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy devices_app_only on public.devices as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy job_log_app_only on public.job_log as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy usage_daily_app_only on public.usage_daily as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy recording_segments_app_only on public.recording_segments as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy recording_notes_app_only on public.recording_notes as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy item_relations_app_only on public.item_relations as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy reminder_areas_app_only on public.reminder_areas as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

-- ---------------------------------------------------------------- files
-- Originals, thumbnails, covers and audio. The tools hand out no file and no address of one.
create policy scribe_objects_app_only on storage.objects as restrictive for all to authenticated
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

-- ---------------------------------------------------------------- the day's limit (server-only)
alter table public.usage_daily
  add column mcp_calls integer not null default 0 check (mcp_calls >= 0);

comment on column public.usage_daily.mcp_calls is 'Tool calls answered for apps the person connected (the mcp function), this day.';

-- True when the call was counted, false when the day's limit was already reached.
-- SECURITY INVOKER: it runs as the caller, and only service_role may call it. A signed-in
-- person, and an app they connected, have no INSERT or UPDATE on usage_daily.
create function public.claim_mcp_call(p_user_id uuid, p_day date, p_limit integer)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.usage_daily as u (user_id, day, mcp_calls)
    select p_user_id, p_day, 1
    where p_limit > 0
    on conflict (user_id, day)
    do update set mcp_calls = u.mcp_calls + 1
      where u.mcp_calls < p_limit
    returning 1
  )
  select exists (select 1 from claimed);
$$;

comment on function public.claim_mcp_call(uuid, date, integer) is
  'Counts one tool call from a connected app against the day''s limit. False when the limit is reached. Server only.';

revoke execute on function public.claim_mcp_call(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.claim_mcp_call(uuid, date, integer) to service_role;
