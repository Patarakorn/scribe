-- M0 schema: every table of PRD section 5, with row-level security from the first migration.
--
-- Conventions
--   * Every table carries user_id (profiles uses id) and is readable/writable only by its owner.
--   * Child tables reference their parent with a composite (parent_id, user_id) foreign key, so a
--     row can never be attached to another user's parent, even by guessing its id.
--   * Privileges are granted explicitly: nothing to anon, the minimum to authenticated, and
--     server-only tables (written by workers and Edge Functions with the secret key) are read-only.
--   * Timestamps are timestamptz in UTC. Deletable tables carry deleted_at; queries filter it out.

create extension if not exists vector with schema extensions;
create extension if not exists pg_cron;

-- Not exposed through the Data API. Holds trigger functions.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke execute on function private.set_updated_at() from public, anon, authenticated;

-- ------------------------------------------------------------------ profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  timezone text not null default 'UTC',
  settings jsonb not null default '{"alerts_on": true, "suggestions_on": true, "increased_contrast": false}'::jsonb
    check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.profiles is 'One row per user, created by a trigger when the user is added in Supabase Auth.';

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

-- Creates the profile when Perce adds a user in the dashboard (PRD 3.4).
-- SECURITY DEFINER because the Auth service role inserting into auth.users has no rights on
-- public.profiles. It lives in the unexposed private schema, pins an empty search_path, takes no
-- input from the caller beyond the new auth.users row, and cannot be called directly.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'name', '')), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ------------------------------------------------------------------ areas
create table public.areas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  emoji text not null default '📁',
  cover_path text,
  cover_style text not null default 'painting' check (cover_style in ('painting', 'print', 'sketch', 'upload')),
  cover_alternates jsonb not null default '[]'::jsonb,
  created_by text not null default 'user' check (created_by in ('ai', 'user')),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint areas_id_user_id_key unique (id, user_id)
);
create index areas_user_id_sort_idx on public.areas (user_id, sort);
create trigger areas_set_updated_at before update on public.areas
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------------ items
create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type text not null check (type in ('reel', 'video', 'screenshot', 'photo', 'document', 'chat', 'recording', 'note', 'article')),
  status text not null default 'queued' check (status in ('queued', 'extracting', 'understanding', 'embedding', 'ready', 'failed')),
  error text,
  view text check (view in ('article', 'map', 'list', 'follow_along', 'deck', 'transcript', 'thread', 'event', 'media_only')),
  view_data jsonb,
  article jsonb,
  title text,
  title_edited boolean not null default false,
  dek text,
  source_url text,
  source_platform text,
  source_author text,
  source_line text,
  original_path text,
  original_name text,
  original_mime text,
  thumb_path text,
  raw_text text,
  context_note text,
  duration_seconds integer check (duration_seconds >= 0),
  audio_delete_after timestamptz,
  hidden_in_areas boolean not null default false,
  import_batch_id uuid,
  captured_at timestamptz not null default now(),
  last_opened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint items_id_user_id_key unique (id, user_id)
);
create index items_user_id_captured_at_idx on public.items (user_id, captured_at desc);
create trigger items_set_updated_at before update on public.items
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------------ item_areas
create table public.item_areas (
  item_id uuid not null,
  area_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  assigned_by text not null default 'user' check (assigned_by in ('ai', 'user')),
  created_at timestamptz not null default now(),
  primary key (item_id, area_id),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade,
  foreign key (area_id, user_id) references public.areas (id, user_id) on delete cascade
);
create index item_areas_user_id_item_id_idx on public.item_areas (user_id, item_id);
create index item_areas_user_id_area_id_idx on public.item_areas (user_id, area_id);

-- ------------------------------------------------------------------ item_chunks
create table public.item_chunks (
  id bigint generated always as identity primary key,
  item_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  ord integer not null check (ord >= 0),
  content text not null,
  t_start_seconds numeric,
  embedding extensions.vector(1536),
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  created_at timestamptz not null default now(),
  unique (item_id, ord),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade
);
create index item_chunks_user_id_item_id_idx on public.item_chunks (user_id, item_id);
create index item_chunks_embedding_hnsw_idx on public.item_chunks
  using hnsw (embedding extensions.vector_cosine_ops);
create index item_chunks_fts_idx on public.item_chunks using gin (fts);

