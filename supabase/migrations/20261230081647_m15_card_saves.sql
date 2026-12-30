-- M15 Quick capture, after its first review: which saves the share card made.
--
-- The card calls `capture` with the phone's capture token, not a session. A token is a weaker
-- thing than a session (it lies in the keychain for as long as the phone is signed in, and one
-- that leaked cannot be told from the phone), so what it reaches is kept to the saves the card
-- itself made in the last few minutes. Until now "made by the card" was guessed from what a save
-- looked like (a link, or a JPEG at the path the server gives), and a picture the app had just
-- saved looked the same. Now it is written down when the save is made.
--
-- One column and one function, both for the server. No table, no policy, no index.

-- ---------------------------------------------------------------- the mark
-- The id of the phone (devices.id) whose card made the save; null for everything the app made.
--
-- Not a foreign key, on purpose. Signing out deletes the phone's row, and a key that then cleared
-- the mark would turn a card's save that never got its picture into something the sweeper can no
-- longer tell from the app's own. A mark whose phone is gone matches no token, which is what is
-- wanted: nobody can use it.
--
-- `authenticated` already has insert and update on its own rows of `items` (M0), so a signed-in
-- person can set this on a save of theirs. That only widens what their own phone's token
-- reaches among their own saves, which their session reaches in full anyway.
--
-- No index: the capture function reads a save by its id, and the daily sweep reads the few
-- queued saves; neither would use one.
alter table public.items add column card_device_id uuid;

comment on column public.items.card_device_id is
  'The phone (devices.id) whose share card made this save with its capture token. Null when the app made it. Not a foreign key: it outlives the phone''s row.';

-- ---------------------------------------------------------------- a count given back
-- A card's picture is counted against the day's limit before it is saved (claim_capture), so
-- that a save over the limit never exists for a second request to find. When the save then turns
-- out to be there already (the card sent it twice at once), the count goes back.
--
-- Called by the capture function with the server key and by nobody else: with it a person could
-- undo the day's limit. Never below zero, and a day nothing was counted on gets no row.
create function public.release_capture(p_user_id uuid, p_day date)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.usage_daily
     set captures = captures - 1
   where user_id = p_user_id
     and day = p_day
     and captures > 0;
$$;

comment on function public.release_capture(uuid, date) is
  'Gives back one capture counted by claim_capture for a save that was already there. Server only.';

revoke execute on function public.release_capture(uuid, date) from public, anon, authenticated;
grant execute on function public.release_capture(uuid, date) to service_role;
