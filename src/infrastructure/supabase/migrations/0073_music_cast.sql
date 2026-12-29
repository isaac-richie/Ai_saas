-- Music Video: full-length pictures of the cast in their outfits. Each is a paid job of its own, like every
-- other picture, so it is saved in the same table. The cast itself lives with the video and needs nothing.
-- Needs 0069 and 0070. Safe to run more than once. Changes no saved video, song or picture.

alter table public.music_tasks drop constraint if exists music_tasks_kind_check;
alter table public.music_tasks add constraint music_tasks_kind_check check (kind in ('vocals','still','clip','look'));

-- For a 'look', the number is the outfit's own.
alter table public.music_tasks drop constraint if exists music_tasks_shot_check;
alter table public.music_tasks add constraint music_tasks_shot_check check (shot between 0 and case when kind = 'look' then 500 else 60 end);

notify pgrst, 'reload schema';

-- Should come back "true".
select count(*) = 2 as music_cast_ready from pg_constraint
where conrelid = 'public.music_tasks'::regclass
  and ((conname = 'music_tasks_kind_check' and pg_get_constraintdef(oid) like '%look%') or (conname = 'music_tasks_shot_check' and pg_get_constraintdef(oid) like '%500%'));