-- ------------------------------------------------------------------ goals
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  emoji text,
  text text not null check (char_length(btrim(text)) > 0),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  constraint goals_id_user_id_key unique (id, user_id)
);
create index goals_user_id_sort_idx on public.goals (user_id, sort);

-- ------------------------------------------------------------------ reminders
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) > 0),
  due_date date,
  due_time time,
  repeat_rule text,
  flagged boolean not null default false,
  status text not null default 'open' check (status in ('suggested', 'open', 'done', 'dismissed')),
  source_item_id uuid,
  goal_id uuid,
  created_via text not null default 'manual' check (created_via in ('manual', 'suggestion', 'actionable', 'chat')),
  completed_at timestamptz,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint reminders_id_user_id_key unique (id, user_id),
  foreign key (source_item_id, user_id) references public.items (id, user_id) on delete set null (source_item_id),
  foreign key (goal_id, user_id) references public.goals (id, user_id) on delete set null (goal_id)
);
create index reminders_user_id_status_due_date_idx on public.reminders (user_id, status, due_date);
create index reminders_user_id_source_item_id_idx on public.reminders (user_id, source_item_id);
create index reminders_user_id_goal_id_idx on public.reminders (user_id, goal_id);
create trigger reminders_set_updated_at before update on public.reminders
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------------ reminder_areas
create table public.reminder_areas (
  reminder_id uuid not null,
  area_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  primary key (reminder_id, area_id),
  foreign key (reminder_id, user_id) references public.reminders (id, user_id) on delete cascade,
  foreign key (area_id, user_id) references public.areas (id, user_id) on delete cascade
);
create index reminder_areas_user_id_reminder_id_idx on public.reminder_areas (user_id, reminder_id);
create index reminder_areas_user_id_area_id_idx on public.reminder_areas (user_id, area_id);

-- ------------------------------------------------------------------ actionables
create table public.actionables (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ord integer not null default 0,
  text text not null,
  detail text,
  url text,
  reminder_title text,
  done boolean not null default false,
  user_edited boolean not null default false,
  reminder_id uuid,
  created_at timestamptz not null default now(),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade,
  foreign key (reminder_id, user_id) references public.reminders (id, user_id) on delete set null (reminder_id)
);
create index actionables_user_id_item_id_ord_idx on public.actionables (user_id, item_id, ord);
create index actionables_user_id_reminder_id_idx on public.actionables (user_id, reminder_id);

-- ------------------------------------------------------------------ places
create table public.places (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ord integer not null default 0,
  name text not null,
  neighborhood text,
  address text,
  note text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  geocode_status text not null default 'pending' check (geocode_status in ('pending', 'found', 'approximate', 'not_found')),
  created_at timestamptz not null default now(),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade
);
create index places_user_id_lat_lng_idx on public.places (user_id, lat, lng);
create index places_user_id_item_id_idx on public.places (user_id, item_id);

-- ------------------------------------------------------------------ recording_segments
create table public.recording_segments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  ord integer not null check (ord >= 0),
  t_start_seconds numeric,
  t_end_seconds numeric,
  audio_path text,
  status text not null default 'queued' check (status in ('queued', 'transcribing', 'done', 'failed')),
  text text,
  created_at timestamptz not null default now(),
  unique (item_id, ord),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade
);
create index recording_segments_user_id_item_id_idx on public.recording_segments (user_id, item_id);

-- ------------------------------------------------------------------ recording_notes
create table public.recording_notes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  t_seconds numeric not null check (t_seconds >= 0),
  text text not null,
  created_at timestamptz not null default now(),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade
);
create index recording_notes_user_id_item_id_idx on public.recording_notes (user_id, item_id);

-- ------------------------------------------------------------------ item_relations
create table public.item_relations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  parent_item_id uuid not null,
  child_item_id uuid not null,
  kind text not null check (kind in ('combined', 'linked')),
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'declined')),
  reason text,
  created_at timestamptz not null default now(),
  unique (parent_item_id, child_item_id),
  check (parent_item_id <> child_item_id),
  foreign key (parent_item_id, user_id) references public.items (id, user_id) on delete cascade,
  foreign key (child_item_id, user_id) references public.items (id, user_id) on delete cascade
);
create index item_relations_user_id_parent_item_id_idx on public.item_relations (user_id, parent_item_id);
create index item_relations_user_id_child_item_id_idx on public.item_relations (user_id, child_item_id);

