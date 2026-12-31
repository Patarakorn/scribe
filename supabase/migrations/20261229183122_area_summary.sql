-- M13 Capture with context, and better filing: what an Area holds.
--
--   * areas.summary: one or two sentences on what goes in the Area. The worker writes it again
--     each time a save in the Area finishes (the summary so far, plus the new save's title and
--     summary line), and the capture function and the worker show it to the model beside the
--     Area's name when a save is filed. The person may rewrite it in the Area menu
--     ("What goes here").
--   * areas.summary_edited: the person wrote the summary. The worker's update asks for
--     summary_edited = false in the same statement, so it never writes over their words, not
--     even when they were typed while the model was answering. Emptying the field hands the
--     summary back to Scribe (null, false).
--
-- No new grant and no new policy: `authenticated` holds select, insert, update and delete on the
-- whole table (M0), and the areas_*_own policies keep every row to its owner, these two columns
-- with it. The worker writes with the server key and names the owner in every statement.
--
-- Both columns are added without rewriting the table: a nullable column, and a boolean with a
-- constant default. Existing Areas start with no summary; Scribe fills each in with the next
-- save that lands there.

alter table public.areas
  add column summary text
    constraint areas_summary_length_check check (summary is null or char_length(summary) <= 280),
  add column summary_edited boolean not null default false;

comment on column public.areas.summary is 'What goes in this Area, in a sentence or two. Kept by the worker after each save, unless summary_edited.';
comment on column public.areas.summary_edited is 'True once the person wrote the summary themselves: the worker then leaves it alone.';

-- A save is a page of at most one guide.
--
-- A guide lists its pages in item_relations (kind 'combined', status 'accepted', the guide as
-- parent). An accepted offer has rows of the same kind and status between the pages themselves,
-- so those two columns cannot say which rows are a guide's. `in_guide` does: the capture function
-- sets it on the rows it writes for a guide, and the unique index refuses a second such row for
-- the same save. Two requests that overlap (photos saved as one while the same photo is added to
-- another save) can therefore never put one save in two guides: the second insert fails, and the
-- function leaves that save out.
--
-- The column is added without rewriting the table (a boolean with a constant default). Rows that
-- are already a guide's are marked: accepted 'combined' rows whose parent is not itself a page.
-- Should a save sit in two guides already, only its newest row is marked, so the index can
-- always be built. The table is small (a handful of rows per guide), so the index is built in
-- the migration's transaction.
--
-- No new grant and no new policy: `authenticated` may read item_relations and change `status`
-- only (M0), so the app can never set this column; rows are written with the server key.

alter table public.item_relations
  add column in_guide boolean not null default false;

comment on column public.item_relations.in_guide is 'True on the rows that list a guide''s pages (parent is the guide). A save has at most one.';

update public.item_relations as r
set in_guide = true
where r.id in (
  select distinct on (g.child_item_id) g.id
  from public.item_relations as g
  where g.kind = 'combined'
    and g.status = 'accepted'
    and not exists (
      select 1
      from public.item_relations as p
      where p.child_item_id = g.parent_item_id
        and p.kind = 'combined'
        and p.status = 'accepted'
    )
  order by g.child_item_id, g.created_at desc, g.id
);

create unique index item_relations_one_guide_idx on public.item_relations (child_item_id) where in_guide;

-- A context note that changed since Scribe filed the save.
--
-- A note can say where a save belongs. One sent with the save is read by triage, which files by
-- it. One that arrives later (typed on a link's card while the link is still being read, or
-- changed on a save that is ready) has not been filed by: the capture function sets
-- `note_changed` in the same statement that writes the note, and the worker's next read of the
-- save files a save Scribe filed by the note, once, and takes the mark off. A save written again
-- for another reason (a linked chat accepted or undone) has no mark and stays where it is.
--
-- Added without rewriting the table (a boolean with a constant default). No new grant and no new
-- policy: `authenticated` holds select, insert, update and delete on the whole table (M0), and
-- the items_*_own policies keep every row to its owner. The mark only ever asks for a save to be
-- filed again among the owner's own Areas, which the owner can do by hand anyway.

alter table public.items
  add column note_changed boolean not null default false;

comment on column public.items.note_changed is 'True while the context note is newer than the filing: the next read files the save by it (if Scribe filed it) and clears this.';
