-- M18 Perce's feedback, round 2: a reminder made by speaking says so, and the words a save had
-- before Ask edited it are kept for Undo, readable and writable by their owner alone.
-- Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000018a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm18a@scribe.test'),
  ('00000000-0000-4000-8000-00000000018b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm18b@scribe.test');

insert into public.items (id, user_id, type, status, title, dek, article) values
  ('00000000-0000-4000-8000-0000000018e1', '00000000-0000-4000-8000-00000000018a', 'note', 'ready', 'M18 gym plan', 'Six days a week.',
   '{"kicker":null,"headline":"M18 gym plan","dek":"Six days a week.","source_line":null,"hero":null,"blocks":[{"type":"p","text":"Push, pull, legs."}],"marks":[],"pages":[]}'::jsonb),
  ('00000000-0000-4000-8000-0000000018e2', '00000000-0000-4000-8000-00000000018b', 'note', 'ready', 'M18 other', 'Not yours.', '{}'::jsonb);

-- ---------------------------------------------------------------- the table
select has_table('public', 'item_revisions', 'a save''s words before an Ask edit are kept');
select ok((select relrowsecurity from pg_class where oid = 'public.item_revisions'::regclass), 'item_revisions has row-level security');
select ok(not has_table_privilege('authenticated', 'public.item_revisions', 'DELETE'), 'nobody signed in deletes a revision: it goes with its save');
select ok(not has_table_privilege('anon', 'public.item_revisions', 'SELECT'), 'nobody signed out reads one');
select has_index('public', 'item_revisions', 'item_revisions_user_id_item_id_created_at_idx', 'revisions are found by save, newest first');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000018a","role":"authenticated"}', true);

select lives_ok(
  $$ insert into public.item_revisions (id, item_id, before, after_digest, summary) values
     ('00000000-0000-4000-8000-0000000018f1', '00000000-0000-4000-8000-0000000018e1',
      '{"title":"M18 gym plan","dek":"Six days a week."}', 'abc123', 'Shortened the summary') $$,
  'the owner keeps the words of their own save');
select is((select user_id::text from public.item_revisions where id = '00000000-0000-4000-8000-0000000018f1'), '00000000-0000-4000-8000-00000000018a', 'the revision is theirs by default');
with u as (update public.item_revisions set undone_at = now() where id = '00000000-0000-4000-8000-0000000018f1' returning 1)
select is((select count(*)::int from u), 1, 'the owner can mark it undone');
select throws_ok(
  $$ insert into public.item_revisions (item_id, before, after_digest) values ('00000000-0000-4000-8000-0000000018e2', '{}', 'x') $$,
  null, null, 'the owner cannot keep a revision of someone else''s save');
select throws_ok(
  $$ insert into public.item_revisions (item_id, before, after_digest) values ('00000000-0000-4000-8000-0000000018e1', '[]', 'x') $$,
  '23514', null, 'the words before are an object');

select lives_ok(
  $$ insert into public.reminders (title, status, created_via, due_date, due_time, repeat_rule)
     values ('Go to the gym', 'open', 'spoken', '2027-01-02', '07:00', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA') $$,
  'a reminder can be made by speaking');
select throws_ok(
  $$ insert into public.reminders (title, created_via) values ('Nope', 'telepathy') $$,
  '23514', null, 'created_via still refuses anything else');
select is((select count(*)::int from public.reminders where created_via = 'suggestion' and title = 'Go to the gym'), 0, 'the spoken reminder is not a suggestion');

-- ---------------------------------------------------------------- a second person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000018b","role":"authenticated"}', true);

select is((select count(*)::int from public.item_revisions), 0, 'a second person reads no one else''s revisions');
with u as (update public.item_revisions set undone_at = null, before = '{}' returning 1)
select is((select count(*)::int from u), 0, 'or changes them');
select throws_ok(
  $$ insert into public.item_revisions (user_id, item_id, before, after_digest) values ('00000000-0000-4000-8000-00000000018a', '00000000-0000-4000-8000-0000000018e1', '{}', 'x') $$,
  '42501', null, 'or writes one in the owner''s name');

reset role;
select is((select before->>'dek' from public.item_revisions where id = '00000000-0000-4000-8000-0000000018f1'), 'Six days a week.', 'the owner''s revision is as it was');
select ok(exists (select 1 from pg_policy where polrelid = 'public.item_revisions'::regclass and not polpermissive and polname = 'item_revisions_app_only'), 'a connected app reaches none of it');

select * from finish();
rollback;
