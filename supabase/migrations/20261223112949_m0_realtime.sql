-- M0 realtime: row changes on these tables patch the app's cache (PRD 3.3, 3.4).
-- Realtime applies each table's SELECT policy, so a user only receives their own rows.
alter publication supabase_realtime add table public.items;
alter publication supabase_realtime add table public.recording_segments;
alter publication supabase_realtime add table public.reminders;
alter publication supabase_realtime add table public.areas;
