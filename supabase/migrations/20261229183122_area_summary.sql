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
