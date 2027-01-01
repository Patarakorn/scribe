-- Catalog checks: the shape of the schema and the security posture every table must have.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

select tables_are(
  'public',
  array[
    'profiles', 'areas', 'items', 'item_areas', 'item_chunks', 'actionables', 'places',
    'recording_segments', 'recording_notes', 'item_relations', 'reminders', 'reminder_areas',
    'goals', 'item_goals', 'memory_facts', 'conversations', 'messages', 'corrections',
    'devices', 'usage_daily', 'job_log', 'item_revisions'
  ],
  'public holds exactly the tables of PRD section 5'
);

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0,
  'every public table has row-level security enabled'
);

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)),
  0,
  'every public table has at least one explicit policy'
);

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and roles && array['anon', 'public']::name[]),
  0,
  'no policy applies to anon or public'
);

-- Permissive policies are the ones that let a caller in. The restrictive ones (M16) can only take
-- away, and 20_m16_mcp_test.sql checks that each of them is the same one test.
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and permissive = 'PERMISSIVE'
      and coalesce(qual, '') || coalesce(with_check, '') not like '%auth.uid()%'),
  0,
  'every policy that lets a caller in is an ownership check on auth.uid()'
);

select is(
  (select count(*)::int from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'PUBLIC')),
  0,
  'anon has no privileges on any public table'
);

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and cmd = 'UPDATE' and (qual is null or with_check is null)),
  0,
  'every update policy has both USING and WITH CHECK'
);

select is(
  (select count(*)::int
     from pg_constraint c
     join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public'
      and not exists (
        select 1 from pg_index i
         where i.indrelid = c.conrelid
           and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
      )),
  0,
  'every foreign key is covered by an index'
);

select has_extension('vector', 'pgvector is installed');
select has_extension('pg_cron', 'pg_cron is installed');

select is(
  (select am.amname::text from pg_index i
     join pg_class ic on ic.oid = i.indexrelid
     join pg_am am on am.oid = ic.relam
     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.item_chunks'::regclass and a.attname = 'embedding'),
  'hnsw',
  'item_chunks.embedding has an HNSW index'
);

select is(
  (select am.amname::text from pg_index i
     join pg_class ic on ic.oid = i.indexrelid
     join pg_am am on am.oid = ic.relam
     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.item_chunks'::regclass and a.attname = 'fts'),
  'gin',
  'item_chunks.fts has a GIN index'
);

select col_type_is('public', 'item_chunks', 'embedding', 'extensions', 'vector(1536)', 'embeddings are 1536-dimensional');

select bag_eq(
  $$ select id, public from storage.buckets $$,
  $$ values ('originals', false), ('derived', false), ('covers', false), ('audio', false) $$,
  'the four storage buckets exist and are private'
);

select bag_eq(
  $$ select tablename::text from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' $$,
  $$ values ('items'), ('recording_segments'), ('reminders'), ('areas'), ('item_areas'), ('reminder_areas'), ('item_relations'), ('item_goals'), ('places') $$,
  'realtime publishes items, recording_segments, reminders, areas, item_areas, reminder_areas, item_relations, item_goals and places'
);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef),
  0,
  'no SECURITY DEFINER function lives in the exposed public schema'
);

select is(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'handle_new_user'),
  true,
  'private.handle_new_user is SECURITY DEFINER'
);

select is(
  (select p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'handle_new_user'),
  array['search_path=""'],
  'private.handle_new_user pins an empty search_path'
);

select is(
  has_function_privilege('authenticated', 'private.handle_new_user()', 'execute')
    or has_function_privilege('anon', 'private.handle_new_user()', 'execute'),
  false,
  'private.handle_new_user cannot be called by anon or authenticated'
);

select is(
  has_schema_privilege('anon', 'private', 'usage') or has_schema_privilege('authenticated', 'private', 'usage'),
  false,
  'the private schema is not usable by anon or authenticated'
);

select * from finish();
rollback;
