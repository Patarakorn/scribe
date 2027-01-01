-- M18 Perce's feedback, round 2.
--
-- 1. A reminder made by speaking to the Reminder tile says so: created_via 'spoken'.
-- 2. item_revisions: when Ask edits a save's write-up (title, summary, body), the words it had
--    before are kept here, so the Edited card's Undo can put them back exactly, and refuse when
--    the save changed again since (after_digest is what the edit wrote).
--    Only the person reads and writes their own rows; a connected app (M16) reaches none of it.

-- ---------------------------------------------------------------- reminders.created_via
alter table public.reminders drop constraint reminders_created_via_check;
alter table public.reminders add constraint reminders_created_via_check
  check (created_via in ('manual', 'suggestion', 'actionable', 'chat', 'spoken'));

-- ---------------------------------------------------------------- item_revisions
create table public.item_revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id uuid not null,
  -- {title, title_edited, dek, article, text_edited} as they were before the edit.
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  -- A digest of what the edit wrote: Undo goes ahead only while the save still holds it.
  after_digest text not null check (char_length(after_digest) between 1 and 128),
  -- One line on what changed, for the card: "Shortened the summary".
  summary text check (summary is null or char_length(summary) <= 200),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade
);
comment on table public.item_revisions is
  'M18: a save''s write-up before Ask edited it, for Undo. Written by the chat function with the person''s token.';
create index item_revisions_user_id_item_id_created_at_idx on public.item_revisions (user_id, item_id, created_at desc);

alter table public.item_revisions enable row level security;
revoke all on table public.item_revisions from anon, authenticated;
grant select, insert, update on table public.item_revisions to authenticated;
grant all on table public.item_revisions to service_role;

create policy item_revisions_select_own on public.item_revisions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy item_revisions_insert_own on public.item_revisions for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy item_revisions_update_own on public.item_revisions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Closed to connected apps, as conversations and messages are (M16).
create policy item_revisions_app_only on public.item_revisions as restrictive for all to authenticated
  using ((select private.caller()) = 'person')
  with check ((select private.caller()) = 'person');
