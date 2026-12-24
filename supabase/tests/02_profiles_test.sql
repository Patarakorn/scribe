-- A profile row appears when a user is added, and only its owner can read or change it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@scribe.test', '{"display_name": "Bee Example"}');

select is((select count(*)::int from public.profiles where id = '00000000-0000-4000-8000-00000000000a'), 1,
  'adding a user creates its profile');
select is((select display_name from public.profiles where id = '00000000-0000-4000-8000-00000000000a'), null,
  'a user added without a name gets a null display name');
select is((select display_name from public.profiles where id = '00000000-0000-4000-8000-00000000000b'), 'Bee Example',
  'a display name in the user metadata is copied');
select is((select settings from public.profiles where id = '00000000-0000-4000-8000-00000000000a'),
  '{"alerts_on": true, "suggestions_on": true, "increased_contrast": false}'::jsonb,
  'settings start with alerts and suggestions on, increased contrast off');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

select is((select count(*)::int from public.profiles), 1, 'a user sees only their own profile');

with u as (
  update public.profiles set settings = jsonb_set(settings, '{increased_contrast}', 'true')
   where id = '00000000-0000-4000-8000-00000000000a' returning 1
)
select is((select count(*)::int from u), 1, 'a user can update their own settings');

with u as (
  update public.profiles set display_name = 'hacked'
   where id = '00000000-0000-4000-8000-00000000000b' returning 1
)
select is((select count(*)::int from u), 0, 'a user cannot update another profile');

select throws_ok(
  $$ insert into public.profiles (id) values ('00000000-0000-4000-8000-00000000000c') $$,
  '42501', null, 'a user cannot insert a profile');

select throws_ok(
  $$ delete from public.profiles where id = '00000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'a user cannot delete a profile');

reset role;
select * from finish();
rollback;
