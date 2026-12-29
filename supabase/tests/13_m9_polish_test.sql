-- M9 Polish: the day's limits are claimed by the server only and stop at the limit, a phone
-- keeps its push token, a suggestion remembers that it was announced, and deleting a person
-- leaves nothing of theirs in any table. Everything here is limited to the two people this
-- file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(40);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000009a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm9a@scribe.test'),
  ('00000000-0000-4000-8000-00000000009b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm9b@scribe.test');

-- ---------------------------------------------------------------- columns and functions
select has_column('public', 'profiles', 'delete_requested_at', 'a profile keeps when its person asked to leave');
select has_column('public', 'devices', 'push_token', 'a phone keeps its push token');
select has_column('public', 'reminders', 'alerted_at', 'a suggestion keeps when it was announced');
select has_function('public', 'claim_capture', array['uuid', 'date', 'integer'], 'captures are claimed');
select has_function('public', 'claim_recording_start', array['uuid', 'date', 'integer', 'integer'], 'a recording start is claimed');
select has_function('public', 'count_recording', array['uuid', 'date', 'integer'], 'recorded seconds are counted and answered');

-- ---------------------------------------------------------------- the server claims captures
select is(public.claim_capture('00000000-0000-4000-8000-00000000009a', '2027-03-01', 2), true, 'the first capture of a day is taken');
select is(public.claim_capture('00000000-0000-4000-8000-00000000009a', '2027-03-01', 2), true, 'the last one under the limit is taken');
select is(public.claim_capture('00000000-0000-4000-8000-00000000009a', '2027-03-01', 2), false, 'the one over the limit is refused');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000009a' and day = '2027-03-01'), 2, 'a refused claim counts nothing');
select is(public.claim_capture('00000000-0000-4000-8000-00000000009a', '2027-03-02', 2), true, 'the next day starts again');
select is(public.claim_capture('00000000-0000-4000-8000-00000000009b', '2027-03-01', 2), true, 'one person’s limit is not another’s');

-- ---------------------------------------------------------------- a recording start
select is(public.claim_recording_start('00000000-0000-4000-8000-00000000009a', '2027-03-05', 100, 28800), 'ok', 'a recording starts on a fresh day');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000009a' and day = '2027-03-05'), 1, 'and counts as one capture');
select is(public.count_recording('00000000-0000-4000-8000-00000000009a', '2027-03-05', 61), 61, 'the seconds of a segment are counted');
select is(public.count_recording('00000000-0000-4000-8000-00000000009a', '2027-03-05', 28739), 28800, 'and the answer is the day so far');
select is(public.claim_recording_start('00000000-0000-4000-8000-00000000009a', '2027-03-05', 100, 28800), 'recording', 'no recording starts once the day has its hours');
select is(public.claim_recording_start('00000000-0000-4000-8000-00000000009a', '2027-03-05', 1, 99999), 'captures', 'nor once the day has its captures');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000009a' and day = '2027-03-05'), 1, 'a refused start counts nothing');
select is(public.count_recording('00000000-0000-4000-8000-00000000009a', '2027-03-05', 60), 28860, 'a segment already recorded is still counted past the limit');

-- ---------------------------------------------------------------- the app cannot
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000009a","role":"authenticated"}', true);

select throws_ok($$ select public.claim_capture('00000000-0000-4000-8000-00000000009a', '2027-03-01', 1000000) $$, '42501', null, 'the app cannot claim a capture itself');
select throws_ok($$ select public.claim_recording_start('00000000-0000-4000-8000-00000000009a', '2027-03-05', 1000000, 1000000) $$, '42501', null, 'the app cannot claim a recording itself');
select throws_ok($$ select public.count_recording('00000000-0000-4000-8000-00000000009a', '2027-03-05', 1) $$, '42501', null, 'the app cannot count seconds itself');
select throws_ok($$ update public.profiles set delete_requested_at = now() $$, '42501', null, 'the app cannot stamp an account as leaving');
select is((select delete_requested_at from public.profiles where id = '00000000-0000-4000-8000-00000000009a'), null, 'a person reads their own stamp');

select lives_ok(
  $$ insert into public.devices (id, capture_token_hash, push_token) values ('00000000-0000-4000-8000-0000000009d1', repeat('9a', 32), 'ExponentPushToken[m9aPhoneToken0123456789]') $$,
  'a phone stores its push token');
