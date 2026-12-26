-- Music Video: full songs. A 4 minute song has up to 60 shots and is about 42 MB as a WAV.
-- Safe to run more than once. Changes no saved video, song or picture.

alter table public.music_tasks drop constraint if exists music_tasks_shot_check;
alter table public.music_tasks add constraint music_tasks_shot_check check (shot between 0 and 60);

-- Private songs and pictures. This only ever raises the limit.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets set file_size_limit = greatest(file_size_limit, 47185920) where id = 'media-references';
  end if;
end $$;

notify pgrst, 'reload schema';
