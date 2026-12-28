-- M6 Recording (PRD 6.3, 7.3, 8.3, 8.4).
--
--   * A save can be `recording`: the recorder is still running, its segments arrive one by one
--     and nothing reads the save yet. Stop and save moves it to `queued`.
--   * items.recovered_seconds: how far a recording got that was cut off (the app was killed, or
--     it was never stopped). The transcript shows "Recovered up to 1:12:40.".
--   * items.audio_deleted_at: when the sweeper deleted the audio. The transcript stays.
--   * recording_segments keeps how much of a segment repeats the one before it (the two files
--     overlap by a second so no word falls in a cut), how long the microphone was away before it,
--     how often its transcription was tried, and why it failed.
--   * A typed note cannot be blank.
--   * bump_recording: the capture function counts recorded seconds per person per day. The
--     limit itself is enforced in M9.
--
-- Row-level security is unchanged: the new columns live on tables that already have policies
-- (the app reads its own segments and never writes them; typed notes are the owner's alone),
-- and the new function is callable by the server role only.

-- ---------------------------------------------------------------- items
alter table public.items drop constraint items_status_check;
alter table public.items
  add constraint items_status_check check (status in ('recording', 'queued', 'extracting', 'understanding', 'embedding', 'ready', 'failed')),
  add column recovered_seconds integer check (recovered_seconds >= 0),
  add column audio_deleted_at timestamptz;

comment on column public.items.recovered_seconds is 'Set when a recording was cut off: how many seconds of it were kept.';
comment on column public.items.audio_deleted_at is 'When the audio of a recording was deleted. Its transcript is kept.';

-- The sweeper looks for audio past its seven days, and for recordings that were never stopped.
-- Both are a handful of rows among all saves, so each gets a small partial index.
create index items_audio_delete_after_idx on public.items (audio_delete_after)
  where audio_delete_after is not null and audio_deleted_at is null;
create index items_recording_captured_at_idx on public.items (captured_at)
  where status = 'recording';

-- ---------------------------------------------------------------- recording_segments
alter table public.recording_segments
  add column overlap_seconds numeric not null default 0 check (overlap_seconds >= 0),
  add column gap_seconds numeric not null default 0 check (gap_seconds >= 0),
  add column attempts integer not null default 0 check (attempts >= 0),
  add column error text;

comment on column public.recording_segments.overlap_seconds is 'How much of the start of this segment is also at the end of the one before.';
comment on column public.recording_segments.gap_seconds is 'How long the microphone was taken away just before this segment (a call, another app).';
comment on column public.recording_segments.attempts is 'How many times transcription of this segment was started.';

-- ---------------------------------------------------------------- recording_notes
alter table public.recording_notes
  add constraint recording_notes_text_check check (btrim(text) <> '' and char_length(text) <= 2000);

-- ---------------------------------------------------------------- usage
-- SECURITY INVOKER: it runs as the caller, and only service_role may call it. A signed-in
-- person has no INSERT or UPDATE on usage_daily either, so there is no way to move the counter
-- from the app.
create function public.bump_recording(p_user_id uuid, p_day date, p_seconds integer)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.usage_daily (user_id, day, recording_seconds)
  values (p_user_id, p_day, greatest(p_seconds, 0))
  on conflict (user_id, day)
  do update set recording_seconds = public.usage_daily.recording_seconds + excluded.recording_seconds;
$$;

revoke execute on function public.bump_recording(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.bump_recording(uuid, date, integer) to service_role;
