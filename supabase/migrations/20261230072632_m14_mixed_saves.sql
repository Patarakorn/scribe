-- M14: mixed-source saves.
--
-- A recording can be given attachments: a photo or a PDF attached while it ran, or anything added
-- to it afterwards. They are listed the way a guide's pages are (item_relations, kind 'combined',
-- status 'accepted', `in_guide`, the recording as parent), so one save is still a page of at most
-- one save. What is new is when: `t_seconds` is the second on the recording's own clock at which
-- the thing was attached, as recording_notes.t_seconds is for a typed note. It is null for a
-- thing added after the recording ended, and on every row that is not about a recording.
--
-- The column is added without rewriting the table (nullable, no default), and the check is
-- validated against a table of a handful of rows per save. No new table, no new function, no new
-- grant and no new policy: `authenticated` may read item_relations and change `status` only (M0),
-- so the app reads the second and can never set it; rows are written with the server key.

alter table public.item_relations
  add column t_seconds numeric
  constraint item_relations_t_seconds_check check (t_seconds is null or t_seconds >= 0);

comment on column public.item_relations.t_seconds is 'For a thing attached to a recording while it ran: the second on the recording''s clock it was attached at. Null otherwise.';
