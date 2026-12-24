-- Storage: each user owns the folder named after their user id in every bucket.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@scribe.test'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@scribe.test');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

select lives_ok($$ insert into storage.objects (bucket_id, name) values ('originals', '00000000-0000-4000-8000-00000000000a/shot.jpg') $$, 'owner uploads to originals');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('derived', '00000000-0000-4000-8000-00000000000a/thumb.jpg') $$, 'owner uploads to derived');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('covers', '00000000-0000-4000-8000-00000000000a/cover.jpg') $$, 'owner uploads to covers');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('audio', '00000000-0000-4000-8000-00000000000a/seg-0.m4a') $$, 'owner uploads to audio');

select throws_ok($$ insert into storage.objects (bucket_id, name) values ('originals', '00000000-0000-4000-8000-00000000000b/planted.jpg') $$, '42501', null, 'a user cannot upload into another user''s folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('originals', 'loose.jpg') $$, '42501', null, 'a user cannot upload outside a user folder');
select is((select count(*)::int from storage.objects), 4, 'the owner sees their four files');
select set_config('storage.allow_delete_query', 'true', true);
with x as (delete from storage.objects where name = '00000000-0000-4000-8000-00000000000a/thumb.jpg' returning 1)
select is((select count(*)::int from x), 1, 'the owner can delete their own file');
select set_config('storage.allow_delete_query', 'false', true);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);

select is((select count(*)::int from storage.objects), 0, 'another user sees no files');
with x as (update storage.objects set name = '00000000-0000-4000-8000-00000000000b/stolen.jpg' returning 1)
select is((select count(*)::int from x), 0, 'another user cannot move a file');
-- Supabase blocks plain SQL deletes on storage tables; the Storage API sets this flag for its own deletes.
-- With the flag set, row-level security is the only thing left standing between user B and user A's files.
select set_config('storage.allow_delete_query', 'true', true);
with x as (delete from storage.objects returning 1)
select is((select count(*)::int from x), 0, 'another user cannot delete a file');
select set_config('storage.allow_delete_query', 'false', true);

reset role;
set local role anon;
select is((select count(*)::int from storage.objects), 0, 'a signed-out caller sees no files');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('originals', '00000000-0000-4000-8000-00000000000a/anon.jpg') $$, '42501', null, 'a signed-out caller cannot upload');

reset role;
select is((select count(*)::int from storage.objects where bucket_id in ('originals', 'derived', 'covers', 'audio') and name like '00000000-0000-4000-8000-00000000000a/%'), 3, 'the owner''s other three files are still there');

select * from finish();
rollback;