-- ------------------------------------------------------------------ item_goals
create table public.item_goals (
  item_id uuid not null,
  goal_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  primary key (item_id, goal_id),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete cascade,
  foreign key (goal_id, user_id) references public.goals (id, user_id) on delete cascade
);
create index item_goals_user_id_item_id_idx on public.item_goals (user_id, item_id);
create index item_goals_user_id_goal_id_idx on public.item_goals (user_id, goal_id);

-- ------------------------------------------------------------------ memory_facts
create table public.memory_facts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  emoji text,
  text text not null check (char_length(btrim(text)) > 0),
  source text not null default 'stated' check (source in ('stated', 'correction')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index memory_facts_user_id_idx on public.memory_facts (user_id);

-- ------------------------------------------------------------------ conversations
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text,
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint conversations_id_user_id_key unique (id, user_id)
);
create index conversations_user_id_updated_at_idx on public.conversations (user_id, updated_at desc);
create trigger conversations_set_updated_at before update on public.conversations
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------------ messages
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conversation_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  parts jsonb not null default '[]'::jsonb,
  not_right boolean not null default false,
  created_at timestamptz not null default now(),
  constraint messages_id_user_id_key unique (id, user_id),
  foreign key (conversation_id, user_id) references public.conversations (id, user_id) on delete cascade
);
create index messages_user_id_conversation_id_created_at_idx on public.messages (user_id, conversation_id, created_at);

-- ------------------------------------------------------------------ corrections
create table public.corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id uuid,
  message_id uuid,
  kind text not null check (kind in ('area', 'article', 'answer', 'view')),
  before jsonb,
  after jsonb,
  note text,
  created_at timestamptz not null default now(),
  foreign key (item_id, user_id) references public.items (id, user_id) on delete set null (item_id),
  foreign key (message_id, user_id) references public.messages (id, user_id) on delete set null (message_id)
);
create index corrections_user_id_item_id_idx on public.corrections (user_id, item_id);
create index corrections_user_id_message_id_idx on public.corrections (user_id, message_id);
create index corrections_user_id_kind_created_at_idx on public.corrections (user_id, kind, created_at desc);

-- ------------------------------------------------------------------ devices
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  capture_token_hash text not null unique,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index devices_user_id_idx on public.devices (user_id);

-- ------------------------------------------------------------------ usage_daily (server-written)
create table public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  captures integer not null default 0 check (captures >= 0),
  chat_messages integer not null default 0 check (chat_messages >= 0),
  web_searches integer not null default 0 check (web_searches >= 0),
  cover_generations integer not null default 0 check (cover_generations >= 0),
  recording_seconds integer not null default 0 check (recording_seconds >= 0),
  primary key (user_id, day)
);

-- ------------------------------------------------------------------ job_log (server-written)
-- One row per pipeline stage. user_id is null for system jobs such as the pipeline ping.
create table public.job_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  item_id uuid references public.items (id) on delete cascade,
  stage text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  model text,
  input_tokens integer,
  output_tokens integer,
  duration_ms integer,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index job_log_user_id_created_at_idx on public.job_log (user_id, created_at desc);
create index job_log_item_id_idx on public.job_log (item_id);

-- ==================================================================== row-level security
-- One explicit policy per operation. (select auth.uid()) is evaluated once per statement.

-- profiles
alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, authenticated;
grant select, update (display_name, timezone, settings) on table public.profiles to authenticated;
grant all on table public.profiles to service_role;
create policy profiles_select_own on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- areas
alter table public.areas enable row level security;
revoke all on table public.areas from anon, authenticated;
grant select, insert, update, delete on table public.areas to authenticated;
grant all on table public.areas to service_role;
create policy areas_select_own on public.areas for select to authenticated
  using ((select auth.uid()) = user_id);
create policy areas_insert_own on public.areas for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy areas_update_own on public.areas for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy areas_delete_own on public.areas for delete to authenticated
  using ((select auth.uid()) = user_id);

-- items
alter table public.items enable row level security;
revoke all on table public.items from anon, authenticated;
grant select, insert, update, delete on table public.items to authenticated;
grant all on table public.items to service_role;
create policy items_select_own on public.items for select to authenticated
  using ((select auth.uid()) = user_id);
