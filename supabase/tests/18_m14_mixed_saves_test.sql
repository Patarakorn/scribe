-- M14: something attached to a recording while it ran carries the second it was attached at.
-- item_relations.t_seconds is that second, on the row that lists the attachment as a page of the
-- recording. Only the server writes it; the owner reads it, and nobody else does.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000014a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm14a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000014b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm14b@scribe.test', '{}');

insert into public.items (id, user_id, type, status, title, captured_at) values
  ('00000000-0000-4000-8000-0000000014e1', '00000000-0000-4000-8000-00000000014a', 'recording', 'ready', 'M14 lecture', now()),
  ('00000000-0000-4000-8000-0000000014e2', '00000000-0000-4000-8000-00000000014a', 'photo', 'ready', 'M14 whiteboard', now()),
  ('00000000-0000-4000-8000-0000000014e3', '00000000-0000-4000-8000-00000000014a', 'document', 'ready', 'M14 slides', now());

select has_column('public', 'item_relations', 't_seconds', 'item_relations.t_seconds exists');
select col_type_is('public', 'item_relations', 't_seconds', 'numeric', 'it is a number of seconds');
select col_is_null('public', 'item_relations', 't_seconds', 'a row has none unless the thing was attached while recording');
select is(
  has_column_privilege('authenticated', 'public.item_relations', 't_seconds', 'update') or has_column_privilege('authenticated', 'public.item_relations', 't_seconds', 'insert'),
  false,
  'a signed-in person can never set it');
select is(has_column_privilege('authenticated', 'public.item_relations', 't_seconds', 'select'), true, 'and can read it');

select lives_ok(
  $$ insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, in_guide, t_seconds) values
       ('00000000-0000-4000-8000-00000000014a', '00000000-0000-4000-8000-0000000014e1', '00000000-0000-4000-8000-0000000014e2', 'combined', 'accepted', true, 760.4),
       ('00000000-0000-4000-8000-00000000014a', '00000000-0000-4000-8000-0000000014e1', '00000000-0000-4000-8000-0000000014e3', 'combined', 'accepted', true, null) $$,
  'the server lists a photo with its second and a PDF added afterwards with none');
select throws_ok(
  $$ update public.item_relations set t_seconds = -1 where child_item_id = '00000000-0000-4000-8000-0000000014e2' $$,
  '23514', null, 'a second before the recording began is refused');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000014a","role":"authenticated"}', true);

select is(
  (select t_seconds from public.item_relations where child_item_id = '00000000-0000-4000-8000-0000000014e2'),
  760.4::numeric,
  'the owner reads the second their photo was attached at');
select throws_ok(
  $$ update public.item_relations set t_seconds = 5 where child_item_id = '00000000-0000-4000-8000-0000000014e2' $$,
  '42501', null, 'and cannot change it');
select lives_ok(
  $$ update public.item_relations set status = 'accepted' where child_item_id = '00000000-0000-4000-8000-0000000014e2' $$,
  'the one column they may write is still theirs');

-- ---------------------------------------------------------------- another person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000014b","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.item_relations where parent_item_id = '00000000-0000-4000-8000-0000000014e1'),
  0,
  'another person sees none of these rows');

reset role;
select is(
  (select count(*)::int from public.item_relations where parent_item_id = '00000000-0000-4000-8000-0000000014e1' and t_seconds is not null),
  1,
  'one row carries a second');

select * from finish();
rollback;
