-- M5 Links and the share extension.
--
--   * places.t_seconds: the moment a video names a place, so the place card can jump to it.
--   * job_log.credits: what reading a link cost at the link reader, beside the model's tokens.
--   * devices.capture_token_hash: only ever a SHA-256 hash, in lower-case hex. The token itself
--     stays on the phone (in the app group the share card reads), so a leaked row is no use.
--
-- No new table, function or grant: the app already owns its `devices` and `places` rows through
-- row-level security, and `job_log` stays read-only to it.

-- ---------------------------------------------------------------- places
alter table public.places
  add column t_seconds integer constraint places_t_seconds_check check (t_seconds >= 0);

-- ---------------------------------------------------------------- job_log
alter table public.job_log
  add column credits integer constraint job_log_credits_check check (credits >= 0);

-- ---------------------------------------------------------------- devices
-- The table has had no writer until now, so there is no row for the check to reject.
alter table public.devices
  add constraint devices_capture_token_hash_check check (capture_token_hash ~ '^[0-9a-f]{64}$');