create policy items_insert_own on public.items for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy items_update_own on public.items for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy items_delete_own on public.items for delete to authenticated
  using ((select auth.uid()) = user_id);

-- item_areas
alter table public.item_areas enable row level security;
revoke all on table public.item_areas from anon, authenticated;
grant select, insert, update, delete on table public.item_areas to authenticated;
grant all on table public.item_areas to service_role;
create policy item_areas_select_own on public.item_areas for select to authenticated
  using ((select auth.uid()) = user_id);
create policy item_areas_insert_own on public.item_areas for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy item_areas_update_own on public.item_areas for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy item_areas_delete_own on public.item_areas for delete to authenticated
  using ((select auth.uid()) = user_id);

-- item_chunks
alter table public.item_chunks enable row level security;
revoke all on table public.item_chunks from anon, authenticated;
grant select on table public.item_chunks to authenticated;
grant all on table public.item_chunks to service_role;
create policy item_chunks_select_own on public.item_chunks for select to authenticated
  using ((select auth.uid()) = user_id);

-- goals
alter table public.goals enable row level security;
revoke all on table public.goals from anon, authenticated;
grant select, insert, update, delete on table public.goals to authenticated;
grant all on table public.goals to service_role;
create policy goals_select_own on public.goals for select to authenticated
  using ((select auth.uid()) = user_id);
create policy goals_insert_own on public.goals for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy goals_update_own on public.goals for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy goals_delete_own on public.goals for delete to authenticated
  using ((select auth.uid()) = user_id);

-- reminders
alter table public.reminders enable row level security;
revoke all on table public.reminders from anon, authenticated;
grant select, insert, update, delete on table public.reminders to authenticated;
grant all on table public.reminders to service_role;
create policy reminders_select_own on public.reminders for select to authenticated
  using ((select auth.uid()) = user_id);
create policy reminders_insert_own on public.reminders for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy reminders_update_own on public.reminders for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy reminders_delete_own on public.reminders for delete to authenticated
  using ((select auth.uid()) = user_id);

-- reminder_areas
alter table public.reminder_areas enable row level security;
revoke all on table public.reminder_areas from anon, authenticated;
grant select, insert, update, delete on table public.reminder_areas to authenticated;
grant all on table public.reminder_areas to service_role;
create policy reminder_areas_select_own on public.reminder_areas for select to authenticated
  using ((select auth.uid()) = user_id);
create policy reminder_areas_insert_own on public.reminder_areas for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy reminder_areas_update_own on public.reminder_areas for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy reminder_areas_delete_own on public.reminder_areas for delete to authenticated
  using ((select auth.uid()) = user_id);

-- actionables
alter table public.actionables enable row level security;
revoke all on table public.actionables from anon, authenticated;
grant select, insert, update, delete on table public.actionables to authenticated;
grant all on table public.actionables to service_role;
create policy actionables_select_own on public.actionables for select to authenticated
  using ((select auth.uid()) = user_id);
create policy actionables_insert_own on public.actionables for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy actionables_update_own on public.actionables for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy actionables_delete_own on public.actionables for delete to authenticated
  using ((select auth.uid()) = user_id);

-- places
alter table public.places enable row level security;
revoke all on table public.places from anon, authenticated;
grant select, insert, update, delete on table public.places to authenticated;
grant all on table public.places to service_role;
create policy places_select_own on public.places for select to authenticated
  using ((select auth.uid()) = user_id);
create policy places_insert_own on public.places for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy places_update_own on public.places for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy places_delete_own on public.places for delete to authenticated
  using ((select auth.uid()) = user_id);

-- recording_segments
alter table public.recording_segments enable row level security;
revoke all on table public.recording_segments from anon, authenticated;
grant select on table public.recording_segments to authenticated;
grant all on table public.recording_segments to service_role;
create policy recording_segments_select_own on public.recording_segments for select to authenticated
  using ((select auth.uid()) = user_id);

