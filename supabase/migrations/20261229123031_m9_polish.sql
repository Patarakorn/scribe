-- M9 Polish and friends release (PRD 14, 6.9).
--
--   * claim_capture, claim_recording_start: the day's limits for captures (100) and recording
--     (8 hours) are enforced where they are counted, in one statement, so two captures arriving
--     together cannot both take the last place. The limit itself is passed in by the capture
--     function (packages/shared/src/usage.ts), as with claim_cover_generation.
--   * count_recording: adds a segment's seconds and answers with the day so far, so the capture
--     function can tell the phone when the day is used up. A segment already recorded is always
--     counted and kept.
--   * profiles.delete_requested_at: when a person asked to delete their account. The server sets
--     and clears it (the `account` function); the worker removes the account only while it still
--     holds the moment the job was queued with, which is how Undo stops it.
--   * devices.push_token: this phone's Expo push token, for the alert about a suggested reminder.
--   * reminders.alerted_at: when that alert was sent, so a suggestion is announced once.
--
-- No new table, and no new grant to the app: profiles keeps its column-limited UPDATE
-- (display_name, timezone, settings), so a person cannot stamp or clear the request themself.
-- bump_usage and bump_recording stay for the checks that already use them.

-- ---------------------------------------------------------------- leaving
alter table public.profiles
  add column delete_requested_at timestamptz;
-- The sweeper looks for requests nobody finished; almost every row has none.
create index profiles_delete_requested_at_idx on public.profiles (delete_requested_at)
  where delete_requested_at is not null;

-- ---------------------------------------------------------------- push
alter table public.devices
  add column push_token text
  constraint devices_push_token_check check (push_token ~ '^Expo(nent)?PushToken\[[^\]\s]+\]$');

alter table public.reminders
  add column alerted_at timestamptz;

-- ---------------------------------------------------------------- the purge
-- The sweeper removes rows an hour after they were deleted. Few rows are ever in that state.
create index items_deleted_at_idx on public.items (deleted_at) where deleted_at is not null;
create index areas_deleted_at_idx on public.areas (deleted_at) where deleted_at is not null;
create index reminders_deleted_at_idx on public.reminders (deleted_at) where deleted_at is not null;
create index conversations_deleted_at_idx on public.conversations (deleted_at) where deleted_at is not null;

-- ---------------------------------------------------------------- limits (server-only)
-- SECURITY INVOKER: each runs as the caller, and only service_role may call it. A signed-in
-- person has no INSERT or UPDATE on usage_daily, so the counters cannot be moved from the app.

-- True when the capture was counted, false when the day's limit was already reached.
create function public.claim_capture(p_user_id uuid, p_day date, p_limit integer)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.usage_daily as u (user_id, day, captures)
    select p_user_id, p_day, 1
    where p_limit > 0
    on conflict (user_id, day)
    do update set captures = u.captures + 1
      where u.captures < p_limit
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_capture(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.claim_capture(uuid, date, integer) to service_role;

-- A recording is one capture, and cannot start once the day has its hours. Answers 'ok' when it
-- was counted, or which limit stopped it: 'recording' or 'captures'. The row is locked while it
-- is read, so two starts cannot both pass.
create function public.claim_recording_start(p_user_id uuid, p_day date, p_capture_limit integer, p_seconds_limit integer)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  used record;
begin
  insert into public.usage_daily (user_id, day)
  values (p_user_id, p_day)
  on conflict (user_id, day) do nothing;

  select captures, recording_seconds into used
  from public.usage_daily
  where user_id = p_user_id and day = p_day
  for update;

  if used.recording_seconds >= p_seconds_limit then
    return 'recording';
  end if;
  if used.captures >= p_capture_limit then
    return 'captures';
  end if;

  update public.usage_daily
  set captures = captures + 1
  where user_id = p_user_id and day = p_day;
  return 'ok';
end;
$$;

revoke execute on function public.claim_recording_start(uuid, date, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_recording_start(uuid, date, integer, integer) to service_role;

-- Adds a segment's seconds and answers with the day's total.
create function public.count_recording(p_user_id uuid, p_day date, p_seconds integer)
returns integer
language sql
security invoker
set search_path = ''
as $$
  insert into public.usage_daily as u (user_id, day, recording_seconds)
  values (p_user_id, p_day, greatest(p_seconds, 0))
  on conflict (user_id, day)
  do update set recording_seconds = u.recording_seconds + excluded.recording_seconds
  returning u.recording_seconds;
$$;

revoke execute on function public.count_recording(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.count_recording(uuid, date, integer) to service_role;
