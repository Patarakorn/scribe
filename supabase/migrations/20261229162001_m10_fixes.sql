-- M10 Fixes: a profile picture, and recordings that keep their audio.
--
--   * profiles.avatar_path: the person's own picture, a file in the private `derived` bucket
--     under their folder (`<user id>/avatar/<uuid>.jpg`). The storage policies from M0 already
--     let a person read and write their own folder and nobody else's, so no new policy is
--     needed; the check below keeps the column from pointing anywhere else. The app may update
--     this one more column of its own row, and still not the server's (delete_requested_at).
--   * Audio is now kept unless the person turns "Keep original audio" off on Profile
--     (profiles.settings.keep_audio = false), or deletes the audio of one recording. Until now
--     every recording was given a day seven days after it ended; the days already given are
--     taken back for audio that is still there, so nothing recorded so far is lost.
--     items.audio_delete_after keeps its meaning: the moment after which the sweeper deletes the
--     audio. Null now means never.

-- ---------------------------------------------------------------- profile picture
alter table public.profiles
  add column avatar_path text
  constraint profiles_avatar_path_check
    check (avatar_path is null or avatar_path ~ ('^' || id::text || '/avatar/[0-9a-f-]{36}\.jpg$'));

comment on column public.profiles.avatar_path is 'The person''s picture: a path in the derived bucket, under their own folder. Null shows their initial.';

grant update (avatar_path) on table public.profiles to authenticated;

-- ---------------------------------------------------------------- audio is kept
-- Nobody has turned the new switch off yet, but the statement says the rule in full.
update public.items as i
set audio_delete_after = null
where i.type = 'recording'
  and i.audio_delete_after is not null
  and i.audio_deleted_at is null
  and not exists (
    select 1 from public.profiles as p
    where p.id = i.user_id and (p.settings ->> 'keep_audio') = 'false'
  );

comment on column public.items.audio_delete_after is 'When the sweeper deletes a recording''s audio. Null: the audio is kept (the default since M10).';