-- recording_notes
alter table public.recording_notes enable row level security;
revoke all on table public.recording_notes from anon, authenticated;
grant select, insert, update, delete on table public.recording_notes to authenticated;
grant all on table public.recording_notes to service_role;
create policy recording_notes_select_own on public.recording_notes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy recording_notes_insert_own on public.recording_notes for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy recording_notes_update_own on public.recording_notes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy recording_notes_delete_own on public.recording_notes for delete to authenticated
  using ((select auth.uid()) = user_id);

-- item_relations
alter table public.item_relations enable row level security;
revoke all on table public.item_relations from anon, authenticated;
grant select, update (status) on table public.item_relations to authenticated;
grant all on table public.item_relations to service_role;
create policy item_relations_select_own on public.item_relations for select to authenticated
  using ((select auth.uid()) = user_id);
create policy item_relations_update_own on public.item_relations for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- item_goals
alter table public.item_goals enable row level security;
revoke all on table public.item_goals from anon, authenticated;
grant select, insert, update, delete on table public.item_goals to authenticated;
grant all on table public.item_goals to service_role;
create policy item_goals_select_own on public.item_goals for select to authenticated
  using ((select auth.uid()) = user_id);
create policy item_goals_insert_own on public.item_goals for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy item_goals_update_own on public.item_goals for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy item_goals_delete_own on public.item_goals for delete to authenticated
  using ((select auth.uid()) = user_id);

-- memory_facts
alter table public.memory_facts enable row level security;
revoke all on table public.memory_facts from anon, authenticated;
grant select, insert, update, delete on table public.memory_facts to authenticated;
grant all on table public.memory_facts to service_role;
create policy memory_facts_select_own on public.memory_facts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy memory_facts_insert_own on public.memory_facts for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy memory_facts_update_own on public.memory_facts for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy memory_facts_delete_own on public.memory_facts for delete to authenticated
  using ((select auth.uid()) = user_id);

-- conversations
alter table public.conversations enable row level security;
revoke all on table public.conversations from anon, authenticated;
grant select, insert, update, delete on table public.conversations to authenticated;
grant all on table public.conversations to service_role;
create policy conversations_select_own on public.conversations for select to authenticated
  using ((select auth.uid()) = user_id);
create policy conversations_insert_own on public.conversations for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy conversations_update_own on public.conversations for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy conversations_delete_own on public.conversations for delete to authenticated
  using ((select auth.uid()) = user_id);

-- messages
alter table public.messages enable row level security;
revoke all on table public.messages from anon, authenticated;
grant select, insert, update, delete on table public.messages to authenticated;
grant all on table public.messages to service_role;
create policy messages_select_own on public.messages for select to authenticated
  using ((select auth.uid()) = user_id);
create policy messages_insert_own on public.messages for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy messages_update_own on public.messages for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy messages_delete_own on public.messages for delete to authenticated
  using ((select auth.uid()) = user_id);

-- corrections
alter table public.corrections enable row level security;
revoke all on table public.corrections from anon, authenticated;
grant select, insert, update, delete on table public.corrections to authenticated;
grant all on table public.corrections to service_role;
create policy corrections_select_own on public.corrections for select to authenticated
  using ((select auth.uid()) = user_id);
create policy corrections_insert_own on public.corrections for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy corrections_update_own on public.corrections for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy corrections_delete_own on public.corrections for delete to authenticated
  using ((select auth.uid()) = user_id);

-- devices
alter table public.devices enable row level security;
revoke all on table public.devices from anon, authenticated;
grant select, insert, update, delete on table public.devices to authenticated;
grant all on table public.devices to service_role;
create policy devices_select_own on public.devices for select to authenticated
  using ((select auth.uid()) = user_id);
create policy devices_insert_own on public.devices for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy devices_update_own on public.devices for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy devices_delete_own on public.devices for delete to authenticated
  using ((select auth.uid()) = user_id);

-- usage_daily
alter table public.usage_daily enable row level security;
revoke all on table public.usage_daily from anon, authenticated;
grant select on table public.usage_daily to authenticated;
grant all on table public.usage_daily to service_role;
create policy usage_daily_select_own on public.usage_daily for select to authenticated
  using ((select auth.uid()) = user_id);

-- job_log
alter table public.job_log enable row level security;
revoke all on table public.job_log from anon, authenticated;
grant select on table public.job_log to authenticated;
grant all on table public.job_log to service_role;
create policy job_log_select_own on public.job_log for select to authenticated
  using ((select auth.uid()) = user_id);
