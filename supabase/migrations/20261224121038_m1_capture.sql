-- M1 capture and pipeline.
--
-- What changes:
--   * items keeps what triage proposed, so the pipeline can apply the "nothing fits" rule
--     (PRD 6.13) when the app is closed, and the pixel size of an image original.
--   * A person's live Area names are unique without regard to case or outer spaces. Scribe never
--     creates an Area that duplicates an existing one, and two devices cannot race one in.
--   * item_areas joins the Realtime publication: a save moving between Areas patches open lists.
--   * bump_usage: the capture function counts captures per person per day. The limit itself is
--     enforced in M9.
--
-- Row-level security is unchanged: the new columns live on tables that already have policies,
-- and the new function is callable by the server role only.

-- ---------------------------------------------------------------- items
alter table public.items
  add column triage jsonb check (triage is null or jsonb_typeof(triage) = 'object'),
  add column original_width integer check (original_width > 0),
  add column original_height integer check (original_height > 0);

comment on column public.items.triage is 'What triage proposed at capture: Area matches, a proposed Area, a suggested reminder.';
comment on column public.items.original_width is 'Pixel width of the stored image original.';
comment on column public.items.original_height is 'Pixel height of the stored image original.';

-- ---------------------------------------------------------------- areas
create unique index areas_user_id_live_name_key
  on public.areas (user_id, lower(btrim(name)))
  where deleted_at is null;

-- ---------------------------------------------------------------- job_log
-- The local worker and the acceptance checks look up queued jobs by stage; the pipeline counts
-- earlier attempts for a save through the existing job_log_item_id_idx.
create index job_log_stage_status_created_at_idx on public.job_log (stage, status, created_at);

-- ---------------------------------------------------------------- realtime
-- Realtime applies item_areas' SELECT policy, so a person only receives their own rows.
alter publication supabase_realtime add table public.item_areas;

-- ---------------------------------------------------------------- usage
-- SECURITY INVOKER: it runs as the caller, and only service_role may call it. A signed-in
-- person has no INSERT or UPDATE on usage_daily either, so there is no way to move the counter
-- from the app.
create function public.bump_usage(p_user_id uuid, p_day date, p_captures integer default 1)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.usage_daily (user_id, day, captures)
  values (p_user_id, p_day, greatest(p_captures, 0))
  on conflict (user_id, day)
  do update set captures = public.usage_daily.captures + excluded.captures;
$$;

revoke execute on function public.bump_usage(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.bump_usage(uuid, date, integer) to service_role;
