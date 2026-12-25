-- M3 Ask (PRD 6.2 to 6.5, 14).
--
--   * hybrid_search: a person's own saves by words and by meaning, the two rankings fused
--     (reciprocal rank fusion), one row per save with its best passage. Context chips arrive
--     as filters: Areas, types, a saved-between window, single saves.
--   * nearby_places: a person's saved places by distance from a point, for "near me".
--   * conversations.summary: the second line of a row in the Conversations drawer.
--   * claim_chat_usage: counts one question or one web search for a person and day, unless the
--     day's limit is reached. One statement, so two requests cannot both take the last one.
--
-- No new tables. Both search functions are SECURITY INVOKER, so row-level security on items,
-- item_areas, item_chunks and places decides what they can see; they also name auth.uid()
-- themselves so the planner starts from one person's rows. The counter is callable by the
-- server role only: a signed-in person has no INSERT or UPDATE on usage_daily.

-- ---------------------------------------------------------------- conversations
alter table public.conversations
  add column summary text check (summary is null or char_length(summary) <= 200);

comment on column public.conversations.summary is 'One line about the conversation, shown under its title in the drawer.';

-- ---------------------------------------------------------------- hybrid_search
-- A library is one person's, so the passages are ranked exactly instead of through the
-- approximate index: every passage inside the filters is measured against the question. The
-- HNSW index stays for a library that outgrows this.
--
-- Words: the question's terms are OR-ed, so a save that has some of them still matches, and
-- ts_rank_cd orders by how many and how close. Meaning: cosine similarity, kept only at or
-- above min_similarity so an unrelated question returns nothing instead of the least bad save.
create function public.hybrid_search(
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
  is 'Search the caller''s own ready saves by words and meaning. One row per save, best first, with its best passage.';

revoke execute on function public.hybrid_search(text, extensions.vector, integer, uuid[], text[], timestamptz, timestamptz, uuid[], double precision) from public, anon;
grant execute on function public.hybrid_search(text, extensions.vector, integer, uuid[], text[], timestamptz, timestamptz, uuid[], double precision) to authenticated, service_role;

-- ---------------------------------------------------------------- nearby_places
-- Great-circle distance in metres (haversine). The point comes from the caller's request and is
-- not kept anywhere. total_count says how many places are inside the radius, before the cap.
create function public.nearby_places(
  lat double precision,
  lng double precision,
  radius_m double precision default 50000,
  match_count integer default 10
)
returns table (
  place_id uuid,
  item_id uuid,
  name text,
  neighborhood text,
  note text,
  place_lat double precision,
  place_lng double precision,
  distance_m double precision,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with measured as (
    select
      p.id,
      p.item_id,
      p.name,
      p.neighborhood,
      p.note,
      p.lat,
      p.lng,
      2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(p.lat - nearby_places.lat) / 2), 2)
        + cos(radians(nearby_places.lat)) * cos(radians(p.lat)) * power(sin(radians(p.lng - nearby_places.lng) / 2), 2)
      ))) as distance_m
    from public.places p
    join public.items i on i.id = p.item_id
    where p.user_id = (select auth.uid())
      and p.lat is not null
      and p.lng is not null
      and i.status = 'ready'
      and i.deleted_at is null
  )
  select m.id, m.item_id, m.name, m.neighborhood, m.note, m.lat, m.lng, m.distance_m, count(*) over ()
  from measured m
  where m.distance_m <= least(greatest(coalesce(nearby_places.radius_m, 50000), 1), 500000)
  order by m.distance_m, m.id
  limit least(greatest(coalesce(nearby_places.match_count, 10), 1), 50);
$$;

comment on function public.nearby_places(double precision, double precision, double precision, integer)
  is 'The caller''s own saved places within radius_m of a point, nearest first.';

revoke execute on function public.nearby_places(double precision, double precision, double precision, integer) from public, anon;
grant execute on function public.nearby_places(double precision, double precision, double precision, integer) to authenticated, service_role;

-- ---------------------------------------------------------------- usage
-- Counts one question (p_field = 'chat_messages') or one web search ('web_searches'), unless the
-- person has reached p_limit for that day. Returns true when it was counted. Any other field
-- name counts nothing and returns false.
create function public.claim_chat_usage(p_user_id uuid, p_day date, p_field text, p_limit integer)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.usage_daily as u (user_id, day, chat_messages, web_searches)
    select p_user_id, p_day, (p_field = 'chat_messages')::integer, (p_field = 'web_searches')::integer
    where p_limit > 0 and p_field in ('chat_messages', 'web_searches')
    on conflict (user_id, day)
    do update set
      chat_messages = u.chat_messages + (p_field = 'chat_messages')::integer,
      web_searches = u.web_searches + (p_field = 'web_searches')::integer
      where (case p_field when 'chat_messages' then u.chat_messages else u.web_searches end) < p_limit
    returning 1
  )
  select exists (select 1 from claimed);
$$;

comment on function public.claim_chat_usage(uuid, date, text, integer)
  is 'Counts one question or web search for a person and day, unless the day''s limit is reached. Server role only.';

revoke execute on function public.claim_chat_usage(uuid, date, text, integer) from public, anon, authenticated;
grant execute on function public.claim_chat_usage(uuid, date, text, integer) to service_role;
