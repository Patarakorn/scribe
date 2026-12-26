-- M4: the Areas of a reminder are sent to the app as they change, like the reminders themselves.
-- Without this a reminder made in Ask reaches the Reminders tab before its Areas do, and stays
-- without them until the list is read again. Row-level security applies to the feed as it does
-- to reads, so each person only hears about their own rows.
alter publication supabase_realtime add table public.reminder_areas;
