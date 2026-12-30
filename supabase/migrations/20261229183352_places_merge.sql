-- M11 Places: one pin per real place.
--
--   * places.merge_id: rows that are the same real place share it. A place found in a second
--     save is written with the first save's merge_id (the pipeline does that when the model says
--     it is the same place), and the app draws one pin and one list row for them. Every existing
--     row becomes a real place of its own; `scripts/merge-places.mjs` joins the ones that are the
--     same by name and neighbourhood.
--   * places.user_edited: the person renamed the place or moved its pin. A rewrite of the save
--     then leaves the save's places as they are, as it does for a list the person edited.
--   * places.removed_at: the person took the place off the map. The row stays, so that a rewrite
--     does not bring it back and "Undo" can; everything that lists places leaves it out.
--
-- No new table and no new policy: the four policies on places from M0 already limit every read
-- and write to the owner's rows, and the table-level grants from M0 cover the new columns
-- (authenticated: select, insert, update, delete; anon: nothing). supabase/tests/15 proves both.

alter table public.places
  add column merge_id uuid not null default gen_random_uuid(),
  add column user_edited boolean not null default false,
  add column removed_at timestamptz;

comment on column public.places.merge_id is 'The real place this row is. Rows of the same place from different saves share it; the maps draw one pin for them.';
comment on column public.places.user_edited is 'The person renamed this place or moved its pin. A rewrite of the save keeps the save''s places as they are.';
comment on column public.places.removed_at is 'When the person took this place off the map. Null for a place that is shown.';

-- The rows of one real place, for one person: read when a place is renamed, moved, removed or located.
create index places_user_id_merge_id_idx on public.places (user_id, merge_id);

-- ---------------------------------------------------------------- nearby_places
-- As in M3, with two changes: a place the person removed is not answered with, and a real place
-- that came from several saves is answered with once, under its most recent save (the row the
-- person edited first, then one that was found over one placed by its neighbourhood). The
-- signature and what it returns are the same, so its grants and its comment stay.
create or replace function public.nearby_places(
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
  with one_each as (
    select distinct on (p.merge_id)
      p.id,
      p.item_id,
      p.name,
      p.neighborhood,
      p.note,
      p.lat,
      p.lng
    from public.places p
    join public.items i on i.id = p.item_id
    where p.user_id = (select auth.uid())
      and p.removed_at is null
      and p.lat is not null
      and p.lng is not null
      and i.status = 'ready'
      and i.deleted_at is null
    order by p.merge_id, p.user_edited desc, (p.geocode_status = 'found') desc, i.captured_at desc, p.id
  ),
  measured as (
    select
      o.*,
      2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(o.lat - nearby_places.lat) / 2), 2)
        + cos(radians(nearby_places.lat)) * cos(radians(o.lat)) * power(sin(radians(o.lng - nearby_places.lng) / 2), 2)
      ))) as distance_m
    from one_each o
  )
  select m.id, m.item_id, m.name, m.neighborhood, m.note, m.lat, m.lng, m.distance_m, count(*) over ()
  from measured m
  where m.distance_m <= least(greatest(coalesce(nearby_places.radius_m, 50000), 1), 500000)
  order by m.distance_m, m.id
  limit least(greatest(coalesce(nearby_places.match_count, 10), 1), 50);
$$;
