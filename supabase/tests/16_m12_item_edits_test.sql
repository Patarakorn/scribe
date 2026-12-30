-- M12 The save page, and editing what Scribe wrote: a save says when its words were edited by
-- hand, only its owner can edit them or say so, and only the owner of a goal or a fact can put
-- the goals in another order or change an emoji.
-- Everything here is limited to the two people this file creates.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000012a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm12a@scribe.test'),
  ('00000000-0000-4000-8000-00000000012b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm12b@scribe.test');

insert into public.items (id, user_id, type, status, title, dek, article, raw_text) values
  ('00000000-0000-4000-8000-0000000012e1', '00000000-0000-4000-8000-00000000012a', 'note', 'ready', 'M12 hot pot', 'Two broths.',
   '{"kicker":null,"headline":"M12 hot pot","dek":"Two broths.","source_line":null,"hero":null,"blocks":[{"type":"p","text":"One mild, one spicy."}],"marks":[],"pages":[]}'::jsonb,
   'Hot pot Saturday: two broths.');

insert into public.goals (id, user_id, emoji, text, active, sort) values
  ('00000000-0000-4000-8000-0000000012d1', '00000000-0000-4000-8000-00000000012a', '🎯', 'M12 Land a product role', true, 0),
  ('00000000-0000-4000-8000-0000000012d2', '00000000-0000-4000-8000-00000000012a', '📚', 'M12 Read more', true, 1);

insert into public.memory_facts (id, user_id, emoji, text, active) values
  ('00000000-0000-4000-8000-0000000012f1', '00000000-0000-4000-8000-00000000012a', '🥦', 'M12 I am vegetarian', true);

-- ---------------------------------------------------------------- the column
select has_column('public', 'items', 'text_edited', 'a save says when its words were edited by hand');
select col_type_is('public', 'items', 'text_edited', 'boolean', 'the mark is yes or no');
select col_not_null('public', 'items', 'text_edited', 'the mark is never unknown');
select col_default_is('public', 'items', 'text_edited', 'false', 'a save starts with Scribe''s own words');
select is((select text_edited from public.items where id = '00000000-0000-4000-8000-0000000012e1'), false, 'a save made before the column has no edits');

-- ---------------------------------------------------------------- who may write it
select ok(has_column_privilege('authenticated', 'public.items', 'text_edited', 'UPDATE'), 'a signed-in person may set the mark (on rows the policy lets them reach)');
select ok(has_column_privilege('authenticated', 'public.items', 'text_edited', 'SELECT'), 'and read it');
select ok(not has_column_privilege('anon', 'public.items', 'text_edited', 'SELECT'), 'nobody signed out can read it');
select ok(not has_column_privilege('anon', 'public.items', 'text_edited', 'UPDATE'), 'or set it');
select ok(has_column_privilege('service_role', 'public.items', 'text_edited', 'UPDATE'), 'the worker may take the mark off');

-- ---------------------------------------------------------------- the owner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000012a","role":"authenticated"}', true);

with u as (
  update public.items set dek = 'Two broths, one mild.', text_edited = true
   where id = '00000000-0000-4000-8000-0000000012e1' returning 1
)
select is((select count(*)::int from u), 1, 'the owner can edit the summary line and mark the save edited');

with u as (
  update public.goals as g set sort = v.sort
    from (values ('00000000-0000-4000-8000-0000000012d1'::uuid, 1), ('00000000-0000-4000-8000-0000000012d2'::uuid, 0)) as v(id, sort)
   where g.id = v.id returning 1
)
select is((select count(*)::int from u), 2, 'the owner can put their goals in another order');

with u as (
  update public.memory_facts set emoji = '🥕' where id = '00000000-0000-4000-8000-0000000012f1' returning 1
)
select is((select count(*)::int from u), 1, 'the owner can change a fact''s emoji');

-- ---------------------------------------------------------------- a second person
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000012b","role":"authenticated"}', true);

select is((select count(*)::int from public.items where id = '00000000-0000-4000-8000-0000000012e1'), 0, 'a second person cannot read the save or its mark');

with u as (
  update public.items set dek = 'Mine now', article = '{}'::jsonb, raw_text = 'Mine now', text_edited = false
   where id = '00000000-0000-4000-8000-0000000012e1' returning 1
)
select is((select count(*)::int from u), 0, 'a second person cannot edit the save''s words or take the mark off');

with u as (
  update public.goals set sort = 9, emoji = '💣' where user_id = '00000000-0000-4000-8000-00000000012a' returning 1
)
select is((select count(*)::int from u), 0, 'a second person cannot reorder the goals or change their emoji');

with u as (
  update public.memory_facts set emoji = '💣', text = 'Mine now' where id = '00000000-0000-4000-8000-0000000012f1' returning 1
)
select is((select count(*)::int from u), 0, 'a second person cannot change a fact');

-- ---------------------------------------------------------------- what is left
reset role;
select is(
  (select row(dek, text_edited, raw_text)::text from public.items where id = '00000000-0000-4000-8000-0000000012e1'),
  row('Two broths, one mild.'::text, true, 'Hot pot Saturday: two broths.'::text)::text,
  'the save holds the owner''s edit and nothing of the second person''s');
select is(
  (select array_agg(text order by sort) from public.goals where user_id = '00000000-0000-4000-8000-00000000012a'),
  array['M12 Read more', 'M12 Land a product role'],
  'the goals are in the owner''s order');
select is((select emoji from public.memory_facts where id = '00000000-0000-4000-8000-0000000012f1'), '🥕', 'the fact has the owner''s emoji');

select * from finish();
rollback;
