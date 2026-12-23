-- M0 storage: four private buckets (PRD 3.4). Files are served through signed URLs only.
-- Every object lives under a top-level folder named after its owner's user id, and the policies
-- below let a signed-in user touch that folder and nothing else.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  -- compressed images and exact PDFs; 25 MB cap (PRD section 14)
  ('originals', 'originals', false, 26214400, array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf']),
  -- thumbnails, deck page images, map pins
  ('derived', 'derived', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  -- Area cover art
  ('covers', 'covers', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  -- 60-second recording segments, deleted 7 days after the recording ends
  ('audio', 'audio', false, 10485760, array['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/wav'])
on conflict (id) do nothing;

create policy scribe_objects_select_own on storage.objects for select to authenticated
  using (
    bucket_id in ('originals', 'derived', 'covers', 'audio')
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

create policy scribe_objects_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id in ('originals', 'derived', 'covers', 'audio')
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

create policy scribe_objects_update_own on storage.objects for update to authenticated
  using (
    bucket_id in ('originals', 'derived', 'covers', 'audio')
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  )
  with check (
    bucket_id in ('originals', 'derived', 'covers', 'audio')
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

create policy scribe_objects_delete_own on storage.objects for delete to authenticated
  using (
    bucket_id in ('originals', 'derived', 'covers', 'audio')
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );
