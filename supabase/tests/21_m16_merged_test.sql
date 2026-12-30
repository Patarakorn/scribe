-- M16 on the tree that holds M11, M12 and M13: what a connected app reads of what they added.
--
-- The three added no table and no function (20_m16_mcp_test.sql, which reads the catalog, would
-- fail otherwise). They added columns, and three kinds of row a rule has to be read against:
--
--   * M11: a real place is several rows that share `merge_id`, one for each save that names it,
--     and a place the person took off the map keeps its row (`removed_at`). An app reads a row
--     only through a save it may read, so a merged place never hands it the row of another save,
--     and it does not read a removed place at all.
--   * M12: `items.text_edited`, and a save that is being written again (`rewriting`) while it is
--     still ready. An app reads such a save as it stands, and changes neither mark.
--   * M13: photos saved together are pages of one save. The pages are out of the Areas
--     (`hidden_in_areas`) and so not an app's to read; the one save is. `item_relations`, which
--     lists the pages, stays closed. An Area carries a line about what it holds, which an app
--     reads with the Area.
begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-4000-8000-00000000021a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm16merged@scribe.test');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method)
values ('c11e0000-0000-4000-8000-000000000021', 'dynamic', 'http://127.0.0.1:53682/callback', 'authorization_code,refresh_token', 'Reader', 'public', 'none');
insert into auth.sessions (id, user_id, oauth_client_id, scopes)
values ('5e550000-0000-4000-8000-0000000c021a', '00000000-0000-4000-8000-00000000021a', 'c11e0000-0000-4000-8000-000000000021', 'email');

create schema tests;
grant usage on schema tests to authenticated;

create function tests.as_person() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000021a","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tests.as_connected_app() returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-00000000021a","role":"authenticated","client_id":"c11e0000-0000-4000-8000-000000000021","scope":"email","session_id":"5e550000-0000-4000-8000-0000000c021a"}',
    true
  );
  perform set_config('role', 'authenticated', true);
end $$;

-- The columns this file is about. Should one be renamed, the lines below would pass for nothing.
select has_column('public', 'places', 'merge_id', 'M11: rows of one real place share merge_id');
select has_column('public', 'places', 'removed_at', 'M11: a place taken off the map keeps its row');
select has_column('public', 'items', 'text_edited', 'M12: a save whose words the person changed is marked');
select has_column('public', 'items', 'note_changed', 'M13: a note newer than the filing is marked');
select has_column('public', 'areas', 'summary', 'M13: an Area has a line about what it holds');
select has_column('public', 'item_relations', 'in_guide', 'M13: the rows that list a save''s pages are marked');

insert into public.areas (id, user_id, name, emoji, summary, deleted_at) values
  ('a2100000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000021a', 'Dinners', '🍽️', 'Restaurants to try and the ones worth going back to.', null),
  ('a2100000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000021a', 'Gone', '🗑️', 'What the deleted Area held.', now());

-- 01: a save of its own, the oldest. 02: one save made of two photos, 03 and 04, which are its
-- pages. 05: a save in the bin. 06: a save that is being written again. 07: a photo sent to
-- become a page that is a page of nothing yet.
insert into public.items (id, user_id, type, status, title, dek, raw_text, context_note, article, hidden_in_areas, rewriting, text_edited, deleted_at, captured_at) values
  ('21000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000021a', 'note', 'ready', 'Steak places', 'The edited summary line.', 'steak notes', 'for date night', '{"blocks":[{"type":"p","text":"A paragraph the person rewrote."}]}', false, false, true, null, '2026-12-01 10:00+00'),
  ('21000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000021a', 'document', 'ready', 'Dinner at Ember and Oak', null, 'Source 1 of 2. Photo\nmenu words\n\nSource 2 of 2. Photo\nreceipt words', 'the night we went', '{"blocks":[],"pages":[{"label":"Photo","note":"the menu","item_id":"21000000-0000-4000-8000-000000000003"},{"label":"Photo","note":null,"item_id":"21000000-0000-4000-8000-000000000004"}]}', false, false, false, null, '2026-12-03 10:00+00'),
  ('21000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000021a', 'photo', 'ready', 'The menu', null, 'menu words', 'the menu', null, true, false, false, null, '2026-12-04 10:00+00'),
  ('21000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-00000000021a', 'photo', 'ready', 'The receipt', null, 'receipt words', null, null, true, false, false, null, '2026-12-02 10:00+00'),
  ('21000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-00000000021a', 'note', 'ready', 'Binned', null, 'binned words', null, null, false, false, false, now(), '2026-12-05 10:00+00'),
  ('21000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-00000000021a', 'note', 'ready', 'Being written again', null, 'rewriting words', null, null, false, true, false, null, '2026-12-06 10:00+00'),
  ('21000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-00000000021a', 'photo', 'ready', 'Waiting to be a page', null, 'waiting words', null, null, true, false, false, null, '2026-12-07 10:00+00');