select throws_ok(
  $$ insert into public.devices (capture_token_hash, push_token) values (repeat('9c', 32), 'not a push token') $$,
  '23514', null, 'anything else is not a push token');
select lives_ok($$ update public.devices set push_token = null where id = '00000000-0000-4000-8000-0000000009d1' $$, 'a phone can give its token up');
update public.devices set push_token = 'ExponentPushToken[m9aPhoneToken0123456789]' where id = '00000000-0000-4000-8000-0000000009d1';

insert into public.areas (id, name, emoji) values ('00000000-0000-4000-8000-0000000009a1', 'M9 Hosting', '🍲');
insert into public.items (id, type, status, title, captured_at) values ('00000000-0000-4000-8000-0000000009e1', 'note', 'ready', 'M9 Hot pot Saturday', '2027-03-01T15:00:00Z');
insert into public.item_areas (item_id, area_id) values ('00000000-0000-4000-8000-0000000009e1', '00000000-0000-4000-8000-0000000009a1');
insert into public.reminders (id, title, status, source_item_id, created_via) values ('00000000-0000-4000-8000-0000000009f1', 'M9 Hot pot', 'suggested', '00000000-0000-4000-8000-0000000009e1', 'suggestion');
insert into public.conversations (id, title) values ('00000000-0000-4000-8000-0000000009c1', 'M9 dinner ideas');
insert into public.goals (text, emoji) values ('M9 Host more dinners', '🍲');

-- ---------------------------------------------------------------- someone else
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000009b","role":"authenticated"}', true);

select is((select count(*)::int from public.devices), 0, 'another person sees no phone, and so no push token');
with x as (update public.devices set push_token = null returning 1)
select is((select count(*)::int from x), 0, 'another person cannot take a phone’s token away');
select is((select count(*)::int from public.profiles), 1, 'another person reads only their own profile');
insert into public.items (id, type, status, title, captured_at) values ('00000000-0000-4000-8000-0000000009e2', 'note', 'ready', 'M9 someone else’s note', '2027-03-01T15:00:00Z');

-- ---------------------------------------------------------------- the server stamps, and removes
reset role;
select lives_ok(
  $$ update public.profiles set delete_requested_at = '2027-03-01T16:00:00Z' where id = '00000000-0000-4000-8000-00000000009a' $$,
  'the server stamps the account');
update public.reminders set alerted_at = now() where id = '00000000-0000-4000-8000-0000000009f1';
insert into public.job_log (id, user_id, item_id, stage, status) values ('00000000-0000-4000-8000-0000000009b1', '00000000-0000-4000-8000-00000000009a', '00000000-0000-4000-8000-0000000009e1', 'ingest', 'done');
select lives_ok(
  $$ insert into public.job_log (id, user_id, stage, status) values ('00000000-0000-4000-8000-0000000009b2', null, 'account', 'queued') $$,
  'the job that removes an account names nobody');

select cmp_ok(
  (select sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I where user_id = %L', table_name, '00000000-0000-4000-8000-00000000009a'), false, true, '')))[1]::text::int)::int
     from information_schema.columns where table_schema = 'public' and column_name = 'user_id'),
  '>=', 10, 'the person has rows in many tables');

select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-00000000009a' $$, 'the server removes the person');

select is(
  (select sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I where user_id = %L', table_name, '00000000-0000-4000-8000-00000000009a'), false, true, '')))[1]::text::int)::int
     from information_schema.columns where table_schema = 'public' and column_name = 'user_id'),
  0, 'and nothing of theirs is left in any table');
select is((select count(*)::int from public.profiles where id = '00000000-0000-4000-8000-00000000009a'), 0, 'their profile is gone');
select is((select count(*)::int from public.job_log where id = '00000000-0000-4000-8000-0000000009b2'), 1, 'the job’s own row is still there to be finished');
select is((select count(*)::int from public.items where user_id = '00000000-0000-4000-8000-00000000009b'), 1, 'another person’s save is untouched');
select is((select captures from public.usage_daily where user_id = '00000000-0000-4000-8000-00000000009b' and day = '2027-03-01'), 1, 'and so is their count');

reset role;
select * from finish();
rollback;
