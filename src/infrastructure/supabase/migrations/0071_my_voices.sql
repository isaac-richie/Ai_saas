-- 0071: voices a creator describes and keeps in Voice Studio.
-- Only the server reads or writes these tables. Safe to run more than once. Changes no saved work.

-- One try at describing a voice, and the voices it offered. A voice can only be kept from one's own try.
create table if not exists public.voice_designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null check (char_length(description) between 20 and 1000),
  offered text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists idx_voice_designs_user on public.voice_designs(user_id, created_at desc);

create table if not exists public.user_voices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 32),
  description text not null check (char_length(description) between 20 and 1000),
  offered_id text not null unique,
  -- Empty while the voice service is still saving it.
  provider_voice_id text,
  created_at timestamptz not null default now()
);
create index if not exists idx_user_voices_user on public.user_voices(user_id, created_at desc);

alter table public.voice_designs enable row level security;
alter table public.user_voices enable row level security;
revoke all on public.voice_designs, public.user_voices from public, anon, authenticated;
grant select, insert, update, delete on public.voice_designs, public.user_voices to service_role;

-- Holds a place before the voice service is asked, so two quick saves can't pass the limit or save twice.
create or replace function public.reserve_user_voice(p_user uuid, p_design uuid, p_offered text, p_name text, p_limit integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  words text;
  made uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('user-voices:' || p_user::text, 0));
  delete from public.user_voices
    where user_id = p_user and provider_voice_id is null and created_at < now() - interval '10 minutes';
  select description into words from public.voice_designs
    where id = p_design and user_id = p_user and p_offered = any(offered);
  if not found then return jsonb_build_object('problem', 'unknown'); end if;
  if exists (select 1 from public.user_voices where offered_id = p_offered) then
    return jsonb_build_object('problem', 'saved');
  end if;
  if (select count(*) from public.user_voices where user_id = p_user) >= p_limit then
    return jsonb_build_object('problem', 'limit');
  end if;
  insert into public.user_voices(user_id, name, description, offered_id)
    values (p_user, p_name, words, p_offered) returning id into made;
  return jsonb_build_object('id', made, 'description', words);
end $$;
revoke all on function public.reserve_user_voice(uuid, uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.reserve_user_voice(uuid, uuid, text, text, integer) to service_role;

notify pgrst, 'reload schema';
