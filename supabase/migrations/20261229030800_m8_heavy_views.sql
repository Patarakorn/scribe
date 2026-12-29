-- M8 Heavy views: the follow-along, the deck, the Area map and Places.
--
-- The two new views need no schema: items.view already allows 'follow_along' and 'deck', and
-- what each shows lives in items.view_data (PRD 7.3, 7.4). A deck's page pictures go to the
-- private `derived` bucket under the owner's folder, like every other derived file.
--
-- What changes here is for the maps (PRD 7.9).

-- The city a place is in, as its source names it. Places lists every saved place grouped by
-- city, and the neighborhood alone ("Gion", "Ebisu, east side") does not say which one.
-- Nullable with no default: older places and sources that name no city simply have none, and
-- adding the column rewrites nothing.
alter table public.places add column city text;

comment on column public.places.city is 'The city or town the place is in, when its source names one. Places are grouped by it.';

-- Places are sent to the app as they change, like saves. A place is written when its save is
-- read and gets its coordinates later, on the phone; the Area map and Places fill in as that
-- happens. Row-level security applies to the feed as it does to reads (places_select_own), so
-- each person hears only about their own rows.
alter publication supabase_realtime add table public.places;
