-- M7 Goals and relations (PRD 10.4, 11).
--
--   * related_items: the saves nearest in meaning to one save. The app uses it for "Related" at
--     the foot of a save; the pipeline uses it to find saves worth combining or linking.
--   * goal_matches: the saves nearest in meaning to a goal's words, for tagging what was saved
--     before the goal existed. Server role only.
--   * A reminder made from a save takes that save's first goal, unless a goal was given.
--   * hybrid_search leaves out a save that went into a combined guide: the guide answers for it.
--   * job_log.goal_id: a tagging job belongs to a goal, not a save.
--   * The app hears about item_relations and item_goals as they change, so a proposal and a
--     goal's count appear without a reload.
--
-- No new tables, and row-level security is unchanged: item_relations, item_goals, goals and
-- memory_facts have had their policies since M0. Every function here is SECURITY INVOKER, so
-- those policies decide what a signed-in person can reach through it.

-- ---------------------------------------------------------------- job_log
alter table public.job_log
  add column goal_id uuid references public.goals (id) on delete cascade;
create index job_log_goal_id_idx on public.job_log (goal_id) where goal_id is not null;

comment on column public.job_log.goal_id is 'Set on a job that tags saves and reminders to a new goal.';

-- ---------------------------------------------------------------- related_items
-- How alike two saves are: the best match between a passage of one and a passage of the other
-- (cosine similarity). Only the first passages of the save are compared, so a long transcript
-- costs no more than a short note. Like hybrid_search, the passages are measured exactly: a
-- library is one person's.
--
-- The owner is the signed-in person. The worker has no session, so it names the owner in
-- p_user_id; for a signed-in person that argument is ignored, and row-level security would hide
-- another person's rows in any case.
create function public.related_items(
  p_item_id uuid,
  p_user_id uuid default null,
  p_match_count integer default 6,
  p_min_similarity double precision default 0.5
)
returns table (item_id uuid, similarity double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  with owner as materialized (
    select coalesce((select auth.uid()), related_items.p_user_id) as id
  ),
  source as materialized (
    select c.embedding
    from public.item_chunks c
    where c.item_id = related_items.p_item_id
      and c.user_id = (select o.id from owner o)
      and c.embedding is not null
    order by c.ord
    limit 8
  ),
  pairs as (
    select c.item_id, 1 - (c.embedding operator(extensions.<=>) s.embedding) as similarity
    from public.item_chunks c
    join public.items i on i.id = c.item_id
    cross join source s
    where c.user_id = (select o.id from owner o)
      and i.user_id = (select o.id from owner o)
      and c.item_id <> related_items.p_item_id
      and c.embedding is not null
      and i.status = 'ready'
      and i.deleted_at is null
      and not i.hidden_in_areas
  ),
  best as (
    select p.item_id, max(p.similarity) as similarity
    from pairs p
    -- A passage with nothing to embed is the zero vector, whose distance is not a number.
    where p.similarity <> 'NaN'::double precision
    group by p.item_id
  )
  select b.item_id, b.similarity::double precision
  from best b
  where b.similarity >= coalesce(related_items.p_min_similarity, 0.5)
  order by b.similarity desc, b.item_id
  limit least(greatest(coalesce(related_items.p_match_count, 6), 1), 20);
$$;

comment on function public.related_items(uuid, uuid, integer, double precision)
  is 'The saves nearest in meaning to one save: shown, read and not deleted, nearest first. The caller''s own; the server names the owner.';

revoke execute on function public.related_items(uuid, uuid, integer, double precision) from public, anon;
grant execute on function public.related_items(uuid, uuid, integer, double precision) to authenticated, service_role;

-- ---------------------------------------------------------------- goal_matches
-- The saves whose best passage is nearest to a goal's words. The pipeline then asks a model
-- which of these the goal is really about, so this only has to be generous.
create function public.goal_matches(
  p_user_id uuid,
  p_embedding extensions.vector(1536),
  p_match_count integer default 30,
  p_min_similarity double precision default 0.2
)
returns table (item_id uuid, similarity double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  with pairs as (
    select c.item_id, 1 - (c.embedding operator(extensions.<=>) goal_matches.p_embedding) as similarity
    from public.item_chunks c
    join public.items i on i.id = c.item_id
    where c.user_id = goal_matches.p_user_id
      and i.user_id = goal_matches.p_user_id
      and c.embedding is not null
      and i.status = 'ready'
      and i.deleted_at is null
      and not i.hidden_in_areas
  ),
  best as (
    select p.item_id, max(p.similarity) as similarity
    from pairs p
    where p.similarity <> 'NaN'::double precision
    group by p.item_id
  )
  select b.item_id, b.similarity::double precision
  from best b
  where b.similarity >= coalesce(goal_matches.p_min_similarity, 0.2)
  order by b.similarity desc, b.item_id
  limit least(greatest(coalesce(goal_matches.p_match_count, 30), 1), 60);
$$;

comment on function public.goal_matches(uuid, extensions.vector, integer, double precision)
  is 'One person''s saves nearest in meaning to a goal, nearest first. Server role only.';

revoke execute on function public.goal_matches(uuid, extensions.vector, integer, double precision) from public, anon, authenticated;
grant execute on function public.goal_matches(uuid, extensions.vector, integer, double precision) to service_role;

-- ---------------------------------------------------------------- a reminder takes its save's goal
-- "Remind me" on a save, an actionable turned into a reminder, a suggestion: each names the save
-- it came from. The reminder then belongs to the goal that save helps, the first one in the
-- order the person keeps their goals. A goal that was given is kept, and a removed goal is not
-- taken. It runs as whoever inserts, so it reads only rows that person may read.
create function private.reminder_goal_from_source()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.goal_id is null and new.source_item_id is not null then
    select g.id into new.goal_id
    from public.item_goals ig
    join public.goals g on g.id = ig.goal_id and g.user_id = ig.user_id
    where ig.item_id = new.source_item_id
      and ig.user_id = new.user_id
      and g.active
    order by g.sort, g.created_at, g.id
    limit 1;
  end if;
  return new;
end;
$$;
revoke execute on function private.reminder_goal_from_source() from public, anon, authenticated;

create trigger reminders_goal_from_source before insert on public.reminders
  for each row execute function private.reminder_goal_from_source();

-- ---------------------------------------------------------------- hybrid_search
-- The same function as in M3 with one more line in `scope`: a save that went into a combined
-- guide is not searched, because the guide holds its words and is the one to open.
create or replace function public.hybrid_search(
  query_text text,
  query_embedding extensions.vector(1536),
  match_count integer default 8,
  area_ids uuid[] default null,
  types text[] default null,
  saved_after timestamptz default null,
  saved_before timestamptz default null,
  item_ids uuid[] default null,
  min_similarity double precision default 0.3
)
returns table (item_id uuid, score double precision, similarity double precision, snippet text, t_start_seconds numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select case
      when numnode(plainto_tsquery('english', coalesce(hybrid_search.query_text, ''))) > 0
        then replace(plainto_tsquery('english', hybrid_search.query_text)::text, '&', '|')::tsquery
    end as terms
  ),
  scope as materialized (
    select i.id
    from public.items i
    where i.user_id = (select auth.uid())
      and i.status = 'ready'
      and i.deleted_at is null
      and not i.hidden_in_areas
      and (hybrid_search.types is null or i.type = any (hybrid_search.types))
      and (hybrid_search.saved_after is null or i.captured_at >= hybrid_search.saved_after)
      and (hybrid_search.saved_before is null or i.captured_at < hybrid_search.saved_before)
      and (hybrid_search.item_ids is null or i.id = any (hybrid_search.item_ids))
      and (
        hybrid_search.area_ids is null
        or exists (select 1 from public.item_areas ia where ia.item_id = i.id and ia.area_id = any (hybrid_search.area_ids))
      )
  ),
  passages as materialized (
    select
      c.id,
      c.item_id,
      c.content,
      c.t_start_seconds,
      c.fts,
      case
        when hybrid_search.query_embedding is null or c.embedding is null then null
        else 1 - (c.embedding operator(extensions.<=>) hybrid_search.query_embedding)
      end as similarity
    from public.item_chunks c
    where c.user_id = (select auth.uid())
      and c.item_id in (select s.id from scope s)
  ),
  by_meaning as (
    select p.id, row_number() over (order by p.similarity desc, p.id) as rank
    from passages p
    -- A passage with nothing to embed is the zero vector, whose distance is not a number. In
    -- Postgres that sorts above every number, so it is named here to keep it out.
    where p.similarity >= coalesce(hybrid_search.min_similarity, 0.3)
      and p.similarity <> 'NaN'::double precision
    order by p.similarity desc, p.id
    limit 50
  ),
  by_words as (
    select p.id, row_number() over (order by ts_rank_cd(p.fts, q.terms) desc, p.id) as rank
    from passages p
    cross join q
    where q.terms is not null and p.fts @@ q.terms
    order by ts_rank_cd(p.fts, q.terms) desc, p.id
    limit 50
  ),
  fused as (
    select
      p.item_id,
      p.content,
      p.t_start_seconds,
      p.similarity,
      coalesce(1.0 / (60 + m.rank), 0) + coalesce(1.0 / (60 + w.rank), 0) as score
    from passages p
    left join by_meaning m on m.id = p.id
    left join by_words w on w.id = p.id
    where m.id is not null or w.id is not null
  ),
  best as (
    select distinct on (f.item_id) f.item_id, f.score, f.similarity, f.content, f.t_start_seconds
    from fused f
    order by f.item_id, f.score desc, f.similarity desc nulls last
  )
  select b.item_id, b.score::double precision, b.similarity::double precision, left(b.content, 400), b.t_start_seconds
  from best b
  order by b.score desc, b.similarity desc nulls last, b.item_id
  limit least(greatest(coalesce(hybrid_search.match_count, 8), 1), 50);
$$;

comment on function public.hybrid_search(text, extensions.vector, integer, uuid[], text[], timestamptz, timestamptz, uuid[], double precision)
  is 'Search the caller''s own ready saves by words and meaning, leaving out the sources of a combined guide. One row per save, best first, with its best passage.';

-- ---------------------------------------------------------------- realtime
-- Row-level security applies to the feed as it does to reads, so each person only hears about
-- their own rows.
alter publication supabase_realtime add table public.item_relations;
alter publication supabase_realtime add table public.item_goals;
