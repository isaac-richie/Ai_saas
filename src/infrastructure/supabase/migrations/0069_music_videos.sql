-- 0069: music videos. The song, its lyrics and the shot list live on the video; every picture, clip and
-- vocal separation is one row in music_tasks, written before anything is sent to a provider, so a closed
-- tab loses nothing and a double click can't start the same work twice.
-- Creators read their own rows. Only the server writes. Safe to run again.

create table if not exists public.music_videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled' check (char_length(title) between 1 and 80),
  stage text not null default 'listening' check (stage in ('listening','lyrics','storyboard')),
  -- { path, seconds, beats, vocals }: private files in media-references.
  song jsonb not null check (jsonb_typeof(song) = 'object'),
  -- { style, idea, singer, scenes }
  brief jsonb not null check (jsonb_typeof(brief) = 'object'),
  words jsonb not null default '[]'::jsonb check (jsonb_typeof(words) = 'array'),
  shots jsonb not null default '[]'::jsonb check (jsonb_typeof(shots) = 'array'),
  -- { project, timeline, clips, captions }: the edit it was last put together as.
  finished jsonb,
  problem text,
  -- When the creator confirmed they may use the song and any photos of people.
  rights_at timestamptz not null,
  -- One listen, plan or assembly at a time.
  busy_until timestamptz,
  -- When the creator last opened it, to the day. Empty means it is being deleted.
  used_at timestamptz default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (octet_length(words::text) <= 262144),
  check (octet_length(shots::text) <= 131072)
);
alter table public.music_videos add column if not exists used_at timestamptz default now();
create index if not exists idx_music_videos_used on public.music_videos(used_at);
create index if not exists idx_music_videos_user on public.music_videos(user_id, created_at desc);

create table if not exists public.music_tasks (
  -- Also the id of the allowance reservation that pays for it.
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.music_videos(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('vocals','still','clip')),
  shot integer not null default 0 check (shot between 0 and 20),
  attempt integer not null check (attempt > 0),
  status text not null default 'held' check (status in ('held','running','ready','failed','cancelled')),
  -- A singing shot can be made again once without using allowance.
  free boolean not null default false,
  approved boolean not null default false,
  -- What it was made from: { sing } for a picture, { still } for a clip.
  made_from jsonb not null default '{}'::jsonb,
  task text unique,
  result text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (video_id, kind, shot, attempt),
  check ((status = 'ready') = (result is not null)),
  check (not approved or (status = 'ready' and kind = 'still')),
  check (status <> 'running' or task is not null)
);
create unique index if not exists music_one_at_a_time
  on public.music_tasks(video_id, kind, shot) where status in ('held','running');
create unique index if not exists music_one_free_redo
  on public.music_tasks(video_id, shot) where free and status in ('held','running','ready');
create index if not exists idx_music_tasks_open on public.music_tasks(created_at) where status in ('held','running');

alter table public.music_videos enable row level security;
alter table public.music_tasks enable row level security;
revoke all on public.music_videos, public.music_tasks from public, anon, authenticated;
grant select on public.music_videos, public.music_tasks to authenticated;
grant all on public.music_videos, public.music_tasks to service_role;
drop policy if exists music_videos_own on public.music_videos;
create policy music_videos_own on public.music_videos for select to authenticated using (user_id = auth.uid());
drop policy if exists music_tasks_own on public.music_tasks;
create policy music_tasks_own on public.music_tasks for select to authenticated using (user_id = auth.uid());

notify pgrst, 'reload schema';
