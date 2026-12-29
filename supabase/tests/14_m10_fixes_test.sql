-- M10: a person may set their own picture, only to a file in their own folder, and still cannot
-- touch the server's columns of their profile.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@scribe.test', '{}'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@scribe.test', '{}');

select has_column('public', 'profiles', 'avatar_path', 'profiles has a picture path');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

with u as (
  update public.profiles set avatar_path = '00000000-0000-4000-8000-00000000000a/avatar/11111111-1111-4111-8111-111111111111.jpg'
   where id = '00000000-0000-4000-8000-00000000000a' returning 1
)
select is((select count(*)::int from u), 1, 'a person can set their own picture');

select throws_ok(
  $$ update public.profiles set avatar_path = '00000000-0000-4000-8000-00000000000b/avatar/11111111-1111-4111-8111-111111111111.jpg'
      where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'the picture cannot be a file in someone else''s folder');

select throws_ok(
  $$ update public.profiles set avatar_path = '00000000-0000-4000-8000-00000000000a/22222222-2222-4222-8222-222222222222/thumb.jpg'
      where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'the picture cannot be a save''s file');

with u as (
  update public.profiles set avatar_path = '00000000-0000-4000-8000-00000000000b/avatar/11111111-1111-4111-8111-111111111111.jpg'
   where id = '00000000-0000-4000-8000-00000000000b' returning 1
)
select is((select count(*)::int from u), 0, 'a person cannot set another person''s picture');

with u as (
  update public.profiles set avatar_path = null
   where id = '00000000-0000-4000-8000-00000000000a' returning 1
)
select is((select count(*)::int from u), 1, 'a person can remove their picture');

select throws_ok(
  $$ update public.profiles set delete_requested_at = now() where id = '00000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'a person still cannot stamp the request to delete their account');

with u as (
  update public.profiles set display_name = 'Ay Example'
   where id = '00000000-0000-4000-8000-00000000000a' returning 1
)
select is((select count(*)::int from u), 1, 'a person can change their name');

reset role;
select * from finish();
rollback;
