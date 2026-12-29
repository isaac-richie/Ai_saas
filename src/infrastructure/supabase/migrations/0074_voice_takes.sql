-- 0074: finished voice takes, kept on the creator's account.
-- Safe to run more than once. Changes no saved work.

create table if not exists public.voice_takes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  excerpt text not null check (char_length(excerpt) between 1 and 200),
  -- A fingerprint of the words, voice, pace and direction, to find a scene's sound again.
  recipe text not null check (recipe ~ '^[0-9a-f]{64}$'),
  -- A private file in media-references.
  path text not null unique,
  seconds real not null check (seconds > 0 and seconds < 3600),
  created_at timestamptz not null default now()
);
create index if not exists idx_voice_takes_user on public.voice_takes(user_id, created_at desc);

alter table public.voice_takes enable row level security;
revoke all on public.voice_takes from public, anon, authenticated;
grant select, insert, delete on public.voice_takes to authenticated;
grant all on public.voice_takes to service_role;
drop policy if exists "Own voice takes" on public.voice_takes;
create policy "Own voice takes" on public.voice_takes for select to authenticated using (user_id = auth.uid());
drop policy if exists "Keep own voice takes" on public.voice_takes;
create policy "Keep own voice takes" on public.voice_takes for insert to authenticated
  with check (user_id = auth.uid() and split_part(path, '/', 1) = auth.uid()::text and split_part(path, '/', 2) = 'voice');
drop policy if exists "Delete own voice takes" on public.voice_takes;
create policy "Delete own voice takes" on public.voice_takes for delete to authenticated using (user_id = auth.uid());

-- Creators can take back their own private Reels pictures and voice takes. Other references stay as they are.
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "Own reel pictures and voice deletes" on storage.objects;
    create policy "Own reel pictures and voice deletes" on storage.objects for delete to authenticated
    using (bucket_id = 'media-references' and (storage.foldername(name))[1] = auth.uid()::text
      and (storage.foldername(name))[2] in ('reels', 'voice'));
  end if;
end $$;

notify pgrst, 'reload schema';
