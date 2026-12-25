-- M2 library: Areas with covers, saves that can be rewritten, cover jobs.
--
--   * areas.cover_status / cover_focus / cover_job_id / cover_claimed_at: a cover is painted in
--     the background, so the Area says whether one is on its way ("Painting the cover"), which
--     job holds the claim (a redelivered job cannot paint twice) and since when (a claim that
--     went nowhere can be taken over). cover_focus is where the subject sits in the picture, so
--     the card can crop around it.
--   * items.rewriting: "Rewriting…" while the article is written again around a new context
--     note. The save stays ready and readable, so this is its own flag and not a status.
--   * items.calendar_added_at: Calendar access is write-only, so Scribe cannot ask Calendar
--     whether an event is there. It remembers that it added one.
--   * job_log.area_id: a cover job belongs to an Area, not a save.
--   * claim_cover_generation: counts one cover generation for a person and day, unless the
--     day's limit is reached (PRD 14). One statement, so two requests cannot both take the last
--     one.
--
-- Row-level security is unchanged: the new columns live on tables that already have policies,
-- and the new function is callable by the server role only.

-- ---------------------------------------------------------------- areas
alter table public.areas
  add column cover_status text not null default 'none' check (cover_status in ('none', 'painting', 'ready', 'failed')),
  add column cover_focus text check (cover_focus is null or char_length(cover_focus) <= 40),
  add column cover_job_id uuid,
  add column cover_claimed_at timestamptz;

comment on column public.areas.cover_status is 'none: no cover yet. painting: one is being made. ready: cover_path is set. failed: the last attempt did not work.';
comment on column public.areas.cover_focus is 'Where the subject sits in the cover, as an image position such as "center" or "left top".';
comment on column public.areas.cover_job_id is 'The job that holds the claim while cover_status is painting.';
comment on column public.areas.cover_claimed_at is 'When painting was last asked for.';

-- Areas that already have a picture are ready.
update public.areas set cover_status = 'ready' where cover_path is not null;

-- ---------------------------------------------------------------- items
alter table public.items
  add column rewriting boolean not null default false,
  add column calendar_added_at timestamptz;

comment on column public.items.rewriting is 'True while the article is being written again around a changed context note.';
comment on column public.items.calendar_added_at is 'When the person added this event to their calendar from Scribe.';

-- ---------------------------------------------------------------- job_log
alter table public.job_log
  add column area_id uuid references public.areas (id) on delete cascade;
create index job_log_area_id_idx on public.job_log (area_id) where area_id is not null;

-- ---------------------------------------------------------------- cover counter (server-only)
-- SECURITY INVOKER: it runs as the caller, and only service_role may call it. A signed-in
-- person has no INSERT or UPDATE on usage_daily, so the counter cannot be moved from the app.
-- Returns true when the generation was counted, false when the day's limit was already reached.
create function public.claim_cover_generation(p_user_id uuid, p_day date, p_limit integer)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.usage_daily as u (user_id, day, cover_generations)
    select p_user_id, p_day, 1
    where p_limit > 0
    on conflict (user_id, day)
    do update set cover_generations = u.cover_generations + 1
      where u.cover_generations < p_limit
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_cover_generation(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.claim_cover_generation(uuid, date, integer) to service_role;
