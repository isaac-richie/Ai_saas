-- An independent creative project can exist before a video project is created.
create table public.visio_discussions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 title text not null check (char_length(title) between 1 and 100),
 revision integer not null default 1 check (revision > 0),
 data jsonb not null check (jsonb_typeof(data)='object' and octet_length(data::text)<=512000),
 updated_at timestamptz not null default now()
);
create index visio_discussions_recent on public.visio_discussions(user_id,updated_at desc);
alter table public.visio_discussions enable row level security;
revoke all on public.visio_discussions from public, anon, authenticated;
grant select,insert,update,delete on public.visio_discussions to authenticated;
create policy own_discussions on public.visio_discussions for all to authenticated
 using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