insert into public.item_areas (user_id, item_id, area_id, assigned_by) values
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000001', 'a2100000-0000-4000-8000-000000000001', 'ai'),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000002', 'a2100000-0000-4000-8000-000000000001', 'ai');
insert into public.item_relations (user_id, parent_item_id, child_item_id, kind, status, reason, in_guide) values
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000003', 'combined', 'accepted', 'saved together', true),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000004', 'combined', 'accepted', 'saved together', true);
insert into public.item_chunks (user_id, item_id, ord, content) values
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000001', 0, 'A paragraph the person rewrote about ribeye.'),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000002', 0, 'menu words ribeye receipt words'),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000003', 0, 'menu words ribeye'),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000005', 0, 'binned words ribeye'),
  ('00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000007', 0, 'waiting words ribeye');

-- Ember & Oak (merge e…01) is one real place in four saves: 01, the save made of photos, its
-- page 03 (the row the person edited, so the one the app's own readers put first) and the save in
-- the bin. Cove (e…02) is only in the bin. Pier (e…03) is only on a page. Old Mill (e…04) is on
-- 01, and the person took it off the map. Annex (e…05) is on 01 and on the page that waits.
insert into public.places (id, user_id, item_id, ord, name, neighborhood, lat, lng, geocode_status, merge_id, user_edited, removed_at) values
  ('b2100000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000001', 0, 'Ember & Oak', 'Thonglor', 13.7300, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000001', false, null),
  ('b2100000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000002', 0, 'Ember & Oak', 'Thonglor', 13.7300, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000001', false, null),
  ('b2100000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000003', 0, 'Ember & Oak', 'Thonglor', 13.7300, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000001', true, null),
  ('b2100000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000005', 0, 'Ember & Oak', 'Thonglor', 13.7300, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000001', false, null),
  ('b2100000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000005', 1, 'Cove', 'Riverside', 13.7310, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000002', false, null),
  ('b2100000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000004', 0, 'Pier', 'Riverside', 13.7320, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000003', false, null),
  ('b2100000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000001', 1, 'Old Mill', 'Ari', 13.7330, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000004', false, now()),
  ('b2100000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000001', 2, 'Annex', 'Ari', 13.7340, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000005', false, null),
  ('b2100000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-00000000021a', '21000000-0000-4000-8000-000000000007', 0, 'Annex', 'Ari', 13.7340, 100.5800, 'found', 'e2100000-0000-4000-8000-000000000005', true, null);

-- ---------------------------------------------------------------- the person, for comparison
select tests.as_person();
select is((select count(*)::int from public.places), 9, 'the person reads every row of their places, the removed one too (Undo needs it)');
select is(
  (select item_id::text from public.nearby_places(13.73, 100.58, 50000, 50) where name = 'Ember & Oak'),
  '21000000-0000-4000-8000-000000000003',
  'for the person, looking nearby names the merged place under the row they edited, which is a page'
);
select is((select count(*)::int from public.nearby_places(13.73, 100.58, 50000, 50)), 3, 'and finds three real places: Ember & Oak, Pier and Annex');

-- ---------------------------------------------------------------- a connected app
reset role;
select tests.as_connected_app();
select is(public.caller_kind(), 'app', 'the caller below is a connected app');

-- Saves.
select set_eq(
  $$ select title from public.items $$,
  array['Steak places', 'Dinner at Ember and Oak', 'Being written again'],
  'an app reads the save made of photos, not its pages, not a photo that waits to be one, and a save that is being written again as it stands'
);
select is((select count(*)::int from public.item_relations), 0, 'which saves are pages of which is not an app''s to read');
select is(
  (select dek || ' / ' || (article -> 'blocks' -> 0 ->> 'text') from public.items where id = '21000000-0000-4000-8000-000000000001'),
  'The edited summary line. / A paragraph the person rewrote.',
  'the words of an edited save are the ones the person left: there is no other copy to read'
);
select is(
  (select jsonb_agg(page ->> 'note') from public.items i, jsonb_array_elements(i.article -> 'pages') page where i.id = '21000000-0000-4000-8000-000000000002'),
  '["the menu", null]'::jsonb,
  'the save made of photos carries what the person wrote under each photo'
);
select set_eq(
  $$ select item_id::text from public.item_chunks $$,
  array['21000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000002'],
  'the searchable text of a page, of a waiting photo and of a save in the bin is not there for an app'
);
select set_eq(
  $$ select item_id::text from public.hybrid_search('ribeye', null) $$,
  array['21000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000002'],
  'a search for a word on a page finds the save the page is in, and never the page'
);

-- Places.
select set_eq(
  $$ select id::text from public.places $$,
  array['b2100000-0000-4000-8000-000000000001', 'b2100000-0000-4000-8000-000000000002', 'b2100000-0000-4000-8000-000000000008'],
  'an app reads a place through a save it may read: not a removed place, not a page''s row, not the bin''s'
);
select is((select count(*)::int from public.places where removed_at is not null), 0, 'a place the person took off the map is not there for an app');
select set_eq(
  $$ select item_id::text from public.places where merge_id = 'e2100000-0000-4000-8000-000000000001' $$,
  array['21000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000002'],
  'of a place merged over four saves, an app reads the rows of the two saves it may read'
);
select is((select count(*)::int from public.places where merge_id in ('e2100000-0000-4000-8000-000000000002', 'e2100000-0000-4000-8000-000000000003')), 0, 'a place that is only in the bin, or only on a page, is not there by its merge_id either');
select is((select count(*)::int from public.places where name in ('Cove', 'Pier', 'Old Mill')), 0, 'nor by its name');
select is(
  (select item_id::text from public.nearby_places(13.73, 100.58, 50000, 50) where name = 'Ember & Oak'),
  '21000000-0000-4000-8000-000000000002',
  'looking nearby names the merged place under a save the app may read, not under the page the person''s own answer names'
);
select set_eq(
  $$ select name || ' in ' || item_id::text from public.nearby_places(13.73, 100.58, 50000, 50) $$,
  array['Ember & Oak in 21000000-0000-4000-8000-000000000002', 'Annex in 21000000-0000-4000-8000-000000000001'],
  'and finds no place that is only on a page, in the bin or off the map'
);
select is((select max(total_count)::int from public.nearby_places(13.73, 100.58, 50000, 50)), 2, 'the count beside the answer counts no place the app may not read');

-- Areas.
select set_eq(
  $$ select name || ': ' || summary from public.areas $$,
  array['Dinners: Restaurants to try and the ones worth going back to.'],
  'an app reads an Area''s line with the Area, and nothing of a deleted Area'
);

-- None of the new marks is an app's to set.
with x as (update public.places set removed_at = null where id = 'b2100000-0000-4000-8000-000000000007' returning 1)
select is((select count(*)::int from x), 0, 'an app cannot put a removed place back on the map');
with x as (update public.places set removed_at = now() returning 1)
select is((select count(*)::int from x), 0, 'or take one off it');
with x as (update public.places set merge_id = 'e2100000-0000-4000-8000-000000000003' returning 1)
select is((select count(*)::int from x), 0, 'or make two places one');
with x as (update public.places set name = 'Renamed', user_edited = true returning 1)
select is((select count(*)::int from x), 0, 'or rename one');
with x as (update public.items set text_edited = false, note_changed = true, rewriting = true, hidden_in_areas = false returning 1)
select is((select count(*)::int from x), 0, 'an app cannot mark a save as edited, as filed again, as rewriting, or bring a page back into the Areas');
with x as (update public.items set dek = 'An app''s words', article = '{}' returning 1)
select is((select count(*)::int from x), 0, 'or change a save''s words');
with x as (update public.areas set summary = 'An app''s line', summary_edited = true returning 1)
select is((select count(*)::int from x), 0, 'or write an Area''s line');
select throws_ok($$ update public.item_relations set in_guide = false $$, '42501', null, 'or say which saves are pages');
with x as (update public.item_relations set status = 'declined' returning 1)
select is((select count(*)::int from x), 0, 'or take a page out of its save by the one column the person may change');

-- ---------------------------------------------------------------- the rows follow the marks
-- Photos given back (`apart`), a place put back on the map, a save taken out of the bin: an app
-- reads each from then on, because the policies ask for the marks and keep no list of their own.
reset role;
update public.items set hidden_in_areas = false where id = '21000000-0000-4000-8000-000000000007';
update public.places set removed_at = null where id = 'b2100000-0000-4000-8000-000000000007';
select tests.as_connected_app();
select is((select count(*)::int from public.items where id = '21000000-0000-4000-8000-000000000007'), 1, 'a photo given back is a save an app reads');
select is((select count(*)::int from public.places where id = 'b2100000-0000-4000-8000-000000000009'), 1, 'with its place');
select is((select count(*)::int from public.places where id = 'b2100000-0000-4000-8000-000000000007'), 1, 'a place put back on the map is read again');
reset role;
update public.items set hidden_in_areas = true where id = '21000000-0000-4000-8000-000000000001';
select tests.as_connected_app();
select is((select count(*)::int from public.places where item_id = '21000000-0000-4000-8000-000000000001'), 0, 'a save that becomes a page takes its places out of an app''s sight');
select is(
  (select item_id::text from public.nearby_places(13.73, 100.58, 50000, 50) where name = 'Old Mill'),
  null,
  'and a place it alone named is not found nearby'
);

-- ---------------------------------------------------------------- the policy itself
reset role;
select ok(
  (select pg_get_expr(polqual, polrelid) ~ 'removed_at IS NULL' and pg_get_expr(polqual, polrelid) ~ 'FROM (public\.)?items'
   from pg_policy where polrelid = 'public.places'::regclass and polname = 'places_select_connected_app'),
  'the policy that chooses an app''s places asks for a place that is on the map and for its save'
);
select is(
  (select count(*)::int from pg_policy where polrelid = 'public.places'::regclass and not polpermissive and polcmd = 'r'),
  1,
  'and it is the only restrictive policy on reading places'
);

select * from finish();
rollback;
